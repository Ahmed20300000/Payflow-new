import { useState, useMemo, useRef, useEffect } from 'react';
import { Plus, Trash2, Pencil, Search, Download, X, Check, Upload, Copy, Loader2, FileText, Paperclip } from 'lucide-react';
import { getFileData, putFileData, deleteFileData } from '@/lib/fileDb';
import { toast } from 'sonner';

interface Revenue {
  id: string;
  date: string;
  personName: string;
  entityName: string;
  amount: number;
  account: string;
  reason: string;
  status: 'paid' | 'late' | 'defaulted';
  documentName?: string;     // اسم الملف المرفق (الـ blob نفسه في IndexedDB بنفس id)
  referenceNumber?: string;  // رقم المرجع من إيصال البنك (يستخدم لاكتشاف المكرر)
}

const STATUS_LABELS: Record<Revenue['status'], string> = {
  paid: 'تم السداد',
  late: 'متأخر',
  defaulted: 'متعثر',
};

const STORAGE_KEY = 'aqar_ahmed_business_revenues';
const SEED_VERSION_KEY = 'aqar_ahmed_business_revenues_version';
const SEED_VERSION = 'v1-majed-2026';

// بيانات أولية تُعبّأ مرة واحدة فقط على المتصفح الفارغ (لا تمسح ما أدخله المستخدم).
const SEED_DATA: Revenue[] = [
  { id: 'seed-ahmed-1',  date: '2024-01-10', personName: 'ماجد هنيدي الجدعاني',       entityName: '',                         amount: 30000, account: 'SA6080000391608010061486', reason: 'اعمال لشركات ماجد',                 status: 'paid' },
  { id: 'seed-ahmed-2',  date: '2023-08-31', personName: 'ماجد هنيدي الجدعاني',       entityName: 'فرد',                       amount: 25000, account: 'SA6080000391608010061486', reason: 'قيمة اعمال لشركة سبل العالمية',     status: 'paid' },
  { id: 'seed-ahmed-3',  date: '2023-08-31', personName: 'ماجد هنيدي الجدعاني',       entityName: 'فرد',                       amount: 25000, account: 'SA6080000391608010061486', reason: 'اعمال لشركة سبل العالمية',          status: 'paid' },
  { id: 'seed-ahmed-4',  date: '2023-08-30', personName: 'ماجد هنيدي الجدعاني',       entityName: 'فرد',                       amount: 20000, account: 'SA6080000391608010061486', reason: 'اعمال قضايا',                       status: 'paid' },
  { id: 'seed-ahmed-5',  date: '2023-08-30', personName: 'ماجد هنيدي الجدعاني',       entityName: 'فرد',                       amount: 2000,  account: 'SA6080000391608010061486', reason: 'اعمال قضايا',                       status: 'paid' },
  { id: 'seed-ahmed-6',  date: '2023-08-30', personName: 'ماجد هنيدي الجدعاني',       entityName: 'ماجد هنيدي الجدعاني',       amount: 2000,  account: 'SA6080000391608010061486', reason: 'اعمال لشركات ماجد',                 status: 'paid' },
  { id: 'seed-ahmed-7',  date: '2023-08-30', personName: 'ماجد هنيدي الجدعاني',       entityName: 'ماجد هنيدي الجدعاني',       amount: 2000,  account: 'SA6080000391608010061486', reason: 'اعمال لشركات ماجد',                 status: 'paid' },
  { id: 'seed-ahmed-8',  date: '2023-08-30', personName: 'ماجد هنيدي الجدعاني',       entityName: 'ماجد هنيدي الجدعاني',       amount: 1000,  account: 'SA6080000391608010061486', reason: 'اعمال لشركات ماجد',                 status: 'paid' },
  { id: 'seed-ahmed-9',  date: '2023-07-30', personName: 'مؤسسة عبد الرحيم محمد الأحمد', entityName: 'مؤسسة عبد الرحيم محمد الأحمد', amount: 11000, account: '1400017234700',             reason: 'اعمال لمؤسسة عبد الرحيم محمد الاحمد', status: 'paid' },
  { id: 'seed-ahmed-10', date: '2023-07-24', personName: 'شركة غنى العقاريه',         entityName: 'شركة غنى العقاريه',         amount: 21500, account: '1400017234700',             reason: 'ادارة اعمال شركة غنى',             status: 'paid' },
  { id: 'seed-ahmed-11', date: '2023-07-17', personName: 'مؤسسة عبد الرحيم محمد الاحمد', entityName: 'مؤسسة عبد الرحيم محمد الأحمد', amount: 8000,  account: '1400017234700',             reason: 'ادارة اعمال مؤسسة عبد الرحيم الاحمد', status: 'paid' },
  { id: 'seed-ahmed-12', date: '2023-07-13', personName: 'ماجد هنيدي الجدعاني',       entityName: 'ماجد هنيدي الجدعاني',       amount: 25000, account: 'SA6080000391608010061486', reason: 'اعمال لشركات ماجد',                 status: 'paid' },
];

