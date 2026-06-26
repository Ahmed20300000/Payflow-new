// ── Property Development (تطوير العقار) — data model & persistence ────────────
// Tracks development photos through 4 stages (before / during / after / changes),
// sectioned by trade (during/after) or external/internal (changes). Photos start
// life in the "مجلد فرز الصور" inbox (status='inbox'), get an AI stage+section
// suggestion, and once the user confirms they're filed (status='filed') and
// optionally linked to a tracked element. Originals are always preserved.
//
// State lives in IndexedDB (`aqar_file_store` → meta store) under one key — the
// metadata array can grow large with many photos, past localStorage's ~5MB
// quota. Blobs (original + compressed display) live in the IDB `files` store.
// An in-memory cache makes reads synchronous after the first async load; every
// mutation persists then dispatches `aqar:property-dev-changed` so pages refetch.

import { getKV, putKV, deleteFilesData, getFileData } from './fileDb';

// ── Domain types ─────────────────────────────────────────────────────────────

export type DevStage = 'before' | 'during' | 'after' | 'changes';
export type Trade =
  | 'plumbing' | 'electrical' | 'ac' | 'ceilings' | 'windows' | 'doors'
  | 'facade' | 'roof' | 'yards' | 'stairs' | 'apartments' | 'bathrooms'
  | 'kitchens' | 'corridors' | 'rooms' | 'smartHome'
  | 'insulation' | 'fenceSidewalk' | 'villaRoof';
export type ChangeKind = 'external' | 'internal';
/** A section is a trade (during/after), a change kind (changes), or unsectioned.
 *  User-added custom folders use arbitrary string keys, so we keep `string` open. */
export type SectionKey = Trade | ChangeKind | 'general' | (string & {});

export interface DevExif {
  takenAt?: string;   // ISO timestamp the photo was captured
  gpsLat?: number;
  gpsLng?: number;
  device?: string;    // camera make + model
}

export interface DevAiSuggestion {
  stage?: DevStage;
  section?: SectionKey;
  confidence: number; // 0..1
  reasonAr?: string;
}

export interface DevPhoto {
  id: string;
  originalBlobId: string; // IDB `files` key — unmodified upload (preserved)
  displayBlobId: string;  // IDB `files` key — compressed JPEG for display
  filename: string;
  mime: string;
  uploadedAt: string;     // ISO
  exif: DevExif;
  status: 'inbox' | 'filed';
  stage?: DevStage;       // set when filed
  section?: SectionKey;   // set when filed
  elementId?: string;     // optional link to a tracked element
  ai?: DevAiSuggestion;
  note?: string;
  sourceDriveId?: string;  // Google Drive fileId this photo was imported from
  sourceDriveUrl?: string; // Drive webViewLink — open the original in Drive
}

export interface DevElement {
  id: string;
  titleAr: string;
  section: SectionKey;
  notes?: string;
  createdAt: string;
}

/** A user-created folder (trade) shown alongside the built-in trades in during/after. */
export interface CustomFolder {
  key: string;      // unique key used as a photo's `section`
  ar: string;       // Arabic label
  createdAt: string;
}

export type AuditAction =
  | 'upload' | 'ai_suggest' | 'confirm' | 'edit' | 'delete' | 'create_element';

export interface AuditEntry {
  id: string;
  at: string;        // ISO
  action: AuditAction;
  photoId?: string;
  elementId?: string;
  detailAr: string;  // human-readable Arabic description
}

export interface PropertyDevState {
  photos: DevPhoto[];
  elements: DevElement[];
  audit: AuditEntry[];
  customFolders?: CustomFolder[]; // user-added trade folders (during/after)
  hiddenTrades?: string[];        // built-in trade keys the user removed
}

// ── Display constants (labels for UI; icons mapped in the page layer) ─────────

export const STAGE_DEFS: { key: DevStage; ar: string; en: string }[] = [
  { key: 'before',  ar: 'قبل التطوير',     en: 'Before' },
  { key: 'during',  ar: 'أثناء التطوير',   en: 'During' },
  { key: 'after',   ar: 'بعد التطوير',     en: 'After' },
  { key: 'changes', ar: 'تغييرات التطوير', en: 'Changes' },
];

