// ── SmartDocs storage layer ──────────────────────────────────────────────────
// Folders are user-defined templates (e.g. "مرفقات المستندات",
// "مستندات قضية ..."). Each folder owns a list of SmartDoc rows. Metadata
// lives in localStorage; file blobs live in IndexedDB via fileDb.ts.

const FOLDERS_KEY = 'aqar_smartdocs_folders_v1';
const ITEMS_KEY = (folderId: string) => `aqar_smartdocs_items_v1_${folderId}`;
export const DEFAULT_FOLDER_NAME = 'مرفقات المستندات';

export type DocFileType = 'word' | 'pdf' | 'excel' | 'jpg' | 'other';

export interface Folder {
  id: string;
  name: string;
  createdAt: string;
}

export interface SmartDoc {
  id: string;
  folderId: string;
  // AI-extracted metadata (all optional / user-editable).
  title: string;
  entity: string;
  sender: string;
  senderEmail?: string;
  senderPhone?: string;
  senderRole?: string;
  recipient: string;
  recipientEmail?: string;
  recipientPhone?: string;
  recipientRole?: string;
  date: string;          // ISO YYYY-MM-DD
  summaryAr: string;
  summaryEn: string;
  // Content classification produced by the AI extractor.
  // Used to pick rendering hints (e.g. WhatsApp dialogue layout, agreement
  // parties block).
  contentType?: 'email' | 'whatsapp' | 'finance' | 'agreement' | 'doc' | 'other';
  // Important findings the user should notice (risks in financial reports,
  // critical dates, etc.). Rendered as a warning banner in the summary modal.
  alerts?: string[];
  // Financial transaction details — extracted by the AI when the document
  // is a SADAD bill payment, bank transfer, receipt, deposit, etc. Empty
  // for non-financial documents.
  operationType?: string;  // e.g. "حوالة بنكية", "سداد فاتورة", "إيصال"
  amount?: number;         // numeric value
  currency?: string;       // 3-letter code, defaults to "SAR"
  // Agreement-specific structured fields — populated by the AI extractor
  // when contentType === 'agreement'. Surfaced in the "تفاصيل الموضوع"
  // column so the user can see at a glance who is involved without
  // opening the file.
  parties?: { name: string; role: string }[];
  companyName?: string;
  // ── User-managed metadata (filled manually from the categorized tables) ──
  // Never AI-fabricated; stays empty (rendered as "-" / "غير محدد") until the
  // user sets it, or — for the message dates — until an extractor genuinely
  // captures it.
  caseNumber?: string;        // مرتبط بقضية — manual case link
  notes?: string;             // ملاحظات — free text
  emailStatus?: 'read' | 'unread' | 'important' | 'archived'; // حالة الإيميل
  firstMessageDate?: string;  // تاريخ أول رسالة (ISO) — only if extracted
  lastMessageDate?: string;   // تاريخ آخر إرسال (ISO) — only if extracted
  // File metadata.
  fileType: DocFileType;
  originalName: string;
  smartName: string;     // rebuilt label, e.g. "المستند - {title} - {date}.{ext}"
  ext: string;
  mime: string;
  size: number;          // bytes
  createdAt: string;     // ISO timestamp
}

function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

// ── Folders ────────────────────────────────────────────────────────────────
export function getFolders(): Folder[] {
  try {
    const raw = localStorage.getItem(FOLDERS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Folder[]) : [];
    if (parsed.length > 0) return parsed;
    // First-time init: seed the default folder so the page is never empty.
    const seed: Folder = {
      id: uid(),
      name: DEFAULT_FOLDER_NAME,
      createdAt: new Date().toISOString(),
    };
    localStorage.setItem(FOLDERS_KEY, JSON.stringify([seed]));
    return [seed];
  } catch (e) {
    console.error('[smartDocs] failed to read folders', e);
    return [];
  }
}

function persistFolders(folders: Folder[]) {
  try {
    localStorage.setItem(FOLDERS_KEY, JSON.stringify(folders));
  } catch (e) {
    console.error('[smartDocs] failed to persist folders', e);
  }
}

export function createFolder(name: string): Folder {
  const folders = getFolders();
  const f: Folder = {
    id: uid(),
    name: name.trim() || 'مجلد بدون اسم',
    createdAt: new Date().toISOString(),
  };
  persistFolders([f, ...folders]);
  return f;
}