function load(): Revenue[] {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]') as Revenue[];
    if (!localStorage.getItem(SEED_VERSION_KEY)) {
      localStorage.setItem(SEED_VERSION_KEY, SEED_VERSION);
      if (stored.length === 0) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(SEED_DATA));
        return SEED_DATA;
      }
    }
    return stored;
  } catch { return []; }
}
function save(data: Revenue[]) { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); }
function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

function fileToDataUrl(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
}

// ── AI extract: نفس الـ prompt المستخدم في TransferReceipts لكن يعيد
// الحقول التي تهم جدول إيرادات الأعمال (تاريخ، شخص، مبلغ، حساب، مرجع).
async function extractFromDataUrl(dataUrl: string): Promise<Partial<Revenue>> {
  const mime = dataUrl.split(';')[0].split(':')[1] || 'image/jpeg';
  const b64  = dataUrl.split(',')[1] || '';
  const prompt = `أنت محلل إيصالات تحويل بنكي. استخرج البيانات من هذا الإيصال وأرجع JSON فقط بدون أي نص إضافي بهذا الشكل:
{"date":"YYYY-MM-DD","senderName":"اسم المحول","entityName":"اسم الجهة أو البنك","amount":0,"account":"رقم الحساب أو IBAN المستلم","reason":"سبب التحويل أو الغرض","referenceNumber":"رقم المرجع"}
إذا لم تجد قيمة اكتب فارغ أو 0. أرجع JSON فقط.`;
  const res = await fetch('/api-dev-server/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: [
      { type: 'text', text: prompt },
      { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } },
    ]}] }),
  });
  const data = await res.json();
  const match = (data.reply || '{}').match(/\{[\s\S]*\}/);
  if (!match) return {};
  try {
    const p = JSON.parse(match[0]);
    return {
      date: p.date || new Date().toISOString().slice(0, 10),
      personName: p.senderName || '',
      entityName: p.entityName || '',
      amount: Number(p.amount) || 0,
      account: p.account || '',
      reason: p.reason || '',
      referenceNumber: p.referenceNumber || '',
    };
  } catch { return {}; }
}

