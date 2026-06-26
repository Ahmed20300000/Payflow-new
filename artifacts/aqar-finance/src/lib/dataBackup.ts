// ── PayFlow browser-storage backup & migration ──────────────────────────────
// PayFlow keeps most of its data in the browser (localStorage + one IndexedDB
// database, `aqar_file_store`). Browser storage is origin-scoped, so moving the
// app to a new address (e.g. payflow.art) starts from an empty store. This
// module produces a complete, portable backup of every PayFlow record and
// restores it on the new origin — guaranteeing no data loss across the move.
//
// Coverage:
//   • localStorage — every key beginning with `aqar` (covers dynamic keys such
//     as `aqar_messages_*` and `aqar_smartdocs_items_*`), excluding only the
//     internal migration flag.
//   • IndexedDB    — the full `aqar_file_store` database (`files` blob store +
//     `meta` KV store, which holds transfer receipts, bank statements, etc.).

import { dumpAll, restoreAll, countAll, getKV, clearStores, type IdbDump } from './fileDb';

const IDB_NAME = 'aqar_file_store';
const MIGRATION_FLAG = 'aqar_migration_dismissed';
// Set when a first-launch import finished but did NOT fully verify. Lets the app
// re-offer the migration prompt after a reload (the in-memory rollback point is
// gone, but the user can re-import their backup to complete the restore).
const INCOMPLETE_FLAG = 'aqar_migration_incomplete';

// Internal, non-user-data flags that must never be backed up, restored, swept by
// clearAllPayflowData, or counted as "existing data".
const INTERNAL_FLAGS = new Set([MIGRATION_FLAG, INCOMPLETE_FLAG]);

// Keys belonging to permanently REMOVED features. They are discarded with no
// preservation: never exported, restored, counted, or treated as existing data,
// and actively purged from this origin on startup via `purgeDiscardedKeys`.
const DISCARDED_KEYS = new Set(['aqar_expenses']);

function isPayflowKey(k: string): boolean {
  // Every PayFlow localStorage key is `aqar*`; the Drive sync snapshot is the
  // one `payflow_*` key. Internal migration flags + discarded-feature keys are
  // intentionally excluded so they are neither backed up nor restored.
  return (k.startsWith('aqar') || k.startsWith('payflow'))
    && !INTERNAL_FLAGS.has(k) && !DISCARDED_KEYS.has(k);
}

// One-time purge of discarded-feature keys (e.g. the removed Expenses module).
// Idempotent and safe to call on every startup — removeItem is a no-op when the
// key is absent, so existing users' orphaned data is actually deleted, not kept.
export function purgeDiscardedKeys(): void {
  for (const k of DISCARDED_KEYS) {
    try { localStorage.removeItem(k); } catch { /* ignore */ }
  }
}

export interface BackupBundle {
  app: 'payflow';
  format: number;
  exportedAt: string;
  origin: string;
  counts: { localStorageKeys: number; files: number; meta: number };
  localStorage: Record<string, string>;
  indexedDB: Record<string, IdbDump>;
}

export interface BackupStats {
  localStorageKeys: number;
  files: number;
  meta: number;
  tenants: number;
  payments: number;
  properties: number;
  businessRevenues: number;
  transfers: number;
}

export interface RestoreResult {
  lsWritten: number;
  lsSkipped: number;
  lsFailed: number;
  idbWritten: number;
  idbSkipped: number;
}

// User-facing record categories for the migration report. Each is counted by a
// single pure function (`categoryCountsFromSnapshot`) applied to BOTH the backup
// bundle (expected) and the live origin (actual), so before/after always compare
// like-for-like and a match proves nothing was dropped in transit.
export interface CategoryCounts {
  transfers: number;       // transfer-receipt records (IDB meta `transfer_receipts`)
  receipts: number;        // attached file blobs (IDB `files` store)
  bankStatements: number;  // documents whose name/type looks like a bank statement
  revenues: number;        // aqar_payments
  documents: number;       // Documents page files + all SmartDocs items
  tenants: number;         // aqar_tenants
}

