// ── Google Drive auto-import ──────────────────────────────────────────────────
// Orchestration layer that pulls images out of the connected Google Drive and
// turns them into app records:
//   • category 'receipts' (image/*) → transfer-receipt rows (AI-extracted)
//   • category 'photos'   (image/*) → Property-Development photo inbox
//
// Drive primitives (sync, file URL, snapshot caching) stay in ./drive. This file
// owns: which files are NEW, fetching a file's bytes, and the two import loops.
//
// Dedup: we remember every Drive fileId we've already imported, per category, in
// localStorage as a { fileId: importedAtISO } map. A fileId is marked imported
// ONLY after its blob(s) AND its metadata row/photo have been persisted, so an
// interrupted import never "loses" a file (it'll be re-offered next sync).

import {
  syncFromDrive, fileUrl, loadSnapshot,
  type DriveSnapshot, type DriveFile,
} from './drive';
import { addReceipts, getReceipts, type ReceiptRow } from './receiptsStore';
import { sha256OfDataUrl } from './receiptDedup';
import { extractReceiptFromDataUrl, smartReceiptName, type ReceiptExtraction } from './receiptExtract';
import { normalizeAccount } from './financialDisplay';
import {
  addInboxPhotos, uid, origBlobKey, dispBlobKey, type DevPhoto,
} from './propertyDev';
import {
  addBankStatementFile, appendBankStatementRows, updateBankStatementFile, type BankStatementRow,
} from './bankStatementsStore';
import { extractStatementRows, extractStatementHeader } from './bankStatementExtract';
import { putFileData, deleteFilesData } from './fileDb';
import { parsePhotoExif } from './photoExif';
import { compressImage } from './imageUtils';
import {
  getItems, saveItems, saveItemsOrThrow, newDocId, classifyFile, fileExtension, smartDocName,
  type SmartDoc,
} from './smartDocs';
import { findByName } from './beneficiaries';
import { processOne, type Extracted } from './docExtract';

export type DriveCategory = 'receipts' | 'statements' | 'photos' | 'documents';

// Shared options for every importer.
export type ImportOpts = {
  onProgress?: (p: ImportProgress) => void;
  concurrency?: number;
};

const IMPORTED_KEYS: Record<DriveCategory, string> = {
  receipts: 'payflow_drive_imported_receipts',
  statements: 'payflow_drive_imported_statements',
  photos: 'payflow_drive_imported_photos',
  documents: 'payflow_drive_imported_documents',
};

type ImportedMap = Record<string, string>; // fileId → ISO importedAt

function loadImported(cat: DriveCategory): ImportedMap {
  try {
    const raw = localStorage.getItem(IMPORTED_KEYS[cat]);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      // Back-compat: an older raw-array shape → migrate to the map shape.
      const m: ImportedMap = {};
      for (const id of parsed) m[String(id)] = '';
      return m;
    }
    if (parsed && typeof parsed === 'object') return parsed as ImportedMap;
    return {};
  } catch {
    return {};
  }
}

function saveImported(cat: DriveCategory, m: ImportedMap) {
  try {
    localStorage.setItem(IMPORTED_KEYS[cat], JSON.stringify(m));
  } catch (e) {
    // The durable dedup marker could not be saved (e.g. storage full). The
    // in-memory cache still suppresses re-offers for the rest of this session,
    // but after a reload these files may be re-offered → possible duplicate
    // import. Surface it instead of swallowing silently.
    console.warn('drive import: failed to persist imported-id map', cat, e);
  }
}

// In-memory mirror so concurrent flushes within one import accumulate into the
// same object instead of racing on a fresh read-modify-write each time.
const importedCache: Record<DriveCategory, ImportedMap | null> = { receipts: null, statements: null, photos: null, documents: null };

function imported(cat: DriveCategory): ImportedMap {
  if (!importedCache[cat]) importedCache[cat] = loadImported(cat);
  return importedCache[cat]!;
}