// ── ReceiptThumb: مصغّرة الإيصال داخل عمود المستند ──────────────────────
function ReceiptThumb({ revenueId, fileName, onOpen }: {
  revenueId: string;
  fileName?: string;
  onOpen: (url: string) => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const isPdf = /\.pdf$/i.test(fileName || '') || url?.startsWith('data:application/pdf');

  useEffect(() => {
    if (!fileName) { setMissing(true); return; }
    let cancelled = false;
    async function tryFetch(): Promise<boolean> {
      try {
        const d = await getFileData(revenueId);
        if (cancelled) return true;
        if (d) { setUrl(d); setMissing(false); return true; }
        return false;
      } catch { return false; }
    }
    (async () => {
      if (await tryFetch()) return;
      await new Promise(r => setTimeout(r, 600));
      if (cancelled) return;
      if (await tryFetch()) return;
      if (!cancelled) setMissing(true);
    })();
    function onUpdated(e: Event) {
      const detail = (e as CustomEvent<{ id?: string }>).detail;
      if (!detail?.id || detail.id === revenueId) { setMissing(false); tryFetch(); }
    }
    window.addEventListener('aqar:ahmed-blob-updated', onUpdated as EventListener);
    return () => {
      cancelled = true;
      window.removeEventListener('aqar:ahmed-blob-updated', onUpdated as EventListener);
    };
  }, [revenueId, fileName]);

  const box: React.CSSProperties = {
    width: 40, height: 40, borderRadius: 7, border: '1px solid #e0e0e0',
    background: '#fafafa', display: 'inline-flex', alignItems: 'center',
    justifyContent: 'center', cursor: 'pointer', padding: 0, overflow: 'hidden',
  };
  if (missing) {
    return <span style={{ ...box, cursor: 'default', color: '#ccc' }} title="لا يوجد مستند مرفق"><Paperclip style={{ width: 13, height: 13 }} /></span>;
  }
  if (!url) {
    return <span style={{ ...box, cursor: 'default' }}><Loader2 style={{ width: 13, height: 13, color: '#bbb', animation: 'spin 1s linear infinite' }} /></span>;
  }
  if (isPdf) {
    return (
      <button onClick={() => onOpen(url)} style={{ ...box, flexDirection: 'column', gap: 1 }} title="فتح ملف PDF">
        <FileText style={{ width: 15, height: 15, color: '#b91c1c' }} />
        <span style={{ fontSize: 7, fontWeight: 800, color: '#b91c1c', fontFamily: "'Nunito',sans-serif" }}>PDF</span>
      </button>
    );
  }
  return (
    <button onClick={() => onOpen(url)} style={box} title="تكبير المستند">
      <img src={url} alt="مستند" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
    </button>
  );
}

const EMPTY_FORM = { date: '', personName: '', entityName: '', amount: '', account: '', reason: '', status: 'paid' as Revenue['status'] };

export default function AhmedBusinessRevenues() {
  const [rows, setRows]       = useState<Revenue[]>(load);
  const [search, setSearch]   = useState('');
  const [filter, setFilter]   = useState<'all' | Revenue['status']>('all');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing]  = useState<Revenue | null>(null);
  const [form, setForm]        = useState({ ...EMPTY_FORM });
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress]     = useState({ done: 0, total: 0, errors: 0 });
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const persist = (data: Revenue[]) => { setRows(data); save(data); };

  const openAdd = () => { setEditing(null); setForm({ ...EMPTY_FORM }); setShowForm(true); };
  const openEdit = (r: Revenue) => {
    setEditing(r);
    setForm({ date: r.date, personName: r.personName, entityName: r.entityName, amount: String(r.amount), account: r.account, reason: r.reason, status: r.status });
    setShowForm(true);
  };
  const closeForm = () => { setShowForm(false); setEditing(null); };

  const handleSave = () => {
    if (!form.personName || !form.amount) return;
    if (editing) {
      persist(rows.map(r => r.id === editing.id ? { ...editing, ...form, amount: Number(form.amount) } : r));
    } else {
      persist([{ id: uid(), ...form, amount: Number(form.amount) } as Revenue, ...rows]);
    }
    closeForm();
  };

  const handleDelete = async (id: string) => {
    persist(rows.filter(r => r.id !== id));
    try { await deleteFileData(id); } catch { /* ignore — يتيم بسيط في IDB */ }
  };

  // ── رفع إيصال: AI يفرّغ الحقول + الصورة تنحفظ في IndexedDB + سطر جديد في الجدول ──
  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    setProcessing(true);
    setProgress({ done: 0, total: list.length, errors: 0 });
    let successCount = 0;
    for (const file of list) {
      try {
        const dataUrl = await fileToDataUrl(file);
        const extracted = await extractFromDataUrl(dataUrl);
        const newId = uid();
        await putFileData(newId, dataUrl);
        window.dispatchEvent(new CustomEvent('aqar:ahmed-blob-updated', { detail: { id: newId } }));
        const newRow: Revenue = {
          id: newId,
          date: extracted.date || new Date().toISOString().slice(0, 10),
          personName: extracted.personName || '',
          entityName: extracted.entityName || '',
          amount: extracted.amount || 0,
          account: extracted.account || '',
          reason: extracted.reason || '',
          status: 'paid',
          documentName: file.name,
          referenceNumber: extracted.referenceNumber || '',
        };
        // Functional update + immediate persist to avoid stale-closure clobber
        // if the user edits/deletes/adds other rows during the long AI pass.
        setRows(prev => {
          const next = [newRow, ...prev];
          save(next);
          return next;
        });
        successCount += 1;
        setProgress(p => ({ ...p, done: p.done + 1 }));
      } catch (e) {
        console.error('Upload failed', e);
        setProgress(p => ({ ...p, done: p.done + 1, errors: p.errors + 1 }));
      }
    }
    if (successCount > 0) {
      toast.success(`تم رفع ${successCount} إيصال وتفريغها تلقائياً`);
    }
    setProcessing(false);
    if (fileRef.current) fileRef.current.value = '';
  };

  // ── حذف المكرر ──────────────────────────────────────────────────────
  // التوقيع: نطابق على رقم المرجع لو موجود، وإلا على (التاريخ + المبلغ + اسم الشخص).
  // الصف الذي يحتوي على بيانات أكثر يُحتفظ به.
  async function handleRemoveDuplicates() {
    const sig = (r: Revenue): string => {
      if (r.referenceNumber && r.referenceNumber.trim()) return `ref:${r.referenceNumber.trim()}`;
      if (r.date && r.amount > 0 && r.personName.trim()) return `dap:${r.date}|${r.amount}|${r.personName.trim()}`;
      return '';
    };
    const fillScore = (r: Revenue) =>
      [r.personName, r.entityName, r.account, r.reason, r.referenceNumber, r.documentName, r.date]
        .filter(v => v && String(v).trim()).length;

    const groups = new Map<string, Revenue[]>();
    const weak: Revenue[] = [];
    for (const r of rows) {
      const k = sig(r);
      if (!k) { weak.push(r); continue; }
      const arr = groups.get(k) ?? [];
      arr.push(r);
      groups.set(k, arr);
    }
    const keep: Revenue[] = [...weak];
    const toDelete: Revenue[] = [];
    for (const [, group] of groups) {
      if (group.length === 1) { keep.push(group[0]); continue; }
      const sorted = [...group].sort((a, b) => fillScore(b) - fillScore(a));
      keep.push(sorted[0]);
      toDelete.push(...sorted.slice(1));
    }
    if (toDelete.length === 0) { toast.info('لا توجد إيرادات مكررة'); return; }
    if (!window.confirm(`سيتم حذف ${toDelete.length} إيراد مكرر — هل تريد المتابعة؟`)) return;
    await Promise.allSettled(toDelete.map(r => deleteFileData(r.id)));
    persist(keep);
    toast.success(`تم حذف ${toDelete.length} إيراد مكرر`);
  }

  const filtered = useMemo(() => rows.filter(r => {
    const matchStatus = filter === 'all' || r.status === filter;
    const q = search.toLowerCase();
    const matchSearch = !q || r.personName.toLowerCase().includes(q) || r.reason.toLowerCase().includes(q) || r.entityName.toLowerCase().includes(q);
    return matchStatus && matchSearch;
  }), [rows, search, filter]);

  const totalRevenue  = rows.reduce((s, r) => s + r.amount, 0);
  const totalPaid     = rows.filter(r => r.status === 'paid').reduce((s, r) => s + r.amount, 0);
  const totalLate     = rows.filter(r => r.status === 'late').reduce((s, r) => s + r.amount, 0);
  const totalDefault  = rows.filter(r => r.status === 'defaulted').reduce((s, r) => s + r.amount, 0);

  const exportCSV = () => {
    const header = ['#', 'التاريخ', 'اسم الشخص المحول', 'اسم الجهة', 'مبلغ التحويل', 'الحساب المحول إليه', 'سبب التحويل', 'رقم المرجع', 'المستند', 'الحالة'];
    const csvRows = filtered.map((r, i) => [i + 1, r.date, r.personName, r.entityName, r.amount, r.account, r.reason, r.referenceNumber || '', r.documentName || '', STATUS_LABELS[r.status]].join(','));
    const blob = new Blob(['\uFEFF' + [header.join(','), ...csvRows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'إيرادات_أعمال_أحمد.csv'; a.click(); URL.revokeObjectURL(url);
  };

  const inp: React.CSSProperties = {
    width: '100%', padding: '8px 11px', borderRadius: 8, border: '1px solid #d8d8d8',
    fontSize: 12, color: '#000', fontFamily: "'Cairo',sans-serif", outline: 'none', boxSizing: 'border-box', background: '#fff',
  };
  const lbl: React.CSSProperties = { fontSize: 11, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif", display: 'block', marginBottom: 4 };

  return (
    <div dir="rtl" style={{ padding: '24px 20px', fontFamily: "'Cairo',sans-serif", minHeight: '100vh' }}>

      {/* ── Header ── */}
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 20, fontWeight: 800, color: '#000', margin: 0 }}>إيرادات أعمال أحمد</h1>
        <p style={{ fontSize: 12, color: '#6a6a6a', margin: '3px 0 0' }}>إدارة ومتابعة التحويلات والإيرادات التجارية</p>
      </div>

      {/* ── KPI Cards ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 10, marginBottom: 22 }}>
        {[
          { label: 'إجمالي الإيرادات', value: totalRevenue.toLocaleString('en', { minimumFractionDigits: 2 }), icon: '$' },
          { label: 'تم السداد',         value: totalPaid.toLocaleString('en', { minimumFractionDigits: 2 }),    icon: '✓' },
          { label: 'متأخر',             value: totalLate.toLocaleString('en', { minimumFractionDigits: 2 }),    icon: '⏰' },
          { label: 'متعثر',             value: totalDefault.toLocaleString('en', { minimumFractionDigits: 2 }), icon: '⚠' },
          { label: 'عدد العمليات',      value: rows.length,                                                      icon: '#' },
        ].map((c, i) => (
          <div key={i} style={{
            background: '#fafafa', border: '1px solid #e8e8e8', borderRadius: 12,
            padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 6,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 11, color: '#6a6a6a' }}>{c.label}</span>
              <span style={{ fontSize: 13, color: '#9a9a9a' }}>{c.icon}</span>
            </div>
            <p style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#000', fontFamily: "'Nunito',sans-serif", letterSpacing: '-0.3px' }}>
              {c.value}
            </p>
          </div>
        ))}
      </div>

      {/* ── Processing overlay ── */}
      {processing && (
        <div style={{ background: '#f5f5f5', border: '1px solid #e0e0e0', borderRadius: 10, padding: '12px 16px', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: progress.total > 0 ? 8 : 0 }}>
            <Loader2 style={{ width: 16, height: 16, color: '#555', animation: 'spin 1s linear infinite' }} />
            <span style={{ fontSize: 12, color: '#555' }}>
              جاري تحليل الإيصالات بالذكاء الاصطناعي{progress.total > 0 ? ` — ${progress.done} من ${progress.total}` : '...'}
              {progress.errors > 0 && <span style={{ color: '#b91c1c', marginInlineStart: 8 }}>({progress.errors} فشل)</span>}
            </span>
          </div>
          {progress.total > 0 && (
            <div style={{ height: 6, background: '#e8e8e8', borderRadius: 4, overflow: 'hidden' }}>
              <div style={{ height: '100%', width: `${Math.round((progress.done / progress.total) * 100)}%`, background: '#9a9a9a', transition: 'width .25s ease' }} />
            </div>
          )}
        </div>
      )}

      {/* ── Toolbar ── */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        {/* Search */}
        <div style={{ flex: 1, minWidth: 200, position: 'relative' }}>
          <Search style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', width: 14, height: 14, color: '#9a9a9a' }} />
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="بحث باسم الشخص أو الجهة أو السبب..."
            style={{ ...inp, paddingRight: 32 }} />
        </div>

        {/* Status filter */}
        <select value={filter} onChange={e => setFilter(e.target.value as typeof filter)}
          style={{ ...inp, width: 'auto', paddingLeft: 28, cursor: 'pointer' }}>
          <option value="all">الكل</option>
          <option value="paid">تم السداد</option>
          <option value="late">متأخر</option>
          <option value="defaulted">متعثر</option>
        </select>

        {/* Upload receipt — AI extract + auto-attach */}
        <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple hidden
          onChange={e => handleUpload(e.target.files)} />
        <button onClick={() => fileRef.current?.click()} disabled={processing} style={{
          display: 'inline-flex', alignItems: 'center', gap: 5,
          padding: '8px 14px', borderRadius: 9, border: '1px solid #d8d8d8',
          background: '#fff', color: '#1f1f1f', fontSize: 12, cursor: processing ? 'wait' : 'pointer',
          fontFamily: "'Cairo',sans-serif", opacity: processing ? 0.6 : 1,
        }} title="رفع إيصال تحويل — يُفرَّغ تلقائياً ويُرفق بعمود المستند">
          <Upload style={{ width: 13, height: 13 }} /> رفع إيصال
        </button>

        {/* Remove duplicates */}
        <button onClick={handleRemoveDuplicates} style={{
          display: 'inline-flex', alignItems: 'center', gap: 5,
          padding: '8px 14px', borderRadius: 9, border: '1px solid #d8d8d8',
          background: '#fff', color: '#444', fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif",
        }} title="حذف الإيرادات المكررة (بحسب رقم المرجع أو التاريخ+المبلغ+الاسم)">
          <Copy style={{ width: 13, height: 13 }} /> حذف المكرر
        </button>

        {/* Add */}
        <button onClick={openAdd} style={{
          display: 'inline-flex', alignItems: 'center', gap: 5,
          padding: '8px 16px', borderRadius: 9, border: 'none',
          background: '#ececec', color: '#1f1f1f', fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif",
        }}>
          <Plus style={{ width: 14, height: 14 }} /> إضافة إيراد
        </button>

        {/* Export */}
        <button onClick={exportCSV} style={{
          display: 'inline-flex', alignItems: 'center', gap: 5,
          padding: '8px 14px', borderRadius: 9, border: '1px solid #d8d8d8',
          background: '#fff', color: '#444', fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif",
        }}>
          <Download style={{ width: 13, height: 13 }} /> تصدير Excel
        </button>
      </div>

      {/* ── Table ── */}
      <div style={{ border: '1px solid #e8e8e8', borderRadius: 12, overflow: 'hidden' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, fontFamily: "'Cairo',sans-serif", minWidth: 1000 }}>
            <thead>
              <tr style={{ background: '#fafafa', borderBottom: '1px solid #e8e8e8' }}>
                {['#', 'التاريخ', 'اسم الشخص المحول', 'اسم الجهة', 'مبلغ التحويل', 'الحساب المحول إليه', 'سبب التحويل', 'المستند', 'الحالة', 'إجراءات'].map((h, i) => (
                  <th key={i} style={{ padding: '11px 12px', textAlign: 'right', fontWeight: 700, color: '#444', whiteSpace: 'nowrap', borderBottom: '1px solid #e8e8e8' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={10} style={{ padding: '40px 20px', textAlign: 'center', color: '#9a9a9a', fontSize: 13 }}>
                    {rows.length === 0 ? 'لا توجد إيرادات مسجلة — اضغط "رفع إيصال" أو "إضافة إيراد" للبدء' : 'لا توجد نتائج مطابقة للبحث'}
                  </td>
                </tr>
              ) : filtered.map((r, idx) => (
                <tr key={r.id} style={{ borderBottom: '1px solid #f2f2f2', background: idx % 2 === 0 ? '#fff' : '#fafafa' }}
                  onMouseEnter={e => (e.currentTarget as HTMLTableRowElement).style.background = '#f5f5f5'}
                  onMouseLeave={e => (e.currentTarget as HTMLTableRowElement).style.background = idx % 2 === 0 ? '#fff' : '#fafafa'}
                >
                  <td style={{ padding: '10px 12px', color: '#888', fontFamily: "'Nunito',sans-serif" }}>{idx + 1}</td>
                  <td style={{ padding: '10px 12px', whiteSpace: 'nowrap', fontFamily: "'Nunito',sans-serif" }}>{r.date}</td>
                  <td style={{ padding: '10px 12px', fontWeight: 600, color: '#000' }}>{r.personName || <span style={{ color: '#ccc' }}>—</span>}</td>
                  <td style={{ padding: '10px 12px', color: '#444' }}>{r.entityName || <span style={{ color: '#ccc' }}>—</span>}</td>
                  <td style={{ padding: '10px 12px', fontFamily: "'Nunito',sans-serif", fontWeight: 700, color: '#000', whiteSpace: 'nowrap' }}>
                    {r.amount.toLocaleString('en', { minimumFractionDigits: 2 })}
                  </td>
                  <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontSize: 11, color: '#555', whiteSpace: 'nowrap', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {r.account || <span style={{ color: '#ccc' }}>—</span>}
                  </td>
                  <td style={{ padding: '10px 12px', color: '#444', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.reason || <span style={{ color: '#ccc' }}>—</span>}</td>
                  <td style={{ padding: '6px 12px', textAlign: 'center' }}>
                    <ReceiptThumb revenueId={r.id} fileName={r.documentName} onOpen={(u) => setPreviewUrl(u)} />
                  </td>
                  <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                    <span style={{
                      display: 'inline-flex', alignItems: 'center', gap: 4,
                      padding: '3px 10px', borderRadius: 20, fontSize: 11,
                      background: r.status === 'paid' ? '#f0f0f0' : r.status === 'late' ? '#f5f5f5' : '#f8f8f8',
                      color: r.status === 'paid' ? '#333' : r.status === 'late' ? '#666' : '#999',
                      border: `1px solid ${r.status === 'paid' ? '#d0d0d0' : '#e0e0e0'}`,
                    }}>
                      {r.status === 'paid' && <Check style={{ width: 10, height: 10 }} />}
                      {STATUS_LABELS[r.status]}
                    </span>
                  </td>
                  <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button onClick={() => openEdit(r)} style={{ padding: 6, borderRadius: 7, border: '1px solid #e0e0e0', background: '#fff', cursor: 'pointer', display: 'flex' }}>
                        <Pencil style={{ width: 12, height: 12, color: '#555' }} />
                      </button>
                      <button onClick={() => handleDelete(r.id)} style={{ padding: 6, borderRadius: 7, border: '1px solid #e0e0e0', background: '#fff', cursor: 'pointer', display: 'flex' }}>
                        <Trash2 style={{ width: 12, height: 12, color: '#888' }} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Table footer */}
        {filtered.length > 0 && (
          <div style={{ padding: '10px 16px', borderTop: '1px solid #e8e8e8', background: '#fafafa', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 11, color: '#888' }}>{filtered.length} سجل</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#000', fontFamily: "'Nunito',sans-serif" }}>
              الإجمالي: {filtered.reduce((s, r) => s + r.amount, 0).toLocaleString('en', { minimumFractionDigits: 2 })} ر.س
            </span>
          </div>
        )}
      </div>

      {/* ── Preview Modal ── */}
      {previewUrl && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 220, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}
          onClick={e => { if (e.target === e.currentTarget) setPreviewUrl(null); }}>
          <div style={{ background: '#fff', borderRadius: 14, maxWidth: 720, width: '100%', maxHeight: '92vh', overflow: 'auto', padding: 16, position: 'relative' }}>
            <button onClick={() => setPreviewUrl(null)} style={{ position: 'absolute', top: 10, left: 10, border: 'none', background: 'rgba(0,0,0,0.06)', borderRadius: 8, cursor: 'pointer', padding: 6, display: 'flex' }}>
              <X style={{ width: 18, height: 18, color: '#444' }} />
            </button>
            {previewUrl.startsWith('data:application/pdf')
              ? <iframe src={previewUrl} style={{ width: '100%', height: '78vh', border: 'none', borderRadius: 8 }} title="مستند" />
              : <img src={previewUrl} alt="مستند" style={{ width: '100%', borderRadius: 8, display: 'block' }} />
            }
          </div>
        </div>
      )}

      {/* ── Add / Edit Modal ── */}
      {showForm && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 200, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onClick={e => { if (e.target === e.currentTarget) closeForm(); }}>
          <div style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 540, maxHeight: '92vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.18)' }}>
            {/* Modal header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: '1px solid #ebebeb' }}>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: '#000', fontFamily: "'Cairo',sans-serif" }}>
                {editing ? 'تعديل الإيراد' : 'إضافة إيراد جديد'}
              </h2>
              <button onClick={closeForm} style={{ border: 'none', background: 'none', cursor: 'pointer', display: 'flex', padding: 4 }}>
                <X style={{ width: 18, height: 18, color: '#888' }} />
              </button>
            </div>

            {/* Form body */}
            <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 13 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={lbl}>التاريخ *</label>
                  <input type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} style={inp} />
                </div>
                <div>
                  <label style={lbl}>مبلغ التحويل (ر.س) *</label>
                  <input type="number" value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} placeholder="0.00" style={inp} />
                </div>
              </div>
              <div>
                <label style={lbl}>اسم الشخص المحول *</label>
                <input value={form.personName} onChange={e => setForm(f => ({ ...f, personName: e.target.value }))} placeholder="الاسم الكامل" style={inp} />
              </div>
              <div>
                <label style={lbl}>اسم الجهة</label>
                <input value={form.entityName} onChange={e => setForm(f => ({ ...f, entityName: e.target.value }))} placeholder="فرد / شركة / مؤسسة..." style={inp} />
              </div>
              <div>
                <label style={lbl}>الحساب المحول إليه (IBAN)</label>
                <input value={form.account} onChange={e => setForm(f => ({ ...f, account: e.target.value }))} placeholder="SA..." dir="ltr" style={{ ...inp, textAlign: 'left', letterSpacing: '0.5px' }} />
              </div>
              <div>
                <label style={lbl}>سبب التحويل</label>
                <input value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))} placeholder="سبب أو وصف العملية" style={inp} />
              </div>
              <div>
                <label style={lbl}>الحالة</label>
                <select value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value as Revenue['status'] }))} style={{ ...inp, cursor: 'pointer' }}>
                  <option value="paid">تم السداد</option>
                  <option value="late">متأخر</option>
                  <option value="defaulted">متعثر</option>
                </select>
              </div>
            </div>

            {/* Modal footer */}
            <div style={{ padding: '14px 20px', borderTop: '1px solid #ebebeb', display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={closeForm} style={{ padding: '8px 20px', borderRadius: 9, border: '1px solid #d8d8d8', background: '#fff', fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
                إلغاء
              </button>
              <button onClick={handleSave} disabled={!form.personName || !form.amount}
                style={{ padding: '8px 22px', borderRadius: 9, border: 'none', background: form.personName && form.amount ? '#ececec' : '#f5f5f5', color: form.personName && form.amount ? '#1f1f1f' : '#bdbdbd', fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif", fontWeight: 700 }}>
                {editing ? 'حفظ التعديل' : 'إضافة'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