export const TRADE_DEFS: { key: Trade; ar: string; en: string }[] = [
  { key: 'plumbing',   ar: 'السباكة',        en: 'Plumbing' },
  { key: 'electrical', ar: 'الكهرباء',       en: 'Electrical' },
  { key: 'ac',         ar: 'التكييف',        en: 'AC' },
  { key: 'ceilings',   ar: 'الأسقف',         en: 'Ceilings' },
  { key: 'windows',    ar: 'النوافذ',        en: 'Windows' },
  { key: 'doors',      ar: 'الأبواب',        en: 'Doors' },
  { key: 'facade',     ar: 'الواجهة',        en: 'Facade' },
  { key: 'roof',       ar: 'السطح',          en: 'Roof' },
  { key: 'yards',      ar: 'الأحواش',        en: 'Yards' },
  { key: 'stairs',     ar: 'السلالم',        en: 'Stairs' },
  { key: 'apartments', ar: 'الشقق',          en: 'Apartments' },
  { key: 'bathrooms',  ar: 'دورات المياه',   en: 'Bathrooms' },
  { key: 'kitchens',   ar: 'المطابخ',        en: 'Kitchens' },
  { key: 'corridors',  ar: 'الممرات',        en: 'Corridors' },
  { key: 'rooms',      ar: 'الغرف',          en: 'Rooms' },
  { key: 'smartHome',  ar: 'المنزل الذكي',   en: 'Smart Home' },
  { key: 'insulation',    ar: 'أعمال العزل',            en: 'Insulation' },
  { key: 'fenceSidewalk', ar: 'السور والرصيف الخارجي',  en: 'Fence & Sidewalk' },
  { key: 'villaRoof',     ar: 'الفيلا الروف',           en: 'Villa Roof' },
];

export const CHANGE_DEFS: { key: ChangeKind; ar: string; en: string }[] = [
  { key: 'external', ar: 'أعمال خارجية', en: 'External works' },
  { key: 'internal', ar: 'أعمال داخلية', en: 'Internal works' },
];

const SECTION_LABELS: Record<string, string> = {
  general: 'غير مصنّف',
  ...Object.fromEntries(TRADE_DEFS.map((t) => [t.key, t.ar])),
  ...Object.fromEntries(CHANGE_DEFS.map((c) => [c.key, c.ar])),
};

export function stageLabel(s?: DevStage): string {
  return STAGE_DEFS.find((d) => d.key === s)?.ar ?? '';
}
export function sectionLabel(s?: SectionKey): string {
  return s ? (SECTION_LABELS[s] ?? s) : '';
}
/** Sections valid for a given stage (used by the confirm UI + section grids). */
export function sectionsForStage(stage: DevStage): SectionKey[] {
  if (stage === 'changes') return CHANGE_DEFS.map((c) => c.key);
  if (stage === 'during' || stage === 'after') return TRADE_DEFS.map((t) => t.key);
  return ['general']; // before is a flat gallery
}

/** Built-in trades (minus user-hidden) + user-added custom folders, for during/after. */
export function tradeFolders(st: PropertyDevState): { key: SectionKey; ar: string; custom: boolean }[] {
  const hidden = new Set(st.hiddenTrades ?? []);
  const builtin = TRADE_DEFS.filter((t) => !hidden.has(t.key)).map((t) => ({ key: t.key as SectionKey, ar: t.ar, custom: false }));
  const custom = (st.customFolders ?? []).map((c) => ({ key: c.key as SectionKey, ar: c.ar, custom: true }));
  return [...builtin, ...custom];
}

/**
 * State-aware section (folder) list for a stage. All stages now share ONE set of
 * folders — the built-in trades (minus hidden) + user-added custom folders — so
 * before / during / after / changes all render the same distribution. Any *legacy*
 * section that still holds filed photos for this stage (e.g. pre-unification
 * 'general' on before, or 'external'/'internal' on changes) is appended so those
 * photos stay reachable and are never orphaned.
 */