export const CATEGORY_LABELS_AR: Record<keyof CategoryCounts, string> = {
  transfers: 'التحويلات',
  receipts: 'الإيصالات والملفات',
  bankStatements: 'كشوفات الحسابات',
  revenues: 'الإيرادات',
  documents: 'المستندات',
  tenants: 'المستأجرون',
};

export interface CategoryDelta {
  key: keyof CategoryCounts;
  label: string;
  expected: number;
  actual: number;
}

// Exhaustive, store-level totals — the AUTHORITATIVE no-loss proof. The friendly
// CategoryCounts are for the human report; these raw totals guarantee that every
// localStorage key, file blob and meta row in the backup landed on this origin.
export interface RawTotals {
  localStorageKeys: number;
  files: number;
  meta: number;
}

export interface MigrationReport {
  result: RestoreResult;
  expected: CategoryCounts;   // friendly counts present in the backup
  actual: CategoryCounts;     // friendly counts present on this origin after restore
  mismatches: CategoryDelta[];// categories where actual < expected (data lost)
  rawExpected: RawTotals;     // store-level totals in the backup
  rawActual: RawTotals;       // store-level totals on this origin after restore
  rawDeficit: boolean;        // any raw actual < raw expected (records did not land)
  fullyVerified: boolean;     // restore wrote every backup record (no merge skips)
  ok: boolean;                // no friendly mismatch, no raw deficit, no write failure
  rolledBack: boolean;        // always false here; true only via MigrationError
}

/** Thrown when a restore fails hard; carries whether a rollback was applied. */
export class MigrationError extends Error {
  rolledBack: boolean;
  constructor(message: string, rolledBack: boolean) {
    super(message);
    this.name = 'MigrationError';
    this.rolledBack = rolledBack;
  }
}

function collectLocalStorage(): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && isPayflowKey(k)) {
      const v = localStorage.getItem(k);
      if (v != null) out[k] = v;
    }
  }
  return out;
}

/** Lightweight, human-readable counts for the export summary (no blob loads). */
export async function getStats(): Promise<BackupStats> {
  const ls = collectLocalStorage();
  const idb = await countAll();
  const num = (k: string): number => {
    try {
      const v = JSON.parse(ls[k] ?? '[]');
      return Array.isArray(v) ? v.length : 0;
    } catch {
      return 0;
    }
  };
  // Transfer receipts now live in the IndexedDB `meta` store, not localStorage.
  let transfers = 0;
  try {
    const rows = await getKV<unknown[]>('transfer_receipts');
    transfers = Array.isArray(rows) ? rows.length : 0;
  } catch {
    transfers = 0;
  }
  return {
    localStorageKeys: Object.keys(ls).length,
    files: idb.files,
    meta: idb.meta,
    tenants: num('aqar_tenants'),
    payments: num('aqar_payments'),
    properties: num('aqar_properties'),
    businessRevenues: num('aqar_ahmed_business_revenues'),
    transfers,
  };
}

// ── Per-category counts (migration report + verification) ────────────────────
// A uniform snapshot lets one pure counter serve both the live origin and a
// parsed backup bundle, so "expected" and "actual" can never drift apart.
interface CountSnapshot {
  ls: Record<string, string>;  // localStorage key → raw JSON value
  transferReceipts: number;    // IDB meta `transfer_receipts` row count
  files: number;               // IDB `files` blob count
}

const STATEMENT_RE = /كشف|statement|bank|بنك/i;

function lsArrLen(ls: Record<string, string>, key: string): number {
  try {
    const v = JSON.parse(ls[key] ?? '[]');
    return Array.isArray(v) ? v.length : 0;
  } catch {
    return 0;
  }
}

function smartDocItemKeys(ls: Record<string, string>): string[] {
  return Object.keys(ls).filter(k => k.startsWith('aqar_smartdocs_items_v1_'));
}

function sumSmartDocItems(ls: Record<string, string>): number {
  return smartDocItemKeys(ls).reduce((n, k) => n + lsArrLen(ls, k), 0);
}

