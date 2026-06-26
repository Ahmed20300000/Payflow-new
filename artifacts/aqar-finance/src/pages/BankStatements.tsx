import { useState, useEffect, useMemo, useRef } from 'react';
import {
  FileSpreadsheet, Loader2, Search, Trash2, Paperclip, X, RefreshCw, Building2,
  Hash, TrendingUp, TrendingDown, Wallet, Pencil, Sparkles, Eraser,
} from 'lucide-react';
import { formatSAR, formatDate } from '@/lib/utils';
import { getFileData } from '@/lib/fileDb';
import { maskReference, maskAccount } from '@/lib/financialDisplay';
import {
  getBankStatements, addBankStatementFile, appendBankStatementRows,
  setBankStatementFileRowCount, deleteBankStatementFile, updateBankStatementFile,
  updateBankStatementRows, clearBankStatements,
  BANK_STATEMENTS_CHANGED_EVENT,
  type BankStatementFile, type BankStatementRow,
} from '@/lib/bankStatementsStore';
import { extractStatementRows, extractStatementHeaderStrict } from '@/lib/bankStatementExtract';
import { sha256OfBlob, sha256OfDataUrl } from '@/lib/receiptDedup';
import { toast } from 'sonner';
import { DriveImportBar } from '@/components/DriveImportBar';

const TC = '#1f1f1f';
const LC = '#6a6a6a';
const LN = '#d8d8d8';
const MUTED = '#888';

const TH: React.CSSProperties = {
  padding: '10px 12px', fontSize: 12, fontWeight: 700, color: LC,
  textAlign: 'right', borderBottom: `1px solid ${LN}`, whiteSpace: 'nowrap', background: '#fafafa',
};
const TD: React.CSSProperties = {
  padding: '11px 12px', fontSize: 12.5, color: TC,
  textAlign: 'right', borderBottom: '1px solid #f0f0f0', whiteSpace: 'nowrap',
};

// ── نوع العملية classification ──────────────────────────────────────────────
// A statement row carries no explicit transaction-type column; its nature lives
// in the free-text `description`. We map it onto the owner's four categories —
// حوالة صادرة / حوالة واردة / سداد / مشتريات — preferring an explicit per-row
// override (`operationType`, set via the edit modal) and otherwise classifying
// from keywords in the description, with the factual debit/credit direction as
// the final fallback. Returns '' only when there is genuinely nothing to go on
// (ZERO-FABRICATION → the cell renders "—").
const OP_TYPES = ['حوالة صادرة', 'حوالة واردة', 'سداد', 'مشتريات'] as const;
const isIncomingOp = (op: string): boolean => op === 'حوالة واردة';
function classifyOperation(r: BankStatementRow): string {
  if (r.operationType) return r.operationType;
  const d = r.description || '';
  const incoming = r.credit > 0;
  // مشتريات / سداد are read straight from the description text (factual, even on a
  // zero-amount row) — the keyword IS the evidence.
  if (/مشتريات|مشترى|شراء|نقاط?\s*البيع|نقطة\s*بيع|مدى|pos|purchase/i.test(d)) return 'مشتريات';
  if (/سداد|فاتورة|فواتير|sadad|مدفوعات/i.test(d)) return 'سداد';
  // Transfers carry their DIRECTION in the amount, not the word — so only label a
  // direction we can actually see. A transfer-like row with NO debit/credit
  // (skeletal/partial extraction) returns '' so the cell shows "—" instead of
  // inventing صادرة/واردة (ZERO-FABRICATION).
  if (incoming) return 'حوالة واردة';
  if (r.debit > 0) return 'حوالة صادرة';
  return '';
}

// Rebuild a File from a stored data-URL (the original blob kept in IndexedDB) so
// the owner can re-run header extraction on an already-uploaded statement WITHOUT
// re-uploading — a single-file re-read has no bulk-upload contention so it's the
// most reliable way to get صاحب الحساب + رقم الحساب.
async function dataUrlToFile(dataUrl: string, name: string, mime: string): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], name, { type: mime || blob.type || '' });
}

