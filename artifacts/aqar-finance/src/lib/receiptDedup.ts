// ── Receipt duplicate-prevention engine ──────────────────────────────────────
// Pure, SOURCE-AGNOSTIC dedup layer for transfer receipts. Given the existing
// receipts (as a prebuilt index) and a candidate row, it decides
// new / duplicate / review and returns an Arabic reason + a pointer to the
// matched original. It performs NO IO and holds NO state, so it can run at every
// upload surface (manual, Google Drive, future OneDrive) identically.
//
// ZERO-FABRICATION: the engine never invents data and never guesses. A weak /
// empty candidate is always 'new'. Losing a real transfer (false-positive
// duplicate) is far worse than keeping a duplicate the owner can remove, so
// every "duplicate" tier requires an EXACT, high-confidence signature.
//
// Match strength, strongest → weakest:
//   1. file hash   — identical bytes (original pre-compression OR stored image) → duplicate
//   2. drive id    — same Google Drive source file                             → duplicate
//   3. reference   — displayed ref tail (last 9 digits) + amount + date        → duplicate
//   4. accounts    — sender + beneficiary last-9 (≥4 digits) + amount + date   → duplicate
//   5. parties     — sender + beneficiary names + amount + date                → duplicate (needs BOTH names)
//   6. review      — same ref tail but amount/date differ (ambiguous)          → review
// Everything else → new.

import { normalizeAccount, maskTail } from './financialDisplay';
import type { ReceiptRow } from './receiptsStore';

export type DedupStatus = 'new' | 'duplicate' | 'review';
export type DedupMatchType = 'file' | 'drive' | 'reference' | 'account' | 'party' | 'review';

export interface DedupResult {
  status: DedupStatus;
  reason: string;                 // Arabic, human-readable
  matchType?: DedupMatchType;
  matchedReceiptId?: string;      // id of the original (already-stored) receipt
  matchedSummary?: string;        // short Arabic description of the original
  matchedUploadedAt?: string;     // createdAt of the original (prior upload date)
}

// A candidate is any partial receipt — skeletal rows uploaded before OCR carry
// only the file hashes; fully-extracted rows carry the metadata too.
export type DedupCandidate = Partial<ReceiptRow> & {
  fileHash?: string;
  originalFileHash?: string;
};

// ── Normalization ────────────────────────────────────────────────────────────
// Arabic combining marks + tatweel that must not break name matching.
const NAME_NOISE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED\u0640]/g;

export function normName(s: string | null | undefined): string {
  if (!s) return '';
  return s.replace(NAME_NOISE, '').trim().toLowerCase().replace(/\s+/g, ' ');
}

// Amount as integer halalah so float drift (1234.5599999) never splits a match.
export function amountKey(amount: number | null | undefined): string {
  if (!amount || amount <= 0 || !Number.isFinite(amount)) return '';
  return String(Math.round(amount * 100));
}

export function dateKey(date: string | null | undefined): string {
  return (date || '').slice(0, 10);
}

// Last-9 digits of a reference, MATCHING what the table actually shows. Returns
// null for non-numeric / too-short / all-same-digit refs (e.g. the synthetic
// base36 fallbacks stored when OCR finds no reference) so those never anchor a
// match. See memory: receipt referenceNumber may hold synthetic ids.
export function refTail(ref: string | null | undefined): string | null {
  const r = normalizeAccount(ref);
  if (!/^[0-9]{6,}$/.test(r)) return null;
  if (/^(\d)\1+$/.test(r)) return null;
  return r.length > 9 ? r.slice(-9) : r;
}

// Last-9 digits of an account, but only when there are at least 4 digits to go
// on. A 1–3 digit fragment is too weak a signature: paired with amount+date it
// could falsely merge two unrelated transfers, so we drop it (returns '').
function acctTail(v: string | null | undefined): string {
  const t = maskTail(v, 9);
  return t.length >= 4 ? t : '';
}

function fmtAmount(n: number): string {
  try { return n.toLocaleString('en-US', { maximumFractionDigits: 2 }); } catch { return String(n); }
}

// Short Arabic one-liner describing a stored receipt, shown in dup messages.
export function summarize(r: ReceiptRow): string {
  const bits: string[] = [];
  const s = (r.senderName || '').trim();
  const rc = (r.recipientName || '').trim();
  if (s || rc) bits.push(`من ${s || '—'} إلى ${rc || '—'}`);
  if (r.amount > 0) bits.push(`${fmtAmount(r.amount)} ر.س`);
  if (r.date) bits.push(dateKey(r.date));
  return bits.join(' · ') || 'إيصال غير مكتمل البيانات';
}