export function sectionsForStageWith(st: PropertyDevState, stage: DevStage): { key: SectionKey; ar: string }[] {
  const base = tradeFolders(st).map((f) => ({ key: f.key, ar: f.ar }));
  const present = new Set<SectionKey>(base.map((b) => b.key));
  const extras: { key: SectionKey; ar: string }[] = [];
  for (const p of st.photos) {
    if (p.status === 'filed' && p.stage === stage && p.section && !present.has(p.section)) {
      present.add(p.section);
      extras.push({ key: p.section, ar: sectionLabelWith(st, p.section) });
    }
  }
  return [...base, ...extras];
}

/** Section label that also resolves user-added custom folders. */
export function sectionLabelWith(st: PropertyDevState, s?: SectionKey): string {
  if (!s) return '';
  const custom = (st.customFolders ?? []).find((c) => c.key === s);
  if (custom) return custom.ar;
  return SECTION_LABELS[s as string] ?? String(s);
}

// ── IDB blob key helpers ─────────────────────────────────────────────────────

export const origBlobKey = (id: string) => `pdev:orig:${id}`;
export const dispBlobKey = (id: string) => `pdev:disp:${id}`;

// ── ID generation ────────────────────────────────────────────────────────────

export function uid(prefix = 'pd_'): string {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// ── Persistence (IndexedDB meta store + in-memory cache + change event) ───────

const STATE_KEY = 'aqar_property_dev_state_v1';
const VERSION_KEY = 'aqar_property_dev_version';
const VERSION = 'v1-2026';
export const DEV_CHANGED_EVENT = 'aqar:property-dev-changed';

let cache: PropertyDevState | null = null;
let loadPromise: Promise<PropertyDevState> | null = null;

function emptyState(): PropertyDevState {
  return { photos: [], elements: [], audit: [], customFolders: [], hiddenTrades: [] };
}

/** Hydrate the in-memory cache from IndexedDB (idempotent). */
export async function loadDevState(): Promise<PropertyDevState> {
  if (cache) return cache;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    let st: PropertyDevState | null = null;
    try {
      st = await getKV<PropertyDevState>(STATE_KEY);
    } catch {
      st = null;
    }
    if (!st || typeof st !== 'object') st = emptyState();
    if (!Array.isArray(st.photos)) st.photos = [];
    if (!Array.isArray(st.elements)) st.elements = [];
    if (!Array.isArray(st.audit)) st.audit = [];
    if (!Array.isArray(st.customFolders)) st.customFolders = [];
    if (!Array.isArray(st.hiddenTrades)) st.hiddenTrades = [];
    try {
      if (localStorage.getItem(VERSION_KEY) !== VERSION) {
        localStorage.setItem(VERSION_KEY, VERSION);
      }
    } catch {
      /* ignore storage errors */
    }
    cache = st;
    return st;
  })();
  return loadPromise;
}

/** Synchronous read of the last-loaded state. Call loadDevState() first. */
export function getDevStateSync(): PropertyDevState {
  return cache ?? emptyState();
}

// All mutations run through a serialized queue so two concurrent callers can't
// read the same base state and clobber each other (last-writer-wins data loss).
// Each queued task re-reads the latest cache, applies its change, then commits.
let mutationChain: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  // Run the task whether the previous one resolved or rejected.
  const run = mutationChain.then(task, task);
  // Keep the chain alive (and unrejected) regardless of this task's outcome.
  mutationChain = run.then(() => undefined, () => undefined);
  return run;
}

// Write durable storage FIRST, then advance the in-memory cache, then notify.
// If putKV throws (e.g. IDB quota), the cache stays at the last good state
// instead of drifting ahead of what's actually persisted on disk.
async function commit(next: PropertyDevState): Promise<void> {
  await putKV(STATE_KEY, next);
  cache = next;
  window.dispatchEvent(new CustomEvent(DEV_CHANGED_EVENT));
}

function audit(
  action: AuditAction,
  opts: { photoId?: string; elementId?: string; detailAr: string },
): AuditEntry {
  return {
    id: uid('aud_'),
    at: new Date().toISOString(),
    action,
    photoId: opts.photoId,
    elementId: opts.elementId,
    detailAr: opts.detailAr,
  };
}

