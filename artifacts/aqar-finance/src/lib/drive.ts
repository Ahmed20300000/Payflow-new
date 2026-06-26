// Google Drive sync — fetches the PayFlow Documents tree from the api-server
// and caches the result in localStorage as a backup snapshot.
const STORAGE_KEY = 'payflow_drive_sync_v2';
// API prefix is env-driven for portability. In Replit dev the api-server sits
// behind the shared proxy at `/api-dev-server`; on Hostinger/payflow.art it is
// served directly at `/api`, so set VITE_API_BASE='' at build time there. The
// server mounts the same router under BOTH prefixes (see api-server/app.ts).
const API_PREFIX = (import.meta.env.VITE_API_BASE ?? '/api-dev-server') as string;
const API_BASE = `${API_PREFIX}/api/drive`;
const GOOGLE_BASE = `${API_PREFIX}/api/google`;

export type DriveCategory = 'receipts' | 'statements' | 'photos' | 'documents';

export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  thumbnailLink?: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
  path: string[];
  category: DriveCategory | 'other';
};

export type DriveSnapshot = {
  lastSync: string;
  rootFolderId: string;
  configured?: boolean;
  files: DriveFile[];
};

export type DriveConnectionStatus = {
  connected: boolean;
  email?: string | null;
  scope?: string | null;
  connectedAt?: string | null;
};

export type DriveFolderRef = { id: string; name: string };

export type DriveFolderConfigEntry = {
  id?: number;
  category: DriveCategory;
  folderId: string;
  folderName: string;
  path?: string[];
  enabled?: boolean;
};

// Snapshots are cached per scope: the full walk (no category) lives under
// STORAGE_KEY (used by Cost Centers, which needs receipts+photos together);
// each category-scoped walk lives under its own `${STORAGE_KEY}:<category>` key
// so a documents-only sync never overwrites the full snapshot, and vice-versa.
function snapKey(category?: DriveCategory): string {
  return category ? `${STORAGE_KEY}:${category}` : STORAGE_KEY;
}