function markImported(cat: DriveCategory, ids: string[]) {
  if (!ids.length) return;
  const m = imported(cat);
  const now = new Date().toISOString();
  for (const id of ids) m[id] = now;
  saveImported(cat, m);
}

const isImageMime = (m?: string) => !!m && /^image\//i.test(m);
const STATEMENT_EXT = /\.(pdf|xlsx|xls|xlsm|xlsb|ods|csv)$/i;
// SmartDocs accepts the full office/document spread (Word, Excel, PDF, text,
// e-mail exports) plus document images (scans / WhatsApp screenshots).
const DOCUMENT_EXT = /\.(pdf|docx?|rtf|odt|xlsx?|xlsm|xlsb|ods|csv|txt|md|eml|html?|jpe?g|png|webp|gif|bmp|heic|heif|tiff?)$/i;

// Bank statements aren't image-only — they're usually PDF or Excel exports.
function isStatementImportable(f: DriveFile): boolean {
  return (
    isImageMime(f.mimeType) ||
    f.mimeType === 'application/pdf' ||
    /sheet|excel|csv|pdf/i.test(f.mimeType || '') ||
    STATEMENT_EXT.test(f.name)
  );
}

// Documents accept images, PDFs, Office files (Word/Excel) and plain text —
// anything processOne can extract. Videos/audio fall through and are "skipped".
function isDocumentImportable(f: DriveFile): boolean {
  return (
    isImageMime(f.mimeType) ||
    f.mimeType === 'application/pdf' ||
    /pdf|word|sheet|excel|csv|text|document|officedocument|opendocument/i.test(f.mimeType || '') ||
    DOCUMENT_EXT.test(f.name)
  );
}

// Whether a file can be ingested for a given category. Receipts and photos are
// image-only (anything else, e.g. a .mp4, is "skipped"); statements also accept
// PDF/Excel/CSV; documents accept the full office/document spread.
function isImportable(cat: DriveCategory, f: DriveFile): boolean {
  if (cat === 'statements') return isStatementImportable(f);
  if (cat === 'documents') return isDocumentImportable(f);
  return isImageMime(f.mimeType);
}

/** Files of a category that are importable and not yet imported. */
export function getNewDriveFiles(snap: DriveSnapshot | null, cat: DriveCategory): DriveFile[] {
  if (!snap) return [];
  const m = imported(cat);
  return snap.files.filter((f) => f.category === cat && isImportable(cat, f) && !(f.id in m));
}

export type DriveCounts = {
  receipts: number;   // new image files in the receipts folders
  statements: number; // new PDF/Excel/image files in the statements folders
  photos: number;     // new image files in the photos folders
  documents: number;  // new Word/Excel/PDF/image/text files in the documents folders
  skipped: number;    // files in those folders that aren't importable for their category
};

export function countNew(snap: DriveSnapshot | null): DriveCounts {
  if (!snap) return { receipts: 0, statements: 0, photos: 0, documents: 0, skipped: 0 };
  let skipped = 0;
  for (const f of snap.files) {
    if (f.category === 'other') continue;
    if (!isImportable(f.category, f)) skipped++;
  }
  return {
    receipts: getNewDriveFiles(snap, 'receipts').length,
    statements: getNewDriveFiles(snap, 'statements').length,
    photos: getNewDriveFiles(snap, 'photos').length,
    documents: getNewDriveFiles(snap, 'documents').length,
    skipped,
  };
}

// Throttled snapshot, cached PER CATEGORY: a Drive sync walks the configured
// tree server-side, so we avoid re-walking on every page mount. Each category is
// synced independently (the server only walks that category's folders), so the
// documents page never pays for the receipts tree and vice-versa. forceFresh
// (the manual button) always re-syncs; otherwise a snapshot newer than maxAgeMs
// is reused.
const lastSyncAt: Record<DriveCategory, number> = { receipts: 0, statements: 0, photos: 0, documents: 0 };
const lastSnap: Record<DriveCategory, DriveSnapshot | null> = { receipts: null, statements: null, photos: null, documents: null };

