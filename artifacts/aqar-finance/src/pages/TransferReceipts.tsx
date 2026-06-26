import { useState, useMemo, useRef, useEffect } from 'react';
import { Plus, Trash2, Pencil, Search, Download, X, Paperclip, Users, Copy, Loader2, FolderOpen, CheckSquare, Square, FileText, Image, Wand2, ArrowUpDown, RefreshCw, Printer } from 'lucide-react';
import { getFileData, putFileData, deleteFileData, listFileIds } from '@/lib/fileDb';
import { getReceipts, addReceipts, updateReceipts, reclassifyReceipts, clearAllReceipts, setReceiptDedupStatus, quarantineReceipt, RECEIPTS_CHANGED_EVENT, type ReceiptRow, type DuplicateReceiptRow } from '@/lib/receiptsStore';
import { Link } from 'wouter';
import { AlertTriangle, ShieldCheck, CheckCircle2 } from 'lucide-react';
import { sha256OfBlob, sha256OfDataUrl } from '@/lib/receiptDedup';
import { verifyAppPassword } from '@/lib/appLock';
import { compressImage } from '@/lib/imageUtils';
import { useReceiptSortStatus } from '@/lib/useReceiptSort';
import { maskAccount, maskReference, normalizeAccount } from '@/lib/financialDisplay';
import { enrichSenderNames } from '@/lib/enrichSenderNames';
import { extractReceiptFromDataUrl as extractFromDataUrl, smartReceiptName } from '@/lib/receiptExtract';
import { DriveImportBar } from '@/components/DriveImportBar';
import { toast } from 'sonner';
import { getBeneficiaries, ensureBeneficiaryAccount, type Beneficiary } from '@/lib/beneficiaries';

// Canonical receipt row shape lives in the shared receipts store. Metadata is
// persisted in IndexedDB (not localStorage) so the page can hold thousands of
// receipts; blobs live in the IndexedDB `files` store keyed by receipt id.
type Receipt = ReceiptRow;

// ── Document files from الحوالات folder ─────────────────────────────────
interface DocFileMeta {
  id: string;
  name: string;
  type: string;
  size: number;
  folderId: string;
  uploadedAt: string;
}
function loadTransferDocs(): DocFileMeta[] {
  try {
    const all: DocFileMeta[] = JSON.parse(localStorage.getItem('aqar_doc_files') || '[]');
    return all.filter(f => f.folderId === 'root-transfers');
  } catch { return []; }
}
function formatBytes(b: number) {
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(0) + ' KB';
  return (b / (1024 * 1024)).toFixed(1) + ' MB';
}

function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