// ── Index ────────────────────────────────────────────────────────────────────
export interface DedupIndex {
  byFileHash: Map<string, ReceiptRow>;  // original + stored hashes both land here
  byDrive: Map<string, ReceiptRow>;
  byRefSig: Map<string, ReceiptRow>;    // refTail | amount | date
  byAcctSig: Map<string, ReceiptRow>;   // saTail | raTail | amount | date
  byPartySig: Map<string, ReceiptRow>;  // sn | rn | amount | date
  byRefTail: Map<string, ReceiptRow>;   // refTail → first row (review fallback)
}

const refSig = (tail: string, amount: string, date: string) => `${tail}|${amount}|${date}`;
const acctSig = (sa: string, ra: string, amount: string, date: string) => `${sa}|${ra}|${amount}|${date}`;
const partySig = (sn: string, rn: string, amount: string, date: string) =>
  `${sn}|${rn}|${amount}|${date}`;

function emptyIndex(): DedupIndex {
  return {
    byFileHash: new Map(), byDrive: new Map(), byRefSig: new Map(),
    byAcctSig: new Map(), byPartySig: new Map(), byRefTail: new Map(),
  };
}

// Register a stored receipt into the index. First-writer-wins on every key so a
// match always points at the EARLIEST receipt (the true original).
export function addToIndex(idx: DedupIndex, r: ReceiptRow): void {
  const once = (m: Map<string, ReceiptRow>, k: string | null | undefined) => {
    if (k && !m.has(k)) m.set(k, r);
  };
  const c = r as DedupCandidate;
  once(idx.byFileHash, c.originalFileHash);
  once(idx.byFileHash, c.fileHash);
  once(idx.byDrive, (r.sourceDriveId || '').trim() || undefined);
  const amount = amountKey(r.amount);
  const date = dateKey(r.date);
  const tail = refTail(r.referenceNumber);
  if (tail) once(idx.byRefTail, tail);
  if (amount && date) {
    if (tail) once(idx.byRefSig, refSig(tail, amount, date));
    const sa = acctTail(r.senderAccount), ra = acctTail(r.recipientAccount);
    if (sa && ra) once(idx.byAcctSig, acctSig(sa, ra, amount, date));
    const sn = normName(r.senderName), rn = normName(r.recipientName);
    if (sn && rn) once(idx.byPartySig, partySig(sn, rn, amount, date));
  }
}

export function buildIndex(existing: Iterable<ReceiptRow>): DedupIndex {
  const idx = emptyIndex();
  // Index OLDEST-first so first-writer-wins (in addToIndex) makes every match
  // point at the EARLIEST receipt — the true original — regardless of the order
  // the caller passes rows in (the store keeps them newest-first).
  const rows = [...existing].sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  for (const r of rows) addToIndex(idx, r);
  return idx;
}

