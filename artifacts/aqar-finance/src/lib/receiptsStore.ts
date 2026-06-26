// ── Shared transfer-receipts store ───────────────────────────────────────────
// Single source of truth for transfer-receipt METADATA, persisted in IndexedDB
// (lib/fileDb meta store). Blobs (dataURLs) live in the IndexedDB `files` store
// keyed by receipt id and are never embedded here.
//
// Why IndexedDB instead of localStorage: metadata used to live in localStorage
// under `aqar_transfer_receipts`. localStorage is ~5 MB per origin and shared
// with many other keys, so a few thousand receipt rows silently overflowed the
// quota and were dropped. IndexedDB removes that ceiling, letting the page hold
// many thousands of receipts.
//
// All writers (TransferReceipts, Documents auto-sync, SmartImport) go through
// this module so they share one store and stay consistent. Every persistence
// path is a *serialized read-modify-write* against the latest persisted store
// (see `enqueue`), so a writer holding a stale in-memory snapshot can never
// clobber rows another component just added.

import { getKV, putKV, putFileData, deleteFilesData } from './fileDb';
import { buildIndex, classify, addToIndex } from './receiptDedup';

export interface ReceiptRow {
  id: string;
  date: string;
  operationType: string;
  senderName: string;
  senderAccount: string;
  amount: number;
  recipientName: string;
  recipientAccount: string;
  costCenter: string;
  referenceNumber: string;
  phone: string;
  documentName: string;
  createdAt: string;
  documentUrl?: string; // runtime/legacy only — stripped before persisting
  sourceDriveId?: string;  // Google Drive fileId this row was imported from
  sourceDriveUrl?: string; // Drive webViewLink — open the original in Drive
  // ── Duplicate-prevention state (see receiptDedup.ts) ────────────────────
  // SHA-256 of the original picked bytes (pre-compression) and of the stored
  // image bytes. Used as the strongest dedup signal. Undefined on legacy rows.
  originalFileHash?: string;
  fileHash?: string;
  // 'valid' (or undefined) → counts in financial totals. 'review' → kept in the
  // main store + visible, but EXCLUDED from totals until the owner confirms.
  // Duplicates are never in the main store — they live in `duplicate_receipts`.
  dedupStatus?: 'valid' | 'review';
  // Arabic note: the review reason, or the admin reason when force-saved.
  dedupReviewReason?: string;
  // ── Background AI processing state ──────────────────────────────────────
  // Set by the bulk-upload flow + receiptSortEngine. LEGACY rows (uploaded
  // before this feature, or entered manually) have `aiStatus` UNDEFINED and are
  // NEVER auto-processed by the engine — only rows explicitly queued with
  // `aiStatus:'pending'` are picked up. 'done' is set even when the AI extracts
  // nothing, so an empty/unreadable receipt is never re-processed forever.
  aiStatus?: 'pending' | 'processing' | 'done' | 'error';
  aiAttemptedAt?: string; // ISO timestamp of the last AI attempt
  aiError?: string;       // short Arabic reason when aiStatus === 'error'
}

const META_KEY = 'transfer_receipts';
const DUP_META_KEY = 'duplicate_receipts';
const LEGACY_LS_KEY = 'aqar_transfer_receipts';
export const RECEIPTS_CHANGED_EVENT = 'aqar:transfers-changed';
export const DUPLICATES_CHANGED_EVENT = 'aqar:duplicates-changed';
const BLOB_UPDATED_EVENT = 'aqar:receipt-blob-updated';

// A quarantined duplicate: the full receipt row plus WHY it was flagged and a
// pointer to the original it duplicates. Its image blob stays in the `files`
// store under the SAME id, so the duplicate log can still show it.
export interface DuplicateReceiptRow extends ReceiptRow {
  dedupReason: string;            // Arabic reason it was flagged
  dedupMatchType?: string;        // file | drive | reference | account | party
  matchedReceiptId?: string;      // the original (valid) receipt it duplicates
  matchedSummary?: string;        // short Arabic description of the original
  matchedUploadedAt?: string;     // when the original was uploaded
  quarantinedAt: string;          // ISO timestamp it was quarantined
  uploadedBy?: string;            // upload surface/source label (audit)
}