const AUDIT_CAP = 500; // keep the audit list bounded

// ── Mutations ────────────────────────────────────────────────────────────────

export async function addInboxPhoto(p: DevPhoto): Promise<void> {
  return enqueue(async () => {
    const st = await loadDevState();
    await commit({
      ...st,
      photos: [p, ...st.photos],
      audit: [
        audit('upload', { photoId: p.id, detailAr: `رفع صورة «${p.filename}» إلى مجلد الفرز` }),
        ...st.audit,
      ].slice(0, AUDIT_CAP),
    });
  });
}

// Bulk add many inbox photos in ONE commit. The per-photo addInboxPhoto rewrites
// the whole state array each call (O(n²) for large batches), which freezes the
// tab when importing hundreds of Drive photos at once. The Drive importer buffers
// photos and flushes a chunk through this helper so each chunk is a single
// putKV write. Blobs must already be persisted before calling this.
export async function addInboxPhotos(ps: DevPhoto[]): Promise<void> {
  if (!ps.length) return;
  return enqueue(async () => {
    const st = await loadDevState();
    const auditEntries = ps.map((p) =>
      audit('upload', { photoId: p.id, detailAr: `رفع صورة «${p.filename}» إلى مجلد الفرز` }),
    );
    await commit({
      ...st,
      photos: [...ps, ...st.photos],
      audit: [...auditEntries, ...st.audit].slice(0, AUDIT_CAP),
    });
  });
}

// Add a photo that is ALREADY classified — i.e. uploaded directly INTO a folder
// (a stage + section, optionally an element) from within that folder's view,
// skipping the sorting inbox and the AI suggestion entirely. The photo object
// must already carry status 'filed' + stage + section. Blobs must be persisted
// before calling. Used by the "إضافة صور" button inside a section/element.
export async function addFiledPhoto(p: DevPhoto): Promise<void> {
  // A "filed" photo MUST carry a stage + section, or it would be invisible in
  // every folder view (an orphan). Reject the mistake loudly instead of silently
  // storing an unreachable record.
  if (p.status !== 'filed' || !p.stage || !p.section) {
    throw new Error('addFiledPhoto requires a photo with status "filed", a stage and a section');
  }
  return enqueue(async () => {
    const st = await loadDevState();
    const el = p.elementId ? st.elements.find((e) => e.id === p.elementId) : undefined;
    const elNote = el ? ` ضمن «${el.titleAr}»` : '';
    await commit({
      ...st,
      photos: [p, ...st.photos],
      audit: [
        audit('confirm', {
          photoId: p.id,
          elementId: p.elementId,
          detailAr: `إضافة صورة «${p.filename}» إلى ${stageLabel(p.stage)} · ${sectionLabelWith(st, p.section)}${elNote}`,
        }),
        ...st.audit,
      ].slice(0, AUDIT_CAP),
    });
  });
}

export async function setPhotoAi(photoId: string, ai: DevAiSuggestion): Promise<void> {
  return enqueue(async () => {
    const st = await loadDevState();
    const photos = st.photos.map((p) => (p.id === photoId ? { ...p, ai } : p));
    const conf = Math.round((ai.confidence || 0) * 100);
    await commit({
      ...st,
      photos,
      audit: [
        audit('ai_suggest', {
          photoId,
          detailAr: `اقتراح الذكاء الاصطناعي: ${stageLabel(ai.stage)} · ${sectionLabel(ai.section)} (ثقة ${conf}%)`,
        }),
        ...st.audit,
      ].slice(0, AUDIT_CAP),
    });
  });
}