// ── Classify ─────────────────────────────────────────────────────────────────
export function classify(cand: DedupCandidate, idx: DedupIndex): DedupResult {
  const dup = (matchType: DedupMatchType, reason: string, m: ReceiptRow): DedupResult => ({
    status: 'duplicate', matchType, reason,
    matchedReceiptId: m.id, matchedSummary: summarize(m), matchedUploadedAt: m.createdAt,
  });

  // 1. Exact file identity — strongest, zero false-positive risk.
  const fh = cand.originalFileHash;
  const sh = cand.fileHash;
  if (fh && idx.byFileHash.has(fh)) {
    return dup('file', 'نفس ملف الإيصال تم رفعه من قبل (تطابق بصمة الملف الأصلي).', idx.byFileHash.get(fh)!);
  }
  if (sh && idx.byFileHash.has(sh)) {
    return dup('file', 'نفس صورة الإيصال تم رفعها من قبل (تطابق بصمة الصورة).', idx.byFileHash.get(sh)!);
  }

  // 2. Same Google Drive source file.
  const drive = (cand.sourceDriveId || '').trim();
  if (drive && idx.byDrive.has(drive)) {
    return dup('drive', 'نفس ملف Google Drive تم استيراده من قبل.', idx.byDrive.get(drive)!);
  }

  // Metadata tiers all require a real amount + date.
  const amount = amountKey(cand.amount);
  const date = dateKey(cand.date);
  const tail = refTail(cand.referenceNumber);

  if (amount && date) {
    // 3. Displayed reference tail + amount + date.
    if (tail) {
      const m = idx.byRefSig.get(refSig(tail, amount, date));
      if (m) return dup('reference', `رقم مرجع مطابق (${tail}) بنفس المبلغ والتاريخ.`, m);
    }
    // 4. Both account tails + amount + date.
    const sa = acctTail(cand.senderAccount), ra = acctTail(cand.recipientAccount);
    if (sa && ra) {
      const m = idx.byAcctSig.get(acctSig(sa, ra, amount, date));
      if (m) return dup('account', 'نفس حسابي المُحوِّل والمستفيد بنفس المبلغ والتاريخ.', m);
    }
    // 5. Both party names + amount + date (needs BOTH names — single-name overlap
    //    is NOT enough; different transfers share one party all the time).
    const sn = normName(cand.senderName), rn = normName(cand.recipientName);
    if (sn && rn) {
      const m = idx.byPartySig.get(partySig(sn, rn, amount, date));
      if (m) return dup('party', 'نفس المُحوِّل والمستفيد بنفس المبلغ والتاريخ.', m);
    }
  }

  // 6. Review — the displayed reference tail matches an existing receipt but the
  //    amount OR date differs. Could be OCR noise on one of them, or a genuinely
  //    different transfer that happens to share the last 9 ref digits. We don't
  //    quarantine (might be real) but we DON'T count it until the owner reviews.
  if (tail) {
    const m = idx.byRefTail.get(tail);
    if (m) {
      const mAmount = amountKey(m.amount), mDate = dateKey(m.date);
      const amountDiffers = !!amount && !!mAmount && amount !== mAmount;
      const dateDiffers = !!date && !!mDate && date !== mDate;
      if (amountDiffers || dateDiffers) {
        return {
          status: 'review', matchType: 'review',
          reason: `رقم المرجع (${tail}) مطابق لإيصال آخر لكن المبلغ أو التاريخ مختلف — يُرجى المراجعة.`,
          matchedReceiptId: m.id, matchedSummary: summarize(m), matchedUploadedAt: m.createdAt,
        };
      }
    }
  }

  return { status: 'new', reason: '' };
}

// Classify a whole batch in one pass, ALSO catching duplicates WITHIN the batch
// (e.g. the same file picked twice): each new/review candidate is folded into the
// index so a later identical candidate in the same batch matches it. Only
// candidates carrying an `id` are folded (they're the ones that will persist).
export function classifyBatch(
  candidates: DedupCandidate[],
  existing: Iterable<ReceiptRow>,
): DedupResult[] {
  const idx = buildIndex(existing);
  const out: DedupResult[] = [];
  for (const c of candidates) {
    const res = classify(c, idx);
    out.push(res);
    if (res.status !== 'duplicate' && c.id) addToIndex(idx, c as ReceiptRow);
  }
  return out;
}

// ── Hashing ──────────────────────────────────────────────────────────────────
function toHex(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
  return s;
}

export async function sha256OfBytes(bytes: ArrayBuffer | Uint8Array): Promise<string | null> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle) return null;
    let buf: ArrayBuffer;
    if (bytes instanceof Uint8Array) {
      buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    } else {
      buf = bytes;
    }
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return toHex(digest);
  } catch { return null; }
}

// Hash the ORIGINAL picked bytes (pre-compression) — the most reliable identity
// for "the owner uploaded this exact file before".
export async function sha256OfBlob(blob: Blob): Promise<string | null> {
  try { return await sha256OfBytes(await blob.arrayBuffer()); } catch { return null; }
}

// Hash a stored dataURL (post-compression image, or a fetched Drive blob encoded
// as a dataURL). Decodes base64 payloads to their real bytes before hashing so
// two stores of the same compressed image collide.
export async function sha256OfDataUrl(dataUrl: string): Promise<string | null> {
  try {
    if (!dataUrl) return null;
    const comma = dataUrl.indexOf(',');
    const meta = comma >= 0 ? dataUrl.slice(0, comma) : '';
    const payload = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
    if (comma < 0 || /;base64/i.test(meta)) {
      const bin = atob(payload);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return await sha256OfBytes(bytes);
    }
    return await sha256OfBytes(new TextEncoder().encode(decodeURIComponent(payload)));
  } catch { return null; }
}
