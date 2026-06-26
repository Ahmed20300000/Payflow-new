// ── App lock ──────────────────────────────────────────────────────────────────
// A simple, OFFLINE-FIRST password gate for entering the app. The owner sets
// their own password on first launch; it is required on every fresh entry.
//
// Why client-side (not the server admin password): the entire PayFlow dataset
// lives in the browser (localStorage + IndexedDB) and the owner uses the app on
// a phone where the dev server may be asleep. A server round-trip gate would
// lock the owner out of their OWN local data whenever the server is unreachable.
// So the password is verified locally against a PBKDF2-SHA256 hash — never the
// plaintext — and works with no network at all.
//
// Threat model: casual access prevention (someone picking up the phone). It is
// NOT a defense against a technical attacker with devtools — but such an
// attacker could already read the client-side data directly, so the gate is
// consistent with the app's existing security level.
//
// The hash record is stored under an `aqar*` key so it is carried along by the
// backup/restore + cross-origin migration flow (the owner keeps the same
// password after moving origins). The "unlocked" flag lives in sessionStorage
// so it clears when the tab/PWA is fully closed (re-prompt on next open) but
// survives an accidental in-session reload.

const LOCK_KEY = 'aqar_app_lock_v1';
const UNLOCK_FLAG = 'aqar_app_unlocked_v1'; // sessionStorage only (ephemeral)
const ITERATIONS = 150_000;
export const APP_LOCK_EVENT = 'aqar:applock';
export const MIN_PASSWORD_LENGTH = 4;

type LockRecord = { v: 1; salt: string; hash: string; iters: number };

// ── base64 <-> bytes ───────────────────────────────────────────────────────
function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// PBKDF2-SHA256 → 256-bit derived key, base64-encoded.
async function derive(password: string, salt: Uint8Array, iters: number): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: iters, hash: 'SHA-256' },
    keyMaterial, 256,
  );
  return toB64(new Uint8Array(bits));
}

function readRecord(): LockRecord | null {
  try {
    const raw = localStorage.getItem(LOCK_KEY);
    if (!raw) return null;
    const rec = JSON.parse(raw) as LockRecord;
    if (rec && rec.v === 1 && rec.salt && rec.hash && rec.iters) return rec;
    return null;
  } catch {
    return null;
  }
}

/** True when the owner has set an app password. */
export function isLockConfigured(): boolean {
  return readRecord() !== null;
}

/** True while the current tab/PWA session is unlocked. */
export function isUnlocked(): boolean {
  try {
    return sessionStorage.getItem(UNLOCK_FLAG) === '1';
  } catch {
    return false;
  }
}

function markUnlocked(): void {
  try { sessionStorage.setItem(UNLOCK_FLAG, '1'); } catch { /* private mode */ }
}

/** Lock the app immediately (clears the in-session unlock flag) and notify the gate. */
export function lockApp(): void {
  try { sessionStorage.removeItem(UNLOCK_FLAG); } catch { /* ignore */ }
  try { window.dispatchEvent(new Event(APP_LOCK_EVENT)); } catch { /* SSR */ }
}

/** Set (or replace) the app password and unlock the current session. */
export async function setAppPassword(password: string): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, ITERATIONS);
  const rec: LockRecord = { v: 1, salt: toB64(salt), hash, iters: ITERATIONS };
  localStorage.setItem(LOCK_KEY, JSON.stringify(rec));
  markUnlocked();
}

/** Verify a password against the stored hash. Unlocks the session on success. */
export async function verifyAppPassword(password: string): Promise<boolean> {
  const rec = readRecord();
  if (!rec) return false;
  const candidate = await derive(password, fromB64(rec.salt), rec.iters);
  // Length-safe constant-ish comparison (both are fixed-length base64 of 256 bits).
  if (candidate.length !== rec.hash.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.length; i++) diff |= candidate.charCodeAt(i) ^ rec.hash.charCodeAt(i);
  const ok = diff === 0;
  if (ok) markUnlocked();
  return ok;
}

/** Change the password. Returns false if the current password is wrong. */
export async function changeAppPassword(current: string, next: string): Promise<boolean> {
  const rec = readRecord();
  if (!rec) return false;
  const candidate = await derive(current, fromB64(rec.salt), rec.iters);
  if (candidate !== rec.hash) return false;
  await setAppPassword(next);
  return true;
}