export async function confirmPhoto(
  photoId: string,
  target: { stage: DevStage; section: SectionKey; elementId?: string },
): Promise<void> {
  return enqueue(async () => {
    const st = await loadDevState();
    const photos = st.photos.map((p) =>
      p.id === photoId
        ? { ...p, status: 'filed' as const, stage: target.stage, section: target.section, elementId: target.elementId }
        : p,
    );
    const el = target.elementId ? st.elements.find((e) => e.id === target.elementId) : undefined;
    const elNote = el ? ` ضمن «${el.titleAr}»` : '';
    await commit({
      ...st,
      photos,
      audit: [
        audit('confirm', {
          photoId,
          elementId: target.elementId,
          detailAr: `تصنيف الصورة: ${stageLabel(target.stage)} · ${sectionLabel(target.section)}${elNote}`,
        }),
        ...st.audit,
      ].slice(0, AUDIT_CAP),
    });
  });
}

// ── Bulk auto-sort (AI) ──────────────────────────────────────────────────
// Files many inbox photos in ONE commit (avoids the O(n) per-photo rewrite of
// calling confirmPhoto in a loop). Every plan records the AI suggestion on its
// photo; plans that carry a `file` target are moved out of the inbox
// (status 'inbox' → 'filed') into their stage+section. Plans WITHOUT a target
// stay in the inbox for manual review — the caller counts those as
// "unrecognized" in the post-sort report.
export interface AutoSortPlan {
  photoId: string;
  ai: DevAiSuggestion;
  // 'changes' is never an auto-sort target — only the 3 stages the user asked for.
  file?: { stage: 'before' | 'during' | 'after'; section: SectionKey };
}

/** Authoritative tally of what applyAutoSort actually did against the LATEST
 *  state (so the post-sort report can't lie if the state changed mid-run). */
export interface AutoSortApplied {
  before: number;
  during: number;
  after: number;
  unrecognized: number; // still-inbox after the run (no target, or target no longer valid)
  skipped: number;      // plan's photo was deleted or already left the inbox (raced)
}

export async function applyAutoSort(plans: AutoSortPlan[]): Promise<AutoSortApplied> {
  const applied: AutoSortApplied = { before: 0, during: 0, after: 0, unrecognized: 0, skipped: 0 };
  if (plans.length === 0) return applied;
  await enqueue(async () => {
    const st = await loadDevState();
    const byId = new Map(plans.map((p) => [p.photoId, p]));
    // Re-validate targets against the LATEST folders — the user may have removed
    // or hidden a trade folder while the AI run was in flight.
    const validTrades = new Set<SectionKey>(tradeFolders(st).map((f) => f.key));
    const fileStillValid = (f: { stage: 'before' | 'during' | 'after'; section: SectionKey }): boolean =>
      validTrades.has(f.section) || f.section === 'general';

    const handled = new Set<string>();
    const auditEntries: AuditEntry[] = [];
    const photos = st.photos.map((p) => {
      const plan = byId.get(p.id);
      // Only touch photos still in the inbox — never overwrite a classification
      // the user made manually (or that was already filed) during the AI run.
      if (!plan || p.status !== 'inbox') return p;
      handled.add(p.id);
      const file = plan.file && fileStillValid(plan.file) ? plan.file : undefined;
      if (file) {
        applied[file.stage] += 1;
        auditEntries.push(
          audit('confirm', {
            photoId: p.id,
            detailAr: `فرز تلقائي: ${stageLabel(file.stage)} · ${sectionLabel(file.section)}`,
          }),
        );
        return { ...p, ai: plan.ai, status: 'filed' as const, stage: file.stage, section: file.section };
      }
      applied.unrecognized += 1;
      auditEntries.push(
        audit('ai_suggest', {
          photoId: p.id,
          detailAr: 'فرز تلقائي: تعذّر التصنيف — بقيت الصورة بانتظار المراجعة اليدوية',
        }),
      );
      return { ...p, ai: plan.ai };
    });
    applied.skipped = plans.length - handled.size;

    await commit({
      ...st,
      photos,
      audit: [...auditEntries, ...st.audit].slice(0, AUDIT_CAP),
    });
  });
  return applied;
}

