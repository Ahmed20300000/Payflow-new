// ── Bank-statement extraction ────────────────────────────────────────────────
// `extractStatementRows(file)` turns one uploaded bank statement (Excel / PDF /
// image) into structured transaction rows: { date, description, debit, credit,
// balance, referenceNumber, counterparty, counterpartyAccount }.
//
// Strategy: Excel is parsed CLIENT-SIDE first (SheetJS → TSV) and PDFs are read
// client-side via pdf.js text layer; the resulting plain text is then sent to the
// AI contract for structuring. Scanned PDFs (no useful text layer) and images
// fall back to the vision contract. This keeps the binary on the device and only
// ships the extracted text/page image to the model.
//
// IMPORTANT — why this is chunked: a single AI call cannot reliably emit hundreds
// of transactions. Empirically, large inputs (e.g. a 500-row statement) make the
// model silently return only a handful of rows (≈10) or truncate the JSON, so a
// whole multi-page statement looked like it "failed to upload". We therefore split
// the statement into page-sized chunks (≈8k chars each), run several AI calls in
// parallel, then merge + de-duplicate. Each call stays well inside the token
// budget, one bad page never kills the rest, and coverage is complete.

import * as XLSX from 'xlsx';
import * as pdfjsLib from 'pdfjs-dist';

// pdf.js needs its worker configured before getDocument() will run. This module
// is loaded directly by the Bank Statements page, which does NOT import any of
// the other pdf.js-using modules (docExtract/Expenses/Tenants), so without this
// line the worker is unset on that page and every PDF parse throws — making it
// look like PDFs are "rejected" while Excel (no pdf.js) still works. Idempotent.
pdfjsLib.GlobalWorkerOptions.workerSrc = import.meta.env.BASE_URL + 'pdf.worker.min.mjs';

export interface BankStatementParsedRow {
  date: string;
  description: string;
  debit: number;
  credit: number;
  balance: number;
  referenceNumber: string;
  counterparty: string;
  counterpartyAccount: string;
}

// Statement-level header info read from PAGE 1 (the account-holder block), as
// opposed to the per-transaction counterparty. This is the "صاحب الكشف ورقم
// الحساب" the user expects to see — distinct from the المحوّل of each movement.
export interface BankStatementHeader {
  accountHolder: string;  // اسم صاحب الحساب / Customer Name
  accountNumber: string;  // رقم الحساب
  iban: string;           // رقم الآيبان
  bankName: string;       // اسم البنك
}

export type ExtractProgress = (done: number, total: number) => void;

const AI_ENDPOINT = '/api-dev-server/api/ai/chat';

// Tuning. Each AI call gets at most CHUNK_CHARS of text. This is deliberately
// SMALL: empirically the model stops after ≈20-40 rows on a long list even when
// told "extract every row", so a big chunk silently loses transactions (the
// "كشف الحساب يسحب 20 أو 40 عملية فقط" bug). A ~2.8k-char chunk holds ≈30-45 rows
// — few enough that the model emits them ALL — and many small chunks run in
// parallel + merge, so total coverage is complete. MAX_TEXT_PAGES /
// MAX_VISION_PAGES bound runaway work on very large PDFs.
const CHUNK_CHARS = 2800;
const CHUNK_CONCURRENCY = 5;
const MAX_TEXT_PAGES = 60;
const MAX_VISION_PAGES = 20;

const EMPTY_TOKENS = new Set(['', 'فارغ', 'غير محدد', 'غير معروف', 'لا يوجد', 'لايوجد', '-', '—', '–', 'null', 'undefined', 'n/a', 'na', 'none']);
function cleanStr(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v).trim();
  return EMPTY_TOKENS.has(s.toLowerCase()) ? '' : s;
}
function cleanNum(v: unknown): number {
  if (v === null || v === undefined || v === '') return 0;
  // Normalise Arabic-Indic / Persian digits and strip thousands separators.
  const ascii = String(v).replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (ch) => {
    const code = ch.charCodeAt(0);
    return code >= 0x0660 && code <= 0x0669 ? String(code - 0x0660) : String(code - 0x06f0);
  });
  const n = parseFloat(ascii.replace(/[,\s]/g, '').replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? Math.abs(n) : 0;
}

// Run an async worker over items with a bounded concurrency window.
async function runConcurrent<T>(items: T[], limit: number, worker: (item: T, idx: number) => Promise<void>): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      await worker(items[i], i);
    }
  });
  await Promise.all(runners);
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