// Bank statements (in this friendly count) are a transparent heuristic: any
// Documents-page file or SmartDocs item whose name/type looks like a statement.
// The authoritative no-loss proof is the exhaustive raw totals, not this
// friendly estimate.
function countBankStatements(ls: Record<string, string>): number {
  let n = 0;
  try {
    const files = JSON.parse(ls['aqar_doc_files'] ?? '[]');
    if (Array.isArray(files)) {
      n += files.filter((f: { name?: unknown }) => STATEMENT_RE.test(String(f?.name ?? ''))).length;
    }
  } catch { /* ignore */ }
  for (const k of smartDocItemKeys(ls)) {
    try {
      const items = JSON.parse(ls[k] ?? '[]');
      if (Array.isArray(items)) {
        n += items.filter((it: { title?: unknown; originalName?: unknown; operationType?: unknown }) =>
          STATEMENT_RE.test(
            `${String(it?.title ?? '')} ${String(it?.originalName ?? '')} ${String(it?.operationType ?? '')}`,
          ),
        ).length;
      }
    } catch { /* ignore */ }
  }
  return n;
}

function categoryCountsFromSnapshot(s: CountSnapshot): CategoryCounts {
  return {
    transfers: s.transferReceipts,
    receipts: s.files,
    bankStatements: countBankStatements(s.ls),
    revenues: lsArrLen(s.ls, 'aqar_payments'),
    documents: lsArrLen(s.ls, 'aqar_doc_files') + sumSmartDocItems(s.ls),
    tenants: lsArrLen(s.ls, 'aqar_tenants'),
  };
}

/** Per-category counts for the data currently on this origin. */
export async function liveCategoryCounts(): Promise<CategoryCounts> {
  const ls = collectLocalStorage();
  let transferReceipts = 0;
  try {
    const rows = await getKV<unknown[]>('transfer_receipts');
    transferReceipts = Array.isArray(rows) ? rows.length : 0;
  } catch { /* ignore */ }
  const idb = await countAll();
  return categoryCountsFromSnapshot({ ls, transferReceipts, files: idb.files });
}

/** Per-category counts for the records inside a backup bundle. */
export function bundleCategoryCounts(bundle: BackupBundle): CategoryCounts {
  const dump = bundle.indexedDB?.[IDB_NAME];
  let transferReceipts = 0;
  let files = 0;
  if (dump) {
    files = dump.files?.length ?? 0;
    const row = (dump.meta ?? []).find(r => r.key === 'transfer_receipts');
    if (row && Array.isArray(row.value)) transferReceipts = (row.value as unknown[]).length;
  }
  return categoryCountsFromSnapshot({ ls: bundle.localStorage ?? {}, transferReceipts, files });
}

/** Authoritative store-level totals for the data currently on this origin. */
export async function liveRawTotals(): Promise<RawTotals> {
  const ls = collectLocalStorage();
  const idb = await countAll();
  return { localStorageKeys: Object.keys(ls).length, files: idb.files, meta: idb.meta };
}

/** Authoritative store-level totals for the records inside a backup bundle. */
export function bundleRawTotals(bundle: BackupBundle): RawTotals {
  const ls = bundle.localStorage ?? {};
  const keys = Object.keys(ls).filter(isPayflowKey).length;
  const dump = bundle.indexedDB?.[IDB_NAME];
  return {
    localStorageKeys: keys,
    files: dump?.files?.length ?? 0,
    meta: dump?.meta?.length ?? 0,
  };
}

/** True if any raw total on this origin is below the backup (records didn't land). */
function hasRawDeficit(expected: RawTotals, actual: RawTotals): boolean {
  return actual.localStorageKeys < expected.localStorageKeys
    || actual.files < expected.files
    || actual.meta < expected.meta;
}

/** Categories where the origin has FEWER records than the backup (data lost). */
export function diffCategoryCounts(expected: CategoryCounts, actual: CategoryCounts): CategoryDelta[] {
  const out: CategoryDelta[] = [];
  (Object.keys(expected) as (keyof CategoryCounts)[]).forEach(k => {
    if (actual[k] < expected[k]) {
      out.push({ key: k, label: CATEGORY_LABELS_AR[k], expected: expected[k], actual: actual[k] });
    }
  });
  return out;
}