export async function getSnapshot(category: DriveCategory, forceFresh = false, maxAgeMs = 120_000): Promise<DriveSnapshot> {
  const now = Date.now();
  if (!forceFresh && lastSnap[category] && now - lastSyncAt[category] < maxAgeMs) return lastSnap[category]!;
  if (!forceFresh && !lastSnap[category]) {
    // Warm from the persisted (category-scoped) snapshot for an instant first
    // count, but still kick a real sync below so newly-added files are detected.
    lastSnap[category] = loadSnapshot(category);
  }
  const snap = await syncFromDrive(category);
  lastSnap[category] = snap;
  lastSyncAt[category] = Date.now();
  return snap;
}

async function fetchAsBlob(fileId: string): Promise<Blob> {
  const r = await fetch(fileUrl(fileId), { credentials: 'include' });
  if (!r.ok) throw new Error(`drive file ${fileId}: HTTP ${r.status}`);
  return r.blob();
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result as string);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}

// Concurrency-limited runner. Workers pull from a shared cursor so at most
// `limit` requests are in flight — keeps mobile Safari memory bounded.
async function runConcurrent<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  const n = Math.max(1, Math.min(limit, items.length || 1));
  const runners = Array.from({ length: n }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      await worker(items[i], i);
    }
  });
  await Promise.all(runners);
}

function uid8() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export type ImportProgress = { done: number; total: number; errors: number };
export type ImportResult = {
  imported: number;
  errors: number;
  total: number;
  // Receipts import only: how the mixed folder was split by content.
  receiptsImported?: number;
  photosRouted?: number; // non-transfer images moved to the Property-Development inbox
  duplicatesQuarantined?: number; // receipts caught by the duplicate guard
};

/** Whether an AI-extracted image looks like a real money transfer (vs. a work/
 *  property photo that happens to live in the same Drive folder). Conservative:
 *  ANY financial signal counts, so a transfer whose amount failed OCR is never
 *  dropped; `isReceipt:false` alone (with no other signal) routes the image to
 *  Property Development. Digits are normalized first because Saudi receipts mix
 *  Arabic-Indic (٠-٩) and Persian (۰-۹) families. */
function hasLikelyAccount(v?: string): boolean {
  // normalizeAccount → ASCII digits + strip separators; then require ≥4 digits.
  return (normalizeAccount(v).match(/\d/g) || []).length >= 4;
}
function isTransferLike(ex: ReceiptExtraction): boolean {
  return (
    ex.isReceipt === true ||
    (ex.amount ?? 0) > 0 ||
    hasLikelyAccount(ex.senderAccount) ||
    hasLikelyAccount(ex.recipientAccount) ||
    !!(ex.referenceNumber && ex.referenceNumber.trim())
  );
}

/** Route an image to Property-Development (a work/property photo) ONLY when the
 *  AI is CONFIDENT it is non-financial (`isReceipt === false`) AND it carries no
 *  financial signal at all. Everything else — a positive classification, ANY
 *  financial signal, OR an ambiguous/failed extraction (`isReceipt` undefined,
 *  e.g. the OCR returned {} on a blurry transfer) — stays a RECEIPT. This is
 *  deliberate: the source folder is transfer-oriented and the user imports it
 *  from the receipts bar, so a transfer the OCR couldn't read must land on the
 *  receipts page for review, never silently vanish into the photos inbox (the
 *  "كمية كبيرة من الحوالات ما وصلت" bug). Worst case an unreadable work photo
 *  becomes a stray receipt row the user can delete — far safer than losing a
 *  real transfer. */
function isConfidentNonReceipt(ex: ReceiptExtraction): boolean {
  return ex.isReceipt === false && !isTransferLike(ex);
}

/** Turn an already-fetched Drive image blob into a Property-Development inbox
 *  photo (EXIF parsed BEFORE compression; original + display blobs persisted).
 *  Shared by the photos importer and the receipts importer's non-transfer route.
 *  Cleans up its own blobs and rethrows on failure so callers can count it. */