export function loadSnapshot(category?: DriveCategory): DriveSnapshot | null {
  try {
    const raw = localStorage.getItem(snapKey(category));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DriveSnapshot;
    // Backwards compat — old shape lacked `files`
    if (!parsed.files) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSnapshot(snap: DriveSnapshot, category?: DriveCategory) {
  try {
    localStorage.setItem(snapKey(category), JSON.stringify(snap));
  } catch {
    // storage full — ignore, refresh will refetch
  }
}

export class DriveError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

// Pass a category to scope the server walk to ONE category's folders (fast — a
// page only needs its own files). No category = the full walk (Cost Centers).
// A hard timeout guards against a slow/large Drive walk hanging the request
// forever — without it, a stuck sync leaves the import bar spinning on "جارٍ
// التحقق من درايف…" and the pull button permanently disabled.
export async function syncFromDrive(
  category?: DriveCategory,
  timeoutMs = 45_000,
): Promise<DriveSnapshot> {
  const q = category ? `?category=${encodeURIComponent(category)}` : '';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let r: Response;
  try {
    r = await fetch(`${API_BASE}/sync${q}`, { credentials: 'include', signal: ctrl.signal });
  } catch (e) {
    // Abort → our timeout fired; surface as a connectivity-class DriveError so
    // the caller shows "retry" instead of implying the Drive account is broken.
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new DriveError('HTTP_TIMEOUT', 'استغرقت المزامنة مع درايف وقتاً طويلاً — أعد المحاولة');
    }
    throw e; // genuine network failure (not a DriveError) → treated as connectivity error
  } finally {
    clearTimeout(timer);
  }
  if (!r.ok) {
    let body: { code?: string; error?: string } = {};
    try { body = await r.json(); } catch { /* not JSON */ }
    throw new DriveError(body.code ?? `HTTP_${r.status}`, body.error ?? `sync failed (${r.status})`);
  }
  const snap = (await r.json()) as DriveSnapshot;
  saveSnapshot(snap, category);
  return snap;
}

// Build a streaming URL for a Drive file (proxied & authenticated by api-server).
export function fileUrl(fileId: string): string {
  return `${API_BASE}/file/${encodeURIComponent(fileId)}`;
}

// ── OAuth connection + folder configuration ────────────────────────────────
// Full-page navigation target that starts the Google consent flow. The server
// redirects back to GOOGLE_POST_AUTH_REDIRECT with ?drive=connected|error.
export function connectDriveUrl(): string {
  return `${GOOGLE_BASE}/connect`;
}

export async function getDriveStatus(): Promise<DriveConnectionStatus> {
  try {
    const r = await fetch(`${GOOGLE_BASE}/status`, { credentials: 'include' });
    if (!r.ok) return { connected: false };
    return (await r.json()) as DriveConnectionStatus;
  } catch {
    return { connected: false };
  }
}

export async function disconnectDrive(): Promise<void> {
  await fetch(`${GOOGLE_BASE}/disconnect`, { method: 'POST', credentials: 'include' });
}

async function jsonOrThrow<T>(r: Response, label: string): Promise<T> {
  if (!r.ok) {
    let body: { code?: string; error?: string } = {};
    try { body = await r.json(); } catch { /* not JSON */ }
    throw new DriveError(body.code ?? `HTTP_${r.status}`, body.error ?? `${label} (${r.status})`);
  }
  return (await r.json()) as T;
}

// List immediate subfolders of `parentId` (default: Drive root) for the picker.
export async function listDriveFolders(
  parentId?: string,
): Promise<{ parentId: string; folders: DriveFolderRef[] }> {
  const q = parentId ? `?parentId=${encodeURIComponent(parentId)}` : '';
  return jsonOrThrow(await fetch(`${API_BASE}/folders${q}`, { credentials: 'include' }), 'folder list failed');
}

// Throws (DriveError) on failure — callers MUST distinguish a load error from an
// empty config, otherwise a transient read failure would render an empty picker
// and a subsequent save would wipe the real server config.
export async function getFolderConfig(): Promise<DriveFolderConfigEntry[]> {
  const data = await jsonOrThrow<{ folders?: DriveFolderConfigEntry[] }>(
    await fetch(`${API_BASE}/folder-config`, { credentials: 'include' }),
    'folder config failed',
  );
  return data.folders ?? [];
}

// Replace the entire folder→category configuration in one PUT.
export async function saveFolderConfig(
  folders: DriveFolderConfigEntry[],
): Promise<{ ok: boolean; count: number }> {
  return jsonOrThrow(
    await fetch(`${API_BASE}/folder-config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ folders }),
    }),
    'save config failed',
  );
}

// ── Per-cost-center matching ───────────────────────────────────────────────
// A file is associated with a cost center if any folder in its path mentions
// the CC code or any meaningful word from the CC name. Files in folders that
// don't mention any CC at all are treated as "global" and shown for every CC.

const STOP_WORDS = new Set([
  'مجلد', 'صور', 'ملف', 'الاعمال', 'أعمال', 'اعمال',
  'حوالات', 'إيصالات', 'ايصالات', 'التحويل', 'تحويل', 'إيصال', 'ايصال',
  'في', 'من', 'إلى', 'الى', 'على', 'و', 'ب', 'ل',
  'بعمارة', 'عمارة', 'برج', 'مبنى', 'شقة',
]);

// Normalise Arabic text: unify alef variants, taa-marbuta, alef-maksura,
// strip tatweel & diacritics. This makes "الإيصال", "الايصال", "الايصاﻝ"
// all compare equal.
function normalizeAr(s: string): string {
  return s
    .toLowerCase()
    .replace(/[ـ]/g, '')             // tatweel
    .replace(/[\u064B-\u065F\u0670]/g, '') // diacritics
    .replace(/[إأآٱ]/g, 'ا')           // alef variants → bare alef
    .replace(/ى/g, 'ي')                // alef-maksura → ya
    .replace(/ة/g, 'ه')                // taa-marbuta → haa
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');
}

function tokens(s: string): string[] {
  return normalizeAr(s)
    .split(/[\s\-_/().،,]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

// Match a code as a whole token, not a loose substring. This avoids
// "01" matching every "2024-01-..." filename. Numeric/short codes are
// only accepted on exact token boundaries.
function pathMentionsCode(path: string[], code: string): boolean {
  const codeNorm = normalizeAr(code.trim());
  if (!codeNorm) return false;
  for (const seg of path) {
    const segNorm = normalizeAr(seg);
    // Exact whole-token match (split on punctuation/space)
    const parts = segNorm.split(/[\s\-_/().،,]+/);
    if (parts.includes(codeNorm)) return true;
    // For longer codes (≥4 chars), substring is OK — false-positive risk is low.
    if (codeNorm.length >= 4 && segNorm.includes(codeNorm)) return true;
  }
  return false;
}

function pathMentionsCC(path: string[], code: string, name: string): boolean {
  if (pathMentionsCode(path, code)) return true;
  const ccTokens = new Set(tokens(name));
  if (ccTokens.size === 0) return false;
  for (const seg of path) {
    const segTokens = tokens(seg);
    for (const t of segTokens) {
      if (ccTokens.has(t)) return true;
      // Substring fallback for partial property names (e.g. "السامر" in
      // "بعمارة السامر") — only for tokens long enough that collisions are unlikely.
      for (const ct of ccTokens) {
        if (ct.length >= 4 && (t.includes(ct) || ct.includes(t))) return true;
      }
    }
  }
  return false;
}

// True when the file's path doesn't mention ANY cost center — treat as global pool.
function isGlobalPath(path: string[], allCenters: { code: string; name: string }[]): boolean {
  return !allCenters.some((cc) => pathMentionsCC(path, cc.code, cc.name));
}

export type CCFiles = { receipts: DriveFile[]; photos: DriveFile[] };

export function filesForCC(
  snap: DriveSnapshot | null,
  cc: { code: string; name: string },
  allCenters: { code: string; name: string }[]
): CCFiles {
  if (!snap) return { receipts: [], photos: [] };
  const matched = snap.files.filter((f) => {
    if (pathMentionsCC(f.path, cc.code, cc.name)) return true;
    if (isGlobalPath(f.path, allCenters)) return true;
    return false;
  });
  return {
    receipts: matched.filter((f) => f.category === 'receipts'),
    photos: matched.filter((f) => f.category === 'photos'),
  };
}
