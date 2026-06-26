// ── Background transfer-receipt AI processing engine ─────────────────────────
// Mirrors autoSortEngine.ts (property-dev photo sort). A module-level singleton
// so the bulk upload can drop thousands of receipts as SKELETAL rows (no AI),
// then this engine fills them in the BACKGROUND while the owner navigates the
// app. It keeps running across page changes and resumes after the tab regains
// focus (iOS Safari freezes JS in a backgrounded tab).
//
// WHAT IT TOUCHES: ONLY rows with `aiStatus === 'pending'` (rows the new bulk
// upload explicitly queued) plus rows stuck in `'processing'` past a stale
// timeout (a crash/refresh mid-flush). LEGACY rows (aiStatus undefined) and
// manually-entered rows are NEVER auto-processed — that's the existing manual
// "إعادة تفريغ" button's job.
//
// QUOTA SAFETY: a row is marked `'done'` even when the AI extracts nothing, so
// an empty/unreadable receipt is processed AT MOST once and never burns quota
// again. A missing blob → `'error'` (no infinite retry).
//
// DATA SAFETY: every write goes through receiptsStore.updateReceipts (serialized
// read-modify-write against the LATEST store) and FILLS EMPTY FIELDS ONLY, so a
// concurrent manual edit or a cross-component add is never clobbered. Results are
// buffered and flushed in chunks (one IDB write per chunk, not per row) to avoid
// O(n²) writes at thousands of rows.

import {
  getReceipts,
  updateReceipts,
  reclassifyReceipts,
  RECEIPTS_CHANGED_EVENT,
  type ReceiptRow,
} from './receiptsStore';
import { getFileData, putFileData } from './fileDb';
import { extractReceiptFromDataUrl, smartReceiptName } from './receiptExtract';
import { enrichSenderNames } from './enrichSenderNames';
import { sha256OfDataUrl } from './receiptDedup';
import { compressImage } from './imageUtils';

export const RECEIPT_SORT_EVENT = 'aqar:receipt-sort';

export interface ReceiptSortStatus {
  running: boolean;
  done: number;
  total: number;
  errors: number;
}

// A row left in 'processing' longer than this (e.g. a tab killed mid-run before
// its chunk flushed) is reclaimed as 'pending' on the next run.
const STALE_PROCESSING_MS = 3 * 60 * 1000;
// Flush AI results to the store every N rows so the table updates progressively
// and a single chunk loss (crash) is bounded.
const FLUSH_EVERY = 25;
const AI_CONCURRENCY = 4;

let running = false;
let status: ReceiptSortStatus = { running: false, done: 0, total: 0, errors: 0 };
let lastEmit = 0;

export function getReceiptSortStatus(): ReceiptSortStatus {
  return status;
}

function emit(force = false): void {
  const now = Date.now();
  if (!force && now - lastEmit < 250) return; // throttle re-renders
  lastEmit = now;
  status = { ...status };
  try { window.dispatchEvent(new CustomEvent(RECEIPT_SORT_EVENT)); } catch { /* SSR guard */ }
}

async function pool<T>(items: T[], limit: number, worker: (x: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(limit, queue.length) }, async () => {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        await worker(next);
      }
    }),
  );
}

function isStaleProcessing(r: ReceiptRow): boolean {
  if (r.aiStatus !== 'processing') return false;
  const t = r.aiAttemptedAt ? Date.parse(r.aiAttemptedAt) : 0;
  return !t || Date.now() - t > STALE_PROCESSING_MS;
}

/** True when there is at least one receipt the engine would act on. */
export function hasPendingReceipts(rows: ReceiptRow[]): boolean {
  return rows.some((r) => r.aiStatus === 'pending' || isStaleProcessing(r));
}

// Merge an AI extraction into a row, FILLING EMPTY FIELDS ONLY (never overwrite
// user-entered / already-extracted values), then mark it done and re-derive the
// smart attachment label from the now-filled fields.
function applyExtraction(row: ReceiptRow, ex: Partial<ReceiptRow>): ReceiptRow {
  const merged: ReceiptRow = {
    ...row,
    date:             row.date             || ex.date             || '',
    operationType:    row.operationType    || ex.operationType    || '',
    senderName:       row.senderName       || ex.senderName       || '',
    senderAccount:    row.senderAccount    || ex.senderAccount    || '',
    amount:           row.amount > 0 ? row.amount : (ex.amount || 0),
    recipientName:    row.recipientName    || ex.recipientName    || '',
    recipientAccount: row.recipientAccount || ex.recipientAccount || '',
    referenceNumber:  row.referenceNumber  || ex.referenceNumber  || '',
    originalFileHash: row.originalFileHash || ex.originalFileHash,
    fileHash:         row.fileHash         || ex.fileHash,
    aiStatus: 'done',
    aiAttemptedAt: new Date().toISOString(),
    aiError: undefined,
  };
  merged.documentName = smartReceiptName(merged);
  return merged;
}

async function dataUrlToFile(dataUrl: string, name: string): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], name, { type: blob.type || '' });
}

function isImageDataUrl(dataUrl: string, name: string): boolean {
  return /^data:image\//i.test(dataUrl) || /\.(jpe?g|png|gif|webp|bmp|heic|heif|tiff?|avif)$/i.test(name);
}