async function buildDevPhotoFromBlob(f: DriveFile, blob: Blob): Promise<DevPhoto> {
  const file = new File([blob], f.name, { type: blob.type || f.mimeType || 'image/jpeg' });
  const exif = await parsePhotoExif(file);          // BEFORE compression strips it
  const original = await blobToDataUrl(blob);
  const { base64: display, type } = await compressImage(file, {});
  const id = uid('ph_');
  const oKey = origBlobKey(id);
  const dKey = dispBlobKey(id);
  try {
    await putFileData(oKey, original);
    await putFileData(dKey, display);
  } catch (e) {
    try { await deleteFilesData([oKey, dKey]); } catch { /* already gone */ }
    throw e;
  }
  return {
    id,
    originalBlobId: oKey,
    displayBlobId: dKey,
    filename: f.name,
    mime: file.type || type,
    uploadedAt: new Date().toISOString(),
    exif,
    status: 'inbox',
    sourceDriveId: f.id,
    sourceDriveUrl: f.webViewLink || undefined,
  };
}

/**
 * Import every NEW receipt-category image from Drive into the transfer-receipts
 * store. Each file: fetch bytes → AI-extract → persist blob → build row →
 * buffer → flush in chunks of 40 (one store write per chunk) → mark imported.
 * Per-file failures are isolated; one bad file never aborts the batch.
 */