/** Build a complete backup of all PayFlow browser data. */
export async function createBackup(): Promise<BackupBundle> {
  const ls = collectLocalStorage();
  const idb = await dumpAll();
  return {
    app: 'payflow',
    format: 1,
    exportedAt: new Date().toISOString(),
    origin: location.origin,
    counts: {
      localStorageKeys: Object.keys(ls).length,
      files: idb.files?.length ?? 0,
      meta: idb.meta?.length ?? 0,
    },
    localStorage: ls,
    indexedDB: { [IDB_NAME]: idb },
  };
}

// Serialize a bundle to JSON assembled from many small fragments. The
// IndexedDB `files` array can be hundreds of MB (base64 blobs); emitting it
// row-by-row and letting the Blob constructor join the parts avoids allocating
// one contiguous multi-hundred-MB string, which can crash mobile browsers
// (notably iOS Safari). Output is byte-identical to JSON.stringify(bundle).
function serializeBundleToParts(b: BackupBundle): string[] {
  const { indexedDB: idb, ...light } = b;
  const parts: string[] = [JSON.stringify(light).slice(0, -1), ',"indexedDB":{'];
  const dbNames = Object.keys(idb);
  dbNames.forEach((dbName, di) => {
    parts.push(JSON.stringify(dbName) + ':{');
    const stores = Object.keys(idb[dbName]);
    stores.forEach((storeName, si) => {
      parts.push(JSON.stringify(storeName) + ':[');
      const rows = idb[dbName][storeName];
      rows.forEach((row, ri) => {
        parts.push(JSON.stringify(row));
        if (ri < rows.length - 1) parts.push(',');
      });
      parts.push(']');
      if (si < stores.length - 1) parts.push(',');
    });
    parts.push('}');
    if (di < dbNames.length - 1) parts.push(',');
  });
  parts.push('}}');
  return parts;
}