function uid(): string {
  try { if (crypto?.randomUUID) return crypto.randomUUID(); } catch { /* fall through */ }
  return `bs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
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

export default function BankStatements() {
  const [files, setFiles] = useState<BankStatementFile[]>([]);
  const [rows, setRows] = useState<BankStatementRow[]>([]);
  const [search, setSearch] = useState('');
  const [fileFilter, setFileFilter] = useState<string>('all');
  // فلترة المبلغ (من/إلى) على «مبلغ العملية» (الجانب غير الصفري: مدين أو دائن).
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, errors: 0, stage: '' });
  const fileRef = useRef<HTMLInputElement>(null);

  // attachment preview
  const [preview, setPreview] = useState<{ url: string; name: string; mime: string } | null>(null);
  // row edit modal (null = closed). نوع العملية is tracked on
  // `editRow.operationType` directly; the money direction (debit/credit) is
  // derived from it on save — حوالة واردة → credit, otherwise → debit.
  const [editRow, setEditRow] = useState<BankStatementRow | null>(null);
  // statement-file owner edit modal (null = closed). Lets the owner set صاحب
  // الحساب (accountHolder) + رقم الحساب when the extractor couldn't read the
  // page-1 header — the المحوِّل column reads accountHolder on EVERY row, so a
  // blank header leaves المحوِّل empty until set here.
  const [editFile, setEditFile] = useState<BankStatementFile | null>(null);
  // Per-file header (صاحب الحساب + رقم الحساب) read status, keyed by file id.
  // `busy` = an extraction is in flight; `failed` = the AI call failed (NOT the
  // same as "genuinely no header found"). Kept in component state so it survives
  // the list re-renders that updateBankStatementFile triggers.
  const [headerBusy, setHeaderBusy] = useState<Record<string, boolean>>({});
  const [headerFailed, setHeaderFailed] = useState<Record<string, boolean>>({});

  async function load() {
    const { files: f, rows: r } = await getBankStatements();
    setFiles(f);
    setRows(r);
  }
  useEffect(() => {
    load();
    const onChange = () => load();
    const onFocus = () => load();
    window.addEventListener(BANK_STATEMENTS_CHANGED_EVENT, onChange);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener(BANK_STATEMENTS_CHANGED_EVENT, onChange);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  // ── Bulk upload (hardened for large batches) ───────────────────────────
  // Concurrency window of 4 AI calls; rows buffered and flushed in chunks so the
  // single-array IDB rewrite stays bounded; progress throttled to ~250ms; each
  // file is independent so one failure never aborts the batch.
  async function handleUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const arr = Array.from(fileList);
    setProcessing(true);
    setProgress({ done: 0, total: arr.length, errors: 0, stage: '' });

    // ── Duplicate guard: block re-uploading the SAME statement file ──────────
    // Hash of the original bytes is the dedup key. Seed from the files already in
    // the store, then fold in each file processed this batch so picking the same
    // file twice in one selection is also caught. Concurrency is 2, so a tiny
    // race window exists; the worst case is one duplicate slipping through, which
    // the next upload still catches — acceptable for a single-user device app.
    const seenHashes = new Set<string>();
    try {
      const { files: existing } = await getBankStatements();
      for (const ef of existing) if (ef.fileHash) seenHashes.add(ef.fileHash);
    } catch { /* store read failed — proceed without the seed */ }

    let done = 0, errors = 0, stage = '', skipped = 0;
    let lastPaint = 0;
    const paint = (force = false) => {
      const now = Date.now();
      if (force || now - lastPaint > 250) {
        lastPaint = now;
        setProgress({ done, total: arr.length, errors, stage });
      }
    };

    try {
      // Each file now fans out internally into several parallel AI calls (one per
      // page-chunk), so we keep the file-level window small to bound total load.
      await runConcurrent(arr, 2, async (file) => {
        const fileId = uid();
        try {
          // Hash the original bytes first; if we've already ingested this exact
          // file, skip it entirely (no source row, no transactions) so the same
          // statement can't be double-counted.
          const hash = (await sha256OfBlob(file)) || undefined;
          if (hash && seenHashes.has(hash)) { skipped++; done++; paint(); return; }
          if (hash) seenHashes.add(hash);
          // Register the source + persist its original blob first so the
          // attachment is openable even if row parsing fails partway.
          let blob = '';
          try { blob = await fileToDataUrl(file); } catch { /* blob optional */ }
          // Fall back to hashing the dataUrl when the File-bytes hash failed
          // (e.g. a browser that rejects arrayBuffer on the picked file).
          const fileHash = hash || (blob ? (await sha256OfDataUrl(blob)) || undefined : undefined);
          if (!hash && fileHash) {
            if (seenHashes.has(fileHash)) { skipped++; done++; paint(); return; }
            seenHashes.add(fileHash);
          }
          await addBankStatementFile({
            id: fileId,
            fileName: file.name,
            mime: file.type || '',
            uploadedAt: new Date().toISOString(),
            rowCount: 0,
            ...(fileHash ? { fileHash } : {}),
          }, blob || undefined);

          // Pull the statement's OWN account holder + number from page 1, in
          // parallel with the (heavier) row extraction. Fire-and-forget so it never
          // blocks the upload/toast, but now status-tracked: the chip shows a live
          // "reading…" spinner and, on a genuine AI failure, a "failed" state with a
          // one-tap re-read button — instead of the old silent "غير محدد".
          setHeaderBusy((m) => ({ ...m, [fileId]: true }));
          setHeaderFailed((m) => { const n = { ...m }; delete n[fileId]; return n; });
          void extractStatementHeaderStrict(file)
            .then((h) => updateBankStatementFile(fileId, {
              accountHolder: h.accountHolder || undefined,
              accountNumber: h.accountNumber || undefined,
              iban: h.iban || undefined,
              bankName: h.bankName || undefined,
            }))
            .catch(() => setHeaderFailed((m) => ({ ...m, [fileId]: true })))
            .finally(() => setHeaderBusy((m) => { const n = { ...m }; delete n[fileId]; return n; }));

          const parsed = await extractStatementRows(file, (cdone, ctotal) => {
            stage = ctotal > 1 ? `${file.name} — جزء ${cdone}/${ctotal}` : '';
            paint();
          });
          const now = new Date().toISOString();
          const newRows: BankStatementRow[] = parsed.map((p) => ({
            id: uid(),
            fileId,
            date: p.date,
            description: p.description,
            debit: p.debit,
            credit: p.credit,
            balance: p.balance,
            referenceNumber: p.referenceNumber,
            counterparty: p.counterparty,
            counterpartyAccount: p.counterpartyAccount,
            createdAt: now,
          }));

          // Flush rows in chunks, yielding to the event loop between batches so
          // the UI stays responsive on very large statements.
          const CHUNK = 40;
          for (let i = 0; i < newRows.length; i += CHUNK) {
            await appendBankStatementRows(newRows.slice(i, i + CHUNK));
            await new Promise((r) => setTimeout(r, 0));
          }
          await setBankStatementFileRowCount(fileId, newRows.length);
        } catch (e) {
          console.error('Bank statement parse failed', file.name, e);
          errors++;
        } finally {
          done++;
          paint();
        }
      });
    } finally {
      paint(true);
      await load();
      const processed = arr.length - errors - skipped;
      const dupNote = skipped > 0 ? ` — تم تجاهل ${skipped} كشف مكرّر` : '';
      const msg = errors > 0
        ? `تمت معالجة ${processed} كشف، وفشل ${errors}${dupNote}`
        : `تمت معالجة ${processed} كشف حساب${dupNote}`;
      (errors > 0 || skipped > 0) ? toast.warning(msg) : toast.success(msg);
      setProcessing(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function handleDeleteFile(f: BankStatementFile) {
    if (!confirm(`حذف كشف "${f.fileName}" وكل حركاته؟`)) return;
    await deleteBankStatementFile(f.id);
    await load();
    if (fileFilter === f.id) setFileFilter('all');
    toast.success('تم حذف الكشف');
  }

  // Delete EVERY uploaded statement + all their rows. The data lives only on THIS
  // device (IndexedDB), so this is the owner's one-tap "احذف كل شي" — there is no
  // server copy to wipe remotely.
  async function handleClearAll() {
    if (files.length === 0) { toast.info('لا توجد كشوف لحذفها'); return; }
    if (!window.confirm(`سيتم حذف كل كشوف الحسابات (${files.length}) وكل حركاتها نهائياً من هذا الجهاز. هل أنت متأكد؟`)) return;
    await clearBankStatements();
    setHeaderBusy({});
    setHeaderFailed({});
    setFileFilter('all');
    setSearch('');
    await load();
    toast.success('تم حذف كل كشوف الحسابات');
  }

  // Re-read صاحب الحساب + رقم الحساب from page 1 of an already-uploaded statement,
  // using the original blob kept in IndexedDB (no re-upload needed). A single-file
  // read has no bulk-upload contention so it reliably succeeds where a crowded
  // batch may have failed.
  async function reExtractHeader(f: BankStatementFile) {
    if (headerBusy[f.id]) return;
    const dataUrl = await getFileData(f.id);
    if (!dataUrl) { toast.error('لا يوجد ملف أصلي محفوظ لإعادة القراءة'); return; }
    setHeaderBusy((m) => ({ ...m, [f.id]: true }));
    setHeaderFailed((m) => { const n = { ...m }; delete n[f.id]; return n; });
    try {
      const file = await dataUrlToFile(dataUrl, f.fileName, f.mime || '');
      const h = await extractStatementHeaderStrict(file);
      await updateBankStatementFile(f.id, {
        accountHolder: h.accountHolder || undefined,
        accountNumber: h.accountNumber || undefined,
        iban: h.iban || undefined,
        bankName: h.bankName || undefined,
      });
      await load();
      if (h.accountHolder || h.accountNumber) {
        toast.success('تم قراءة اسم ورقم الحساب');
      } else {
        setHeaderFailed((m) => ({ ...m, [f.id]: true }));
        toast.warning('لم يظهر اسم/رقم حساب واضح في الصفحة الأولى — يمكنك إدخاله يدوياً');
      }
    } catch {
      setHeaderFailed((m) => ({ ...m, [f.id]: true }));
      toast.error('تعذّر قراءة بيانات صاحب الحساب — حاول مرة أخرى');
    } finally {
      setHeaderBusy((m) => { const n = { ...m }; delete n[f.id]; return n; });
    }
  }

  async function openOriginal(fileId: string) {
    const f = files.find((x) => x.id === fileId);
    const url = await getFileData(fileId);
    if (!url) { toast.info('لا يوجد ملف أصلي محفوظ'); return; }
    setPreview({ url, name: f?.fileName || 'الملف', mime: f?.mime || '' });
  }

  // Delete a single movement, then keep the source file's cached count honest.
  async function handleDeleteRow(r: BankStatementRow) {
    if (!window.confirm('هل تريد حذف هذه الحركة نهائياً؟')) return;
    await updateBankStatementRows((prev) => prev.filter((x) => x.id !== r.id));
    const f = files.find((x) => x.id === r.fileId);
    if (f) await setBankStatementFileRowCount(r.fileId, Math.max(0, (f.rowCount || 0) - 1));
    await load();
    toast.success('تم حذف الحركة');
  }

  // Open the edit modal, seeding نوع العملية from the row's current value
  // (stored override, else classified from the description) so the select always
  // shows a sensible default on open.
  function openEditRow(r: BankStatementRow) {
    setEditRow({ ...r, operationType: classifyOperation(r) });
  }

  // Persist the edited movement (matched by id; serialized RMW in the store).
  // Route the amount onto the side implied by نوع العملية (حوالة واردة → credit,
  // otherwise → debit) and zero the other — this also repairs any anomalous row
  // that had both sides, and stores the chosen operationType as an override.
  async function handleSaveEdit() {
    if (!editRow) return;
    const op = editRow.operationType || '';
    const amt = editRow.debit > 0 ? editRow.debit : editRow.credit;
    const patch: BankStatementRow = isIncomingOp(op)
      ? { ...editRow, operationType: op, credit: amt, debit: 0 }
      : { ...editRow, operationType: op, debit: amt, credit: 0 };
    await updateBankStatementRows((prev) => prev.map((x) => (x.id === patch.id ? patch : x)));
    setEditRow(null);
    await load();
    toast.success('تم حفظ التعديل');
  }

  // Persist the statement file's owner header (صاحب الحساب + رقم الحساب). The
  // المحوِّل column reads `accountHolder` for EVERY row of this file, so saving
  // here immediately fills the column app-wide. Empty strings are stored as
  // undefined so the "غير محدد" fallbacks keep working (ZERO-FABRICATION).
  async function handleSaveFile() {
    if (!editFile) return;
    await updateBankStatementFile(editFile.id, {
      accountHolder: editFile.accountHolder?.trim() || undefined,
      accountNumber: editFile.accountNumber?.trim() || undefined,
    });
    setEditFile(null);
    await load();
    toast.success('تم حفظ بيانات صاحب الحساب');
  }

  // ── Derived ────────────────────────────────────────────────────────────
  const fileName = (id: string) => files.find((f) => f.id === id)?.fileName || '—';

  // A bank statement belongs to ONE account: the file's accountHolder /
  // accountNumber. Per the owner's model, that account holder is ALWAYS the
  // المحوِّل — written on EVERY row (e.g. ميلا احمد الجهني × 50) — and the per-row
  // counterparty is ALWAYS the المحوَّل له. We do NOT swap the two by direction;
  // the direction/nature lives in نوع العملية instead. The owner side comes from
  // the FILE header (never per-row) so it stays consistent across the whole
  // statement. ZERO-FABRICATION: any missing side renders "—" at the call site.
  function rowOwner(r: BankStatementRow) {
    const f = files.find((x) => x.id === r.fileId);
    return { name: f?.accountHolder || '', account: f?.accountNumber || '' };
  }

  const filtered = useMemo(() => {
    let r = rows;
    if (fileFilter !== 'all') r = r.filter((x) => x.fileId === fileFilter);
    const q = search.trim().toLowerCase();
    if (q) {
      // يشمل البحث اسمَي الطرفين: صاحب الكشف (= المحوِّل دائماً) والطرف المقابل
      // (= المحوَّل له)، فيُمسك «الحوالات منه وإليه» باسمٍ واحد.
      r = r.filter((x) => {
        const owner = (files.find((f) => f.id === x.fileId)?.accountHolder || '').toLowerCase();
        return (
          owner.includes(q) ||
          x.description.toLowerCase().includes(q) ||
          x.counterparty.toLowerCase().includes(q) ||
          x.referenceNumber.toLowerCase().includes(q) ||
          x.counterpartyAccount.toLowerCase().includes(q) ||
          fileName(x.fileId).toLowerCase().includes(q));
      });
    }
    // فلترة المبلغ على «مبلغ العملية» = الجانب غير الصفري (مدين أو دائن).
    const lo = parseFloat(minAmount);
    const hi = parseFloat(maxAmount);
    if (!Number.isNaN(lo) || !Number.isNaN(hi)) {
      r = r.filter((x) => {
        const amt = x.debit > 0 ? x.debit : x.credit;
        if (!Number.isNaN(lo) && amt < lo) return false;
        if (!Number.isNaN(hi) && amt > hi) return false;
        return true;
      });
    }
    // newest movement first; rows without a date sink to the bottom.
    return [...r].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [rows, fileFilter, search, minAmount, maxAmount, files]);

  const totals = useMemo(() => {
    let debit = 0, credit = 0;
    filtered.forEach((r) => { debit += r.debit; credit += r.credit; });
    return { debit, credit, net: credit - debit, count: filtered.length };
  }, [filtered]);

  // حذف كل الحركات الظاهرة في النتائج الحالية (بعد البحث/فلترة المبلغ). يحدّث
  // عدّاد حركات كل ملف مصدر حتى تبقى الأرقام المعروضة في الشريط صحيحة.
  async function handleDeleteFiltered() {
    if (processing) { toast.info('انتظر انتهاء المعالجة الحالية قبل الحذف'); return; }
    if (filtered.length === 0) { toast.info('لا توجد نتائج لحذفها'); return; }
    if (!window.confirm(`سيتم حذف ${filtered.length} حركة من النتائج المعروضة نهائياً من هذا الجهاز — لا يمكن التراجع. هل تريد المتابعة؟`)) return;
    const ids = new Set(filtered.map((r) => r.id));
    const affected = new Set(filtered.map((r) => r.fileId));
    // احذف الصفوف على أحدث نسخة من المتجر، ثم أعِد احتساب عدّاد كل ملف متأثر من
    // النتيجة الفعلية بعد الحذف (لا من حالة الواجهة التي قد تكون قديمة).
    const merged = await updateBankStatementRows((prev) => prev.filter((x) => !ids.has(x.id)));
    for (const fid of affected) {
      await setBankStatementFileRowCount(fid, merged.filter((x) => x.fileId === fid).length);
    }
    await load();
    toast.success(`تم حذف ${filtered.length} حركة`);
  }

  // ── Styles ─────────────────────────────────────────────────────────────
  const toolbarBtn: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 5, padding: '8px 12px', borderRadius: 8,
    border: '1px solid #d8d8d8', background: '#fff', color: '#444', fontSize: 12,
    cursor: 'pointer', fontFamily: "'Cairo',sans-serif", whiteSpace: 'nowrap',
  };
  const card: React.CSSProperties = {
    background: '#fff', borderRadius: 14, border: '1px solid #ececec', padding: '16px 18px',
  };
  const iconBtn: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28,
    borderRadius: 7, border: '1px solid #ececec', background: '#fff', cursor: 'pointer', color: LC,
  };
  const labelStyle: React.CSSProperties = {
    display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, fontWeight: 700, color: LC, fontFamily: "'Cairo',sans-serif",
  };
  const inputStyle: React.CSSProperties = {
    width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #d8d8d8',
    fontSize: 13, fontFamily: "'Cairo',sans-serif", color: TC, background: '#fff', boxSizing: 'border-box',
  };

  return (
    <div dir="rtl" style={{ color: TC }}>
      <div style={{ marginBottom: 14 }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: TC, fontFamily: "'Cairo',sans-serif" }}>كشوف الحسابات البنكية</h2>
        <p style={{ margin: '4px 0 0', fontSize: 12.5, color: MUTED, fontFamily: "'Cairo',sans-serif" }}>
          ارفع كشوف الحسابات (PDF أو Excel أو صور) ليتم استخراج الحركات تلقائياً
        </p>
      </div>

      {/* KPI tiles */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 16 }}>
        {[
          { label: 'عدد الحركات', value: String(totals.count), icon: <Hash style={{ width: 15, height: 15, color: '#a16207' }} />, tintBg: '#fef3c7' },
          { label: 'إجمالي المدين (صادر)', value: formatSAR(totals.debit), icon: <TrendingDown style={{ width: 15, height: 15, color: '#b91c1c' }} />, tintBg: '#fee2e2' },
          { label: 'إجمالي الدائن (وارد)', value: formatSAR(totals.credit), icon: <TrendingUp style={{ width: 15, height: 15, color: '#15803d' }} />, tintBg: '#dcfce7' },
          { label: 'الصافي', value: formatSAR(totals.net), icon: <Wallet style={{ width: 15, height: 15, color: '#5b21b6' }} />, tintBg: '#ddd6fe' },
        ].map((t) => (
          <div key={t.label} style={{ ...card, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 11.5, color: LC, fontFamily: "'Cairo',sans-serif", fontWeight: 600 }}>{t.label}</span>
              <div style={{ width: 30, height: 30, borderRadius: 9, background: t.tintBg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{t.icon}</div>
            </div>
            <div style={{ fontSize: 19, fontWeight: 800, color: TC, fontFamily: "'Plus Jakarta Sans','Nunito',sans-serif", textAlign: 'right' }}>{t.value}</div>
          </div>
        ))}
      </div>

      {/* Google Drive auto-import */}
      <DriveImportBar category="statements" onDone={load} />

      {/* Toolbar */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 14 }}>
        <div style={{ position: 'relative', flex: '1 1 220px', minWidth: 180 }}>
          <Search style={{ width: 15, height: 15, color: MUTED, position: 'absolute', insetInlineStart: 10, top: '50%', transform: 'translateY(-50%)' }} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالاسم / الطرف / الوصف / المرجع…"
            style={{ width: '100%', padding: '9px 34px 9px 11px', borderRadius: 8, border: `1.5px solid ${LN}`, fontSize: 13, color: TC, outline: 'none', background: '#fafafa', boxSizing: 'border-box', fontFamily: "'Cairo',sans-serif" }}
          />
        </div>

        <select value={fileFilter} onChange={(e) => setFileFilter(e.target.value)} style={{ ...toolbarBtn, paddingInline: 12 }}>
          <option value="all">كل الكشوف ({files.length})</option>
          {files.map((f) => <option key={f.id} value={f.id}>{f.fileName}</option>)}
        </select>

        {/* فلترة المبلغ — من/إلى (شامل) على مبلغ العملية. مثال: من 0 إلى 200 */}
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 9px', borderRadius: 8, border: `1px solid ${LN}`, background: '#fafafa' }}>
          <span style={{ fontSize: 11.5, color: LC, whiteSpace: 'nowrap', fontFamily: "'Cairo',sans-serif" }}>المبلغ</span>
          <input type="number" inputMode="decimal" min="0" value={minAmount} onChange={(e) => setMinAmount(e.target.value)} placeholder="من"
            style={{ width: 66, padding: '5px 7px', borderRadius: 6, border: `1px solid ${LN}`, fontSize: 12, color: TC, outline: 'none', background: '#fff', boxSizing: 'border-box', fontFamily: "'Plus Jakarta Sans',sans-serif" }} />
          <span style={{ color: '#bbb', fontSize: 11 }}>—</span>
          <input type="number" inputMode="decimal" min="0" value={maxAmount} onChange={(e) => setMaxAmount(e.target.value)} placeholder="إلى"
            style={{ width: 66, padding: '5px 7px', borderRadius: 6, border: `1px solid ${LN}`, fontSize: 12, color: TC, outline: 'none', background: '#fff', boxSizing: 'border-box', fontFamily: "'Plus Jakarta Sans',sans-serif" }} />
          <span style={{ fontSize: 10.5, color: MUTED, whiteSpace: 'nowrap' }}>ر.س</span>
          {(minAmount !== '' || maxAmount !== '') && (
            <button onClick={() => { setMinAmount(''); setMaxAmount(''); }} title="مسح فلتر المبلغ"
              style={{ display: 'inline-flex', padding: 2, border: 'none', background: 'none', cursor: 'pointer', color: MUTED }}>
              <X style={{ width: 12, height: 12 }} />
            </button>
          )}
        </div>

        <button onClick={load} title="تحديث" style={toolbarBtn}>
          <RefreshCw style={{ width: 12, height: 12 }} /> تحديث
        </button>

        <label
          title="رفع كشوف حسابات (PDF / Excel / صور) — يُستخرج كل الحركات تلقائياً"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '8px 16px', borderRadius: 9, border: 'none', background: processing ? '#bdbdbd' : '#ececec', color: '#1f1f1f', fontSize: 12, cursor: processing ? 'wait' : 'pointer', fontFamily: "'Cairo',sans-serif", userSelect: 'none', fontWeight: 700 }}>
          {processing
            ? <><Loader2 style={{ width: 13, height: 13, animation: 'spin 1s linear infinite' }} /> جاري المعالجة {progress.done}/{progress.total}{progress.stage ? ` — ${progress.stage}` : '…'}</>
            : <><FileSpreadsheet style={{ width: 13, height: 13 }} /> رفع كشوف حسابات</>}
          <input ref={fileRef} type="file" accept=".pdf,.xlsx,.xls,.xlsm,.xlsb,.ods,.csv,image/*" multiple style={{ display: 'none' }} disabled={processing} onChange={(e) => handleUpload(e.target.files)} />
        </label>

        {files.length > 0 && (
          <button
            onClick={handleClearAll}
            disabled={processing}
            title="حذف كل الكشوف وكل الحركات من هذا الجهاز"
            style={{ ...toolbarBtn, color: '#c0392b', borderColor: '#f0c9c4', background: '#fff5f4', cursor: processing ? 'not-allowed' : 'pointer', opacity: processing ? 0.6 : 1 }}
          >
            <Eraser style={{ width: 12, height: 12 }} /> حذف الكل
          </button>
        )}

        {/* حذف النتائج المعروضة — يظهر فقط عند تفعيل بحث/فلترة مبلغ */}
        {(search.trim() !== '' || minAmount !== '' || maxAmount !== '') && filtered.length > 0 && (
          <button
            onClick={handleDeleteFiltered}
            disabled={processing}
            title="حذف كل الحركات الظاهرة في النتائج الحالية (بعد البحث وفلترة المبلغ)"
            style={{ ...toolbarBtn, color: '#b91c1c', borderColor: '#fca5a5', background: '#fef2f2', fontWeight: 700, cursor: processing ? 'not-allowed' : 'pointer', opacity: processing ? 0.6 : 1 }}
          >
            <Trash2 style={{ width: 12, height: 12 }} /> حذف النتائج ({filtered.length})
          </button>
        )}
      </div>

      {/* Uploaded statements strip */}
      {files.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
          {files.map((f) => (
            <div key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderRadius: 10, background: '#f0f0f0', border: '1px solid #ececec', minWidth: 240, maxWidth: 380 }}>
              <Building2 style={{ width: 15, height: 15, color: LC, flexShrink: 0 }} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
                <span
                  style={{
                    fontSize: 12, fontFamily: "'Cairo',sans-serif", overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    // Extracted account holder = bold/dark; filename fallback = lighter
                    // so it's never misread as the statement owner's name.
                    fontWeight: f.accountHolder ? 700 : 600,
                    color: f.accountHolder ? TC : LC,
                  }}
                  title={f.accountHolder ? `صاحب الكشف: ${f.accountHolder} — ${f.fileName}` : `صاحب الكشف غير محدد — ${f.fileName}`}
                >
                  {f.accountHolder || f.fileName}
                </span>
                <span style={{ fontSize: 10.5, color: MUTED, fontFamily: "'Cairo',sans-serif", overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {headerBusy[f.id]
                    ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#6366f1', fontWeight: 700 }}><Loader2 style={{ width: 11, height: 11, animation: 'spin 1s linear infinite' }} /> جاري قراءة الاسم والرقم…</span>
                    : f.accountNumber
                      ? <span style={{ fontFamily: "'Plus Jakarta Sans',sans-serif", direction: 'ltr', unicodeBidi: 'embed' }} title={f.iban ? `${f.accountNumber} — ${f.iban}` : f.accountNumber}>{f.accountNumber}</span>
                      : headerFailed[f.id]
                        ? <span style={{ color: '#c0392b', fontWeight: 700 }}>تعذّر قراءة رقم الحساب — أعد المحاولة</span>
                        : <span>رقم الحساب غير محدد</span>}
                  {!headerBusy[f.id] && <>{' · '}{f.rowCount} حركة</>}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
                <button onClick={() => reExtractHeader(f)} disabled={!!headerBusy[f.id]} title="إعادة قراءة اسم ورقم الحساب من الصفحة الأولى بالذكاء الاصطناعي" style={{ background: 'none', border: 'none', cursor: headerBusy[f.id] ? 'wait' : 'pointer', padding: 2, color: '#6366f1', display: 'inline-flex' }}>
                  {headerBusy[f.id]
                    ? <Loader2 style={{ width: 13, height: 13, animation: 'spin 1s linear infinite' }} />
                    : <Sparkles style={{ width: 13, height: 13 }} />}
                </button>
                <button onClick={() => openOriginal(f.id)} title="عرض الملف الأصلي" style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2, color: LC, display: 'inline-flex' }}>
                  <Paperclip style={{ width: 13, height: 13 }} />
                </button>
                <button onClick={() => setEditFile(f)} title="تعديل صاحب الحساب ورقمه" style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2, color: LC, display: 'inline-flex' }}>
                  <Pencil style={{ width: 13, height: 13 }} />
                </button>
                <button onClick={() => handleDeleteFile(f)} title="حذف الكشف" style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2, color: '#c0392b', display: 'inline-flex' }}>
                  <Trash2 style={{ width: 13, height: 13 }} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Table */}
      <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
        {filtered.length === 0 ? (
          <div style={{ padding: '48px 20px', textAlign: 'center', color: MUTED, fontSize: 13, fontFamily: "'Cairo',sans-serif" }}>
            {rows.length === 0 ? 'لا توجد حركات بعد — ارفع كشف حساب للبدء' : 'لا توجد نتائج مطابقة'}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 1180 }}>
              <thead>
                <tr>
                  <th style={{ ...TH, width: 56, textAlign: 'center' }}>التسلسل</th>
                  <th style={TH}>التاريخ</th>
                  <th style={{ ...TH, textAlign: 'center' }}>نوع العملية</th>
                  <th style={TH}>اسم المحوِّل</th>
                  <th style={TH}>رقم حسابه</th>
                  <th style={TH}>مبلغ العملية</th>
                  <th style={TH}>اسم المحوَّل له</th>
                  <th style={TH}>رقم حسابه</th>
                  <th style={TH}>مرجع العملية</th>
                  <th style={{ ...TH, textAlign: 'center' }}>إجراء</th>
                  <th style={{ ...TH, textAlign: 'center' }}>تعديل</th>
                  <th style={{ ...TH, textAlign: 'center' }}>حذف</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r, i) => {
                  // المحوِّل = statement owner (file header), ALWAYS — not swapped by
                  // direction. المحوَّل له = the per-row counterparty, ALWAYS.
                  const owner = rowOwner(r);
                  const opLabel = classifyOperation(r);
                  const incoming = r.credit > 0;
                  const outgoing = r.debit > 0;
                  const amount = incoming ? r.credit : outgoing ? r.debit : 0;
                  // Tint/colour from the FACTUAL money direction (debit/credit),
                  // independent of the label text: وارد green, صادر red.
                  const tint = incoming
                    ? { bg: '#dcfce7', fg: '#15803d' }
                    : outgoing
                      ? { bg: '#fee2e2', fg: '#b91c1c' }
                      : { bg: '#f0f0f0', fg: LC };
                  return (
                    <tr key={r.id}>
                      <td style={{ ...TD, textAlign: 'center', color: MUTED, fontFamily: "'Plus Jakarta Sans',sans-serif" }}>{i + 1}</td>
                      <td style={TD}>{r.date ? formatDate(r.date) : '—'}</td>
                      <td style={{ ...TD, textAlign: 'center' }}>
                        <span title={r.description || undefined} style={{ fontSize: 11, padding: '2px 10px', borderRadius: 20, background: tint.bg, color: tint.fg, fontWeight: 700, whiteSpace: 'nowrap' }}>
                          {opLabel || '—'}
                        </span>
                      </td>
                      <td style={{ ...TD, whiteSpace: 'normal', maxWidth: 200, fontWeight: 600 }} title={owner.name || undefined}>{owner.name || '—'}</td>
                      <td style={{ ...TD, fontFamily: "'Plus Jakarta Sans',sans-serif", direction: 'ltr', textAlign: 'right' }}>{owner.account ? maskAccount(owner.account) : '—'}</td>
                      <td style={{ ...TD, color: outgoing ? '#b91c1c' : incoming ? '#15803d' : TC, fontFamily: "'Plus Jakarta Sans',sans-serif", fontWeight: 700 }}>{amount > 0 ? formatSAR(amount) : '—'}</td>
                      <td style={{ ...TD, whiteSpace: 'normal', maxWidth: 200, fontWeight: 600 }} title={r.counterparty || undefined}>{r.counterparty || '—'}</td>
                      <td style={{ ...TD, fontFamily: "'Plus Jakarta Sans',sans-serif", direction: 'ltr', textAlign: 'right' }}>{r.counterpartyAccount ? maskAccount(r.counterpartyAccount) : '—'}</td>
                      <td style={{ ...TD, fontFamily: "'Plus Jakarta Sans',sans-serif", direction: 'ltr', textAlign: 'right' }}>{r.referenceNumber ? maskReference(r.referenceNumber) : '—'}</td>
                      <td style={{ ...TD, textAlign: 'center' }}>
                        <button onClick={() => openOriginal(r.fileId)} title={fileName(r.fileId)} style={iconBtn}>
                          <Paperclip style={{ width: 14, height: 14 }} />
                        </button>
                      </td>
                      <td style={{ ...TD, textAlign: 'center' }}>
                        <button onClick={() => openEditRow(r)} title="تعديل" style={iconBtn}>
                          <Pencil style={{ width: 14, height: 14 }} />
                        </button>
                      </td>
                      <td style={{ ...TD, textAlign: 'center' }}>
                        <button onClick={() => handleDeleteRow(r)} title="حذف" style={{ ...iconBtn, color: '#b91c1c' }}>
                          <Trash2 style={{ width: 14, height: 14 }} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Attachment preview modal */}
      {preview && (
        <div onClick={() => setPreview(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, width: 'min(900px, 96vw)', height: 'min(90vh, 900px)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid #f0f0f0' }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: TC, fontFamily: "'Cairo',sans-serif", overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{preview.name}</span>
              <button onClick={() => setPreview(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: LC, display: 'inline-flex' }}><X style={{ width: 18, height: 18 }} /></button>
            </div>
            <div style={{ flex: 1, overflow: 'auto', background: '#fafafa', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {preview.mime.startsWith('image/')
                ? <img src={preview.url} alt={preview.name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                : preview.mime === 'application/pdf' || /\.pdf$/i.test(preview.name)
                  ? <iframe src={preview.url} title={preview.name} style={{ width: '100%', height: '100%', border: 'none' }} />
                  : (
                    <div style={{ textAlign: 'center', padding: 30 }}>
                      <p style={{ fontSize: 13, color: LC, fontFamily: "'Cairo',sans-serif", marginBottom: 14 }}>لا يمكن عرض هذا النوع داخل المتصفح</p>
                      <a href={preview.url} download={preview.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 18px', borderRadius: 9, background: '#ececec', color: '#1f1f1f', fontSize: 13, fontWeight: 700, textDecoration: 'none', fontFamily: "'Cairo',sans-serif" }}>
                        <FileSpreadsheet style={{ width: 14, height: 14 }} /> تنزيل الملف الأصلي
                      </a>
                    </div>
                  )}
            </div>
          </div>
        </div>
      )}

      {/* Row edit modal */}
      {editRow && (
        <div onClick={() => setEditRow(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()} dir="rtl" style={{ background: '#fff', borderRadius: 14, width: 'min(560px, 96vw)', maxHeight: '90vh', overflow: 'auto', display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '1px solid #f0f0f0' }}>
              <span style={{ fontSize: 14, fontWeight: 800, color: TC, fontFamily: "'Cairo',sans-serif" }}>تعديل الحركة</span>
              <button onClick={() => setEditRow(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: LC, display: 'inline-flex' }}><X style={{ width: 18, height: 18 }} /></button>
            </div>
            <div style={{ padding: 18, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <label style={labelStyle}>التاريخ
                <input type="date" value={editRow.date} onChange={(e) => setEditRow({ ...editRow, date: e.target.value })} style={inputStyle} />
              </label>
              <label style={labelStyle}>نوع العملية
                <select
                  value={editRow.operationType || ''}
                  onChange={(e) => {
                    const op = e.target.value;
                    const amt = editRow.debit > 0 ? editRow.debit : editRow.credit;
                    setEditRow(isIncomingOp(op)
                      ? { ...editRow, operationType: op, credit: amt, debit: 0 }
                      : { ...editRow, operationType: op, debit: amt, credit: 0 });
                  }}
                  style={{ ...inputStyle, cursor: 'pointer' }}>
                  {!editRow.operationType && <option value="">—</option>}
                  {OP_TYPES.map((op) => <option key={op} value={op}>{op}</option>)}
                </select>
              </label>
              <label style={labelStyle}>مبلغ العملية
                <input type="number" inputMode="decimal"
                  value={(editRow.debit > 0 ? editRow.debit : editRow.credit) || ''}
                  onChange={(e) => {
                    const v = Number(e.target.value) || 0;
                    setEditRow(isIncomingOp(editRow.operationType || '')
                      ? { ...editRow, credit: v, debit: 0 }
                      : { ...editRow, debit: v, credit: 0 });
                  }}
                  style={inputStyle} />
              </label>
              <label style={labelStyle}>مرجع العملية
                <input value={editRow.referenceNumber} onChange={(e) => setEditRow({ ...editRow, referenceNumber: e.target.value })} style={{ ...inputStyle, direction: 'ltr', textAlign: 'right' }} />
              </label>
              <label style={{ ...labelStyle, gridColumn: '1 / -1' }}>اسم المحوَّل له
                <input value={editRow.counterparty} onChange={(e) => setEditRow({ ...editRow, counterparty: e.target.value })} style={inputStyle} />
              </label>
              <label style={{ ...labelStyle, gridColumn: '1 / -1' }}>رقم حساب المحوَّل له
                <input value={editRow.counterpartyAccount} onChange={(e) => setEditRow({ ...editRow, counterpartyAccount: e.target.value })} style={{ ...inputStyle, direction: 'ltr', textAlign: 'right' }} />
              </label>
              <label style={{ ...labelStyle, gridColumn: '1 / -1' }}>الوصف
                <input value={editRow.description} onChange={(e) => setEditRow({ ...editRow, description: e.target.value })} style={inputStyle} />
              </label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-start', gap: 10, padding: '14px 18px', borderTop: '1px solid #f0f0f0' }}>
              <button onClick={handleSaveEdit} style={{ ...toolbarBtn, background: TC, color: '#fff', border: 'none', padding: '9px 20px', fontWeight: 700 }}>حفظ</button>
              <button onClick={() => setEditRow(null)} style={{ ...toolbarBtn, padding: '9px 20px' }}>إلغاء</button>
            </div>
          </div>
        </div>
      )}

      {/* Statement-file owner edit modal */}
      {editFile && (
        <div onClick={() => setEditFile(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()} dir="rtl" style={{ background: '#fff', borderRadius: 14, width: 'min(480px, 96vw)', maxHeight: '90vh', overflow: 'auto', display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '1px solid #f0f0f0' }}>
              <span style={{ fontSize: 14, fontWeight: 800, color: TC, fontFamily: "'Cairo',sans-serif" }}>بيانات صاحب الحساب</span>
              <button onClick={() => setEditFile(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: LC, display: 'inline-flex' }}><X style={{ width: 18, height: 18 }} /></button>
            </div>
            <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p style={{ margin: 0, fontSize: 12, color: LC, fontFamily: "'Cairo',sans-serif", lineHeight: 1.6 }}>
                اسم صاحب الحساب يظهر في خانة «اسم المحوِّل» في كل حركات هذا الكشف.
              </p>
              <label style={labelStyle}>اسم صاحب الحساب
                <input value={editFile.accountHolder || ''} onChange={(e) => setEditFile({ ...editFile, accountHolder: e.target.value })} placeholder="مثال: ميلا احمد الجهني" style={inputStyle} />
              </label>
              <label style={labelStyle}>رقم الحساب
                <input value={editFile.accountNumber || ''} onChange={(e) => setEditFile({ ...editFile, accountNumber: e.target.value })} placeholder="غير محدد" style={{ ...inputStyle, direction: 'ltr', textAlign: 'right' }} />
              </label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-start', gap: 10, padding: '14px 18px', borderTop: '1px solid #f0f0f0' }}>
              <button onClick={handleSaveFile} style={{ ...toolbarBtn, background: TC, color: '#fff', border: 'none', padding: '9px 20px', fontWeight: 700 }}>حفظ</button>
              <button onClick={() => setEditFile(null)} style={{ ...toolbarBtn, padding: '9px 20px' }}>إلغاء</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
