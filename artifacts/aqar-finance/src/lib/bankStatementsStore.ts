// ── Bank-statements store ────────────────────────────────────────────────────
// Single source of truth for bank-statement SOURCES (uploaded files) and their
// parsed TRANSACTION ROWS. Both arrays are persisted in IndexedDB (lib/fileDb
// meta store) — never localStorage — so the page can hold many thousands of rows
// without hitting the ~5 MB localStorage ceiling. The original file blob lives in
// the IndexedDB `files` store keyed by the file id (via putFileData) and is never
// embedded in the metadata arrays.
//
// Every write is a *serialized read-modify-write* against the latest persisted
// store (see `enqueue`), mirroring receiptsStore, so a writer holding a stale
// in-memory snapshot can never clobber rows another upload just added.

import { getKV, putKV, putFileData, deleteFileData } from './fileDb';

export interface BankStatementFile {
  id: string;
  fileName: string;
  mime: string;
  bankName?: string;
  accountLabel?: string;
  accountHolder?: string;  // statement owner's name (read from page-1 header)
  accountNumber?: string;  // statement account number (read from page-1 header)
  iban?: string;           // statement IBAN (read from page-1 header)
  uploadedAt: string;
  rowCount: number;
  sourceDriveId?: string;  // Google Drive fileId this statement was imported from
  sourceDriveUrl?: string; // Drive webViewLink — open the original in Drive
  fileHash?: string;       // SHA-256 of the original bytes — blocks re-uploading the SAME statement file
}

export interface BankStatementRow {
  id: string;
  fileId: string;       // links the row back to its source BankStatementFile
  date: string;         // YYYY-MM-DD (Gregorian)
  description: string;
  debit: number;        // outgoing amount, 0 when none
  credit: number;       // incoming amount, 0 when none
  balance: number;      // running balance, 0 when not present
  referenceNumber: string;
  counterparty: string;
  counterpartyAccount: string;
  operationType?: string;  // نوع العملية (حوالة صادرة/واردة/سداد/مشتريات) — user-set override; derived from `description` when empty
  createdAt: string;
}

const FILES_KEY = 'bank_statement_files';
const ROWS_KEY = 'bank_statement_rows';
export const BANK_STATEMENTS_CHANGED_EVENT = 'aqar:bank-statements-changed';

// Serialize every read-modify-write so concurrent callers can't clobber each
// other's writes against the single-key arrays.
let writeChain: Promise<unknown> = Promise.resolve();
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn, fn);
  writeChain = run.catch(() => {});
  return run as Promise<T>;
}

async function readFilesLatest(): Promise<BankStatementFile[]> {
  const v = await getKV<BankStatementFile[]>(FILES_KEY);
  return Array.isArray(v) ? v : [];
}
async function readRowsLatest(): Promise<BankStatementRow[]> {
  const v = await getKV<BankStatementRow[]>(ROWS_KEY);
  return Array.isArray(v) ? v : [];
}
async function persistFiles(files: BankStatementFile[]): Promise<BankStatementFile[]> {
  await putKV(FILES_KEY, files);
  return files;
}
async function persistRows(rows: BankStatementRow[]): Promise<BankStatementRow[]> {
  await putKV(ROWS_KEY, rows);
  return rows;
}

function notifyChanged() {
  try { window.dispatchEvent(new CustomEvent(BANK_STATEMENTS_CHANGED_EVENT)); } catch { /* SSR guard */ }
}

export async function getBankStatements(): Promise<{ files: BankStatementFile[]; rows: BankStatementRow[] }> {
  return enqueue(async () => {
    const [files, rows] = await Promise.all([readFilesLatest(), readRowsLatest()]);
    return { files, rows };
  });
}

// Register a new source file (metadata) and persist its original blob under the
// file id. The blob is kept even if the meta already exists, so a re-upload never
// loses the bytes. Returns the merged files array.
export async function addBankStatementFile(meta: BankStatementFile, blobDataUrl?: string): Promise<BankStatementFile[]> {
  const result = await enqueue(async () => {
    if (blobDataUrl) { try { await putFileData(meta.id, blobDataUrl); } catch { /* keep meta even if blob write fails */ } }
    const files = await readFilesLatest();
    if (files.some(f => f.id === meta.id)) return files;
    return persistFiles([meta, ...files]);
  });
  notifyChanged();
  return result;
}

// Append a batch of rows in ONE serialized write. Callers buffer rows and flush
// in chunks (≈25–50) to keep the whole-array rewrite cost bounded during a large
// multi-file ingest. Returns the merged rows array.
export async function appendBankStatementRows(newRows: BankStatementRow[]): Promise<BankStatementRow[]> {
  return enqueue(async () => {
    const rows = await readRowsLatest();
    if (!newRows.length) return rows;
    return persistRows([...rows, ...newRows]);
  });
}

// Serialized RMW over the rows array (used for edits/masking-safe updates).
export async function updateBankStatementRows(
  updater: (prev: BankStatementRow[]) => BankStatementRow[],
): Promise<BankStatementRow[]> {
  const result = await enqueue(async () => persistRows(updater(await readRowsLatest())));
  notifyChanged();
  return result;
}

// Update the cached rowCount on a file once its rows have been ingested.
export async function setBankStatementFileRowCount(fileId: string, rowCount: number): Promise<void> {
  await enqueue(async () => {
    const files = await readFilesLatest();
    return persistFiles(files.map(f => (f.id === fileId ? { ...f, rowCount } : f)));
  });
  notifyChanged();
}

// Patch a statement file's metadata (e.g. header fields extracted from page 1).
export async function updateBankStatementFile(fileId: string, patch: Partial<BankStatementFile>): Promise<void> {
  await enqueue(async () => {
    const files = await readFilesLatest();
    return persistFiles(files.map(f => (f.id === fileId ? { ...f, ...patch } : f)));
  });
  notifyChanged();
}

// Delete a source file together with all of its rows and its original blob.
export async function deleteBankStatementFile(fileId: string): Promise<{ files: BankStatementFile[]; rows: BankStatementRow[] }> {
  const result = await enqueue(async () => {
    const [files, rows] = await Promise.all([readFilesLatest(), readRowsLatest()]);
    const nextFiles = files.filter(f => f.id !== fileId);
    const nextRows = rows.filter(r => r.fileId !== fileId);
    await persistFiles(nextFiles);
    await persistRows(nextRows);
    try { await deleteFileData(fileId); } catch { /* ignore */ }
    return { files: nextFiles, rows: nextRows };
  });
  notifyChanged();
  return result;
}

// Wipe every statement file, row and blob.
export async function clearBankStatements(): Promise<void> {
  await enqueue(async () => {
    const files = await readFilesLatest();
    await persistFiles([]);
    await persistRows([]);
    for (const f of files) { try { await deleteFileData(f.id); } catch { /* ignore */ } }
  });
  notifyChanged();
}