export async function importReceiptsFromDrive(
  snap: DriveSnapshot,
  opts: ImportOpts = {},
): Promise<ImportResult> {
  // Recurrence guard: the localStorage imported-id map can be wiped (an origin
  // migration to payflow.art, or iOS Safari ITP clearing storage), which makes
  // getNewDriveFiles re-offer files that were ALREADY imported — re-importing
  // them duplicates the receipt rows. So we additionally skip any file whose id
  // is already the sourceDriveId of a stored receipt, and re-mark those imported
  // so the (wiped) map self-heals and future syncs are fast again.
  const candidates = getNewDriveFiles(snap, 'receipts');
  let files = candidates;
  try {
    const existingDriveIds = new Set(
      (await getReceipts()).map((r) => r.sourceDriveId).filter(Boolean) as string[],
    );
    if (existingDriveIds.size) {
      const already = candidates.filter((f) => existingDriveIds.has(f.id));
      if (already.length) markImported('receipts', already.map((f) => f.id));
      files = candidates.filter((f) => !existingDriveIds.has(f.id));
    }
  } catch { /* store read failed — fall back to the localStorage-map filter only */ }
  const total = files.length;
  let done = 0, errors = 0, receiptsImported = 0, photosRouted = 0, duplicatesQuarantined = 0;
  const report = () => opts.onProgress?.({ done, total, errors });
  report();

  // The "receipts" Drive folder is often MIXED (real transfers + property/work
  // photos). We AI-classify each image: transfers become receipt rows here,
  // non-transfer images are routed into the Property-Development inbox instead
  // of polluting the receipts page. Both outcomes are deduped under the
  // 'receipts' key (the file's server category) so neither is re-offered.
  const receiptBuffer: { fileId: string; row: ReceiptRow }[] = [];
  const photoBuffer: { fileId: string; photo: DevPhoto }[] = [];

  const flushReceipts = async () => {
    if (!receiptBuffer.length) return;
    const batch = receiptBuffer.splice(0, receiptBuffer.length);
    try {
      const res = await addReceipts(batch.map((b) => b.row), { uploadedBy: 'استيراد من Google Drive' });
      // Mark EVERY source file imported — including ones the guard quarantined as
      // duplicates — so a later re-sync never re-offers an already-handled file.
      markImported('receipts', batch.map((b) => b.fileId));
      receiptsImported += res.added + res.review;
      duplicatesQuarantined += res.duplicates;
    } catch (e) {
      // Whole batch failed to persist — count EVERY member as an error and
      // delete the per-receipt blobs already written. Source files stay
      // un-marked, so a later re-sync re-offers them.
      errors += batch.length;
      try { await deleteFilesData(batch.map((b) => b.row.id)); } catch { /* already gone */ }
      report();
      console.error('drive receipt batch persist failed', e);
    }
    await new Promise((r) => setTimeout(r, 0)); // yield to keep UI responsive
  };

  const flushPhotos = async () => {
    if (!photoBuffer.length) return;
    const batch = photoBuffer.splice(0, photoBuffer.length);
    try {
      await addInboxPhotos(batch.map((b) => b.photo));
      // Mark under 'receipts' (the file's server category) — NOT the 'photos'
      // map — so a future receipts re-sync skips it and the photos importer
      // (which only sees 'photos'-classified files) never grabs it.
      markImported('receipts', batch.map((b) => b.fileId));
      photosRouted += batch.length;
    } catch (e) {
      errors += batch.length;
      const orphans = batch.flatMap((b) => [b.photo.originalBlobId, b.photo.displayBlobId]).filter(Boolean) as string[];
      try { await deleteFilesData(orphans); } catch { /* already gone */ }
      report();
      console.error('drive receipt→photo batch persist failed', e);
    }
    await new Promise((r) => setTimeout(r, 0));
  };

  await runConcurrent(files, opts.concurrency ?? 5, async (f) => {
    try {
      const blob = await fetchAsBlob(f.id);
      const dataUrl = await blobToDataUrl(blob);
      // throwOnFailure: a hard AI failure (HTTP error / unparseable) must throw
      // so this file is counted as an error and stays UN-marked for a later
      // retry — never persisted as a blank receipt and marked imported.
      const ex = await extractReceiptFromDataUrl(dataUrl, { throwOnFailure: true });
      if (!isConfidentNonReceipt(ex)) {
        const id = uid8();
        await putFileData(id, dataUrl);
        const fileHash = await sha256OfDataUrl(dataUrl);
        // ZERO-FABRICATION: never invent date / direction / reference. Missing
        // fields stay empty (amount 0 ⇒ excluded from totals; empty operationType
        // ⇒ counted as neither صادرة nor واردة) so an unread receipt can't pollute
        // financial totals or anchor a false dedup signature. The owner fills the
        // gaps via edit, or a later «تفريغ» OCR pass resolves them.
        const row: ReceiptRow = {
          id,
          date: ex.date || '',
          operationType: ex.operationType || '',
          senderName: ex.senderName || '',
          senderAccount: ex.senderAccount || '',
          amount: ex.amount || 0,
          recipientName: ex.recipientName || '',
          recipientAccount: ex.recipientAccount || '',
          costCenter: '',
          referenceNumber: ex.referenceNumber || '',
          phone: '',
          documentName: f.name,
          createdAt: new Date().toISOString(),
          sourceDriveId: f.id,
          sourceDriveUrl: f.webViewLink || undefined,
          ...(fileHash ? { fileHash, originalFileHash: fileHash } : {}),
        };
        row.documentName = smartReceiptName(row);
        receiptBuffer.push({ fileId: f.id, row });
        if (receiptBuffer.length >= 40) await flushReceipts();
      } else {
        // Not a transfer → it's a work/property photo in the mixed folder.
        // Route it to the Property-Development inbox. buildDevPhotoFromBlob
        // cleans up its own blobs and rethrows on failure (caught below).
        const photo = await buildDevPhotoFromBlob(f, blob);
        photoBuffer.push({ fileId: f.id, photo });
        if (photoBuffer.length >= 30) await flushPhotos();
      }
      done++;
      report();
    } catch (e) {
      errors++; done++;
      report();
      console.error('drive receipt import failed', f.name, e);
    }
  });
  await flushReceipts();
  await flushPhotos();
  report();
  return { imported: receiptsImported + photosRouted, errors, total, receiptsImported, photosRouted, duplicatesQuarantined };
}