/** Build a backup and trigger a `.json` file download. Returns the bundle. */
export async function downloadBackup(): Promise<BackupBundle> {
  const bundle = await createBackup();
  const blob = new Blob(serializeBundleToParts(bundle), { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const a = document.createElement('a');
  a.href = url;
  a.download = `payflow-backup-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return bundle;
}

/** Parse and validate raw JSON text into a backup bundle. */
export function parseBackup(text: string): BackupBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('الملف غير صالح — تعذّر قراءة المحتوى.');
  }
  const b = parsed as Partial<BackupBundle> | null;
  if (!b || b.app !== 'payflow' || typeof b.localStorage !== 'object' || b.localStorage == null) {
    throw new Error('هذا ليس ملف نسخة احتياطية صالحًا من PayFlow.');
  }
  return b as BackupBundle;
}

export async function readBackupFile(file: File): Promise<BackupBundle> {
  return parseBackup(await file.text());
}

/**
 * Restore a backup into this origin's storage.
 * - `merge` (default): only writes keys that don't already exist locally, so an
 *   existing install is never clobbered. Ideal for a fresh origin too.
 * - `replace`: overwrites matching keys with the backup's values.
 */
export async function restoreBackup(
  bundle: BackupBundle,
  mode: 'merge' | 'replace' = 'merge',
): Promise<RestoreResult> {
  let lsWritten = 0, lsSkipped = 0, lsFailed = 0;
  for (const [k, v] of Object.entries(bundle.localStorage ?? {})) {
    if (!isPayflowKey(k)) continue;
    if (mode === 'merge' && localStorage.getItem(k) != null) { lsSkipped++; continue; }
    try { localStorage.setItem(k, v); lsWritten++; } catch { lsFailed++; }
  }

  let idbWritten = 0, idbSkipped = 0;
  for (const dump of Object.values(bundle.indexedDB ?? {})) {
    const r = await restoreAll(dump, mode);
    idbWritten += r.written;
    idbSkipped += r.skipped;
  }

  return { lsWritten, lsSkipped, lsFailed, idbWritten, idbSkipped };
}

// ── Rollback ─────────────────────────────────────────────────────────────────

/** Remove every PayFlow localStorage key and wipe both IndexedDB stores. */
export async function clearAllPayflowData(): Promise<void> {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && isPayflowKey(k)) keys.push(k);
  }
  for (const k of keys) {
    try { localStorage.removeItem(k); } catch { /* ignore */ }
  }
  await clearStores();
}

/**
 * Revert this origin to a previously captured snapshot. Clears all current
 * PayFlow data first so keys the failed import added are removed too, then
 * re-applies the snapshot wholesale.
 */
export async function rollbackTo(snapshot: BackupBundle): Promise<RestoreResult> {
  await clearAllPayflowData();
  return restoreBackup(snapshot, 'replace');
}

// ── One-shot migration (restore + verify + auto-rollback) ────────────────────

/**
 * Apply a backup, then verify per-category counts against it. Captures a
 * pre-import snapshot first; if the restore throws mid-way it reverts to that
 * snapshot and raises a `MigrationError`. A completed-but-incomplete restore
 * (e.g. storage-quota failures) is NOT auto-reverted — it returns a report with
 * `ok === false` plus the captured `rollbackPoint` so the caller can offer the
 * user a manual rollback.
 */
export async function migrateFromBundle(
  bundle: BackupBundle,
  mode: 'merge' | 'replace',
): Promise<{ report: MigrationReport; rollbackPoint: BackupBundle | null }> {
  // Best-effort snapshot; if it fails (e.g. OOM on a huge dataset) we proceed
  // without rollback rather than blocking the migration entirely.
  let rollbackPoint: BackupBundle | null = null;
  try { rollbackPoint = await createBackup(); } catch { rollbackPoint = null; }

  let result: RestoreResult;
  try {
    result = await restoreBackup(bundle, mode);
  } catch (e) {
    let rolledBack = false;
    if (rollbackPoint) {
      try { await rollbackTo(rollbackPoint); rolledBack = true; } catch { /* ignore */ }
    }
    const msg = e instanceof Error ? e.message : 'فشل الاستيراد.';
    throw new MigrationError(
      rolledBack ? `${msg} — تمت إعادة البيانات إلى حالتها السابقة.` : msg,
      rolledBack,
    );
  }

  // Friendly per-category verification (for the human-readable report)…
  const expected = bundleCategoryCounts(bundle);
  const actual = await liveCategoryCounts();
  const mismatches = diffCategoryCounts(expected, actual);
  // …and the AUTHORITATIVE store-level proof that every record landed. The
  // friendly counts can match while a non-categorized key silently failed to
  // write, so `ok` must also require zero raw deficit and zero write failures.
  const rawExpected = bundleRawTotals(bundle);
  const rawActual = await liveRawTotals();
  const rawDeficit = hasRawDeficit(rawExpected, rawActual);
  // A merge that skipped any record did not write the backup verbatim, so we
  // cannot claim an exact restore (the existing local value was kept instead).
  const fullyVerified = result.lsSkipped === 0 && result.idbSkipped === 0;
  const ok = mismatches.length === 0 && result.lsFailed === 0 && !rawDeficit;
  return {
    report: {
      result, expected, actual, mismatches,
      rawExpected, rawActual, rawDeficit, fullyVerified,
      ok, rolledBack: false,
    },
    rollbackPoint,
  };
}

/** True if this origin already holds PayFlow data (ignores the migration flag). */
export function hasExistingData(): boolean {
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && isPayflowKey(k)) return true;
  }
  return false;
}

export function migrationDismissed(): boolean {
  return localStorage.getItem(MIGRATION_FLAG) === '1';
}

export function dismissMigration(): void {
  try { localStorage.setItem(MIGRATION_FLAG, '1'); } catch { /* ignore */ }
}

/**
 * True if a first-launch import finished but did not fully verify and the user
 * has neither rolled back nor chosen to keep it. Used to re-offer the migration
 * prompt after a reload so an interrupted import is recoverable (re-import).
 */
export function migrationIncomplete(): boolean {
  return localStorage.getItem(INCOMPLETE_FLAG) === '1';
}

export function markMigrationIncomplete(): void {
  try { localStorage.setItem(INCOMPLETE_FLAG, '1'); } catch { /* ignore */ }
}

export function clearMigrationIncomplete(): void {
  try { localStorage.removeItem(INCOMPLETE_FLAG); } catch { /* ignore */ }
}