export async function editPhoto(
  photoId: string,
  patch: { stage?: DevStage; section?: SectionKey; elementId?: string; note?: string },
): Promise<void> {
  return enqueue(async () => {
    const st = await loadDevState();
    const photos = st.photos.map((p) => (p.id === photoId ? { ...p, ...patch } : p));
    await commit({
      ...st,
      photos,
      audit: [
        audit('edit', {
          photoId,
          elementId: patch.elementId,
          detailAr: `تعديل تصنيف الصورة${patch.stage ? `: ${stageLabel(patch.stage)} · ${sectionLabel(patch.section)}` : ''}`,
        }),
        ...st.audit,
      ].slice(0, AUDIT_CAP),
    });
  });
}

export async function removePhoto(photoId: string): Promise<void> {
  return enqueue(async () => {
    const st = await loadDevState();
    const photo = st.photos.find((p) => p.id === photoId);
    // Commit the metadata removal FIRST so a commit failure leaves both the
    // blob and its metadata intact (consistent), never a dangling reference.
    await commit({
      ...st,
      photos: st.photos.filter((p) => p.id !== photoId),
      audit: [
        audit('delete', { photoId, detailAr: `حذف صورة «${photo?.filename ?? photoId}»` }),
        ...st.audit,
      ].slice(0, AUDIT_CAP),
    });
    // Metadata is gone and durable — now best-effort blob cleanup. A failure
    // here only orphans bytes; it can never break a still-referenced photo.
    if (photo) {
      try {
        await deleteFilesData([photo.originalBlobId, photo.displayBlobId]);
      } catch {
        /* blob may already be gone */
      }
    }
  });
}

// Remove many photos in ONE commit (avoids the O(n²) per-photo state rewrite of
// calling removePhoto in a loop when clearing duplicates). Metadata is committed
// first; blob cleanup is best-effort afterwards (a failure only orphans bytes).
//
// `guard` is re-evaluated against the LATEST committed photo, not the snapshot the
// caller scanned: if a photo moved out of scope (e.g. auto-sort filed an inbox
// photo, or a move relocated a filed one) while a confirm dialog was open, it is
// left untouched. This closes the scan→confirm→delete race for duplicate cleanup.
export async function removePhotos(
  ids: string[],
  guard?: (p: DevPhoto) => boolean,
): Promise<number> {
  if (!ids.length) return 0;
  return enqueue(async () => {
    const st = await loadDevState();
    const idSet = new Set(ids);
    const removed = st.photos.filter((p) => idSet.has(p.id) && (guard ? guard(p) : true));
    if (removed.length === 0) return 0;
    const removedIds = new Set(removed.map((p) => p.id));
    await commit({
      ...st,
      photos: st.photos.filter((p) => !removedIds.has(p.id)),
      audit: [
        audit('delete', { detailAr: `حذف ${removed.length} صورة مكررة` }),
        ...st.audit,
      ].slice(0, AUDIT_CAP),
    });
    const blobIds = removed.flatMap((p) => [p.originalBlobId, p.displayBlobId]);
    try {
      await deleteFilesData(blobIds);
    } catch {
      /* blobs may already be gone */
    }
    return removed.length;
  });
}

// ── Duplicate detection ──────────────────────────────────────────────────────
// Two photos are duplicates when their stored DISPLAY blobs are byte-identical
// (the same source file produces an identical compressed JPEG through the same
// pipeline). We hash each blob's base64 string with SHA-256 and group by digest.
async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Scan a list of photos and return the IDs of duplicates to delete — keeping the
 * FIRST occurrence of each identical image. Photos whose blob can't be read are
 * skipped (never deleted) so a transient read failure can't lose data.
 * `onProgress(done, total)` is called as the scan advances.
 */