/**
 * Import every NEW photo-category image from Drive into the Property-Development
 * inbox. Mirrors the manual PhotoUploader pipeline: read EXIF from the original,
 * store the original + a compressed display blob, then add the photo. No AI is
 * run during import (would be hundreds of calls) — the dev module classifies
 * inbox photos on demand.
 */
export async function importBuildingPhotosFromDrive(
  snap: DriveSnapshot,
  opts: ImportOpts = {},
): Promise<ImportResult> {
  const files = getNewDriveFiles(snap, 'photos');
  const total = files.length;
  let done = 0, errors = 0, importedCount = 0;
  const report = () => opts.onProgress?.({ done, total, errors });
  report();

  const buffer: { fileId: string; photo: DevPhoto }[] = [];
  const flush = async () => {
    if (!buffer.length) return;
    const batch = buffer.splice(0, buffer.length);
    try {
      await addInboxPhotos(batch.map((b) => b.photo));
      markImported('photos', batch.map((b) => b.fileId));
      importedCount += batch.length;
    } catch (e) {
      // Whole batch failed to persist — count every member as an error and
      // delete the original + display blobs already written for the batch so
      // we don't leak storage. Source files stay un-marked for re-sync.
      errors += batch.length;
      const orphans = batch.flatMap((b) => [b.photo.originalBlobId, b.photo.displayBlobId]).filter(Boolean) as string[];
      try { await deleteFilesData(orphans); } catch { /* already gone */ }
      report();
      console.error('drive photo batch persist failed', e);
    }
    await new Promise((r) => setTimeout(r, 0));
  };

  await runConcurrent(files, opts.concurrency ?? 4, async (f) => {
    try {
      const blob = await fetchAsBlob(f.id);
      // buildDevPhotoFromBlob persists the original + display blobs and cleans
      // them up itself if persistence throws, then rethrows (caught below).
      const photo = await buildDevPhotoFromBlob(f, blob);
      buffer.push({ fileId: f.id, photo });
      if (buffer.length >= 30) await flush();
      done++;
      report();
    } catch (e) {
      errors++; done++;
      report();
      console.error('drive photo import failed', f.name, e);
    }
  });
  await flush();
  report();
  return { imported: importedCount, errors, total };
}

/**
 * Import every NEW statement-category file (PDF / Excel / CSV / image) from Drive
 * into the bank-statements store. Each file: fetch bytes → build a File →
 * extractStatementRows (AI, possibly many chunks) → register the source file with
 * its original blob + Drive link → append parsed rows in chunks → mark imported.
 * Statements are heavy (one file can fan out into many AI calls), so concurrency
 * defaults to 2 and rows flush in chunks of 50. Per-file failures are isolated;
 * a file that yields zero rows stays un-marked so a later re-sync can retry it.
 */
