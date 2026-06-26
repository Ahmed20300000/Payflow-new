// ── Guardianship attachments ─────────────────────────────────────────────
// Standalone attachment storage for the Guardianship Payments page. This
// is intentionally NOT tied to SmartDocs: the user wants the guardianship
// page to be a self-contained workspace (one ward, one case file, one set
// of receipts). Each attachment can optionally be linked to a payment row
// via paymentId, so the table can show a 📎 icon next to operations that
// have proof of payment.
//
// Storage:
//   - Metadata (this file's records) → localStorage under STORAGE_KEY
//   - File blobs (base64 dataUrls)   → IndexedDB via fileDb.ts
// We reuse fileDb's IndexedDB store but namespace the IDs with "ga_" so
// they never collide with SmartDocs file IDs (which use uuid/nanoid).

import { putFileData, deleteFileData } from './fileDb';

const STORAGE_KEY = 'aqar.guardianship.attachments.v1';
const ID_PREFIX   = 'ga_';

export interface GuardianshipAttachment {
  id: string;            // unique ID, also the IndexedDB key
  name: string;          // original filename (display)
  mime: string;          // MIME type, used to pick preview mode
  size: number;          // bytes, used for "X KB" display
  addedAt: string;       // ISO timestamp
  paymentId?: string;    // optional link to a GuardianshipPayment.id
  note?: string;         // free-text label entered by the user
}

function read(): GuardianshipAttachment[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function write(list: GuardianshipAttachment[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}

export function getAttachments(): GuardianshipAttachment[] {
  // Newest first — matches the design where the latest receipt sits at
  // the top of the modal list.
  return read().sort((a, b) => b.addedAt.localeCompare(a.addedAt));
}

export function getAttachmentsForPayment(paymentId: string): GuardianshipAttachment[] {
  return read().filter((a) => a.paymentId === paymentId);
}

// Adds a single file. Reads it as a base64 dataUrl (so PDFs and images
// can be re-rendered in an <iframe>/<img>) and persists both records.
// Resolves with the new attachment record.
export async function addAttachment(
  file: File,
  opts: { paymentId?: string; note?: string } = {},
): Promise<GuardianshipAttachment> {
  const id = ID_PREFIX + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const dataUrl = await fileToDataUrl(file);
  await putFileData(id, dataUrl);
  const record: GuardianshipAttachment = {
    id,
    name: file.name,
    mime: file.type || guessMime(file.name),
    size: file.size,
    addedAt: new Date().toISOString(),
    paymentId: opts.paymentId,
    note: opts.note,
  };
  const next = [record, ...read()];
  write(next);
  return record;
}

export async function deleteAttachment(id: string): Promise<void> {
  const next = read().filter((a) => a.id !== id);
  write(next);
  // Best-effort blob cleanup — if it's already gone, that's fine.
  try { await deleteFileData(id); } catch (e) { void e; }
}

// Re-link or re-label an existing attachment without re-uploading.
export function updateAttachment(
  id: string,
  patch: Partial<Pick<GuardianshipAttachment, 'paymentId' | 'note'>>,
): void {
  const list = read();
  const i = list.findIndex((a) => a.id === id);
  if (i < 0) return;
  list[i] = { ...list[i], ...patch };
  write(list);
}

// ── Helpers ──────────────────────────────────────────────────────────────

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload  = () => resolve(String(r.result || ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

function guessMime(name: string): string {
  const ext = name.toLowerCase().split('.').pop() || '';
  if (ext === 'pdf')  return 'application/pdf';
  if (ext === 'png')  return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif')  return 'image/gif';
  return 'application/octet-stream';
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}