// ── ReceiptThumb ─────────────────────────────────────────────────────────────
// مصغّرة (thumbnail) للإيصال داخل الجدول: تحضر الـ dataURL من IndexedDB
// عند ظهور الصف في الـ DOM (lazy)، وتعرض الصورة مباشرة كزر يفتح المعاينة
// الكبيرة. PDFs تعرض رمز PDF بدل thumbnail لأنها لا تُرسم في <img>.
function ReceiptThumb({ receiptId, fileName, onOpen }: {
  receiptId: string;
  fileName: string;
  onOpen: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const isPdf = /\.pdf$/i.test(fileName) || url?.startsWith('data:application/pdf');

  // نحاول جلب البيانات من IndexedDB، ونعيد المحاولة لو فشلت في البداية.
  // السبب: عند تحميل الصفحة قد تكون هجرة البيانات من localStorage إلى
  // IndexedDB (داخل getReceipts) ما زالت تعمل بالتوازي مع تركيب المكوّن،
  // فلو طلبنا البيانات قبل اكتمال الهجرة سنحصل على null. نسمع أيضاً لحدث
  // 'aqar:receipt-blob-updated' حتى نُحدّث الصورة بعد اكتمال الرفع أو
  // الهجرة دون الحاجة لإعادة تحميل الصفحة.
  useEffect(() => {
    let cancelled = false;
    async function tryFetch(): Promise<boolean> {
      try {
        const data = await getFileData(receiptId);
        if (cancelled) return true;
        if (data) { setUrl(data); setMissing(false); return true; }
        return false;
      } catch {
        return false;
      }
    }
    async function loadWithRetry() {
      if (await tryFetch()) return;
      // المحاولة الثانية بعد 800ms (وقت كافٍ لانتهاء الهجرة في الغالب)
      await new Promise(r => setTimeout(r, 800));
      if (cancelled) return;
      if (await tryFetch()) return;
      if (!cancelled) setMissing(true);
    }
    loadWithRetry();

    function onBlobUpdated(e: Event) {
      const detail = (e as CustomEvent<{ id?: string }>).detail;
      if (!detail?.id || detail.id === receiptId) {
        setMissing(false);
        tryFetch();
      }
    }
    window.addEventListener('aqar:receipt-blob-updated', onBlobUpdated as EventListener);
    return () => {
      cancelled = true;
      window.removeEventListener('aqar:receipt-blob-updated', onBlobUpdated as EventListener);
    };
  }, [receiptId]);

  const baseBoxStyle: React.CSSProperties = {
    width: 44, height: 44,
    borderRadius: 7,
    border: '1px solid #e0e0e0',
    background: '#fafafa',
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    cursor: 'pointer', padding: 0, overflow: 'hidden',
  };

  if (missing) {
    return (
      <span style={{ ...baseBoxStyle, cursor: 'default', color: '#ccc' }} title="لا توجد صورة محفوظة لهذا الإيصال">
        <Paperclip style={{ width: 14, height: 14 }} />
      </span>
    );
  }
  if (!url) {
    return <span style={{ ...baseBoxStyle, cursor: 'default' }}><Loader2 style={{ width: 14, height: 14, color: '#bbb', animation: 'spin 1s linear infinite' }} /></span>;
  }
  if (isPdf) {
    return (
      <button onClick={onOpen} style={{ ...baseBoxStyle, flexDirection: 'column', gap: 1 }} title="فتح ملف PDF">
        <FileText style={{ width: 16, height: 16, color: '#b91c1c' }} />
        <span style={{ fontSize: 8, fontWeight: 800, color: '#b91c1c', fontFamily: "'Nunito',sans-serif" }}>PDF</span>
      </button>
    );
  }
  return (
    <button onClick={onOpen} style={baseBoxStyle} title="تكبير صورة الحوالة">
      <img src={url} alt="صورة الحوالة" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
    </button>
  );
}


// smartReceiptName + extractFromDataUrl moved to lib/receiptExtract.ts so the
// Google Drive auto-importer and this page share one AI prompt + one naming
// convention. They're imported above (extractReceiptFromDataUrl as extractFromDataUrl).

const EMPTY: Omit<Receipt, 'id' | 'createdAt' | 'documentUrl' | 'documentName'> = {
  date: '', operationType: 'حوالة صادرة', senderName: '', senderAccount: '',
  amount: 0, recipientName: '', recipientAccount: '', costCenter: '', referenceNumber: '', phone: '',
};

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Concurrency-limited map: runs `worker` over `items` with at most `limit` in flight.
async function runConcurrent<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

function basePersonName(v: string): string {
  return (v || '').trim().replace(/\s+\d+$/, '').trim();
}

function receiptPartyMatches(query: string): Beneficiary[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return getBeneficiaries()
    .filter((b) =>
      [b.name, b.canonicalName, b.accountNumber]
        .some((v) => (v || '').toLowerCase().includes(q)),
    )
    .slice(0, 8);
}

function ReceiptPartyInput(props: {
  label: string;
  name: string;
  account: string;
  onNameChange: (v: string) => void;
  onAccountChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const matches = useMemo(() => receiptPartyMatches(props.name || props.account), [props.name, props.account]);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setActive(0);
  }, [props.name, props.account]);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  function pick(b: Beneficiary) {
    props.onNameChange(b.canonicalName || basePersonName(b.name) || b.name);
    props.onAccountChange(b.accountNumber || '');
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open || matches.length === 0) {
      if (e.key === 'ArrowDown' && matches.length > 0) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = matches[active];
      if (item) pick(item);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  }

  return (
    <div ref={boxRef} style={{ position:'relative' }}>
      <label style={{ fontSize:11, color:'#6a6a6a', fontFamily:"'Cairo',sans-serif", display:'block', marginBottom:4 }}>{props.label}</label>
      <input
        value={props.name}
        onChange={e => { props.onNameChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        style={{ width:'100%', padding:'8px 11px', borderRadius:8, border:'1px solid #d8d8d8', fontSize:12, color:'#000', fontFamily:"'Cairo',sans-serif", outline:'none', boxSizing:'border-box', background:'#fff' }}
        placeholder="اكتب الاسم أو اختر من القائمة المحفوظة"
      />
      {open && matches.length > 0 && (
        <div style={{ position:'absolute', top:'100%', insetInlineStart:0, insetInlineEnd:0, marginTop:4, background:'#fff', border:'1px solid #d8d8d8', borderRadius:10, boxShadow:'0 10px 24px rgba(0,0,0,0.12)', zIndex:260, maxHeight:220, overflowY:'auto' }}>
          {matches.map((b, i) => (
            <button
              key={b.id}
              type="button"
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(b)}
              style={{ width:'100%', textAlign:'right', background:i===active ? '#f5f5f5' : '#fff', border:'none', borderBottom:'1px solid #f0f0f0', padding:'10px 12px', cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}
            >
              <div style={{ fontSize:12, fontWeight:700, color:'#1f1f1f' }}>{b.name}</div>
              <div dir="ltr" style={{ fontSize:11, color:'#666', textAlign:'left' }}>{b.accountNumber || '—'}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function TransferReceipts() {
  const [rows, setRows]         = useState<Receipt[]>([]);
  const [loaded, setLoaded]     = useState(false);
  // Initial load from the shared IndexedDB-backed store. The one-time migration
  // off localStorage happens inside getReceipts(). `loaded` gates the backfill +
  // cleanup effects below so they don't run against an empty list (and then get
  // overwritten by this async load).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await getReceipts();
        if (!cancelled) setRows(data);
      } catch (e) {
        console.error('Failed to load receipts', e);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);
  // Reload when another page (Documents auto-sync / SmartImport) adds receipts.
  // Debounced: a bulk upload on THIS page dispatches one event per batch, so
  // without debouncing a 6000-file import would trigger ~150 full reloads.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const onChanged = () => {
      if (t) return;
      t = setTimeout(() => { t = null; getReceipts().then(setRows).catch(() => {}); }, 300);
    };
    window.addEventListener('aqar:transfers-changed', onChanged);
    return () => { if (t) clearTimeout(t); window.removeEventListener('aqar:transfers-changed', onChanged); };
  }, []);

  // ── Backfill: ملفات حُفظت سابقاً في مجلد "الحوالات" بمركز المستندات قبل
  // أن نضيف الإدراج التلقائي في صفحة الحوالات. نسحبها مرة واحدة ونضيف
  // صفّاً هيكلياً لكل ملف غير مُرحَّل سابقاً. لا تكرار: نُعلِّم كل id منقول
  // في مجموعة محفوظة بالـlocalStorage (`aqar_transfers_backfilled_doc_ids`).
  useEffect(() => {
    if (!loaded) return;
    (async () => {
      let docs: { id: string; name: string; data?: string; folderId: string }[] = [];
      try { docs = JSON.parse(localStorage.getItem('aqar_doc_files') || '[]'); } catch { return; }
      const transferDocs = docs.filter(d => d.folderId === 'root-transfers' && d.data);
      if (!transferDocs.length) return;
      let migrated: string[] = [];
      try { migrated = JSON.parse(localStorage.getItem('aqar_transfers_backfilled_doc_ids') || '[]'); } catch {}
      const migratedSet = new Set(migrated);
      const todo = transferDocs.filter(d => !migratedSet.has(d.id));
      if (!todo.length) return;

      const nowIso = new Date().toISOString();
      const newReceipts: Receipt[] = [];
      for (const d of todo) {
        const newId = uid();
        try { await putFileData(newId, d.data!); }
        catch (e) { console.warn('backfill putFileData failed', d.id, e); continue; }
        const fh = await sha256OfDataUrl(d.data!);
        // ZERO-FABRICATION: legacy docs have no OCR yet → no invented date/op/ref.
        newReceipts.push({
          id: newId,
          date: '',
          operationType: '',
          senderName: '', senderAccount: '',
          amount: 0,
          recipientName: '', recipientAccount: '',
          costCenter: '',
          referenceNumber: '',
          phone: '',
          documentName: d.name,
          createdAt: nowIso,
          ...(fh ? { fileHash: fh, originalFileHash: fh } : {}),
        });
        migratedSet.add(d.id);
        window.dispatchEvent(new CustomEvent('aqar:receipt-blob-updated', { detail: { id: newId } }));
      }
      if (!newReceipts.length) return;
      try { localStorage.setItem('aqar_transfers_backfilled_doc_ids', JSON.stringify([...migratedSet])); } catch {}
      // Append-only: merge into the latest store (never clobbers concurrent adds).
      // Duplicates among these legacy docs are quarantined automatically.
      const res = await addReceipts(newReceipts, { uploadedBy: 'سحب من مركز المستندات' });
      setRows(res.rows);
      toast.success(`تم سحب ${res.added + res.review} حوالة سابقة من مركز المستندات`);
    })();
  }, [loaded]);
  // One-time cleanup: قبل اليوم كان الـAI يرجّع "فارغ" حرفياً ونخزّنها كقيمة.
  // ننظّف أي صف خُزّن بهذه الـ placeholders حتى تظهر الخلية فعلاً فارغة (—).
  useEffect(() => {
    if (!loaded) return;
    const TOKENS = new Set(['فارغ', 'غير محدد', 'غير معروف', 'لا يوجد', 'لايوجد', '-', '—', '–', 'null', 'undefined', 'n/a', 'na', 'none']);
    const clean = (s: string | undefined) => {
      if (!s) return s ?? '';
      const t = s.trim();
      return TOKENS.has(t.toLowerCase()) ? '' : s;
    };
    const cleanRow = (r: Receipt): Receipt => {
      const sn = clean(r.senderName), sa = clean(r.senderAccount), rn = clean(r.recipientName),
            ra = clean(r.recipientAccount), rf = clean(r.referenceNumber);
      if (sn !== r.senderName || sa !== r.senderAccount || rn !== r.recipientName || ra !== r.recipientAccount || rf !== r.referenceNumber) {
        return { ...r, senderName: sn, senderAccount: sa, recipientName: rn, recipientAccount: ra, referenceNumber: rf };
      }
      return r;
    };
    // Cheap check against the loaded snapshot so we don't rewrite the whole
    // store on every page load. The actual write goes through updateReceipts,
    // which re-applies cleanRow to the LATEST store (preserving concurrent adds).
    if (!rows.some(r => cleanRow(r) !== r)) return;
    updateReceipts(prev => prev.map(cleanRow)).then(setRows).catch(() => {});
  }, [loaded]);
  const [search, setSearch]     = useState('');
  // فلترة المبلغ (من/إلى) — قيم نصية في المدخلات، تُحوَّل لأرقام عند الفلترة.
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [groupByName, setGroup] = useState(false);
  const [showDupes, setDupes]   = useState(false);
  const [showReview, setReview] = useState(false);
  // ترتيب الجدول: يدور عبر هذه الأوضاع بالضغط على زر «إعادة فرز».
  // 'none' = الترتيب الطبيعي (الأحدث أولاً حسب createdAt).
  type SortMode = 'none' | 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc' | 'sender';
  const SORT_LABELS: Record<SortMode, string> = {
    'none': 'بدون فرز',
    'date-desc': 'الأحدث أولاً',
    'date-asc': 'الأقدم أولاً',
    'amount-desc': 'الأكبر مبلغاً',
    'amount-asc': 'الأصغر مبلغاً',
    'sender': 'حسب اسم المحول',
  };
  const SORT_ORDER: SortMode[] = ['none', 'date-desc', 'date-asc', 'amount-desc', 'amount-asc', 'sender'];
  const [sortMode, setSortMode] = useState<SortMode>('none');
  // Pagination: render only the first `visibleCount` filtered rows so a dataset
  // of thousands of receipts doesn't mount thousands of <tr> + thumbnails at
  // once. Totals/print/export still use the full `filtered` list below.
  const PAGE = 300;
  const [visibleCount, setVisibleCount] = useState(PAGE);
  const [reExtracting, setReExtracting] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing]   = useState<Receipt | null>(null);
  const [form, setForm]         = useState({ ...EMPTY });
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress]     = useState({ done: 0, total: 0, errors: 0 });
  // Live progress of the GLOBAL background AI engine (fills skeletal rows after a
  // bulk upload, continues across navigation). Distinct from `processing` above,
  // which only covers in-page work (re-extract / drive import on THIS screen).
  const receiptSort = useReceiptSortStatus();
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<Receipt | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // ── Bulk-insert buffering ───────────────────────────────────────────────
  // Buffer rows produced during a bulk upload and merge them into state in
  // batches. Without this, a 6000-file upload does 6000 `[newRow, ...prev]`
  // array copies + re-renders (O(n²)) and locks up the tab. Each batch is
  // persisted via addReceipts (serialized merge against the latest store), so a
  // concurrent add from another component can never be clobbered.
  const pendingRows = useRef<Receipt[]>([]);
  const rowFlushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Track in-flight batch persists so the caller can await them and surface a
  // failure instead of optimistically reporting success on a dropped write.
  const pendingWrites = useRef<Promise<void>[]>([]);
  const writeError = useRef(false);
  // Source label recorded on quarantined duplicates + accumulated triage counts
  // across all batches of a single upload/import operation. The duplicate guard
  // lives in addReceipts; we just tally what it reports so we can show the owner
  // a summary (جديدة / مكرّرة / تحتاج مراجعة) when the operation finishes.
  const uploadSource = useRef<string>('رفع يدوي');
  const uploadStats = useRef({ added: 0, review: 0, duplicates: 0, duplicateRows: [] as DuplicateReceiptRow[] });
  const resetUploadStats = () => { uploadStats.current = { added: 0, review: 0, duplicates: 0, duplicateRows: [] }; };
  const [triage, setTriage] = useState<{ added: number; review: number; duplicates: number; duplicateRows: DuplicateReceiptRow[] } | null>(null);
  const flushPendingRows = () => {
    if (rowFlushTimer.current) { clearTimeout(rowFlushTimer.current); rowFlushTimer.current = null; }
    if (pendingRows.current.length === 0) return;
    const batch = pendingRows.current;
    pendingRows.current = [];
    setRows(prev => [...batch, ...prev]); // optimistic; the change-event reload reconciles (drops quarantined dups)
    pendingWrites.current.push(
      addReceipts(batch, { uploadedBy: uploadSource.current }).then(
        (res) => {
          uploadStats.current.added += res.added;
          uploadStats.current.review += res.review;
          uploadStats.current.duplicates += res.duplicates;
          if (res.duplicateRows.length) uploadStats.current.duplicateRows.push(...res.duplicateRows);
        },
        (e) => { console.error('Receipt batch persist failed', e); writeError.current = true; },
      ),
    );
  };
  // Await all buffered batch writes and report once if any failed.
  const settlePendingWrites = async () => {
    await Promise.allSettled(pendingWrites.current);
    pendingWrites.current = [];
    if (writeError.current) {
      writeError.current = false;
      toast.error('تعذّر حفظ بعض الإيصالات — يرجى إعادة المحاولة');
    }
  };
  const queueRow = (row: Receipt) => {
    pendingRows.current.unshift(row);
    if (pendingRows.current.length >= 40) { flushPendingRows(); return; }
    if (rowFlushTimer.current) return;
    rowFlushTimer.current = setTimeout(flushPendingRows, 500);
  };

  // ── Progress throttling ─────────────────────────────────────────────────
  // Keep authoritative counts in a ref and push them to React state at most
  // every ~150ms, so progress reporting doesn't re-render per completed file.
  const progressCounts = useRef({ done: 0, total: 0, errors: 0 });
  const progressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushProgress = () => {
    if (progressTimer.current) { clearTimeout(progressTimer.current); progressTimer.current = null; }
    setProgress({ ...progressCounts.current });
  };
  const startProgress = (total: number) => {
    progressCounts.current = { done: 0, total, errors: 0 };
    setProgress({ done: 0, total, errors: 0 });
  };
  const bumpProgress = (isError = false) => {
    progressCounts.current.done += 1;
    if (isError) progressCounts.current.errors += 1;
    if (progressTimer.current) return;
    progressTimer.current = setTimeout(flushProgress, 150);
  };

  // ── Import from Documents (الحوالات folder) ──────────────────────────
  const [showImport, setShowImport]   = useState(false);
  const [docFiles, setDocFiles]       = useState<DocFileMeta[]>([]);
  const [selected, setSelected]       = useState<Set<string>>(new Set());
  const [importProc, setImportProc]   = useState(false);
  const [importStatus, setImportStatus] = useState<Record<string, 'pending'|'done'|'error'>>({});
  // Throttle per-row import status the same way as progress: keep the truth in a
  // ref and flush to state at most every ~150ms (avoids one re-render per file).
  const importStatusRef = useRef<Record<string, 'pending'|'done'|'error'>>({});
  const importStatusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushImportStatus = () => {
    if (importStatusTimer.current) { clearTimeout(importStatusTimer.current); importStatusTimer.current = null; }
    setImportStatus({ ...importStatusRef.current });
  };
  const markImportStatus = (id: string, status: 'pending'|'done'|'error') => {
    importStatusRef.current[id] = status;
    if (importStatusTimer.current) return;
    importStatusTimer.current = setTimeout(flushImportStatus, 150);
  };

  const openImportModal = () => {
    const files = loadTransferDocs();
    setDocFiles(files);
    setSelected(new Set());
    setImportStatus({});
    setShowImport(true);
  };

  const toggleSelect = (id: string) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const toggleAll = () => {
    if (selected.size === docFiles.length) setSelected(new Set());
    else setSelected(new Set(docFiles.map(f => f.id)));
  };

  const handleImportDocs = async () => {
    if (selected.size === 0) return;
    if (!loaded) { toast.info('يتم تحميل البيانات، أعد المحاولة بعد لحظة'); return; }
    setImportProc(true);
    uploadSource.current = 'سحب من مركز المستندات';
    resetUploadStats();
    const toProcess = docFiles.filter(f => selected.has(f.id));
    startProgress(toProcess.length);
    const initial: Record<string, 'pending'|'done'|'error'> = {};
    toProcess.forEach(f => { initial[f.id] = 'pending'; });
    importStatusRef.current = initial;
    setImportStatus(initial);

    try {
    await runConcurrent(toProcess, 8, async (docFile) => {
      try {
        const dataUrl = await getFileData(docFile.id);
        if (!dataUrl) {
          markImportStatus(docFile.id, 'error');
          bumpProgress(true);
          return;
        }
        const fileHash = await sha256OfDataUrl(dataUrl);
        const extracted = await extractFromDataUrl(dataUrl);
        const newId = uid();
        // Persist blob in IDB under the new receipt id so preview can fetch it later.
        await putFileData(newId, dataUrl);
        window.dispatchEvent(new CustomEvent('aqar:receipt-blob-updated', { detail: { id: newId } }));
        // ZERO-FABRICATION: keep only what OCR actually returned; no invented
        // date/operation/reference fallbacks.
        const newRow: Receipt = {
          id: newId,
          date: extracted.date || '',
          operationType: extracted.operationType || '',
          senderName: extracted.senderName || '',
          senderAccount: extracted.senderAccount || '',
          amount: extracted.amount || 0,
          recipientName: extracted.recipientName || '',
          recipientAccount: extracted.recipientAccount || '',
          costCenter: '',
          referenceNumber: extracted.referenceNumber || '',
          phone: '',
          documentName: docFile.name,
          createdAt: new Date().toISOString(),
          ...(fileHash ? { fileHash, originalFileHash: fileHash } : {}),
        };
        // Auto-rename the attachment label using the extracted fields so it
        // reads "إيصال - {sender} - {amount} ر.س - {date}" instead of the
        // raw upload filename.
        newRow.documentName = smartReceiptName(newRow);
        queueRow(newRow);
        markImportStatus(docFile.id, 'done');
        bumpProgress();
      } catch {
        markImportStatus(docFile.id, 'error');
        bumpProgress(true);
      }
    });
    } finally {
      flushPendingRows();
      await settlePendingWrites();
      await enrichSendersNow(true);
      flushProgress();
      flushImportStatus();
      setImportProc(false);
      const s = uploadStats.current;
      if (s.duplicates > 0 || s.review > 0) {
        setTriage({ ...s, duplicateRows: [...s.duplicateRows] });
      }
    }
  };

  // Serialized persist: applies the updater to the LATEST persisted store (not a
  // stale in-memory snapshot) and sets state from the canonical result, so it's
  // safe during parallel uploads and never clobbers concurrent cross-component
  // additions.
  const persistFn = async (updater: (prev: Receipt[]) => Receipt[]) => {
    const merged = await updateReceipts(updater);
    setRows(merged);
  };

  // إكمال اسم المحوِّل الفارغ من أي إيصال يحمل نفس رقم الحساب (بعد التطبيع).
  // يُكتب عبر المتجر المتسلسل (updateReceipts) حتى لا يُطمس تعديل/إضافة متزامنة.
  const enrichSendersNow = async (silent = false): Promise<number> => {
    let filled = 0;
    const merged = await updateReceipts(prev => {
      const res = enrichSenderNames(prev, 'senderAccount', 'senderName');
      filled = res.filled;
      return res.rows;
    });
    setRows(merged);
    if (!silent) toast.success(filled > 0 ? `تم إكمال ${filled} اسم محوّل من حسابات مطابقة` : 'لا توجد أسماء ناقصة قابلة للإكمال');
    return filled;
  };

  // Re-extraction buffer: accumulate AI results and flush them in one serialized
  // write (fill-empty only), instead of a full-array IndexedDB write per row —
  // that would be O(n²) at 6000 rows. The merge runs against the LATEST store so
  // it never overwrites concurrent edits or user-entered values.
  const reExtractBuffer = useRef<Map<string, Partial<Receipt>>>(new Map());
  // كل صف نجح في إعادة التفريغ يُسجَّل هنا حتى نعيد فحص التكرار عليه بعد ملء البيانات.
  const reExtractTouched = useRef<Set<string>>(new Set());
  const flushReExtract = async () => {
    if (reExtractBuffer.current.size === 0) return;
    const updates = reExtractBuffer.current;
    reExtractBuffer.current = new Map();
    for (const k of updates.keys()) reExtractTouched.current.add(k);
    const merged = await updateReceipts(prev => prev.map(row => {
      const ex = updates.get(row.id);
      if (!ex) return row;
      // املأ الفارغ فقط — لا تطمس تعديلات المستخدم.
      // This row was just (successfully) re-processed by the manual «إعادة تفريغ»
      // — only rows whose extraction succeeded land in the buffer. Clear any
      // background-engine status badge (pending/processing/error) so it doesn't
      // go stale after a manual retry fills the fields.
      return {
        ...row,
        date:             row.date             || ex.date             || row.date,
        operationType:    row.operationType    || ex.operationType    || row.operationType,
        senderName:       row.senderName       || ex.senderName       || '',
        senderAccount:    row.senderAccount    || ex.senderAccount    || '',
        amount:           row.amount > 0 ? row.amount : (ex.amount || 0),
        recipientName:    row.recipientName    || ex.recipientName    || '',
        recipientAccount: row.recipientAccount || ex.recipientAccount || '',
        referenceNumber:  row.referenceNumber  || ex.referenceNumber  || row.referenceNumber,
        ...(row.aiStatus ? { aiStatus: 'done' as const, aiError: undefined } : {}),
      };
    }));
    setRows(merged);
  };

  // ── حذف المكرر — keep the receipt with the most filled fields ──────────
  // Only rows with a strong signature (sender + amount + date) are eligible
  // for deletion. Weak / empty rows are always preserved so they never get
  // collapsed into one another by mistake.
  async function handleRemoveDuplicates() {
    const fillScore = (r: Receipt) =>
      [r.senderName, r.recipientName, r.senderAccount, r.recipientAccount,
        r.referenceNumber, r.date, r.phone, r.costCenter, r.operationType]
        .filter((v) => v && String(v).trim()).length;
    // Which rows actually have their receipt image stored (cheap key-only scan,
    // no blobs loaded). Used so we never keep a metadata-richer row that has NO
    // attachment while deleting one that holds the actual receipt image.
    let blobIds = new Set<string>();
    try { blobIds = await listFileIds(); } catch { /* fall back to fillScore ordering */ }
    const groups = new Map<string, Receipt[]>();
    const weakRows: Receipt[] = [];
    for (const r of rows) {
      const key = dupKey(r);
      if (!key) { weakRows.push(r); continue; }
      const arr = groups.get(key) ?? [];
      arr.push(r);
      groups.set(key, arr);
    }
    const toDelete: Receipt[] = [];
    const toKeep: Receipt[] = [...weakRows];
    for (const [, group] of groups) {
      if (group.length === 1) { toKeep.push(group[0]); continue; }
      const sorted = [...group].sort((a, b) => {
        // SAFETY: prefer the row that actually has the receipt image, so a
        // duplicate with richer metadata but a missing attachment never wins
        // over the one carrying the real document.
        const hb = (blobIds.has(b.id) ? 1 : 0) - (blobIds.has(a.id) ? 1 : 0);
        if (hb !== 0) return hb;
        const s = fillScore(b) - fillScore(a);
        if (s !== 0) return s;
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      });
      toKeep.push(sorted[0]);
      toDelete.push(...sorted.slice(1));
    }
    if (toDelete.length === 0) {
      toast.info('لا توجد إيصالات مكررة');
      return;
    }
    if (!window.confirm(`سيتم حذف ${toDelete.length} إيصال مكرر — هل تريد المتابعة؟`)) return;
    // SAFETY: delete the metadata rows FIRST (delete-by-id against the latest
    // store so concurrent additions survive, rather than overwriting with a stale
    // `toKeep` snapshot). Only AFTER the rows are gone do we best-effort clean up
    // their attachment blobs — so a failed metadata write never leaves rows
    // pointing at already-deleted attachments. A failed blob cleanup is then just
    // a harmless orphaned blob, reported honestly below.
    const deleteIds = new Set(toDelete.map((r) => r.id));
    const merged = await updateReceipts((prev) => prev.filter((r) => !deleteIds.has(r.id)));
    setRows(merged);
    setDupes(false);
    const results = await Promise.allSettled(toDelete.map((r) => deleteFileData(r.id)));
    const orphaned = results.filter((x) => x.status === 'rejected').length;
    if (orphaned > 0) {
      toast.warning(`تم حذف ${toDelete.length} إيصال مكرر — تعذّر تنظيف ${orphaned} مرفق من المخزن المحلي`);
    } else {
      toast.success(`تم حذف ${toDelete.length} إيصال مكرر`);
    }
  }

  // ── حذف الكل (صفّر) — wipe every receipt + attachment from THIS device ──
  // The receipts live only in the device's IndexedDB (no server copy), so this
  // reset can only run locally and is irreversible. Guarded by a count-aware
  // confirm so the owner can't clear thousands of receipts by accident.
  async function handleClearAll() {
    // Idle-only: an upload / re-extract / background AI run could flush rows back
    // into the store right after the wipe, so block clearing until they settle.
    if (processing || reExtracting || receiptSort.running) {
      toast.info('انتظر انتهاء المعالجة الحالية قبل حذف الكل');
      return;
    }
    if (rows.length === 0) { toast.info('لا توجد إيصالات لحذفها'); return; }
    if (!window.confirm(`سيتم حذف جميع الإيصالات (${rows.length}) نهائياً من هذا الجهاز — لا يمكن التراجع. هل تريد المتابعة؟`)) return;
    const { cleared, blobFailures } = await clearAllReceipts();
    setRows([]);
    setDupes(false);
    if (blobFailures > 0) {
      toast.warning(`تم حذف ${cleared} إيصال — تعذّر تنظيف ${blobFailures} مرفق من المخزن المحلي`);
    } else {
      toast.success('تم حذف جميع الإيصالات');
    }
  }

  // ── تسمية ذكية — rebuild documentName for every receipt from its fields ─
  async function handleSmartRename() {
    const renamed = rows.reduce((n, r) => (smartReceiptName(r) !== r.documentName ? n + 1 : n), 0);
    if (renamed === 0) {
      toast.info('جميع الإيصالات لها أسماء ذكية بالفعل');
      return;
    }
    // Re-apply against the latest store so concurrent additions are preserved.
    const merged = await updateReceipts((prev) =>
      prev.map((r) => ({ ...r, documentName: smartReceiptName(r) })),
    );
    setRows(merged);
    toast.success(`تمت إعادة تسمية ${renamed} إيصال`);
  }

  // ── Read a picked file into a storable dataURL ────────────────────────
  // Images are COMPRESSED (≤1600px JPEG q0.78) before storage — this is the key
  // to handling 3000-5000 receipts per upload on iOS Safari, where storing
  // thousands of full-resolution photos blows IndexedDB/memory and crashes the
  // tab. HEIC/odd formats that the canvas can't decode fall back to the original
  // bytes so nothing is ever lost. PDFs/non-images pass through untouched.
  const readAsDataUrl = async (file: File): Promise<string> => {
    const isImg = file.type.startsWith('image/') ||
      /\.(jpe?g|png|gif|webp|bmp|heic|heif|tiff?|avif)$/i.test(file.name);
    if (isImg) {
      try {
        const { base64 } = await compressImage(file, { maxWidth: 1600, maxHeight: 1600, quality: 0.78 });
        return base64;
      } catch { /* HEIC / decode failure — store the original bytes instead */ }
    }
    return fileToDataUrl(file);
  };

  // ── Upload (Phase 1 — fast, NO AI) ───────────────────────────────────
  // Bulk-uploads thousands of receipts WITHOUT calling the AI inline. For very
  // large selections, the priority is to ACCEPT the batch quickly and queue every
  // receipt for the background engine; expensive pre-work (image compression +
  // file hashes) is skipped so 1500–5000 files do not appear to hang before the
  // owner can walk away. Logical duplicate detection still runs after AI fills
  // metadata; exact file-hash duplicate detection remains active for small
  // batches where the extra work is acceptable.
  const MAX_RECEIPTS_PER_UPLOAD = 5000;
  const FAST_UPLOAD_THRESHOLD = 100;

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (!loaded) { toast.info('يتم تحميل البيانات، أعد المحاولة بعد لحظة'); return; }
    const list = Array.from(files);
    if (list.length > MAX_RECEIPTS_PER_UPLOAD) {
      toast.error(`الحد الأقصى للدفعة الواحدة ${MAX_RECEIPTS_PER_UPLOAD} حوالة. قسّم الملفات ثم أعد المحاولة.`);
      return;
    }
    const fastMode = list.length >= FAST_UPLOAD_THRESHOLD;
    setProcessing(true);
    startProgress(list.length);
    uploadSource.current = fastMode ? 'رفع سريع بالخلفية' : 'رفع يدوي';
    resetUploadStats();
    const ingestOne = async (file: File) => {
      try {
        // Fast mode: do the minimum required to persist the attachment and queue
        // AI. No pre-hash and no compression here; the browser remains usable and
        // the background engine fills fields + rechecks logical duplicates later.
        // Small mode keeps hash/compression so exact duplicate detection remains
        // strongest for ordinary uploads.
        const originalFileHash = fastMode ? null : await sha256OfBlob(file);
        const dataUrl = fastMode ? await fileToDataUrl(file) : await readAsDataUrl(file);
        const fileHash = fastMode ? null : await sha256OfDataUrl(dataUrl);
        const newId = uid();
        await putFileData(newId, dataUrl);
        if (!fastMode) window.dispatchEvent(new CustomEvent('aqar:receipt-blob-updated', { detail: { id: newId } }));
        const newRow: Receipt = {
          id: newId,
          date: '',
          operationType: '',
          senderName: '',
          senderAccount: '',
          amount: 0,
          recipientName: '',
          recipientAccount: '',
          costCenter: '',
          referenceNumber: '',
          phone: '',
          documentName: file.name,
          createdAt: new Date().toISOString(),
          aiStatus: 'pending',
          ...(originalFileHash ? { originalFileHash } : {}),
          ...(fileHash ? { fileHash } : {}),
        };
        queueRow(newRow);
        bumpProgress();
      } catch (err) {
        console.error('Receipt upload error', file.name, err);
        bumpProgress(true);
      }
    };

    try {
      if (fastMode) {
        toast.info(`تم استلام ${list.length} ملف — يتم إدخالها على دفعات صغيرة حتى لا يتجمّد التطبيق`, { duration: 8000 });
        const CHUNK = 20;
        for (let i = 0; i < list.length; i += CHUNK) {
          const chunk = list.slice(i, i + CHUNK);
          // Keep this intentionally low for iPhone/Safari: reading many huge
          // photos as dataURLs in parallel spikes memory and makes the app look
          // frozen. Background sorting handles the expensive work later.
          await runConcurrent(chunk, 1, ingestOne);
          flushPendingRows();
          await settlePendingWrites();
          flushProgress();
          await new Promise((r) => setTimeout(r, 0));
        }
      } else {
        await runConcurrent(list, 3, ingestOne);
      }
    } finally {
      flushPendingRows();
      await settlePendingWrites();
      flushProgress();
      setProcessing(false);
      if (fileRef.current) fileRef.current.value = '';
      // Kick the background AI engine to start filling the freshly-queued rows.
      window.dispatchEvent(new CustomEvent(RECEIPTS_CHANGED_EVENT));
      const s = uploadStats.current;
      if (s.duplicates > 0 || s.review > 0) {
        setTriage({ ...s, duplicateRows: [...s.duplicateRows] });
      } else {
        toast.success(fastMode
          ? `تم قبول ${s.added} حوالة للرفع السريع — التفريغ والفرز يعملان الآن في الخلفية`
          : `تم رفع ${s.added} إيصال — جارٍ تحليلها بالذكاء الاصطناعي في الخلفية`);
      }
    }
  };

  const openEdit = (r: Receipt) => {
    setEditing(r);
    setForm({ date: r.date, operationType: r.operationType, senderName: r.senderName, senderAccount: r.senderAccount, amount: r.amount, recipientName: r.recipientName, recipientAccount: r.recipientAccount, costCenter: r.costCenter, referenceNumber: r.referenceNumber, phone: r.phone });
    setShowForm(true);
  };
  const closeForm = () => { setShowForm(false); setEditing(null); };

  const handleSave = async () => {
    if (!editing) return;
    const editingId = editing.id;
    const nextForm = { ...form };
    try {
      if (nextForm.senderName.trim() && nextForm.senderAccount.trim()) {
        await ensureBeneficiaryAccount({
          name: nextForm.senderName,
          accountNumber: nextForm.senderAccount,
        });
        nextForm.senderName = basePersonName(nextForm.senderName);
      }
      if (nextForm.recipientName.trim() && nextForm.recipientAccount.trim()) {
        await ensureBeneficiaryAccount({
          name: nextForm.recipientName,
          accountNumber: nextForm.recipientAccount,
        });
        nextForm.recipientName = basePersonName(nextForm.recipientName);
      }
      await persistFn(prev => prev.map(r => r.id === editingId ? { ...r, ...nextForm } : r));
      closeForm();
      toast.success('تم حفظ الحوالة وتحديث قائمة الأسماء والحسابات');
    } catch (e) {
      console.error(e);
      toast.error('تعذّر حفظ الحوالة أو تحديث قائمة الحسابات');
    }
  };

  const handleDelete = (id: string) => {
    persistFn(prev => prev.filter(r => r.id !== id));
    deleteFileData(id).catch(() => {});
  };

  // تأكيد صفّ «تحتاج مراجعة» كإيصال صحيح ⇒ يدخل الإجماليات. وضع dedupStatus='valid'
  // وإعادة تحميل الصفوف من المتجر بعد التحديث.
  const confirmReviewValid = async (r: Receipt) => {
    try {
      const next = await setReceiptDedupStatus(r.id, 'valid');
      setRows(next);
      toast.success('تم تأكيد الإيصال — سيُحتسب في الإجماليات');
    } catch { toast.error('تعذّر تأكيد الإيصال'); }
  };

  // نقل صفّ «تحتاج مراجعة» إلى سجل المكررات (يخرج من السجل الرئيسي نهائيًا).
  const quarantineReviewRow = async (r: Receipt) => {
    if (!window.confirm('نقل هذا الإيصال إلى سجل المكررات؟ لن يظهر في السجل الرئيسي ولا الإجماليات.')) return;
    try {
      const next = await quarantineReceipt(r.id, 'نُقل يدويًا من صفوف المراجعة', uploadSource.current);
      setRows(next);
      toast.success('تم نقل الإيصال إلى سجل المكررات');
    } catch { toast.error('تعذّر النقل'); }
  };

  // Fetch blob from IDB on demand for preview (keeps in-memory rows lightweight).
  const openPreview = async (r: Receipt) => {
    try {
      const url = r.documentUrl || await getFileData(r.id);
      if (!url) {
        setPreviewUrl(null);
        setPreviewDoc(null);
        return;
      }
      setPreviewUrl(url);
      setPreviewDoc(r);
    } catch (e) {
      console.error('Failed to load receipt blob', e);
    }
  };

  // ── Stats ────────────────────────────────────────────────────────────
  // المبالغ المالية تستثني الصفوف «تحتاج مراجعة» (dedupStatus==='review') — فهي
  // محفوظة ومرئية لكن لا تُحتسب حتى يؤكّدها المالك. المكرّرات أصلاً ليست في المتجر
  // الرئيسي (مُحجوزة في سجل المكررات) فهي مستثناة تلقائيًا.
  const reviewCount = rows.filter(r => r.dedupStatus === 'review').length;
  const valid     = rows.filter(r => r.dedupStatus !== 'review');
  const outgoing  = valid.filter(r => r.operationType.includes('صادرة'));
  const incoming  = valid.filter(r => r.operationType.includes('واردة'));
  const totalOut  = outgoing.reduce((s, r) => s + r.amount, 0);
  const totalIn   = incoming.reduce((s, r) => s + r.amount, 0);

  // ── توقيع التكرار ─────────────────────────────────────────────────────
  // مهم: جدول الإيصالات يعرض آخر 9 أرقام فقط من رقم المرجع (maskReference)، لذلك
  // صفوف تبدو متطابقة تمامًا للمستخدم قد تحمل أرقام مرجع كاملة مختلفة في بدايتها —
  // وكان ذلك يمنع تجميعها كمكرّرات (كل صفّ يحصل على مفتاح مختلف، فلا يُحذف). الحل:
  // نُجمّع على «ذيل» المرجع (آخر 9 أرقام، نفس ما يُعرض) مع المبلغ والتاريخ، فيتطابق
  // ما يراه المستخدم متطابقًا. تطابق (ذيل المرجع + المبلغ + التاريخ) بين حوالتين
  // حقيقيتين مختلفتين شبه مستحيل، فالدمج آمن.
  function refTail(r: Receipt): string | null {
    const ref = normalizeAccount(r.referenceNumber);   // عربي→لاتيني + حذف الرموز
    if (!/^[0-9]{6,}$/.test(ref)) return null;          // أرقام فقط بطول ≥ 6
    if (/^(\d)\1+$/.test(ref)) return null;             // رفض 000000 ونحوه
    return ref.length > 9 ? ref.slice(-9) : ref;        // آخر 9 (مطابق للعرض المُقنَّع)
  }
  function norm(s: string | undefined): string {
    return (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }
  // مفتاح التكرار، بالأولوية:
  // (1) أقوى مفتاح: نفس ملف درايف المصدر (sourceDriveId). عند نقل التطبيق لنطاق
  //     جديد (مثل payflow.art) تُمسح قائمة «المستورد سابقًا» من localStorage، فتُعيد
  //     المزامنة استيراد كل ملف درايف كصفّ جديد بنفس sourceDriveId لكن ببيانات OCR
  //     مختلفة قليلًا في كل مرة — وهي الحالة التي لا يمسكها التوقيع الحقلي إطلاقًا.
  //     صفّان من نفس ملف المصدر هما نفس الإيصال قطعًا (صفر احتمال خطأ)، فنجمعهما حتى
  //     لو غاب المبلغ أو التاريخ.
  // (2) ذيل المرجع المعروض (آخر 9) + المبلغ + التاريخ — يُمسك الصفوف التي تبدو
  //     متطابقة للمستخدم (نفس المرجع المعروض).
  // (3) وإلا (لا مرجع صالح، مثل المراجع الاصطناعية عند فشل الـ OCR): توقيع صارم يضم
  //     نوع العملية + اسم المُرسِل + اسم المستلم + المبلغ + التاريخ + الحسابات. نشترط
  //     تطابق الاسمين معًا حتى لا تُدمج حوالات مختلفة تشترك في طرف واحد — فقدان معاملة
  //     حقيقية أخطر بكثير من بقاء مكرّر يحذفه المستخدم يدويًا. صفّ (بلا ملف مصدر) بلا
  //     مبلغ صالح أو بلا تاريخ أو بلا أي اسم طرف يُعاد له null ⇒ يبقى محفوظًا دائمًا.
  function dupKey(r: Receipt): string | null {
    const drive = (r.sourceDriveId || '').trim();
    if (drive) return `d|${drive}`;
    const date = (r.date || '').slice(0, 10);
    if (!r.amount || r.amount <= 0 || !date) return null;
    const tail = refTail(r);
    if (tail) return `r|${tail}|${r.amount}|${date}`;
    const sn = norm(r.senderName), rn = norm(r.recipientName);
    if (!sn && !rn) return null;
    const op = (r.operationType || '').trim();
    const ra = normalizeAccount(r.recipientAccount);
    const sa = normalizeAccount(r.senderAccount);
    return `s|${op}|${sn}|${rn}|${r.amount}|${date}|${sa}|${ra}`;
  }
  const dupKeys = useMemo(() => {
    const seen: Record<string, number> = {};
    rows.forEach(r => {
      const k = dupKey(r);
      if (!k) return;
      seen[k] = (seen[k] || 0) + 1;
    });
    return new Set(Object.entries(seen).filter(([, c]) => c > 1).map(([k]) => k));
  }, [rows]);
  const dupeCount = rows.filter(r => {
    const k = dupKey(r);
    return k !== null && dupKeys.has(k);
  }).length;

  // Filter & sort
  const filtered = useMemo(() => {
    let data = [...rows];
    if (search) {
      const q = search.toLowerCase();
      data = data.filter(r => r.senderName.toLowerCase().includes(q) || r.recipientName.toLowerCase().includes(q) || r.referenceNumber.toLowerCase().includes(q));
    }
    // فلترة المبلغ: حدٌّ أدنى و/أو أعلى (شامل للطرفين). مثال: من 0 إلى 200.
    const lo = parseFloat(minAmount);
    const hi = parseFloat(maxAmount);
    if (!Number.isNaN(lo)) data = data.filter(r => r.amount >= lo);
    if (!Number.isNaN(hi)) data = data.filter(r => r.amount <= hi);
    if (showDupes) {
      data = data.filter(r => {
        const k = dupKey(r);
        return k !== null && dupKeys.has(k);
      });
    }
    if (showReview) {
      data = data.filter(r => r.dedupStatus === 'review');
    }
    if (groupByName) {
      data.sort((a, b) => a.senderName.localeCompare(b.senderName, 'ar'));
    }
    // الفرز الصريح يعلو على «تجميع بالاسم» لو كان مفعّلاً.
    if (sortMode !== 'none') {
      const byDate = (a: Receipt, b: Receipt) => (a.date || '').localeCompare(b.date || '');
      switch (sortMode) {
        case 'date-desc':   data.sort((a, b) => byDate(b, a)); break;
        case 'date-asc':    data.sort(byDate); break;
        case 'amount-desc': data.sort((a, b) => b.amount - a.amount); break;
        case 'amount-asc':  data.sort((a, b) => a.amount - b.amount); break;
        case 'sender':      data.sort((a, b) => (a.senderName || '').localeCompare(b.senderName || '', 'ar')); break;
      }
    }
    return data;
  }, [rows, search, minAmount, maxAmount, showDupes, showReview, groupByName, sortMode, dupKeys]);

  // Reset pagination whenever the filtered view changes meaningfully, so the
  // user always starts from the top of a new filter/sort result.
  useEffect(() => { setVisibleCount(PAGE); }, [search, minAmount, maxAmount, showDupes, showReview, groupByName, sortMode]);

  // ── حذف النتائج المعروضة — يحذف ما تُظهره الفلترة/البحث الحاليّة فقط ──
  // يخدم طلب المالك: «حدّد اسماً أو نطاق مبلغ ثم احذف كل الحوالات الظاهرة».
  // يحذف صفوف الميتاداتا أولاً (مطابقة بالـ id على أحدث نسخة من المتجر) ثم
  // ينظّف المرفقات best-effort تماماً مثل «حذف المكرر».
  async function handleDeleteFiltered() {
    // Idle-only — مثل «حذف الكل»: لا تحذف بينما رفع/إعادة-استخراج/فرز جارٍ، حتى لا
    // تُعاد كتابة صفوف بعد الحذف.
    if (processing || reExtracting || receiptSort.running) {
      toast.info('انتظر انتهاء المعالجة الحالية قبل الحذف');
      return;
    }
    const targets = filtered;
    if (targets.length === 0) { toast.info('لا توجد نتائج لحذفها'); return; }
    if (!window.confirm(`سيتم حذف ${targets.length} إيصال من النتائج المعروضة نهائياً من هذا الجهاز — لا يمكن التراجع. هل تريد المتابعة؟`)) return;
    const deleteIds = new Set(targets.map((r) => r.id));
    const merged = await updateReceipts((prev) => prev.filter((r) => !deleteIds.has(r.id)));
    setRows(merged);
    const results = await Promise.allSettled(targets.map((r) => deleteFileData(r.id)));
    const orphaned = results.filter((x) => x.status === 'rejected').length;
    if (orphaned > 0) {
      toast.warning(`تم حذف ${targets.length} إيصال — تعذّر تنظيف ${orphaned} مرفق من المخزن المحلي`);
    } else {
      toast.success(`تم حذف ${targets.length} إيصال`);
    }
  }

  // ── فرز / إعادة فرز ─────────────────────────────────────────────────
  // الزر الأول يطبّق الترتيب الافتراضي (الأحدث أولاً) لو ما كان مفعّلاً،
  // وإلا يُلغي الفرز. زر «إعادة فرز» يدور للوضع التالي في القائمة.
  const handleSort = () => {
    setSortMode(prev => prev === 'none' ? 'date-desc' : 'none');
  };
  const handleReSort = () => {
    setSortMode(prev => {
      const i = SORT_ORDER.indexOf(prev);
      const next = SORT_ORDER[(i + 1) % SORT_ORDER.length];
      toast.info(`الفرز: ${SORT_LABELS[next]}`);
      return next;
    });
  };

  // ── إعادة تفريغ ─────────────────────────────────────────────────────
  // نمر على كل صف له مرفق في IndexedDB، نعيد تشغيل AI extract، ونحدّث
  // الحقول الفارغة فقط (لا نطمس بيانات أدخلها المستخدم يدوياً).
  const handleReExtract = async () => {
    const candidates = rows.filter(r => r.documentName);
    if (candidates.length === 0) { toast.info('لا توجد إيصالات بمرفقات لإعادة تفريغها'); return; }
    if (!window.confirm(`سيتم إعادة تحليل ${candidates.length} إيصال بالذكاء الاصطناعي وملء الحقول الفارغة فقط — هل تريد المتابعة؟`)) return;
    setReExtracting(true);
    startProgress(candidates.length);
    reExtractBuffer.current = new Map();
    reExtractTouched.current = new Set();
    let updated = 0;
    try {
      await runConcurrent(candidates, 5, async (r) => {
        try {
          const dataUrl = await getFileData(r.id);
          if (!dataUrl) { bumpProgress(true); return; }
          const ex = await extractFromDataUrl(dataUrl);
          reExtractBuffer.current.set(r.id, ex);
          updated += 1;
          bumpProgress();
          // Flush in chunks so the table updates progressively and memory stays bounded.
          if (reExtractBuffer.current.size >= 50) await flushReExtract();
        } catch (e) {
          console.error('Re-extract failed', r.id, e);
          bumpProgress(true);
        }
      });
      await flushReExtract();
      flushProgress();
      toast.success(`تمت إعادة تفريغ ${updated} إيصال`);
    } finally {
      await flushReExtract();
      await enrichSendersNow(true);
      // بعد ملء الحقول بالذكاء الاصطناعي أعد فحص التكرار: قد يصبح إيصالٌ مكتمل
      // البيانات نسخةً مطابقة لإيصال آخر، فيُنقل للحجر/المراجعة ويخرج من الإجماليات.
      try {
        const touched = [...reExtractTouched.current];
        reExtractTouched.current = new Set();
        if (touched.length) {
          const rc = await reclassifyReceipts(touched);
          setRows(await getReceipts());
          if (rc.duplicates > 0 || rc.review > 0) {
            toast.warning(`بعد إعادة التفريغ: نُقل ${rc.duplicates} مكرر و${rc.review} للمراجعة (خارج الإجماليات)`);
          }
        }
      } catch (e) { console.error('reclassify after re-extract failed', e); }
      flushProgress();
      setReExtracting(false);
    }
  };

  // ── طباعة ───────────────────────────────────────────────────────────
  // نفتح نافذة جديدة فيها HTML نظيف للجدول المعروض حالياً (مع الفرز
  // والتصفية المطبّقتين)، ثم نشغّل window.print() داخلها. A4 أفقي RTL.
  const handlePrint = () => {
    const w = window.open('', '_blank', 'width=1100,height=800');
    if (!w) { toast.error('تعذّر فتح نافذة الطباعة — اسمح بالنوافذ المنبثقة'); return; }
    const escapeHtml = (s: string) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
    const rowsHtml = filtered.map((r, i) => {
      const isRev = r.dedupStatus === 'review';
      return `
      <tr${isRev ? ' class="rev"' : ''}>
        <td>${i + 1}</td>
        <td>${escapeHtml(r.date)}</td>
        <td>${escapeHtml(r.operationType)}</td>
        <td>${escapeHtml(r.senderName)}</td>
        <td>${escapeHtml(r.recipientName)}</td>
        <td class="num">${fmt(r.amount)}</td>
        <td>${isRev ? 'تحتاج مراجعة' : 'محتسب'}</td>
        <td class="ref">${escapeHtml(maskReference(r.referenceNumber))}</td>
      </tr>
    `;
    }).join('');
    // الإجمالي المطبوع يحتسب الصفوف المؤكَّدة فقط (يستثني «تحتاج مراجعة») حتى لا
    // يُضخَّم الرقم المالي بإيصالات لم يؤكّدها المالك بعد.
    const reviewInPrint = filtered.filter(r => r.dedupStatus === 'review').length;
    const total = filtered.filter(r => r.dedupStatus !== 'review').reduce((s, r) => s + r.amount, 0);
    w.document.write(`<!DOCTYPE html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>إيصالات التحويل</title>
      <style>
        @page { size: A4 landscape; margin: 12mm; }
        body { font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif; color: #000; margin: 0; padding: 0; }
        h1 { font-size: 18px; margin: 0 0 4px; }
        .meta { font-size: 11px; color: #666; margin-bottom: 14px; }
        table { width: 100%; border-collapse: collapse; font-size: 11px; }
        th, td { border: 1px solid #999; padding: 6px 8px; text-align: right; vertical-align: top; }
        thead th { background: #eee; font-weight: 700; }
        td.num { font-family: 'Nunito', monospace; font-weight: 700; white-space: nowrap; }
        td.ref { font-family: monospace; font-size: 10px; color: #555; }
        tfoot td { font-weight: 800; background: #f5f5f5; }
        tr.rev td { background: #fffbeb; color: #92400e; }
        .empty { text-align: center; padding: 24px; color: #999; }
      </style></head><body>
      <h1>إيصالات التحويل</h1>
      <div class="meta">تاريخ الطباعة: ${new Date().toLocaleDateString('ar-SA')} — عدد السجلات: ${filtered.length} — الفرز: ${SORT_LABELS[sortMode]}${reviewInPrint > 0 ? ` — استُثني من الإجمالي ${reviewInPrint} إيصال تحتاج مراجعة` : ''}</div>
      ${filtered.length === 0
        ? '<div class="empty">لا توجد إيصالات للطباعة</div>'
        : `<table>
            <thead><tr><th>#</th><th>التاريخ</th><th>نوع العملية</th><th>المحوّل</th><th>المحوّل إليه</th><th>المبلغ (ر.س)</th><th>الحالة</th><th>رقم المرجع</th></tr></thead>
            <tbody>${rowsHtml}</tbody>
            <tfoot><tr><td colspan="5">الإجمالي المحتسب</td><td class="num">${fmt(total)}</td><td colspan="2"></td></tr></tfoot>
          </table>`}
    </body></html>`);
    w.document.close();
    // نعطي المتصفح فرصة للتخطيط قبل تشغيل الطباعة.
    setTimeout(() => { w.focus(); w.print(); }, 250);
  };

  const exportCSV = () => {
    // المبلغ المحتسب يبقى في عمود «المبلغ» للصفوف المؤكَّدة فقط؛ صفوف «تحتاج مراجعة»
    // يُفرَّغ مبلغها في عمود «المبلغ» ويُوضع في عمود منفصل «مبلغ قيد المراجعة» — كي
    // يبقى أي مجموع تلقائي في Excel على القيم المؤكَّدة فقط دون فقدان أي بيانات.
    const header = ['#','التاريخ','نوع العملية','اسم المحول','حساب المحول','المبلغ','مبلغ قيد المراجعة','اسم المحول إليه','حساب المحول إليه','مركز التكلفة','رقم المرجع','الهاتف','الحالة'];
    const csvRows = filtered.map((r, i) => {
      const isRev = r.dedupStatus === 'review';
      return [i+1,r.date,r.operationType,r.senderName,r.senderAccount, isRev ? '' : r.amount, isRev ? r.amount : '', r.recipientName,r.recipientAccount,r.costCenter,r.referenceNumber,r.phone, isRev ? 'تحتاج مراجعة' : 'محتسب'].join(',');
    });
    const blob = new Blob(['\uFEFF'+[header.join(','),...csvRows].join('\n')], {type:'text/csv;charset=utf-8'});
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'إيصالات_التحويل.csv'; a.click();
  };

  const truncRef = (s: string) => maskReference(s);
  const fmt = (n: number) => n.toLocaleString('en', { minimumFractionDigits: 2 });

  const inp: React.CSSProperties = { width:'100%', padding:'8px 11px', borderRadius:8, border:'1px solid #d8d8d8', fontSize:12, color:'#000', fontFamily:"'Cairo',sans-serif", outline:'none', boxSizing:'border-box', background:'#fff' };
  const lbl: React.CSSProperties = { fontSize:11, color:'#6a6a6a', fontFamily:"'Cairo',sans-serif", display:'block', marginBottom:4 };

  return (
    <div dir="rtl" style={{ padding:'24px 20px', fontFamily:"'Cairo',sans-serif" }}>

      {/* Header */}
      <div style={{ marginBottom:20, textAlign:'right' }}>
        <h1 style={{ fontSize:22, fontWeight:800, color:'#000', margin:0 }}>إيصالات التحويل</h1>
        <p style={{ fontSize:12, color:'#6a6a6a', margin:'4px 0 0' }}>عرض جميع إيصالات التحويل مع إمكانية البحث والفلترة والتعديل</p>
      </div>

      {/* KPI Cards */}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:10, marginBottom:22 }}>
        {[
          { label:'إجمالي الصادرة', value: fmt(totalOut), suffix:'ر.س', icon:'↗' },
          { label:'إجمالي الواردة', value: fmt(totalIn),  suffix:'ر.س', icon:'↙' },
          { label:'عدد الإيصالات', value: rows.length,    suffix:'',    icon:'#'  },
          { label:'الصادرة',        value: outgoing.length, suffix:'',   icon:'↗' },
        ].map((c,i) => (
          <div key={i} style={{ background:'#fafafa', border:'1px solid #e8e8e8', borderRadius:12, padding:'14px 16px' }}>
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:8 }}>
              <span style={{ fontSize:11, color:'#6a6a6a' }}>{c.label}</span>
              <span style={{ fontSize:14, color:'#9a9a9a', fontFamily:"'Nunito',sans-serif" }}>{c.icon}</span>
            </div>
            <p style={{ margin:0, fontSize:18, fontWeight:800, color:'#000', fontFamily:"'Nunito',sans-serif" }}>{c.value}</p>
            {c.suffix && <p style={{ margin:'2px 0 0', fontSize:10, color:'#9a9a9a' }}>{c.suffix}</p>}
          </div>
        ))}
      </div>

      {/* السحب التلقائي من Google Drive — صور الحوالات */}
      <DriveImportBar category="receipts" />

      {/* Toolbar */}
      <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:16, flexWrap:'wrap' }}>
        <div style={{ position:'relative', minWidth:180, flex:1 }}>
          <Search style={{ position:'absolute', right:9, top:'50%', transform:'translateY(-50%)', width:13, height:13, color:'#9a9a9a' }} />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث بالاسم (المحوِّل/المحوَّل له) أو رقم المرجع..." style={{ ...inp, paddingRight:30 }} />
        </div>

        {/* فلترة المبلغ — من/إلى (شامل). مثال: من 0 إلى 200 ر.س */}
        <div style={{ display:'inline-flex', alignItems:'center', gap:5, padding:'4px 8px', borderRadius:8, border:'1px solid #d8d8d8', background:'#fff' }}>
          <span style={{ fontSize:11, color:'#6a6a6a', whiteSpace:'nowrap' }}>المبلغ</span>
          <input type="number" inputMode="decimal" min="0" value={minAmount} onChange={e => setMinAmount(e.target.value)} placeholder="من"
            style={{ width:62, padding:'5px 7px', borderRadius:6, border:'1px solid #e0e0e0', fontSize:11.5, color:'#000', fontFamily:"'Nunito',sans-serif", outline:'none', background:'#fff', boxSizing:'border-box' }} />
          <span style={{ color:'#bbb', fontSize:11 }}>—</span>
          <input type="number" inputMode="decimal" min="0" value={maxAmount} onChange={e => setMaxAmount(e.target.value)} placeholder="إلى"
            style={{ width:62, padding:'5px 7px', borderRadius:6, border:'1px solid #e0e0e0', fontSize:11.5, color:'#000', fontFamily:"'Nunito',sans-serif", outline:'none', background:'#fff', boxSizing:'border-box' }} />
          <span style={{ fontSize:10, color:'#9a9a9a', whiteSpace:'nowrap' }}>ر.س</span>
          {(minAmount !== '' || maxAmount !== '') && (
            <button onClick={() => { setMinAmount(''); setMaxAmount(''); }} title="مسح فلتر المبلغ"
              style={{ display:'inline-flex', padding:2, border:'none', background:'none', cursor:'pointer', color:'#9a9a9a' }}>
              <X style={{ width:12, height:12 }} />
            </button>
          )}
        </div>

        {/* فرز — يطبّق الترتيب الافتراضي (الأحدث أولاً) أو يلغيه */}
        <button onClick={handleSort}
          title={sortMode === 'none' ? 'تطبيق الفرز الافتراضي (الأحدث أولاً)' : 'إلغاء الفرز'}
          style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'7px 12px', borderRadius:8, border:`1px solid ${sortMode !== 'none' ? '#bdbdbd' : '#d8d8d8'}`, background: sortMode !== 'none' ? '#ececec' : '#fff', color: sortMode !== 'none' ? '#1f1f1f' : '#444', fontSize:11, cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}>
          <ArrowUpDown style={{ width:12, height:12 }} /> فرز{sortMode !== 'none' ? `: ${SORT_LABELS[sortMode]}` : ''}
        </button>

        {/* إعادة فرز — يدوّر بين أوضاع الفرز المختلفة */}
        <button onClick={handleReSort}
          title="تغيير وضع الفرز (تاريخ / مبلغ / اسم)"
          style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'7px 12px', borderRadius:8, border:'1px solid #d8d8d8', background:'#fff', color:'#444', fontSize:11, cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}>
          <RefreshCw style={{ width:12, height:12 }} /> إعادة فرز
        </button>

        <button onClick={() => setGroup(g => !g)} style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'7px 12px', borderRadius:8, border:`1px solid ${groupByName ? '#bdbdbd' : '#d8d8d8'}`, background: groupByName ? '#ececec' : '#fff', color: groupByName ? '#1f1f1f' : '#444', fontSize:11, cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}>
          <Users style={{ width:12, height:12 }} /> تجميع بالاسم
        </button>

        {dupeCount > 0 && (
          <button onClick={() => setDupes(d => !d)} style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'7px 12px', borderRadius:8, border:`1px solid ${showDupes ? '#bdbdbd' : '#d8d8d8'}`, background: showDupes ? '#ececec' : '#fff', color: showDupes ? '#1f1f1f' : '#444', fontSize:11, cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}>
            <Copy style={{ width:12, height:12 }} />
            المكررات ({dupeCount})
            {showDupes && <X style={{ width:11, height:11 }} />}
          </button>
        )}

        {/* فلتر «تحتاج مراجعة» — الصفوف التي صنّفها محرك منع التكرار كقريبة من
            إيصال موجود لكن غير مؤكدة (لا تُحتسب في الإجماليات حتى يؤكّدها المالك). */}
        {reviewCount > 0 && (
          <button onClick={() => setReview(v => !v)} style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'7px 12px', borderRadius:8, border:`1px solid ${showReview ? '#f59e0b' : '#fde68a'}`, background: showReview ? '#fef3c7' : '#fffbeb', color:'#92400e', fontSize:11, cursor:'pointer', fontFamily:"'Cairo',sans-serif", fontWeight:700 }}>
            <AlertTriangle style={{ width:12, height:12 }} />
            تحتاج مراجعة ({reviewCount})
            {showReview && <X style={{ width:11, height:11 }} />}
          </button>
        )}

        <button onClick={handleRemoveDuplicates}
          title="حذف الإيصالات المكررة (نفس ملف المصدر من درايف — أو نفس رقم المرجع المعروض + المبلغ + التاريخ — أو نفس الطرفين والمبلغ والتاريخ عند غياب المرجع)"
          style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'7px 12px', borderRadius:8, border:'1px solid #d8d8d8', background:'#fff', color:'#444', fontSize:11, cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}>
          <Trash2 style={{ width:12, height:12 }} /> حذف المكرر
        </button>

        {/* حذف الكل (صفّر) — إجراء حذف شامل، بلون أحمر للتمييز عن «حذف المكرر»؛
            معطّل أثناء أي معالجة جارية حتى لا تُعاد كتابة صفوف بعد الحذف. */}
        <button onClick={handleClearAll} disabled={processing || reExtracting || receiptSort.running}
          title="حذف جميع الإيصالات من هذا الجهاز (لا يمكن التراجع)"
          style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'7px 12px', borderRadius:8, border:'1px solid #fecaca', background:'#fff', color:'#b91c1c', fontSize:11, cursor: (processing||reExtracting||receiptSort.running) ? 'not-allowed' : 'pointer', fontFamily:"'Cairo',sans-serif", fontWeight:700, opacity: (processing||reExtracting||receiptSort.running) ? 0.5 : 1 }}>
          <Trash2 style={{ width:12, height:12 }} /> حذف الكل
        </button>

        {/* حذف النتائج المعروضة — يظهر فقط عند تفعيل بحث/فلترة مبلغ */}
        {(search.trim() !== '' || minAmount !== '' || maxAmount !== '') && filtered.length > 0 && (
          <button onClick={handleDeleteFiltered}
            disabled={processing || reExtracting || receiptSort.running}
            title="حذف كل الإيصالات الظاهرة في النتائج الحالية (بعد البحث وفلترة المبلغ)"
            style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'7px 12px', borderRadius:8, border:'1px solid #fca5a5', background:'#fef2f2', color:'#b91c1c', fontSize:11, cursor: (processing||reExtracting||receiptSort.running) ? 'not-allowed' : 'pointer', fontFamily:"'Cairo',sans-serif", fontWeight:700, opacity: (processing||reExtracting||receiptSort.running) ? 0.5 : 1 }}>
            <Trash2 style={{ width:12, height:12 }} /> حذف النتائج ({filtered.length})
          </button>
        )}

        <button onClick={handleSmartRename}
          title="إعادة تسمية كل المرفقات بصيغة: إيصال - المُحوَّل له - المبلغ - التاريخ"
          style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'7px 12px', borderRadius:8, border:'1px solid #d8d8d8', background:'#fff', color:'#444', fontSize:11, cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}>
          <Wand2 style={{ width:12, height:12 }} /> تسمية ذكية
        </button>

        {/* إصلاح أسماء المحولين — يملأ اسم المحوِّل الفارغ من إيصال يحمل نفس رقم الحساب */}
        <button onClick={() => enrichSendersNow(false)} disabled={processing || reExtracting}
          title="إكمال أسماء المحوّلين الفارغة من إيصالات تحمل نفس رقم الحساب"
          style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'7px 12px', borderRadius:8, border:'1px solid #d8d8d8', background:'#fff', color:'#444', fontSize:11, cursor: (processing||reExtracting) ? 'wait':'pointer', fontFamily:"'Cairo',sans-serif", opacity:(processing||reExtracting)?0.6:1 }}>
          <Users style={{ width:12, height:12 }} /> إصلاح أسماء المحولين
        </button>

        {/* إعادة تفريغ — يعيد تشغيل AI على كل الإيصالات بمرفقات لملء الحقول الفارغة */}
        <button onClick={handleReExtract} disabled={reExtracting || processing}
          title="إعادة تشغيل AI على كل الإيصالات بمرفقات — يملأ الحقول الفارغة فقط"
          style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'7px 12px', borderRadius:8, border:'1px solid #d8d8d8', background:'#fff', color:'#444', fontSize:11, cursor: (reExtracting || processing) ? 'wait' : 'pointer', fontFamily:"'Cairo',sans-serif", opacity: (reExtracting || processing) ? 0.6 : 1 }}>
          {reExtracting
            ? <><Loader2 style={{ width:12, height:12, animation:'spin 1s linear infinite' }} /> جاري إعادة التفريغ...</>
            : <><RefreshCw style={{ width:12, height:12 }} /> إعادة تفريغ</>
          }
        </button>

        {/* طباعة — نافذة جديدة فيها HTML A4 أفقي للجدول الحالي */}
        <button onClick={handlePrint}
          title="طباعة الجدول الحالي (A4 أفقي)"
          style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'7px 12px', borderRadius:8, border:'1px solid #d8d8d8', background:'#fff', color:'#444', fontSize:11, cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}>
          <Printer style={{ width:12, height:12 }} /> طباعة
        </button>

        {/* Upload — the main AI action */}
        <label style={{ display:'inline-flex', alignItems:'center', gap:5, padding:'8px 16px', borderRadius:9, border:'none', background: processing ? '#bdbdbd' : '#ececec', color:'#1f1f1f', fontSize:12, cursor: processing ? 'wait' : 'pointer', fontFamily:"'Cairo',sans-serif", userSelect:'none', fontWeight:700 }}>
          {processing
            ? <><Loader2 style={{ width:14, height:14, animation:'spin 1s linear infinite' }} /> جاري المعالجة...</>
            : <><Plus style={{ width:14, height:14 }} /> إرفاق إيصال التحويل</>
          }
          {/* No `accept` filter: an extension/MIME accept greys out files coming
              from third-party sources (Files / email-synced folders / WhatsApp)
              on iOS Safari, so picking 200 receipts from such a folder silently
              fails. Accept-free still offers Photo Library / Take Photo / Choose
              File, and the pipeline tolerates any type. Do NOT re-add accept. */}
          <input ref={fileRef} type="file" multiple hidden
            onChange={e => handleUpload(e.target.files)}
            disabled={processing}
          />
        </label>

        <button onClick={openImportModal} style={{ display:'inline-flex', alignItems:'center', gap:5, padding:'8px 14px', borderRadius:9, border:'1px solid #d8d8d8', background:'#fff', color:'#444', fontSize:12, cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}>
          <FolderOpen style={{ width:13, height:13, color:'#9a9a9a' }} /> استيراد من المستندات
        </button>

        <button onClick={exportCSV} style={{ display:'inline-flex', alignItems:'center', gap:5, padding:'8px 13px', borderRadius:9, border:'1px solid #d8d8d8', background:'#fff', color:'#444', fontSize:12, cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}>
          <Download style={{ width:13, height:13, color:'#9a9a9a' }} /> تصدير
        </button>
      </div>

      {/* Processing overlay hint */}
      {(processing || reExtracting) && (
        <div style={{ background:'#f5f5f5', border:'1px solid #e0e0e0', borderRadius:10, padding:'12px 16px', marginBottom:14 }}>
          <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom: progress.total > 0 ? 8 : 0 }}>
            <Loader2 style={{ width:16, height:16, color:'#555', animation:'spin 1s linear infinite' }} />
            <span style={{ fontSize:12, color:'#555', fontFamily:"'Cairo',sans-serif" }}>
              {reExtracting ? 'جاري إعادة تفريغ الإيصالات' : 'جاري تحليل الإيصالات بالذكاء الاصطناعي'}{progress.total > 0 ? ` — ${progress.done} من ${progress.total}` : '...'}
              {progress.errors > 0 && <span style={{ color:'#b91c1c', marginInlineStart:8 }}>({progress.errors} فشل)</span>}
            </span>
          </div>
          {progress.total > 0 && (
            <div style={{ height:6, background:'#e8e8e8', borderRadius:4, overflow:'hidden' }}>
              <div style={{ height:'100%', width: `${Math.round((progress.done / progress.total) * 100)}%`, background:'#9a9a9a', transition:'width .25s ease' }} />
            </div>
          )}
        </div>
      )}

      {/* Background AI engine progress (bulk-upload rows being filled while the
          owner browses). Shown only when the in-page overlay above is idle so
          they don't stack. */}
      {!processing && !reExtracting && receiptSort.running && receiptSort.total > 0 && (
        <div style={{ background:'#ede9fe', border:'1px solid #ddd6fe', borderRadius:10, padding:'12px 16px', marginBottom:14 }}>
          <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8 }}>
            <Loader2 style={{ width:16, height:16, color:'#6d28d9', animation:'spin 1s linear infinite' }} />
            <span style={{ fontSize:12, color:'#6d28d9', fontWeight:700, fontFamily:"'Cairo',sans-serif" }}>
              جارٍ تحليل الإيصالات بالذكاء الاصطناعي في الخلفية — {receiptSort.done} من {receiptSort.total}
              {receiptSort.errors > 0 && <span style={{ color:'#b91c1c', marginInlineStart:8 }}>({receiptSort.errors} فشل)</span>}
            </span>
          </div>
          <div style={{ height:6, background:'#ddd6fe', borderRadius:4, overflow:'hidden' }}>
            <div style={{ height:'100%', width: `${Math.round((receiptSort.done / receiptSort.total) * 100)}%`, background:'#6d28d9', transition:'width .25s ease' }} />
          </div>
          <p style={{ margin:'8px 0 0', fontSize:10.5, color:'#7c6fb0', fontFamily:"'Cairo',sans-serif" }}>
            يمكنك التنقل في التطبيق بحرية — ستستمر المعالجة وتُكمل تلقائياً عند العودة للتطبيق.
          </p>
        </div>
      )}

      {/* Drag & Drop zone if no rows */}
      {rows.length === 0 && !processing && (
        <label style={{ display:'block', border:'2px dashed #d8d8d8', borderRadius:14, padding:'48px 20px', textAlign:'center', cursor:'pointer', marginBottom:20 }}
          onDragOver={e => { e.preventDefault(); (e.currentTarget as HTMLLabelElement).style.borderColor = '#000'; }}
          onDragLeave={e => { (e.currentTarget as HTMLLabelElement).style.borderColor = '#d8d8d8'; }}
          onDrop={e => { e.preventDefault(); (e.currentTarget as HTMLLabelElement).style.borderColor = '#d8d8d8'; handleUpload(e.dataTransfer.files); }}
        >
          <Paperclip style={{ width:32, height:32, color:'#ccc', margin:'0 auto 12px' }} />
          <p style={{ color:'#888', fontSize:13, margin:'0 0 4px', fontFamily:"'Cairo',sans-serif" }}>اسحب إيصالات التحويل هنا أو اضغط لرفعها</p>
          <p style={{ color:'#aaa', fontSize:11, margin:0, fontFamily:"'Cairo',sans-serif" }}>سيتم تحليلها تلقائياً بالذكاء الاصطناعي وإضافتها للجدول</p>
          {/* No `accept` filter — see note on the toolbar input above (iOS Safari greys out third-party-source files). */}
          <input type="file" multiple hidden onChange={e => handleUpload(e.target.files)} />
        </label>
      )}

      {/* تنبيه المكررات — يظهر فور اكتشاف أي إيصال مكرر، الضغط يفتح فلتر «المكررات» */}
      {dupeCount > 0 && (
        <div
          onClick={() => setDupes(d => !d)}
          role="button"
          style={{ display:'flex', alignItems:'center', gap:10, marginBottom:14, padding:'12px 16px', borderRadius:12, border:'1px solid #fecaca', background:'#fee2e2', color:'#b91c1c', cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}>
          <Copy style={{ width:16, height:16, flexShrink:0 }} />
          <span style={{ fontSize:12.5, fontWeight:700, flex:1 }}>
            يوجد {dupeCount} إيصال مكرر معلّم بوسم «مكرر» — اضغط لعرض المكررات فقط ثم احذفها
          </span>
          <span style={{ fontSize:11, fontWeight:700, textDecoration:'underline', whiteSpace:'nowrap' }}>
            {showDupes ? 'إظهار الكل' : 'عرض المكررات'}
          </span>
        </div>
      )}

      {/* ملخّص الفرز بعد الرفع/الاستيراد (جديدة / مكرّرة / تحتاج مراجعة) — يظهر بعد
          أي عملية رفع فيها مكررات أو صفوف تحتاج مراجعة، قابل للإغلاق. */}
      {triage && (triage.duplicates > 0 || triage.review > 0) && (
        <div style={{ marginBottom:14, padding:'14px 16px', borderRadius:12, border:'1px solid #e8e8e8', background:'#fafafa', fontFamily:"'Cairo',sans-serif" }}>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:8, marginBottom:10 }}>
            <span style={{ fontSize:12.5, fontWeight:800, color:'#1f1f1f', display:'inline-flex', alignItems:'center', gap:6 }}>
              <ShieldCheck style={{ width:15, height:15, color:'#15803d' }} /> نتيجة فحص منع التكرار
            </span>
            <button onClick={() => setTriage(null)} style={{ border:'none', background:'none', cursor:'pointer', display:'flex', padding:2 }} title="إغلاق">
              <X style={{ width:15, height:15, color:'#9a9a9a' }} />
            </button>
          </div>
          <div style={{ display:'flex', gap:10, flexWrap:'wrap' }}>
            <span style={{ display:'inline-flex', alignItems:'center', gap:5, fontSize:12, fontWeight:700, color:'#15803d', background:'#dcfce7', borderRadius:8, padding:'6px 12px' }}>
              <CheckCircle2 style={{ width:13, height:13 }} /> جديدة ومضافة: {triage.added}
            </span>
            {triage.duplicates > 0 && (
              <Link href="/duplicate-receipts" style={{ display:'inline-flex', alignItems:'center', gap:5, fontSize:12, fontWeight:700, color:'#92400e', background:'#fef3c7', borderRadius:8, padding:'6px 12px', textDecoration:'none' }}>
                <Copy style={{ width:13, height:13 }} /> مكرّرة (مُنعت): {triage.duplicates} — عرض السجل
              </Link>
            )}
            {triage.review > 0 && (
              <button onClick={() => { setReview(true); setTriage(null); }} style={{ display:'inline-flex', alignItems:'center', gap:5, fontSize:12, fontWeight:700, color:'#92400e', background:'#fffbeb', border:'1px solid #fde68a', borderRadius:8, padding:'6px 12px', cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}>
                <AlertTriangle style={{ width:13, height:13 }} /> تحتاج مراجعة: {triage.review} — عرضها
              </button>
            )}
          </div>
          <p style={{ margin:'10px 0 0', fontSize:10.5, color:'#9a9a9a' }}>
            الإيصالات المكررة لا تدخل السجل الرئيسي ولا تُحتسب في الإجماليات. الصفوف «تحتاج مراجعة» محفوظة لكن مستثناة من الإجماليات حتى تؤكّدها.
          </p>
        </div>
      )}

      {/* Table */}
      {(rows.length > 0 || processing) && (
        <div style={{ border:'1px solid #e8e8e8', borderRadius:12, overflow:'hidden' }}>
          <div style={{ overflowX:'auto' }}>
            <table style={{ width:'100%', borderCollapse:'collapse', fontSize:11.5, fontFamily:"'Cairo',sans-serif", minWidth:1100 }}>
              <thead>
                <tr style={{ background:'#fafafa', borderBottom:'1px solid #e8e8e8' }}>
                  {['#','التاريخ ↕','نوع العملية','اسم المحول ↕','حساب المحول','المبلغ ↕','اسم المحول إليه ↕','حساب المحول إليه','مركز التكلفة','رقم المرجع','صورة الحوالة','الإجراءات'].map((h,i) => (
                    <th key={i} style={{ padding:'10px 10px', textAlign:'right', fontWeight:700, color:'#444', whiteSpace:'nowrap', borderBottom:'1px solid #e8e8e8' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 && (
                  <tr><td colSpan={12} style={{ padding:'36px 20px', textAlign:'center', color:'#9a9a9a', fontSize:13 }}>لا توجد نتائج مطابقة</td></tr>
                )}
                {filtered.slice(0, visibleCount).map((r, idx) => {
                  const dk = dupKey(r);
                  const isDup = dk !== null && dupKeys.has(dk);
                  const isReview = r.dedupStatus === 'review';
                  const baseBg = isReview ? '#fffbeb' : (idx % 2 === 0 ? '#fff' : '#fafafa');
                  return (
                  <tr key={r.id}
                    style={{ borderBottom:'1px solid #f2f2f2', background: baseBg }}
                    onMouseEnter={e => (e.currentTarget as HTMLTableRowElement).style.background = '#f5f5f5'}
                    onMouseLeave={e => (e.currentTarget as HTMLTableRowElement).style.background = baseBg}
                  >
                    <td style={{ padding:'9px 10px', color:'#888', fontFamily:"'Nunito',sans-serif" }}>{idx+1}</td>
                    <td style={{ padding:'9px 10px', whiteSpace:'nowrap', fontFamily:"'Nunito',sans-serif" }}>
                      <div style={{ display:'flex', flexDirection:'column', gap:4, alignItems:'flex-start' }}>
                        <span>{r.date || <span style={{ color:'#ccc' }}>—</span>}</span>
                        {(isDup || isReview || (r.aiStatus && r.aiStatus !== 'done')) && (
                          <div style={{ display:'flex', gap:4, flexWrap:'wrap' }}>
                            {isDup && (
                              <span style={{ fontSize:9.5, fontWeight:700, padding:'1px 7px', borderRadius:20, background:'#fee2e2', color:'#b91c1c', border:'1px solid #fecaca', whiteSpace:'nowrap', fontFamily:"'Cairo',sans-serif" }}>مكرر</span>
                            )}
                            {isReview && (
                              <span title={r.dedupReviewReason || 'قريب من إيصال موجود — غير محتسب حتى التأكيد'} style={{ fontSize:9.5, fontWeight:700, padding:'1px 7px', borderRadius:20, background:'#fef3c7', color:'#92400e', border:'1px solid #fde68a', whiteSpace:'nowrap', fontFamily:"'Cairo',sans-serif" }}>تحتاج مراجعة</span>
                            )}
                            {r.aiStatus === 'pending' && (
                              <span style={{ fontSize:9.5, fontWeight:700, padding:'1px 7px', borderRadius:20, background:'#f0f0f0', color:'#71717a', border:'1px solid #e0e0e0', whiteSpace:'nowrap', fontFamily:"'Cairo',sans-serif" }}>بانتظار التحليل</span>
                            )}
                            {r.aiStatus === 'processing' && (
                              <span style={{ fontSize:9.5, fontWeight:700, padding:'1px 7px', borderRadius:20, background:'#ede9fe', color:'#6d28d9', border:'1px solid #ddd6fe', whiteSpace:'nowrap', fontFamily:"'Cairo',sans-serif" }}>جارٍ التحليل…</span>
                            )}
                            {r.aiStatus === 'error' && (
                              <span title={r.aiError || undefined} style={{ fontSize:9.5, fontWeight:700, padding:'1px 7px', borderRadius:20, background:'#fef3c7', color:'#92400e', border:'1px solid #fde68a', whiteSpace:'nowrap', fontFamily:"'Cairo',sans-serif" }}>تعذّر التحليل</span>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                    <td style={{ padding:'9px 10px', whiteSpace:'nowrap' }}>
                      <span style={{ fontSize:11, padding:'2px 8px', borderRadius:20, background:'#f0f0f0', color:'#444', border:'1px solid #e0e0e0' }}>
                        {r.operationType}
                      </span>
                    </td>
                    <td style={{ padding:'9px 10px', fontWeight:600, color:'#000', minWidth:110 }}>{r.senderName || <span style={{ color:'#ccc' }}>—</span>}</td>
                    <td style={{ padding:'9px 10px', fontFamily:'monospace', fontSize:10, color:'#666', maxWidth:120, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }} title={r.senderAccount || undefined}>{maskAccount(r.senderAccount) || <span style={{ color:'#ccc' }}>—</span>}</td>
                    <td style={{ padding:'9px 10px', fontFamily:"'Nunito',sans-serif", fontWeight:700, color:'#000', whiteSpace:'nowrap' }}>{fmt(r.amount)}</td>
                    <td style={{ padding:'9px 10px', color:'#333', minWidth:110 }}>{r.recipientName || <span style={{ color:'#ccc' }}>—</span>}</td>
                    <td style={{ padding:'9px 10px', fontFamily:'monospace', fontSize:10, color:'#666', maxWidth:120, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }} title={r.recipientAccount || undefined}>{maskAccount(r.recipientAccount) || <span style={{ color:'#ccc' }}>—</span>}</td>
                    <td style={{ padding:'9px 10px', color:'#888' }}>{r.costCenter || <span style={{ color:'#ccc' }}>—</span>}</td>
                    <td style={{ padding:'9px 10px', fontFamily:'monospace', fontSize:10, color:'#777', whiteSpace:'nowrap' }} title={r.referenceNumber}>{truncRef(r.referenceNumber)}</td>
                    <td style={{ padding:'6px 10px', textAlign:'center' }}>
                      <ReceiptThumb receiptId={r.id} fileName={r.documentName} onOpen={() => openPreview(r)} />
                    </td>
                    <td style={{ padding:'9px 10px' }}>
                      <div style={{ display:'flex', gap:4, flexWrap:'wrap' }}>
                        {isReview && (
                          <>
                            <button onClick={() => confirmReviewValid(r)} title="تأكيد كإيصال صحيح (يدخل الإجماليات)" style={{ padding:5, borderRadius:6, border:'1px solid #bbf7d0', background:'#f0fdf4', cursor:'pointer', display:'flex' }}><ShieldCheck style={{ width:11, height:11, color:'#15803d' }} /></button>
                            <button onClick={() => quarantineReviewRow(r)} title="نقل إلى سجل المكررات" style={{ padding:5, borderRadius:6, border:'1px solid #fecaca', background:'#fef2f2', cursor:'pointer', display:'flex' }}><Copy style={{ width:11, height:11, color:'#b91c1c' }} /></button>
                          </>
                        )}
                        <button onClick={() => openEdit(r)} style={{ padding:5, borderRadius:6, border:'1px solid #e0e0e0', background:'#fff', cursor:'pointer', display:'flex' }}><Pencil style={{ width:11, height:11, color:'#555' }} /></button>
                        {r.documentName && (
                          <button onClick={() => openPreview(r)} style={{ padding:5, borderRadius:6, border:'1px solid #e0e0e0', background:'#fff', cursor:'pointer', display:'flex' }} title="مستند التحويل"><Paperclip style={{ width:11, height:11, color:'#555' }} /></button>
                        )}
                        <button onClick={() => handleDelete(r.id)} style={{ padding:5, borderRadius:6, border:'1px solid #e0e0e0', background:'#fff', cursor:'pointer', display:'flex' }}><Trash2 style={{ width:11, height:11, color:'#888' }} /></button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {filtered.length > visibleCount && (
            <div style={{ padding:'12px 16px', borderTop:'1px solid #e8e8e8', background:'#fff', display:'flex', justifyContent:'center', alignItems:'center', gap:10 }}>
              <span style={{ fontSize:11, color:'#888' }}>
                عرض {visibleCount} من {filtered.length}
              </span>
              <button
                onClick={() => setVisibleCount(c => c + PAGE)}
                style={{ padding:'7px 16px', borderRadius:8, border:'1px solid #d8d8d8', background:'#f5f5f5', color:'#1f1f1f', fontSize:12, fontWeight:600, cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}>
                عرض المزيد
              </button>
              <button
                onClick={() => setVisibleCount(filtered.length)}
                style={{ padding:'7px 16px', borderRadius:8, border:'1px solid #d8d8d8', background:'#fff', color:'#555', fontSize:12, fontWeight:600, cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}>
                عرض الكل ({filtered.length})
              </button>
            </div>
          )}
          {filtered.length > 0 && (
            <div style={{ padding:'10px 16px', borderTop:'1px solid #e8e8e8', background:'#fafafa', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <span style={{ fontSize:11, color:'#888' }}>{filtered.length} إيصال</span>
              <span style={{ fontSize:12, fontWeight:700, color:'#000', fontFamily:"'Nunito',sans-serif" }}>
                الإجمالي: {fmt(filtered.reduce((s,r)=>s+r.amount,0))} ر.س
              </span>
            </div>
          )}
        </div>
      )}

      {/* ── Edit Modal ── */}
      {showForm && editing && (
        <div style={{ position:'fixed', inset:0, zIndex:200, background:'rgba(0,0,0,0.35)', display:'flex', alignItems:'center', justifyContent:'center' }}
          onClick={e => { if (e.target === e.currentTarget) closeForm(); }}>
          <div style={{ background:'#fff', borderRadius:16, width:'100%', maxWidth:580, maxHeight:'93vh', overflowY:'auto', boxShadow:'0 24px 64px rgba(0,0,0,0.18)' }}>
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'16px 20px', borderBottom:'1px solid #ebebeb' }}>
              <h2 style={{ margin:0, fontSize:15, fontWeight:800, color:'#000', fontFamily:"'Cairo',sans-serif" }}>تعديل الإيصال</h2>
              <button onClick={closeForm} style={{ border:'none', background:'none', cursor:'pointer', display:'flex', padding:4 }}><X style={{ width:18, height:18, color:'#888' }} /></button>
            </div>
            <div style={{ padding:'18px 20px', display:'flex', flexDirection:'column', gap:12 }}>
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12 }}>
                <div><label style={lbl}>التاريخ</label><input type="date" value={form.date} onChange={e=>setForm(f=>({...f,date:e.target.value}))} style={inp}/></div>
                <div><label style={lbl}>نوع العملية</label>
                  <select value={form.operationType} onChange={e=>setForm(f=>({...f,operationType:e.target.value}))} style={{...inp,cursor:'pointer'}}>
                    <option>حوالة صادرة</option><option>حوالة واردة</option><option>مكررة</option><option>أخرى</option>
                  </select>
                </div>
              </div>
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12 }}>
                <ReceiptPartyInput
                  label="اسم المحول"
                  name={form.senderName}
                  account={form.senderAccount}
                  onNameChange={(v) => setForm(f => ({ ...f, senderName: v }))}
                  onAccountChange={(v) => setForm(f => ({ ...f, senderAccount: v }))}
                />
                <div><label style={lbl}>حساب المحول (IBAN)</label><input value={form.senderAccount} onChange={e=>setForm(f=>({...f,senderAccount:e.target.value}))} dir="ltr" style={{...inp,textAlign:'left'}}/></div>
              </div>
              <div><label style={lbl}>المبلغ (ر.س)</label><input type="number" value={form.amount||''} onChange={e=>setForm(f=>({...f,amount:Number(e.target.value)}))} style={inp}/></div>
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12 }}>
                <ReceiptPartyInput
                  label="اسم المحول إليه"
                  name={form.recipientName}
                  account={form.recipientAccount}
                  onNameChange={(v) => setForm(f => ({ ...f, recipientName: v }))}
                  onAccountChange={(v) => setForm(f => ({ ...f, recipientAccount: v }))}
                />
                <div><label style={lbl}>حساب المحول إليه</label><input value={form.recipientAccount} onChange={e=>setForm(f=>({...f,recipientAccount:e.target.value}))} dir="ltr" style={{...inp,textAlign:'left'}}/></div>
              </div>
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12 }}>
                <div><label style={lbl}>مركز التكلفة</label><input value={form.costCenter} onChange={e=>setForm(f=>({...f,costCenter:e.target.value}))} style={inp}/></div>
                <div><label style={lbl}>رقم المرجع</label><input value={form.referenceNumber} onChange={e=>setForm(f=>({...f,referenceNumber:e.target.value}))} dir="ltr" style={{...inp,textAlign:'left'}}/></div>
              </div>
              <div><label style={lbl}>رقم الهاتف</label><input type="tel" value={form.phone} onChange={e=>setForm(f=>({...f,phone:e.target.value}))} dir="ltr" style={{...inp,textAlign:'left'}}/></div>
            </div>
            <div style={{ padding:'14px 20px', borderTop:'1px solid #ebebeb', display:'flex', gap:8, justifyContent:'flex-end' }}>
              <button onClick={closeForm} style={{ padding:'8px 20px', borderRadius:9, border:'1px solid #d8d8d8', background:'#fff', fontSize:12, cursor:'pointer', fontFamily:"'Cairo',sans-serif" }}>إلغاء</button>
              <button onClick={handleSave} style={{ padding:'8px 22px', borderRadius:9, border:'none', background:'#ececec', color:'#1f1f1f', fontSize:12, cursor:'pointer', fontFamily:"'Cairo',sans-serif", fontWeight:700 }}>حفظ</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Document Preview Modal ── */}
      {previewUrl && previewDoc && (
        <div style={{ position:'fixed', inset:0, zIndex:300, background:'rgba(0,0,0,0.7)', display:'flex', alignItems:'center', justifyContent:'center' }}
          onClick={e => { if(e.target===e.currentTarget){setPreviewUrl(null);setPreviewDoc(null);} }}>
          <div style={{ background:'#fff', borderRadius:14, overflow:'hidden', maxWidth:700, width:'95%', maxHeight:'90vh', display:'flex', flexDirection:'column' }}>
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'14px 18px', borderBottom:'1px solid #ebebeb' }}>
              <div>
                <p style={{ margin:0, fontSize:13, fontWeight:700, color:'#000', fontFamily:"'Cairo',sans-serif" }}>مستند التحويل</p>
                <p style={{ margin:'2px 0 0', fontSize:11, color:'#888', fontFamily:"'Cairo',sans-serif" }}>{previewDoc.documentName}</p>
              </div>
              <button onClick={()=>{setPreviewUrl(null);setPreviewDoc(null);}} style={{ border:'none', background:'none', cursor:'pointer', display:'flex', padding:4 }}><X style={{ width:18, height:18, color:'#888' }} /></button>
            </div>
            <div style={{ flex:1, overflow:'auto', padding:16, textAlign:'center' }}>
              {previewUrl.startsWith('data:image') || previewUrl.includes('image')
                ? <img src={previewUrl} alt="مستند التحويل" style={{ maxWidth:'100%', borderRadius:8 }} />
                : <iframe src={previewUrl} style={{ width:'100%', height:500, border:'none', borderRadius:8 }} title="مستند التحويل" />
              }
            </div>
          </div>
        </div>
      )}

      {/* ── Import from Documents Modal ── */}
      {showImport && (
        <div style={{ position:'fixed', inset:0, zIndex:400, background:'rgba(0,0,0,0.45)', display:'flex', alignItems:'center', justifyContent:'center' }}
          onClick={e => { if (e.target === e.currentTarget && !importProc) setShowImport(false); }}>
          <div dir="rtl" style={{ background:'#fff', borderRadius:18, width:'100%', maxWidth:600, maxHeight:'88vh', display:'flex', flexDirection:'column', boxShadow:'0 24px 64px rgba(0,0,0,0.22)' }}>
            {/* Header */}
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'16px 20px', borderBottom:'1px solid #ebebeb', flexShrink:0 }}>
              <div>
                <p style={{ margin:0, fontSize:15, fontWeight:800, color:'#000', fontFamily:"'Cairo',sans-serif" }}>استيراد من مجلد الحوالات</p>
                <p style={{ margin:'3px 0 0', fontSize:11, color:'#888', fontFamily:"'Cairo',sans-serif" }}>{docFiles.length} ملف متاح — اختر ما تريد معالجته بالذكاء الاصطناعي</p>
              </div>
              <button onClick={() => { if (!importProc) setShowImport(false); }} style={{ border:'none', background:'none', cursor:'pointer', padding:4 }}>
                <X style={{ width:18, height:18, color:'#888' }} />
              </button>
            </div>

            {/* Select all bar */}
            {docFiles.length > 0 && (
              <div style={{ padding:'10px 20px', borderBottom:'1px solid #f0f0f0', display:'flex', alignItems:'center', gap:8, background:'#fafafa', flexShrink:0 }}>
                <button onClick={toggleAll} style={{ display:'flex', alignItems:'center', gap:6, border:'none', background:'none', cursor:'pointer', fontSize:12, color:'#555', fontFamily:"'Cairo',sans-serif", padding:0 }}>
                  {selected.size === docFiles.length
                    ? <CheckSquare style={{ width:15, height:15, color:'#6a6a6a' }} />
                    : <Square style={{ width:15, height:15, color:'#9a9a9a' }} />
                  }
                  {selected.size === docFiles.length ? 'إلغاء تحديد الكل' : 'تحديد الكل'}
                </button>
                {selected.size > 0 && <span style={{ fontSize:11, color:'#888' }}>({selected.size} محدد)</span>}
              </div>
            )}

            {/* File list */}
            <div style={{ flex:1, overflowY:'auto', padding:'8px 0' }}>
              {docFiles.length === 0 ? (
                <div style={{ padding:'40px 20px', textAlign:'center' }}>
                  <FolderOpen style={{ width:36, height:36, color:'#ccc', margin:'0 auto 10px' }} />
                  <p style={{ color:'#888', fontSize:13, margin:0, fontFamily:"'Cairo',sans-serif" }}>مجلد الحوالات فارغ</p>
                  <p style={{ color:'#aaa', fontSize:11, margin:'6px 0 0', fontFamily:"'Cairo',sans-serif" }}>ارفع ملفات في المستندات ← الحوالات أولاً</p>
                </div>
              ) : docFiles.map(f => {
                const status = importStatus[f.id];
                const isImg  = f.type.startsWith('image/');
                return (
                  <div key={f.id} onClick={() => { if (!importProc && !status) toggleSelect(f.id); }}
                    style={{ display:'flex', alignItems:'center', gap:12, padding:'10px 20px', cursor: importProc || status ? 'default' : 'pointer',
                      background: selected.has(f.id) ? '#f5f5f5' : '#fff',
                      borderBottom:'1px solid #f5f5f5', opacity: status === 'done' ? 0.55 : 1,
                    }}
                    onMouseEnter={e => { if (!importProc && !status) (e.currentTarget as HTMLDivElement).style.background = '#f9f9f9'; }}
                    onMouseLeave={e => { if (!importProc && !status) (e.currentTarget as HTMLDivElement).style.background = selected.has(f.id) ? '#f5f5f5' : '#fff'; }}
                  >
                    {/* Checkbox */}
                    <div style={{ flexShrink:0 }}>
                      {status === 'pending' ? <Loader2 style={{ width:15, height:15, color:'#555', animation:'spin 1s linear infinite' }} />
                        : status === 'done'    ? <span style={{ fontSize:14 }}>✓</span>
                        : status === 'error'   ? <span style={{ fontSize:14, color:'#888' }}>✗</span>
                        : selected.has(f.id)   ? <CheckSquare style={{ width:15, height:15, color:'#6a6a6a' }} />
                        : <Square style={{ width:15, height:15, color:'#ccc' }} />
                      }
                    </div>
                    {/* Icon */}
                    <div style={{ width:36, height:36, borderRadius:8, background:'#f0f0f0', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                      {isImg ? <Image style={{ width:18, height:18, color:'#9a9a9a' }} /> : <FileText style={{ width:18, height:18, color:'#9a9a9a' }} />}
                    </div>
                    {/* Info */}
                    <div style={{ flex:1, minWidth:0 }}>
                      <p style={{ margin:0, fontSize:12.5, fontWeight:600, color:'#000', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', fontFamily:"'Cairo',sans-serif" }}>{f.name}</p>
                      <p style={{ margin:'2px 0 0', fontSize:10.5, color:'#888', fontFamily:"'Nunito',sans-serif" }}>
                        {formatBytes(f.size)} · {f.uploadedAt ? new Date(f.uploadedAt).toLocaleDateString('ar-SA-u-nu-latn-ca-gregory') : ''}
                      </p>
                    </div>
                    {status === 'done' && <span style={{ fontSize:11, color:'#6a6a6a', fontFamily:"'Cairo',sans-serif", whiteSpace:'nowrap' }}>تمت الإضافة</span>}
                    {status === 'error' && <span style={{ fontSize:11, color:'#888', fontFamily:"'Cairo',sans-serif", whiteSpace:'nowrap' }}>فشل</span>}
                  </div>
                );
              })}
            </div>

            {/* Footer */}
            <div style={{ padding:'14px 20px', borderTop:'1px solid #ebebeb', display:'flex', gap:8, justifyContent:'flex-end', flexShrink:0, background:'#fff' }}>
              <button onClick={() => { if (!importProc) setShowImport(false); }} style={{ padding:'9px 20px', borderRadius:9, border:'1px solid #d8d8d8', background:'#fff', fontSize:12, cursor:'pointer', fontFamily:"'Cairo',sans-serif", color:'#444' }}>
                {Object.values(importStatus).some(s => s === 'done') ? 'إغلاق' : 'إلغاء'}
              </button>
              <button onClick={handleImportDocs} disabled={selected.size === 0 || importProc}
                style={{ padding:'9px 22px', borderRadius:9, border:'none', background: selected.size === 0 ? '#f5f5f5' : '#ececec', color: selected.size === 0 ? '#bdbdbd' : '#1f1f1f', fontSize:12, cursor: selected.size === 0 ? 'default' : 'pointer', fontFamily:"'Cairo',sans-serif", fontWeight:700, display:'flex', alignItems:'center', gap:6 }}>
                {importProc
                  ? <><Loader2 style={{ width:13, height:13, animation:'spin 1s linear infinite' }} /> جاري المعالجة...</>
                  : `معالجة بالذكاء الاصطناعي (${selected.size})`
                }
              </button>
            </div>
          </div>
        </div>
      )}

      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