function excelToText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const wb = XLSX.read(fr.result, { type: 'array' });
        const parts: string[] = [];
        wb.SheetNames.slice(0, 5).forEach((name) => {
          const csv = XLSX.utils.sheet_to_csv(wb.Sheets[name], { FS: '\t' });
          parts.push(`--- ${name} ---\n${csv}`);
        });
        resolve(parts.join('\n\n'));
      } catch (e) { reject(e); }
    };
    fr.onerror = () => reject(fr.error);
    fr.readAsArrayBuffer(file);
  });
}

// Reconstruct visual lines from a pdf.js text-content stream by grouping items
// that share (approximately) the same baseline Y.
function reconstructLines(items: Array<{ str: string; transform: number[]; hasEOL?: boolean }>): string {
  let lastY: number | null = null;
  let line: string[] = [];
  const lines: string[] = [];
  items.forEach((it) => {
    const y = it.transform?.[5] ?? 0;
    if (lastY !== null && Math.abs(y - lastY) > 4) {
      if (line.length) lines.push(line.join(' '));
      line = [];
    }
    if (it.str) line.push(it.str);
    if (it.hasEOL) { if (line.length) lines.push(line.join(' ')); line = []; }
    lastY = y;
  });
  if (line.length) lines.push(line.join(' '));
  return lines.join('\n');
}

async function renderPageToImage(pdf: pdfjsLib.PDFDocumentProxy, pageNum: number): Promise<string> {
  const page = await pdf.getPage(pageNum);
  const vp = page.getViewport({ scale: 2 });
  const canvas = document.createElement('canvas');
  canvas.width = vp.width;
  canvas.height = vp.height;
  await page.render({
    canvas,
    canvasContext: canvas.getContext('2d')!,
    viewport: vp,
  } as Parameters<typeof page.render>[0]).promise;
  return canvas.toDataURL('image/jpeg', 0.85);
}

const PROMPT = `أنت محلل كشوفات حسابات بنكية. أدناه جزء من كشف حساب. استخرج كل حركة على حدة وأرجِع JSON فقط بالشكل:
{"transactions":[{"date":"YYYY-MM-DD","description":"وصف الحركة","debit":0,"credit":0,"balance":0,"referenceNumber":"رقم/مرجع الحركة","counterparty":"اسم الطرف المقابل","counterpartyAccount":"رقم حساب/IBAN الطرف المقابل"}]}
قواعد صارمة:
- استخرج كل الحركات الموجودة في هذا الجزء دون استثناء ودون اختصار.
- debit = مبلغ المسحوبات/المدين (صادر) كرقم موجب، و 0 إن لم يكن مسحوباً.
- credit = مبلغ الإيداعات/الدائن (وارد) كرقم موجب، و 0 إن لم يكن إيداعاً.
- balance = الرصيد بعد الحركة إن وُجد، وإلا 0.
- التواريخ ميلادية YYYY-MM-DD (حوّل الهجري عند اللزوم). لا تخترع تاريخاً.
- إذا لم تجد قيمة نصية أرجِع "" (لا تكتب "فارغ" ولا "غير محدد" ولا "—").
- تجاهل صفوف العناوين والأرصدة الافتتاحية/الختامية والإجماليات؛ أرجِع الحركات الفعلية فقط.
- لا تكرّر الحركات.
أرجِع JSON فقط بدون أي شرح.`;

async function callAi(content: unknown): Promise<unknown[]> {
  const res = await fetch(AI_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content }] }),
  });
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json())?.error || ''; } catch { /* ignore */ }
    throw new Error(`فشل الاتصال بـ AI (HTTP ${res.status})${detail ? ` — ${detail}` : ''}`);
  }
  const data = await res.json();
  const match = (data.reply || '{}').match(/\{[\s\S]*\}/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[0]) as { transactions?: unknown[] };
    return Array.isArray(parsed.transactions) ? parsed.transactions : [];
  } catch { return []; }
}

function toRows(raw: unknown[]): BankStatementParsedRow[] {
  return raw
    .map((t): BankStatementParsedRow => {
      const tx = t as Record<string, unknown>;
      return {
        date: cleanStr(tx.date),
        description: cleanStr(tx.description),
        debit: cleanNum(tx.debit),
        credit: cleanNum(tx.credit),
        balance: cleanNum(tx.balance),
        referenceNumber: cleanStr(tx.referenceNumber),
        counterparty: cleanStr(tx.counterparty),
        counterpartyAccount: cleanStr(tx.counterpartyAccount),
      };
    })
    // Keep rows that carry real movement data; drop empty/garbage rows.
    .filter(r => r.date && (r.debit > 0 || r.credit > 0 || r.balance > 0 || !!r.description));
}

