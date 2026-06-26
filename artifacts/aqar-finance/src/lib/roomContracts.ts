// ── Room contracts ───────────────────────────────────────────────────────
// Apartment 301 (شقة 3) was sub-divided into five student rooms (طالبات):
// rooms 301 → 305. Each room has its own lease contract, uploaded by the
// landlord. We track these separately from the main Tenant table because
// they share a single parent unit and don't have full tenant profiles —
// just a contract file + a few metadata fields.
//
// Storage:
//   - Metadata (this file's records) → localStorage under STORAGE_KEY
//   - File blobs (base64 dataUrls)   → IndexedDB via fileDb.ts
// IDs are namespaced with "rc_" so they never collide with SmartDocs
// or guardianship attachments inside the shared IndexedDB store.

import { putFileData, deleteFileData } from './fileDb';

const STORAGE_KEY = 'aqar.room.contracts.v1';
const ID_PREFIX   = 'rc_';

export interface RoomContract {
  id: string;            // unique ID, also the IndexedDB key for the file blob
  roomNumber: string;    // e.g. "301", "302" … "305"
  parentUnit: string;    // parent apartment unit number (e.g. "301")
  fileName: string;      // original filename (display)
  mime: string;          // MIME type, used to pick preview mode
  size: number;          // bytes, used for "X KB" display
  uploadedAt: string;    // ISO timestamp
  tenantName?: string;   // optional — name of the student renting the room
  monthlyRent?: number;  // optional — monthly rent in SAR
  note?: string;         // free-text note
}

function read(): RoomContract[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function write(list: RoomContract[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}

export function getRoomContracts(): RoomContract[] {
  return read();
}

export function getRoomContract(roomNumber: string): RoomContract | undefined {
  // Each room has at most one active contract record. If multiple exist for
  // the same room number (e.g. legacy data), return the newest.
  return read()
    .filter((c) => c.roomNumber === roomNumber)
    .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))[0];
}

// Adds (or replaces) the contract for a single room. Reads the file as a
// base64 dataUrl so PDFs/images can be re-rendered later, and persists both
// the metadata record and the blob. If a previous contract exists for the
// same room, its blob is removed first to avoid orphaned IndexedDB entries.
export async function addRoomContract(
  file: File,
  opts: {
    roomNumber: string;
    parentUnit: string;
    tenantName?: string;
    monthlyRent?: number;
    note?: string;
  },
): Promise<RoomContract> {
  // Remove any prior contract for this room (single active contract per room).
  const existing = read().filter((c) => c.roomNumber === opts.roomNumber);
  for (const old of existing) {
    try { await deleteFileData(old.id); } catch (e) { void e; }
  }

  const id = ID_PREFIX + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const dataUrl = await fileToDataUrl(file);
  await putFileData(id, dataUrl);

  const record: RoomContract = {
    id,
    roomNumber: opts.roomNumber,
    parentUnit: opts.parentUnit,
    fileName: file.name,
    mime: file.type || guessMime(file.name),
    size: file.size,
    uploadedAt: new Date().toISOString(),
    tenantName: opts.tenantName,
    monthlyRent: opts.monthlyRent,
    note: opts.note,
  };

  const next = [record, ...read().filter((c) => c.roomNumber !== opts.roomNumber)];
  write(next);
  return record;
}

export async function deleteRoomContract(id: string): Promise<void> {
  const next = read().filter((c) => c.id !== id);
  write(next);
  try { await deleteFileData(id); } catch (e) { void e; }
}

// Re-label / re-link metadata without re-uploading the file.
export function updateRoomContract(
  id: string,
  patch: Partial<Pick<RoomContract, 'tenantName' | 'monthlyRent' | 'note'>>,
): void {
  const list = read();
  const i = list.findIndex((c) => c.id === id);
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

// Standard list of rooms inside the sub-divided apartment 301. Kept here so
// any page (Revenues, Tenants, future Reports) can render the same set.
export const STUDENT_ROOMS: { roomNumber: string; parentUnit: string; label: string }[] = [
  { roomNumber: '301', parentUnit: '301', label: 'غرفة 301' },
  { roomNumber: '302', parentUnit: '301', label: 'غرفة 302' },
  { roomNumber: '303', parentUnit: '301', label: 'غرفة 303' },
  { roomNumber: '304', parentUnit: '301', label: 'غرفة 304' },
  { roomNumber: '305', parentUnit: '301', label: 'غرفة 305' },
];