export function renameFolder(id: string, name: string): void {
  const folders = getFolders().map((f) =>
    f.id === id ? { ...f, name: name.trim() || f.name } : f,
  );
  persistFolders(folders);
}

export function deleteFolder(id: string): void {
  const folders = getFolders().filter((f) => f.id !== id);
  persistFolders(folders);
  // Drop the items list too. Caller is responsible for removing IDB blobs.
  try { localStorage.removeItem(ITEMS_KEY(id)); } catch (e) { void e; }
}

// ── Items ──────────────────────────────────────────────────────────────────
export function getItems(folderId: string): SmartDoc[] {
  try {
    const raw = localStorage.getItem(ITEMS_KEY(folderId));
    return raw ? (JSON.parse(raw) as SmartDoc[]) : [];
  } catch (e) {
    console.error('[smartDocs] failed to read items', e);
    return [];
  }
}

export function saveItems(folderId: string, items: SmartDoc[]): void {
  try {
    localStorage.setItem(ITEMS_KEY(folderId), JSON.stringify(items));
  } catch (e) {
    console.error('[smartDocs] failed to persist items', e);
  }
}

// Like saveItems but RE-THROWS on failure. Use this when the caller must know
// whether the write actually landed — e.g. the Drive importer, which must NOT
// mark a source file as imported (and must clean up its blob) if the metadata
// failed to persist (quota exceeded / serialization error). The default
// saveItems swallows errors and is fine for interactive single-row writes.
export function saveItemsOrThrow(folderId: string, items: SmartDoc[]): void {
  localStorage.setItem(ITEMS_KEY(folderId), JSON.stringify(items));
}

export function newDocId(): string {
  return uid();
}

// Patch a single doc's fields in place (read-modify-write) and persist. Used by
// the categorized tables to set user-managed metadata (case link, notes, email
// status) without touching the rest of the row. No-op if the id isn't found.
export function updateItem(folderId: string, id: string, patch: Partial<SmartDoc>): void {
  const items = getItems(folderId);
  const idx = items.findIndex((x) => x.id === id);
  if (idx === -1) return;
  items[idx] = { ...items[idx], ...patch };
  saveItems(folderId, items);
}

// Read every SmartDoc across every folder. The result is also annotated with
// the owning folder name so callers (e.g. the Financials page) can show the
// origin without having to look folders up themselves.
export interface SmartDocWithFolder extends SmartDoc {
  folderName: string;
}

export function getAllItemsAcrossFolders(): SmartDocWithFolder[] {
  const folders = getFolders();
  const out: SmartDocWithFolder[] = [];
  for (const f of folders) {
    for (const it of getItems(f.id)) {
      out.push({ ...it, folderName: f.name });
    }
  }
  return out;
}

// ── Classification helpers ────────────────────────────────────────────────
export function classifyFile(name: string, mime: string): DocFileType {
  const ext = (name.match(/\.([a-zA-Z0-9]{1,6})$/)?.[1] || '').toLowerCase();
  const m = (mime || '').toLowerCase();
  if (m === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (m.includes('word') || ext === 'doc' || ext === 'docx' || ext === 'rtf') return 'word';
  if (
    m.includes('sheet') ||
    m.includes('excel') ||
    m === 'text/csv' ||
    ext === 'xls' || ext === 'xlsx' || ext === 'csv'
  ) return 'excel';
  if (
    m.startsWith('image/') ||
    ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'heic', 'heif'].includes(ext)
  ) return 'jpg';
  return 'other';
}

export function fileExtension(name: string, fallback = 'bin'): string {
  return (name.match(/\.([a-zA-Z0-9]{1,6})$/)?.[1] || fallback).toLowerCase();
}

// Build a meaningful filename from extracted fields, preserving the original
// extension. Stripped of filesystem-reserved chars.
export function smartDocName(d: Pick<SmartDoc, 'title' | 'date' | 'ext' | 'originalName'>): string {
  const sanitize = (s: string) => s.replace(/[\/\\?%*:|"<>]/g, '').trim();
  const title = sanitize(d.title || '') || sanitize(d.originalName.replace(/\.[^.]+$/, '')) || 'مستند';
  const date = (d.date || '').slice(0, 10);
  const parts = ['المستند', title];
  if (date) parts.push(date);
  return `${parts.join(' - ')}.${d.ext || 'bin'}`;
}