// Drop rows that are byte-for-byte the same transaction (can happen at chunk
// boundaries). The signature is intentionally WIDE — date, both amounts, balance,
// reference, counterparty + its account, AND the description — so that two
// genuinely distinct transactions that merely share a date and amount (common
// when reference/balance are blank, e.g. two identical fees on the same day) are
// NOT collapsed. We bias toward keeping rows: losing a real transaction is worse
// than a rare duplicate the user can delete. Running balances usually make each
// row unique anyway.
function dedupe(rows: BankStatementParsedRow[]): BankStatementParsedRow[] {
  const seen = new Set<string>();
  const out: BankStatementParsedRow[] = [];
  for (const r of rows) {
    const sig = `${r.date}|${r.debit}|${r.credit}|${r.balance}|${r.referenceNumber}|${r.counterparty}|${r.counterpartyAccount}|${r.description}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push(r);
  }
  return out;
}

// Pack page strings into chunks of at most CHUNK_CHARS, splitting any single
// oversized page across multiple chunks on line boundaries.
function buildChunks(pageStrings: string[]): string[] {
  const chunks: string[] = [];
  let cur = '';
  const flush = () => { if (cur.trim()) chunks.push(cur); cur = ''; };
  for (const ps of pageStrings) {
    if (ps.length > CHUNK_CHARS) {
      flush();
      let sub = '';
      for (const ln of ps.split('\n')) {
        if (sub && (sub.length + 1 + ln.length) > CHUNK_CHARS) { chunks.push(sub); sub = ln; }
        else sub = sub ? `${sub}\n${ln}` : ln;
      }
      if (sub.trim()) chunks.push(sub);
    } else if (cur && (cur.length + 2 + ps.length) > CHUNK_CHARS) {
      flush();
      cur = ps;
    } else {
      cur = cur ? `${cur}\n\n${ps}` : ps;
    }
  }
  flush();
  return chunks;
}

// A PDF text layer is "useful" only if it has enough alphanumerics to structure.
function textLooksUseful(text: string): boolean {
  const alnum = (text.match(/[0-9A-Za-z\u0600-\u06FF]/g) || []).length;
  return alnum > 40;
}

// Run a list of extraction tasks with bounded concurrency, merging their rows.
// One failed task never aborts the rest; we only throw if EVERY task failed (so
// the file is honestly reported as failed instead of silently empty).
async function runTasks(
  tasks: Array<() => Promise<unknown[]>>,
  onProgress?: ExtractProgress,
): Promise<BankStatementParsedRow[]> {
  const collected: unknown[] = [];
  let done = 0;
  let errors = 0;
  let firstErr: unknown = null;
  onProgress?.(0, tasks.length);
  await runConcurrent(tasks, CHUNK_CONCURRENCY, async (task) => {
    try {
      const rows = await task();
      collected.push(...rows);
    } catch (e) {
      errors++;
      if (!firstErr) firstErr = e;
    } finally {
      done++;
      onProgress?.(done, tasks.length);
    }
  });
  const rows = dedupe(toRows(collected));
  // A bank-statement upload that yields zero rows is, in practice, a failed
  // extraction (not a genuinely empty statement) — surface it as a failure so the
  // file lands in the "وفشل" count instead of silently saving 0 rows (which is the
  // exact behaviour that made uploads look "rejected").
  if (rows.length === 0) {
    throw firstErr instanceof Error
      ? firstErr
      : new Error('لم يتم استخراج أي حركات من الكشف — تأكد من وضوح الملف أو حاول مرة أخرى');
  }
  return rows;
}

async function extractPdf(file: File, onProgress?: ExtractProgress): Promise<BankStatementParsedRow[]> {
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  const count = Math.min(pdf.numPages, MAX_TEXT_PAGES);

  // 1. Pull per-page text. A page that fails to parse is just skipped.
  const pageTexts: string[] = [];
  for (let i = 1; i <= count; i++) {
    try {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      pageTexts.push(reconstructLines(tc.items as Array<{ str: string; transform: number[]; hasEOL?: boolean }>));
    } catch {
      pageTexts.push('');
    }
  }

  // 2. Classify pages: those with a usable text layer vs scanned/empty pages.
  const textPageStrings: string[] = [];
  const scanPages: number[] = [];
  pageTexts.forEach((t, idx) => {
    if (textLooksUseful(t)) textPageStrings.push(`--- صفحة ${idx + 1} ---\n${t}`);
    else scanPages.push(idx + 1);
  });

  const tasks: Array<() => Promise<unknown[]>> = [];

  // Text pages → packed into page-sized chunks, one AI call each.
  for (const chunk of buildChunks(textPageStrings)) {
    tasks.push(() => callAi(`${PROMPT}\n\nالنص:\n${chunk}`));
  }

  // Vision-OCR every page that lacks a usable text layer (scanned/photo pages),
  // capped for safety. A blank separator page just yields no transactions, so this
  // is harmless — and crucially it guarantees a scanned transaction page inside an
  // otherwise text-layer PDF is never silently dropped.
  for (const p of scanPages.slice(0, MAX_VISION_PAGES)) {
    tasks.push(async () => {
      const img = await renderPageToImage(pdf, p);
      const b64 = img.split(',')[1] || '';
      return callAi([
        { type: 'text', text: PROMPT },
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
      ]);
    });
  }

  if (tasks.length === 0) throw new Error('تعذّر قراءة محتوى ملف PDF');
  return runTasks(tasks, onProgress);
}

// ── Statement header (page 1) ────────────────────────────────────────────────
// The transaction prompt deliberately IGNORES the header/account-holder block.
// This separate, SMALL call reads ONLY page 1 to pull the statement owner's name
// + account number, so it never competes with (or truncates) row extraction.
const HEADER_PROMPT = `أنت محلل كشوفات حسابات بنكية. النص/الصورة أدناه هو رأس (الصفحة الأولى) من كشف حساب بنكي. استخرج بيانات صاحب الكشف نفسه فقط — وليس الطرف المقابل أو المحوّل في الحركات — وأرجِع JSON فقط بالشكل:
{"accountHolder":"اسم صاحب الحساب/العميل كما في الكشف","accountNumber":"رقم الحساب","iban":"رقم الآيبان","bankName":"اسم البنك"}
قواعد صارمة:
- accountHolder = اسم العميل/صاحب الحساب الظاهر في رأس الكشف (Customer Name / اسم العميل)، وليس اسم أي طرف داخل الحركات.
- accountNumber = رقم الحساب الظاهر في الكشف (Account Number / رقم الحساب).
- iban = رقم الآيبان إن وُجد (يبدأ غالباً بـ SA).
- bankName = اسم البنك إن ظهر.
- إذا لم تجد قيمة أرجِع "" (لا تخترع ولا تكتب "غير محدد").
أرجِع JSON فقط بدون أي شرح.`;

const EMPTY_HEADER: BankStatementHeader = { accountHolder: '', accountNumber: '', iban: '', bankName: '' };

// Post the page-1 header to the AI, with retries + a GENEROUS timeout. The old
// version used a 30s AbortSignal and returned EMPTY on any !res.ok — so under the
// concurrent load of a bulk upload (one header call competing with ~5 row-chunk
// calls per file) the header request would silently time out while the
// no-timeout row calls survived. That's exactly why statements showed their rows
// but never the account holder/number. Now it retries transient failures and
// THROWS after the final attempt so callers can show a real "couldn't read" state
// instead of a silent "غير محدد".
async function callAiHeader(content: unknown): Promise<BankStatementHeader> {
  const ATTEMPTS = 3;
  let lastErr: unknown;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
        ? AbortSignal.timeout(90000) : undefined;
      const res = await fetch(AI_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content }] }),
        signal,
      });
      if (!res.ok) {
        let detail = '';
        try { detail = (await res.json())?.error || ''; } catch { /* ignore */ }
        throw new Error(`فشل الاتصال بـ AI (HTTP ${res.status})${detail ? ` — ${detail}` : ''}`);
      }
      const data = await res.json();
      const match = (data.reply || '{}').match(/\{[\s\S]*\}/);
      if (!match) return EMPTY_HEADER; // AI answered but found no header — not a failure
      const obj = JSON.parse(match[0]) as Record<string, unknown>;
      return {
        accountHolder: cleanStr(obj.accountHolder),
        accountNumber: cleanStr(obj.accountNumber),
        iban: cleanStr(obj.iban),
        bankName: cleanStr(obj.bankName),
      };
    } catch (e) {
      lastErr = e;
      if (attempt < ATTEMPTS - 1) await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('تعذّر قراءة رأس الكشف');
}

function hasHeaderData(h: BankStatementHeader): boolean {
  return !!(h.accountHolder || h.accountNumber || h.iban);
}
// Prefer non-empty fields of `a`, fill the gaps from `b`.
function mergeHeader(a: BankStatementHeader, b: BankStatementHeader): BankStatementHeader {
  return {
    accountHolder: a.accountHolder || b.accountHolder,
    accountNumber: a.accountNumber || b.accountNumber,
    iban: a.iban || b.iban,
    bankName: a.bankName || b.bankName,
  };
}

function headerFromText(text: string): Promise<BankStatementHeader> {
  if (!text.trim()) return Promise.resolve(EMPTY_HEADER);
  return callAiHeader(`${HEADER_PROMPT}\n\nالنص:\n${text}`);
}
function headerFromImage(b64: string, mime: string): Promise<BankStatementHeader> {
  if (!b64) return Promise.resolve(EMPTY_HEADER);
  return callAiHeader([
    { type: 'text', text: HEADER_PROMPT },
    { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } },
  ]);
}

// STRICT extraction of the statement's OWN account holder + number from page 1.
// THROWS on an AI/transport failure (after retries) so the UI can show a real
// "couldn't read — try again" state. A successful call may still return empty
// fields when the statement genuinely has no readable header (ZERO-FABRICATION).
//
// PDF strategy: try the text layer first, but Saudi statement PDFs frequently
// have a garbled RTL text layer where the header block doesn't survive even
// though the page is visually crystal-clear. So whenever the text path yields no
// holder/number we FALL BACK to VISION on a high-res page-1 render — this is the
// path the owner expects to "just work" (يرفع كشف ميلا فيظهر اسمها ورقم حسابها).
export async function extractStatementHeaderStrict(file: File): Promise<BankStatementHeader> {
  const name = file.name.toLowerCase();
  const isExcel = /\.(xlsx|xls|xlsm|xlsb|ods|csv)$/i.test(name) || file.type.includes('sheet') || file.type === 'text/csv';
  const isPdf = /\.pdf$/i.test(name) || file.type === 'application/pdf';
  const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i.test(name);

  if (isExcel) {
    const text = await excelToText(file);
    return headerFromText(text.slice(0, CHUNK_CHARS));
  }
  if (isPdf) {
    const buf = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
    const page = await pdf.getPage(1);
    const tc = await page.getTextContent();
    const text = reconstructLines(tc.items as Array<{ str: string; transform: number[]; hasEOL?: boolean }>);
    let header = EMPTY_HEADER;
    if (textLooksUseful(text)) {
      // A transient failure on the text call must NOT skip the vision fallback —
      // swallow it here and let vision (below) be the one that throws if it too
      // fails, so a clear page-1 image still gets its chance.
      try { header = await headerFromText(text.slice(0, CHUNK_CHARS)); } catch { /* fall through to vision */ }
    }
    if (!hasHeaderData(header)) {
      const img = await renderPageToImage(pdf, 1);
      header = mergeHeader(header, await headerFromImage(img.split(',')[1] || '', 'image/jpeg'));
    }
    return header;
  }
  if (isImage) {
    const dataUrl = await fileToDataUrl(file);
    const mime = dataUrl.split(';')[0].split(':')[1] || 'image/jpeg';
    return headerFromImage(dataUrl.split(',')[1] || '', mime);
  }
  throw new Error('صيغة غير مدعومة لقراءة رأس الكشف');
}

// Best-effort wrapper that NEVER throws — used by the Drive importer's
// fire-and-forget path where a header failure must not abort the row import.
export async function extractStatementHeader(file: File): Promise<BankStatementHeader> {
  try {
    return await extractStatementHeaderStrict(file);
  } catch {
    return EMPTY_HEADER;
  }
}

export async function extractStatementRows(file: File, onProgress?: ExtractProgress): Promise<BankStatementParsedRow[]> {
  const name = file.name.toLowerCase();
  const isExcel = /\.(xlsx|xls|xlsm|xlsb|ods|csv)$/i.test(name) || file.type.includes('sheet') || file.type === 'text/csv';
  const isPdf = /\.pdf$/i.test(name) || file.type === 'application/pdf';
  const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i.test(name);

  if (isExcel) {
    const text = await excelToText(file);
    if (!text.trim()) throw new Error('تعذّر قراءة ملف الإكسل');
    const chunks = buildChunks(text.split('\n\n'));
    return runTasks(chunks.map((c) => () => callAi(`${PROMPT}\n\nالنص:\n${c}`)), onProgress);
  }

  if (isPdf) {
    return extractPdf(file, onProgress);
  }

  if (isImage) {
    onProgress?.(0, 1);
    const dataUrl = await fileToDataUrl(file);
    const mime = dataUrl.split(';')[0].split(':')[1] || 'image/jpeg';
    const b64 = dataUrl.split(',')[1] || '';
    const rows = dedupe(toRows(await callAi([
      { type: 'text', text: PROMPT },
      { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } },
    ])));
    onProgress?.(1, 1);
    if (rows.length === 0) throw new Error('لم يتم استخراج أي حركات من الصورة — تأكد من وضوحها');
    return rows;
  }

  throw new Error('صيغة غير مدعومة — استخدم PDF أو Excel أو صورة');
}
