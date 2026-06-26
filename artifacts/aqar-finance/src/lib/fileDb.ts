// ── IndexedDB file-data store ────────────────────────────────────────────────
// Stores base64 file content keyed by file ID.
// localStorage is limited to ~5 MB; IndexedDB handles hundreds of MB.

const DB_NAME = 'aqar_file_store';
const STORE   = 'files';
const META_STORE = 'meta';
const VERSION = 2;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      // Idempotent: only create stores that don't already exist so a v1 DB
      // (which only has `files`) upgrades to v2 without losing existing blobs.
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}

export async function putFileData(id: string, data: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(data, id);
    tx.oncomplete = () => resolve();
    tx.onerror    = () => reject(tx.error);
  });
}

export async function getFileData(id: string): Promise<string | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(id);
    req.onsuccess = () => resolve((req.result as string) ?? null);
    req.onerror   = () => reject(req.error);
  });
}

export async function deleteFileData(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror    = () => reject(tx.error);
  });
}

export async function deleteFilesData(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx    = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    ids.forEach(id => store.delete(id));
    tx.oncomplete = () => resolve();
    tx.onerror    = () => reject(tx.error);
  });
}

// Returns the set of ids that currently have a file blob, WITHOUT loading any
// blob values. Uses getAllKeys so it stays memory-safe across thousands of
// attachments (the whole reason blobs live in IDB, not localStorage).
export async function listFileIds(): Promise<Set<string>> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAllKeys();
    req.onsuccess = () => resolve(new Set((req.result as IDBValidKey[]).map(String)));
    req.onerror   = () => reject(req.error);
  });
}

// ── Generic key/value meta store ─────────────────────────────────────────────
// Holds structured JSON (objects/arrays) keyed by a string. Used for large
// metadata collections (e.g. transfer-receipt rows) that outgrow localStorage's
// ~5 MB origin quota. IndexedDB stores values via structured clone, so plain
// arrays/objects round-trip without manual JSON.stringify.

export async function putKV(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readwrite');
    tx.objectStore(META_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror    = () => reject(tx.error);
  });
}

export async function getKV<T = unknown>(key: string): Promise<T | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(META_STORE, 'readonly').objectStore(META_STORE).get(key);
    req.onsuccess = () => resolve((req.result as T) ?? null);
    req.onerror   = () => reject(req.error);
  });
}

// ── Full database dump / restore (cross-origin migration) ────────────────────
// Exports/imports every object store so PayFlow's file blobs (`files`) and
// metadata collections (`meta`) can be carried to a new origin (e.g.
// payflow.art) without data loss. All keys in this app are strings, so they
// JSON round-trip safely.

export interface IdbRow { key: IDBValidKey; value: unknown }
export interface IdbDump { [storeName: string]: IdbRow[] }

const ALL_STORES = [STORE, META_STORE];

export async function countAll(): Promise<{ files: number; meta: number }> {
  const db = await openDb();
  const count = (name: string) =>
    new Promise<number>((resolve, reject) => {
      const req = db.transaction(name, 'readonly').objectStore(name).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
    });
  return { files: await count(STORE), meta: await count(META_STORE) };
}

export async function dumpAll(): Promise<IdbDump> {
  const db = await openDb();
  const out: IdbDump = {};
  for (const name of ALL_STORES) {
    out[name] = await new Promise<IdbRow[]>((resolve, reject) => {
      const rows: IdbRow[] = [];
      const req = db.transaction(name, 'readonly').objectStore(name).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) { rows.push({ key: cursor.key, value: cursor.value }); cursor.continue(); }
        else resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  }
  return out;
}

export async function restoreAll(
  dump: IdbDump,
  mode: 'merge' | 'replace' = 'merge',
): Promise<{ written: number; skipped: number }> {
  // openDb() creates both stores on a fresh origin via onupgradeneeded.
  const db = await openDb();
  let written = 0, skipped = 0;
  for (const name of ALL_STORES) {
    const rows = dump[name];
    if (!rows || !rows.length) continue;

    // In merge mode, never overwrite a key that already exists locally so a
    // restore can't clobber newer data on this origin.
    const existing = new Set<string>();
    if (mode === 'merge') {
      await new Promise<void>((resolve, reject) => {
        const req = db.transaction(name, 'readonly').objectStore(name).openKeyCursor();
        req.onsuccess = () => {
          const c = req.result;
          if (c) { existing.add(String(c.key)); c.continue(); } else resolve();
        };
        req.onerror = () => reject(req.error);
      });
    }

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(name, 'readwrite');
      const store = tx.objectStore(name);
      for (const row of rows) {
        if (mode === 'merge' && existing.has(String(row.key))) { skipped++; continue; }
        store.put(row.value, row.key);
        written++;
      }
      tx.oncomplete = () => resolve();
      tx.onerror    = () => reject(tx.error);
    });
  }
  return { written, skipped };
}

// Wipe both object stores. Used by the rollback path to return a fresh origin
// to its pre-import (empty/snapshot) state before re-applying a snapshot.
export async function clearStores(): Promise<void> {
  const db = await openDb();
  for (const name of ALL_STORES) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(name, 'readwrite');
      tx.objectStore(name).clear();
      tx.oncomplete = () => resolve();
      tx.onerror    = () => reject(tx.error);
    });
  }
}