export async function findDuplicatePhotoIds(
  photos: DevPhoto[],
  onProgress?: (done: number, total: number) => void,
): Promise<string[]> {
  const seen = new Set<string>();
  const dupes: string[] = [];
  let done = 0;
  for (const p of photos) {
    try {
      const b64 = await getFileData(p.displayBlobId);
      if (b64) {
        const sig = await sha256Hex(b64);
        if (seen.has(sig)) dupes.push(p.id);
        else seen.add(sig);
      }
    } catch {
      /* unreadable blob → skip (don't risk deleting) */
    }
    done += 1;
    onProgress?.(done, photos.length);
    // Yield to the event loop periodically so a large scan can't freeze the tab.
    if (done % 25 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  return dupes;
}

export async function addElement(input: {
  titleAr: string;
  section: SectionKey;
  notes?: string;
}): Promise<DevElement> {
  return enqueue(async () => {
    const st = await loadDevState();
    const el: DevElement = {
      id: uid('el_'),
      titleAr: input.titleAr.trim(),
      section: input.section,
      notes: input.notes?.trim(),
      createdAt: new Date().toISOString(),
    };
    await commit({
      ...st,
      elements: [el, ...st.elements],
      audit: [
        audit('create_element', {
          elementId: el.id,
          detailAr: `إنشاء عنصر «${el.titleAr}» في ${sectionLabel(el.section)}`,
        }),
        ...st.audit,
      ].slice(0, AUDIT_CAP),
    });
    return el;
  });
}

export async function addCustomFolder(titleAr: string): Promise<CustomFolder> {
  return enqueue(async () => {
    const st = await loadDevState();
    const folder: CustomFolder = {
      key: uid('cf_'),
      ar: titleAr.trim(),
      createdAt: new Date().toISOString(),
    };
    await commit({
      ...st,
      customFolders: [...(st.customFolders ?? []), folder],
      audit: [
        audit('create_element', { detailAr: `إضافة مجلد «${folder.ar}»` }),
        ...st.audit,
      ].slice(0, AUDIT_CAP),
    });
    return folder;
  });
}

/**
 * Remove a folder (custom or built-in trade). Built-ins are hidden (so the set
 * stays restorable); custom folders are dropped. Folders are shared across ALL
 * stages, so every photo filed in that folder — in any stage
 * (before/during/after/changes) — is sent BACK to the inbox, so no photo is lost.
 */
export async function removeFolder(key: SectionKey): Promise<void> {
  return enqueue(async () => {
    const st = await loadDevState();
    const isCustom = (st.customFolders ?? []).some((c) => c.key === key);
    const label = sectionLabelWith(st, key);
    const photos = st.photos.map((p) =>
      p.status === 'filed' && p.section === key
        ? { ...p, status: 'inbox' as const, stage: undefined, section: undefined, elementId: undefined }
        : p,
    );
    await commit({
      ...st,
      photos,
      elements: st.elements.filter((e) => e.section !== key),
      customFolders: isCustom ? (st.customFolders ?? []).filter((c) => c.key !== key) : (st.customFolders ?? []),
      hiddenTrades: isCustom ? (st.hiddenTrades ?? []) : Array.from(new Set([...(st.hiddenTrades ?? []), String(key)])),
      audit: [
        audit('delete', { detailAr: `حذف مجلد «${label}» وإعادة صوره إلى الفرز` }),
        ...st.audit,
      ].slice(0, AUDIT_CAP),
    });
  });
}

// ── Pure queries (operate on a passed-in state snapshot) ─────────────────────

export function inboxPhotos(st: PropertyDevState): DevPhoto[] {
  return st.photos.filter((p) => p.status === 'inbox');
}

export function filedPhotos(
  st: PropertyDevState,
  stage: DevStage,
  section?: SectionKey,
): DevPhoto[] {
  return st.photos.filter(
    (p) => p.status === 'filed' && p.stage === stage && (section ? p.section === section : true),
  );
}

export function countFiled(st: PropertyDevState, stage: DevStage, section?: SectionKey): number {
  return filedPhotos(st, stage, section).length;
}

export function elementsBySection(st: PropertyDevState, section: SectionKey): DevElement[] {
  return st.elements.filter((e) => e.section === section);
}

export function getElement(st: PropertyDevState, id: string): DevElement | undefined {
  return st.elements.find((e) => e.id === id);
}

/** Photos linked to an element, optionally filtered to a stage (for the 3 tabs). */
export function photosForElement(
  st: PropertyDevState,
  elementId: string,
  stage?: DevStage,
): DevPhoto[] {
  return st.photos.filter(
    (p) => p.elementId === elementId && (stage ? p.stage === stage : true),
  );
}