export async function importBankStatementsFromDrive(
  snap: DriveSnapshot,
  opts: ImportOpts = {},
): Promise<ImportResult> {
  const files = getNewDriveFiles(snap, 'statements');
  const total = files.length;
  let done = 0, errors = 0, importedCount = 0;
  const report = () => opts.onProgress?.({ done, total, errors });
  report();

  await runConcurrent(files, opts.concurrency ?? 2, async (f) => {
    try {
      const blob = await fetchAsBlob(f.id);
      const dataUrl = await blobToDataUrl(blob);
      const file = new File([blob], f.name, {
        type: blob.type || f.mimeType || 'application/octet-stream',
      });
      const parsed = await extractStatementRows(file);
      if (parsed.length === 0) {
        // No rows parsed (likely a scan/parse miss). Leave the file UN-marked so
        // a later re-sync can retry it, and surface it as an error in progress.
        errors++; done++;
        report();
        return;
      }
      const fileId = uid8();
      // Register the source file (with its original blob + Drive link) first so
      // the blob is keyed before any rows reference it.
      await addBankStatementFile(
        {
          id: fileId,
          fileName: f.name,
          mime: file.type,
          uploadedAt: new Date().toISOString(),
          rowCount: parsed.length,
          sourceDriveId: f.id,
          sourceDriveUrl: f.webViewLink || undefined,
        },
        dataUrl,
      );
      const rows: BankStatementRow[] = parsed.map((p) => ({
        id: uid8(),
        fileId,
        date: p.date,
        description: p.description,
        debit: p.debit,
        credit: p.credit,
        balance: p.balance,
        referenceNumber: p.referenceNumber,
        counterparty: p.counterparty,
        counterpartyAccount: p.counterpartyAccount,
        createdAt: new Date().toISOString(),
      }));
      // Flush in chunks to bound the whole-array rewrite cost during ingest.
      for (let i = 0; i < rows.length; i += 50) {
        await appendBankStatementRows(rows.slice(i, i + 50));
        await new Promise((r) => setTimeout(r, 0));
      }
      markImported('statements', [f.id]);
      importedCount++;
      done++;
      report();
      // Best-effort: pull the page-1 header (account holder + number) AFTER the
      // rows are safely imported + marked. TRULY fire-and-forget (no await) so the
      // header's now-longer retry/vision budget (up to several 90s attempts) can
      // never hold this worker's concurrency slot open and stall the rest of the
      // import. The store change event re-renders the chip when the header lands.
      void extractStatementHeader(file)
        .then(async (header) => {
          if (header.accountHolder || header.accountNumber || header.iban || header.bankName) {
            await updateBankStatementFile(fileId, {
              accountHolder: header.accountHolder || undefined,
              accountNumber: header.accountNumber || undefined,
              iban: header.iban || undefined,
              bankName: header.bankName || undefined,
            });
          }
        })
        .catch(() => { /* header is supplementary */ });
    } catch (e) {
      errors++; done++;
      report();
      console.error('drive statement import failed', f.name, e);
    }
  });
  report();
  return { imported: importedCount, errors, total };
}

// Build a SmartDocs row from a Drive file + AI extraction. Mirrors the manual
// SmartDocs upload draft (date resolution, beneficiary auto-link, financial /
// agreement fields, smart name) so Drive-imported docs look identical to
// hand-uploaded ones.
function buildSmartDocFromExtraction(
  id: string,
  folderId: string,
  f: DriveFile,
  file: File,
  ai: Extracted,
): SmartDoc {
  // Auto-link known beneficiaries by sender/recipient name (same as upload).
  const sb = ai.sender ? findByName(ai.sender) : undefined;
  const rb = ai.recipient ? findByName(ai.recipient) : undefined;
  const ext = fileExtension(file.name, 'bin');
  const fileType = classifyFile(file.name, file.type);
  // Prefer the AI-extracted document date; fall back to the file's mtime only
  // when it looks historical (>24h old), else leave empty so the UI shows "—".
  const isIsoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
  const nowMs = Date.now();
  const fileLastModIso =
    file.lastModified && nowMs - file.lastModified > 24 * 60 * 60 * 1000
      ? new Date(file.lastModified).toISOString().slice(0, 10)
      : '';
  const resolvedDate = isIsoDate(ai.date) ? ai.date : fileLastModIso;
  const draft: SmartDoc = {
    id,
    folderId,
    title: ai.title || f.name.replace(/\.[^.]+$/, ''),
    entity: ai.entity || sb?.organization || rb?.organization || '',
    sender: ai.sender,
    senderEmail: sb?.email,
    senderPhone: sb?.phone,
    senderRole: sb?.role,
    recipient: ai.recipient,
    recipientEmail: rb?.email,
    recipientPhone: rb?.phone,
    recipientRole: rb?.role,
    date: resolvedDate,
    summaryAr: ai.summaryAr,
    summaryEn: ai.summaryEn,
    contentType: ai.contentType,
    alerts: ai.alerts.length > 0 ? ai.alerts : undefined,
    operationType: ai.operationType || undefined,
    amount: ai.amount > 0 ? ai.amount : undefined,
    currency: ai.amount > 0 ? (ai.currency || 'SAR') : undefined,
    parties: ai.contentType === 'agreement' && ai.parties.length > 0 ? ai.parties : undefined,
    companyName: ai.contentType === 'agreement' && ai.companyName ? ai.companyName : undefined,
    fileType,
    originalName: f.name,
    smartName: '',
    ext,
    mime: file.type || '',
    size: file.size,
    createdAt: new Date().toISOString(),
  };
  draft.smartName = smartDocName(draft);
  return draft;
}