// Result of a guarded add: the merged MAIN store plus per-bucket counts so the
// caller can show an upload triage summary (new / duplicate / needs-review).
export interface AddReceiptsResult {
  rows: ReceiptRow[];     // full merged main store (valid + review)
  added: number;          // new rows written as valid
  review: number;         // new rows written but flagged 'review'
  duplicates: number;     // rows quarantined (never entered the main store)
  duplicateRows: DuplicateReceiptRow[]; // the quarantined rows (for messaging)
}

// Options for force-saving past the duplicate guard (admin override).
export interface AddReceiptsOpts {
  allowDuplicate?: boolean;   // bypass quarantine — write everything to the main store
  duplicateReason?: string;   // admin reason recorded on force-saved rows
  uploadedBy?: string;        // upload surface/source label, recorded on quarantine
}

// Serialize every read-modify-write so concurrent callers (e.g. Documents
// auto-sync firing while the user is on the receipts page) can't clobber each
// other's writes against the single-key array.
let writeChain: Promise<unknown> = Promise.resolve();
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn, fn);
  writeChain = run.catch(() => {});
  return run as Promise<T>;
}

function stripBlob(r: ReceiptRow): ReceiptRow {
  if (r.documentUrl == null) return r;
  const { documentUrl: _omit, ...rest } = r;
  void _omit;
  return rest as ReceiptRow;
}

function notifyBlobs(ids: string[]) {
  if (!ids.length) return;
  // No detail.id → every mounted ReceiptThumb refreshes from the files store.
  try { window.dispatchEvent(new CustomEvent(BLOB_UPDATED_EVENT)); } catch { /* SSR guard */ }
}

// Move any inline `data:` blobs into the IndexedDB files store. Returns rows
// with `documentUrl` stripped for every blob confirmed written; a row whose
// blob write FAILS keeps its inline `documentUrl` so the image bytes are never
// lost (IndexedDB has no ~5 MB ceiling, so retaining a few inline blobs here is
// safe). `allOffloaded` is false when any write failed — callers use it to
// decide whether it's safe to drop the legacy localStorage backup.
async function offloadInlineBlobs(
  rows: ReceiptRow[],
): Promise<{ rows: ReceiptRow[]; allOffloaded: boolean; healedIds: string[] }> {
  let allOffloaded = true;
  const healedIds: string[] = [];
  const out: ReceiptRow[] = [];
  for (const r of rows) {
    if (typeof r.documentUrl === 'string' && r.documentUrl.startsWith('data:')) {
      try {
        await putFileData(r.id, r.documentUrl);
        out.push(stripBlob(r));
        healedIds.push(r.id);
      } catch {
        allOffloaded = false;
        out.push(r); // keep inline blob; data survives in the IDB metadata
      }
    } else {
      out.push(stripBlob(r));
    }
  }
  return { rows: out, allOffloaded, healedIds };
}

// The single write primitive: offload any inline blobs (keeping them inline on
// failure so bytes are never lost), persist the cleaned metadata, drop the
// legacy localStorage backup only once EVERY blob is confirmed in the files
// store, and notify any mounted thumbnails whose blob was just healed. All
// public writers funnel through here so blob-safety is enforced in one place.
async function persistRows(rows: ReceiptRow[]): Promise<ReceiptRow[]> {
  const { rows: clean, allOffloaded, healedIds } = await offloadInlineBlobs(rows);
  await putKV(META_KEY, clean);
  if (allOffloaded) {
    try { localStorage.removeItem(LEGACY_LS_KEY); } catch { /* ignore */ }
  }
  notifyBlobs(healedIds);
  return clean;
}

let migrated = false;