async function optimizeAndHashStoredReceipt(
  row: ReceiptRow,
  dataUrl: string,
): Promise<{ dataUrl: string; fileHash?: string; originalFileHash?: string }> {
  const originalFileHash = row.originalFileHash || (await sha256OfDataUrl(dataUrl)) || undefined;
  let nextDataUrl = dataUrl;

  // Fast uploads store originals immediately. The sorter/background folder now
  // performs the expensive image compression and stored-hash work, then rewrites
  // the blob to the smaller version before OCR. If compression fails, keep the
  // original so no receipt is ever lost.
  if (isImageDataUrl(dataUrl, row.documentName)) {
    try {
      const file = await dataUrlToFile(dataUrl, row.documentName);
      const c = await compressImage(file, { maxWidth: 1600, maxHeight: 1600, quality: 0.78 });
      nextDataUrl = c.base64;
      if (nextDataUrl !== dataUrl) await putFileData(row.id, nextDataUrl);
    } catch {
      nextDataUrl = dataUrl;
    }
  }

  const fileHash = row.fileHash || (await sha256OfDataUrl(nextDataUrl)) || undefined;
  return { dataUrl: nextDataUrl, originalFileHash, fileHash };
}

/**
 * Process all pending receipts in the background. Singleton: a second call while
 * one run is in flight is a no-op (returns immediately). Safe to trigger from
 * multiple mount points / events.
 */
export async function runReceiptSort(): Promise<void> {
  if (running) return;

  const all = await getReceipts();
  const candidates = all.filter((r) => r.aiStatus === 'pending' || isStaleProcessing(r));
  if (candidates.length === 0) return;

  running = true;
  let done = 0;
  let errCount = 0;
  status = { running: true, done: 0, total: candidates.length, errors: 0 };
  emit(true);

  // Buffer extraction results and flush in chunks (one store write per chunk).
  const buffer = new Map<string, Partial<ReceiptRow>>();
  const errors = new Map<string, string>();

  const flush = async (): Promise<void> => {
    if (buffer.size === 0 && errors.size === 0) return;
    const ok = buffer; const bad = errors;
    const okSnapshot = new Map(ok); const badSnapshot = new Map(bad);
    buffer.clear(); errors.clear();
    await updateReceipts((prev) =>
      prev.map((row) => {
        if (okSnapshot.has(row.id)) return applyExtraction(row, okSnapshot.get(row.id)!);
        if (badSnapshot.has(row.id)) {
          return { ...row, aiStatus: 'error', aiError: badSnapshot.get(row.id), aiAttemptedAt: new Date().toISOString() };
        }
        return row;
      }),
    );
    // updateReceipts deliberately doesn't fire the change event; tell open views
    // to reload so the table fills in progressively as each chunk completes.
    try { window.dispatchEvent(new CustomEvent(RECEIPTS_CHANGED_EVENT)); } catch { /* SSR guard */ }
  };

  try {
    await pool(candidates, AI_CONCURRENCY, async (r) => {
      try {
        const dataUrl = await getFileData(r.id);
        if (!dataUrl) {
          errors.set(r.id, 'لا يوجد مرفق');
          errCount += 1;
        } else {
          // throwOnFailure: a transport/parse failure (AI outage, unreadable
          // reply) THROWS → caught below → marked 'error' (reviewable + manual
          // retry), instead of returning {} and being marked 'done' (which would
          // silently abandon real receipts during an outage). A *successful*
          // empty/non-receipt parse returns {} normally → marked 'done' (quota
          // safety, processed at most once).
          const prepared = await optimizeAndHashStoredReceipt(r, dataUrl);
          const ex = await extractReceiptFromDataUrl(prepared.dataUrl, { throwOnFailure: true });
          buffer.set(r.id, {
            ...ex,
            originalFileHash: prepared.originalFileHash,
            fileHash: prepared.fileHash,
          });
        }
      } catch {
        errors.set(r.id, 'فشل التحليل');
        errCount += 1;
      } finally {
        done += 1;
        status.done = done;
        status.errors = errCount;
        emit();
        if (buffer.size + errors.size >= FLUSH_EVERY) await flush();
      }
    });
    await flush();
    // Fill any still-empty sender names from other receipts sharing the same
    // account number (cheap, no AI), matching the manual upload flow.
    try {
      await updateReceipts((prev) => enrichSenderNames(prev, 'senderAccount', 'senderName').rows);
    } catch { /* enrichment is best-effort */ }
    // Post-AI duplicate recheck: skeletal bulk rows entered the store BEFORE the
    // OCR ran, so only file-hash dedup applied at insert. Now that ref / account /
    // party names are filled, re-classify the just-processed rows — logical
    // duplicates are moved to quarantine (and drop out of every total). Best-effort.
    try {
      await reclassifyReceipts(candidates.map((c) => c.id));
    } catch { /* recheck is best-effort; rows stay valid on failure */ }
    // updateReceipts deliberately doesn't fire the change event; tell open views
    // to reload now that this batch is filled.
    try { window.dispatchEvent(new CustomEvent(RECEIPTS_CHANGED_EVENT)); } catch { /* SSR guard */ }
  } finally {
    running = false;
    status = { running: false, done: 0, total: 0, errors: 0 };
    emit(true);
  }
}