/**
 * Import every NEW document-category file (Word / Excel / PDF / image / text)
 * from Drive into a SPECIFIC SmartDocs folder. Mirrors the manual SmartDocs
 * upload pipeline: fetch bytes → persist the original blob (keyed by the new
 * doc id, BEFORE metadata so the IDB key always resolves) → run the AI document
 * extractor → build a SmartDoc row → buffer and flush into the folder's list in
 * chunks. processOne never throws, so every file yields a row (empty metadata
 * on AI failure) the user can fill manually. Per-file failures are isolated; a
 * file whose blob/metadata fails to persist stays un-marked for a later retry.
 *
 * The flush read-modify-write (getItems → saveItemsOrThrow → markImported) is
 * fully synchronous with no awaits in between, so concurrent workers can't
 * interleave a half-written list. We use saveItemsOrThrow (NOT the default
 * saveItems, which swallows errors) so a quota/serialization failure aborts the
 * batch BEFORE markImported runs — otherwise files would be marked imported
 * while their rows were silently dropped, and never re-offered.
 */
export async function importDocumentsFromDrive(
  snap: DriveSnapshot,
  folderId: string,
  opts: ImportOpts = {},
): Promise<ImportResult> {
  const files = getNewDriveFiles(snap, 'documents');
  const total = files.length;
  let done = 0, errors = 0, importedCount = 0;
  const report = () => opts.onProgress?.({ done, total, errors });
  report();

  const buffer: { fileId: string; doc: SmartDoc; blobId: string }[] = [];
  const flush = async () => {
    if (!buffer.length) return;
    const batch = buffer.splice(0, buffer.length);
    try {
      const cur = getItems(folderId);
      saveItemsOrThrow(folderId, [...batch.map((b) => b.doc), ...cur]);
      markImported('documents', batch.map((b) => b.fileId));
      importedCount += batch.length;
    } catch (e) {
      // Whole batch failed to persist — count every member as an error and
      // delete the blobs already written. Source files stay un-marked for retry.
      errors += batch.length;
      try { await deleteFilesData(batch.map((b) => b.blobId)); } catch { /* already gone */ }
      report();
      console.error('drive document batch persist failed', e);
    }
    await new Promise((r) => setTimeout(r, 0)); // yield to keep UI responsive
  };

  await runConcurrent(files, opts.concurrency ?? 3, async (f) => {
    try {
      const blob = await fetchAsBlob(f.id);
      // Carry over Drive's modifiedTime so buildSmartDocFromExtraction can fall
      // back to the file's real date when the AI can't read one from content.
      const mtime = f.modifiedTime ? Date.parse(f.modifiedTime) : NaN;
      const file = new File([blob], f.name, {
        type: blob.type || f.mimeType || 'application/octet-stream',
        ...(Number.isNaN(mtime) ? {} : { lastModified: mtime }),
      });
      const id = newDocId();
      // Persist the original blob FIRST so preview/download works even if the
      // metadata flush is interrupted.
      const dataUrl = await blobToDataUrl(blob);
      await putFileData(id, dataUrl);
      const ai = await processOne(file); // never throws (EMPTY on failure)
      const doc = buildSmartDocFromExtraction(id, folderId, f, file, ai);
      buffer.push({ fileId: f.id, doc, blobId: id });
      if (buffer.length >= 25) await flush();
      done++;
      report();
    } catch (e) {
      errors++; done++;
      report();
      console.error('drive document import failed', f.name, e);
    }
  });
  await flush();
  report();
  return { imported: importedCount, errors, total };
}