// One-time migration from the legacy localStorage array. Moves any inline
// dataURL blobs into IndexedDB, writes metadata to IDB, and only removes the
// localStorage backup once the IDB write is confirmed AND every inline blob
// landed in the files store. If a blob write fails the legacy copy is kept and
// the inline blob is retained in the IDB metadata, so nothing is ever lost and
// `readLatest` self-heals on a later load.
async function migrateFromLocalStorage(): Promise<ReceiptRow[] | null> {
  let legacy: ReceiptRow[];
  try {
    const raw = localStorage.getItem(LEGACY_LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    legacy = parsed as ReceiptRow[];
  } catch {
    return null;
  }
  return persistRows(legacy);
}

// Read the latest persisted store, running the one-time localStorage migration
// and draining any inline blobs left by a prior partial migration. MUST be
// called from inside `enqueue` so it stays serialized with writes.
async function readLatest(): Promise<ReceiptRow[]> {
  const fromIdb = await getKV<ReceiptRow[]>(META_KEY);
  if (fromIdb && Array.isArray(fromIdb)) {
    migrated = true;
    // Self-heal: a prior write may have left inline blobs (offload had failed).
    // Retry the offload; persistRows keeps any still-failing blob inline.
    if (fromIdb.some(r => r.documentUrl != null)) return persistRows(fromIdb);
    return fromIdb;
  }
  if (!migrated) {
    migrated = true;
    const m = await migrateFromLocalStorage();
    if (m) return m;
  }
  return [];
}

export async function getReceipts(): Promise<ReceiptRow[]> {
  return enqueue(readLatest);
}

// Serialized read-modify-write: applies `updater` to the LATEST persisted store
// (not a stale in-memory snapshot), so concurrent additions from other writers
// are preserved. Returns the merged, persisted array. Deliberately does NOT
// dispatch the changed event — the caller updates its own state from the return
// value, which avoids a self-reload storm during bulk operations.
export async function updateReceipts(
  updater: (prev: ReceiptRow[]) => ReceiptRow[],
): Promise<ReceiptRow[]> {
  return enqueue(async () => {
    const current = await readLatest();
    // persistRows offloads inline blobs and keeps any that fail to write inline,
    // so an updater that carries a not-yet-offloaded blob can never drop bytes.
    return persistRows(updater(current));
  });
}

// ── Quarantine store helpers (run INSIDE the shared write lock) ──────────────
async function readDuplicatesRaw(): Promise<DuplicateReceiptRow[]> {
  const v = await getKV<DuplicateReceiptRow[]>(DUP_META_KEY);
  return v && Array.isArray(v) ? v : [];
}
// Drop the runtime-only inline blob before persisting metadata (the image lives
// in the files store under the row id).
function stripDup(r: DuplicateReceiptRow): DuplicateReceiptRow {
  if (r.documentUrl == null) return r;
  const { documentUrl: _omit, ...rest } = r;
  void _omit;
  return rest as DuplicateReceiptRow;
}

// Atomically classify + merge new rows. Detected duplicates are QUARANTINED into
// the `duplicate_receipts` store (never the main store, so totals auto-exclude
// them); ambiguous rows are written to the main store flagged 'review' (visible
// but excluded from totals); the rest are written as valid. With
// `opts.allowDuplicate` (admin force-save) every row is written to the main store
// as valid with the admin reason recorded. Returns per-bucket counts so the
// caller can show an upload-triage summary. Skipping ids already present is
// preserved so a re-flush of the same batch is a no-op.
export async function addReceipts(
  newRows: ReceiptRow[],
  opts: AddReceiptsOpts = {},
): Promise<AddReceiptsResult> {
  if (!newRows.length) return { rows: [], added: 0, review: 0, duplicates: 0, duplicateRows: [] };
  const result = await enqueue(async () => {
    const current = await readLatest();
    const existingIds = new Set(current.map(r => r.id));
    const toAdd = newRows.filter(r => !existingIds.has(r.id));
    if (toAdd.length === 0) {
      return { rows: current, added: 0, review: 0, duplicates: 0, duplicateRows: [] as DuplicateReceiptRow[] };
    }

    // ── Admin force-save: bypass the guard, everything becomes valid ────────
    if (opts.allowDuplicate) {
      const forced = toAdd.map(r => ({
        ...r,
        dedupStatus: 'valid' as const,
        dedupReviewReason: opts.duplicateReason || r.dedupReviewReason,
      }));
      const rows = await persistRows([...forced, ...current]);
      return { rows, added: forced.length, review: 0, duplicates: 0, duplicateRows: [] as DuplicateReceiptRow[] };
    }

    // ── Guarded path: classify each candidate against the live store ────────
    const idx = buildIndex(current);
    const toPersist: ReceiptRow[] = [];
    const quarantined: DuplicateReceiptRow[] = [];
    let added = 0, review = 0;
    const now = new Date().toISOString();
    for (const r of toAdd) {
      const res = classify(r as ReceiptRow, idx);
      if (res.status === 'duplicate') {
        quarantined.push(stripDup({
          ...r,
          dedupReason: res.reason,
          dedupMatchType: res.matchType,
          matchedReceiptId: res.matchedReceiptId,
          matchedSummary: res.matchedSummary,
          matchedUploadedAt: res.matchedUploadedAt,
          quarantinedAt: now,
          uploadedBy: opts.uploadedBy,
        }));
        continue; // never enters the main store
      }
      if (res.status === 'review') {
        toPersist.push({ ...r, dedupStatus: 'review', dedupReviewReason: res.reason });
        review += 1;
      } else {
        toPersist.push({ ...r, dedupStatus: 'valid' });
        added += 1;
      }
      // Fold accepted rows into the index so a later identical row in the SAME
      // batch is caught (e.g. the same file picked twice).
      addToIndex(idx, r as ReceiptRow);
    }

    let rows = current;
    if (toPersist.length) rows = await persistRows([...toPersist, ...current]);
    if (quarantined.length) {
      const existingDup = await readDuplicatesRaw();
      const dupIds = new Set(existingDup.map(d => d.id));
      const freshDup = quarantined.filter(d => !dupIds.has(d.id));
      if (freshDup.length) await putKV(DUP_META_KEY, [...freshDup, ...existingDup]);
    }
    return { rows, added, review, duplicates: quarantined.length, duplicateRows: quarantined };
  });
  try { window.dispatchEvent(new CustomEvent(RECEIPTS_CHANGED_EVENT)); } catch { /* SSR guard */ }
  if (result.duplicates > 0) {
    try { window.dispatchEvent(new CustomEvent(DUPLICATES_CHANGED_EVENT)); } catch { /* SSR guard */ }
  }
  return result;
}

// Read the quarantined-duplicates log (newest first by quarantine time).
export async function getDuplicateReceipts(): Promise<DuplicateReceiptRow[]> {
  return enqueue(readDuplicatesRaw);
}

// Append a row directly to the quarantine store (used by surfaces that classify
// outside addReceipts, e.g. statement-file hash dedup). Skips ids already logged.
export async function addDuplicateReceipt(row: DuplicateReceiptRow): Promise<void> {
  await enqueue(async () => {
    const existing = await readDuplicatesRaw();
    if (existing.some(d => d.id === row.id)) return;
    await putKV(DUP_META_KEY, [stripDup(row), ...existing]);
  });
  try { window.dispatchEvent(new CustomEvent(DUPLICATES_CHANGED_EVENT)); } catch { /* SSR guard */ }
}

// Admin action: move a quarantined duplicate BACK into the main store as a valid
// receipt (the owner asserts it's a real, separate transfer). The image blob is
// already under this id, so nothing else moves. Optional reason is recorded.
export async function restoreDuplicateAsValid(id: string, reason?: string): Promise<ReceiptRow[]> {
  const rows = await enqueue(async () => {
    const dups = await readDuplicatesRaw();
    const dup = dups.find(d => d.id === id);
    if (!dup) return readLatest();
    await putKV(DUP_META_KEY, dups.filter(d => d.id !== id));
    const current = await readLatest();
    if (current.some(r => r.id === id)) return current; // already in main store
    const {
      dedupReason: _r, dedupMatchType: _m, matchedReceiptId: _mi, matchedSummary: _ms,
      matchedUploadedAt: _mu, quarantinedAt: _q, uploadedBy: _u, ...base
    } = dup;
    void _r; void _m; void _mi; void _ms; void _mu; void _q; void _u;
    const restored: ReceiptRow = { ...base, dedupStatus: 'valid', dedupReviewReason: reason };
    return persistRows([restored, ...current]);
  });
  try { window.dispatchEvent(new CustomEvent(RECEIPTS_CHANGED_EVENT)); } catch { /* SSR guard */ }
  try { window.dispatchEvent(new CustomEvent(DUPLICATES_CHANGED_EVENT)); } catch { /* SSR guard */ }
  return rows;
}

// Permanently delete a quarantined duplicate and its image blob.
export async function deleteDuplicateReceipt(id: string): Promise<DuplicateReceiptRow[]> {
  const remaining = await enqueue(async () => {
    const dups = await readDuplicatesRaw();
    const next = dups.filter(d => d.id !== id);
    if (next.length !== dups.length) await putKV(DUP_META_KEY, next);
    return next;
  });
  try { await deleteFilesData([id]); } catch { /* blob already gone */ }
  try { window.dispatchEvent(new CustomEvent(DUPLICATES_CHANGED_EVENT)); } catch { /* SSR guard */ }
  return remaining;
}

// Mark an in-store 'review' row as confirmed-valid (counts in totals again) or
// flip it to 'review'. Used by the review-triage UI.
export async function setReceiptDedupStatus(id: string, status: 'valid' | 'review'): Promise<ReceiptRow[]> {
  const rows = await updateReceipts(prev =>
    prev.map(r => (r.id === id ? { ...r, dedupStatus: status } : r)),
  );
  try { window.dispatchEvent(new CustomEvent(RECEIPTS_CHANGED_EVENT)); } catch { /* SSR guard */ }
  return rows;
}

// Move an in-store row (e.g. a 'review' row the owner confirmed is a duplicate)
// into the quarantine store, removing it from the main store.
export async function quarantineReceipt(id: string, reason: string, uploadedBy?: string): Promise<ReceiptRow[]> {
  const rows = await enqueue(async () => {
    const current = await readLatest();
    const row = current.find(r => r.id === id);
    if (!row) return current;
    const next = current.filter(r => r.id !== id);
    await persistRows(next);
    const dups = await readDuplicatesRaw();
    if (!dups.some(d => d.id === id)) {
      await putKV(DUP_META_KEY, [stripDup({
        ...row,
        dedupReason: reason,
        quarantinedAt: new Date().toISOString(),
        uploadedBy,
      }), ...dups]);
    }
    return next;
  });
  try { window.dispatchEvent(new CustomEvent(RECEIPTS_CHANGED_EVENT)); } catch { /* SSR guard */ }
  try { window.dispatchEvent(new CustomEvent(DUPLICATES_CHANGED_EVENT)); } catch { /* SSR guard */ }
  return rows;
}

// Re-run the duplicate classifier on specific rows AFTER their OCR metadata was
// filled. Skeletal bulk rows enter the store BEFORE the AI runs, so at insert
// only the file-hash/drive-id signals applied — a logical duplicate (same ref /
// account / both party names) can only be detected once the fields exist. Rows
// that now resolve to a duplicate are MOVED to the quarantine store (and drop out
// of every total); ambiguous rows are flagged 'review'; the rest become 'valid'.
// Rows NOT in `ids` are the established baseline; rechecked rows are folded in
// oldest-first so the earliest upload always wins (first-writer-wins).
export async function reclassifyReceipts(ids: string[]): Promise<{ duplicates: number; review: number }> {
  if (!ids.length) return { duplicates: 0, review: 0 };
  const out = await enqueue(async () => {
    const current = await readLatest();
    const idSet = new Set(ids);
    const established = current.filter(r => !idSet.has(r.id));
    const idx = buildIndex(established);
    // Decide oldest-first for deterministic first-writer-wins within the batch.
    const targets = current
      .filter(r => idSet.has(r.id))
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
    type Decision = { action: 'valid' | 'review' | 'duplicate'; reason: string; res: ReturnType<typeof classify> };
    const decisions = new Map<string, Decision>();
    const now = new Date().toISOString();
    for (const r of targets) {
      const res = classify(r, idx);
      // classify() returns 'new' for a clean receipt; in the store a clean row is 'valid'.
      const action: Decision['action'] = res.status === 'new' ? 'valid' : res.status;
      decisions.set(r.id, { action, reason: res.reason, res });
      if (res.status !== 'duplicate') addToIndex(idx, r); // valid/review become baseline for later rows
    }
    // Apply decisions while PRESERVING the original (newest-first) order.
    const kept: ReceiptRow[] = [];
    const quarantine: DuplicateReceiptRow[] = [];
    let review = 0;
    for (const r of current) {
      const d = decisions.get(r.id);
      if (!d) { kept.push(r); continue; }
      if (d.action === 'duplicate') {
        quarantine.push(stripDup({
          ...r,
          dedupReason: d.reason,
          dedupMatchType: d.res.matchType,
          matchedReceiptId: d.res.matchedReceiptId,
          matchedSummary: d.res.matchedSummary,
          matchedUploadedAt: d.res.matchedUploadedAt,
          quarantinedAt: now,
        }));
      } else if (d.action === 'review') {
        kept.push({ ...r, dedupStatus: 'review', dedupReviewReason: d.reason });
        review += 1;
      } else {
        kept.push({ ...r, dedupStatus: 'valid' });
      }
    }
    let persisted = current;
    if (quarantine.length || review > 0 || decisions.size) persisted = await persistRows(kept);
    if (quarantine.length) {
      const existingDup = await readDuplicatesRaw();
      const dupIds = new Set(existingDup.map(d => d.id));
      const fresh = quarantine.filter(d => !dupIds.has(d.id));
      if (fresh.length) await putKV(DUP_META_KEY, [...fresh, ...existingDup]);
    }
    void persisted;
    return { duplicates: quarantine.length, review };
  });
  try { window.dispatchEvent(new CustomEvent(RECEIPTS_CHANGED_EVENT)); } catch { /* SSR guard */ }
  if (out.duplicates > 0) { try { window.dispatchEvent(new CustomEvent(DUPLICATES_CHANGED_EVENT)); } catch { /* SSR guard */ } }
  return out;
}

// Wipe EVERY receipt row + its stored attachment blobs. The data is DEVICE-LOCAL
// (IndexedDB) with no server copy, so this is the only way to reset and the owner
// must trigger it from his own device ("حذف الكل" / صفّر). Metadata is cleared
// first (inside the write lock) so a row can never point at a deleted blob; the
// blob sweep is best-effort afterwards (an orphaned blob is harmless). Does NOT
// touch the Drive imported map (`payflow_drive_imported_receipts`) on purpose —
// keeping it means cleared Drive-sourced receipts stay gone instead of being
// re-imported on the next sync.
export async function clearAllReceipts(): Promise<{ cleared: number; blobFailures: number }> {
  const ids = await enqueue(async () => {
    const current = await readLatest();
    const idList = current.map(r => r.id);
    await putKV(META_KEY, []);
    try { localStorage.removeItem(LEGACY_LS_KEY); } catch { /* ignore */ }
    return idList;
  });
  // Bulk blob cleanup in bounded chunks — ONE IndexedDB transaction per chunk
  // instead of thousands of concurrent single-id transactions (which hang/fail
  // on iOS Safari for large batches). Count failures so the caller can report
  // honestly rather than claim a full wipe while attachment blobs linger.
  let blobFailures = 0;
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    try { await deleteFilesData(chunk); } catch { blobFailures += chunk.length; }
  }
  try { window.dispatchEvent(new CustomEvent(RECEIPTS_CHANGED_EVENT)); } catch { /* SSR guard */ }
  return { cleared: ids.length, blobFailures };
}
