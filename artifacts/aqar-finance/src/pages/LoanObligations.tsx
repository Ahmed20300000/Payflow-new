import { useState, useMemo, useRef, useEffect } from 'react';
import { Plus, Trash2, Pencil, Search, Download, X, Phone, Check, AlertTriangle, Minus, Upload, Loader2, FileText } from 'lucide-react';
import { getFileData, putFileData, deleteFileData } from '@/lib/fileDb';
import { toast } from 'sonner';

interface Loan {
  id: string;
  date: string;
  funder: string;
  borrower: string;
  amount: number;
  interestRate: number;
  paymentMethod: 'monthly' | 'quarterly' | 'biannual' | 'annual' | 'lump';
  installmentValue: number;
  installmentCount: number;
  firstInstallment: string;
  lastInstallment: string;
  status: 'defaulted' | 'paid' | 'regular';
  phone: string;
  notes: string;
  receiptName?: string;  // اسم ملف الإيصال المرفق (الـ blob نفسه في IndexedDB بنفس id)
}

const METHOD_LABELS: Record<Loan['paymentMethod'], string> = {
  monthly:   'شهري',
  quarterly: 'ربع سنوي',
  biannual:  'نصف سنوي',
  annual:    'سنوي',
  lump:      'دفعة واحدة',
};

const STATUS_LABELS: Record<Loan['status'], string> = {
  defaulted: 'متعثر',
  paid:      'مسدد',
  regular:   'منتظم',
};

const STORAGE_KEY = 'aqar_loan_obligations';
const SEED_VERSION_KEY = 'aqar_loan_obligations_version';
const SEED_VERSION = 'v1-build-2026';

// بيانات أولية تُعبّأ مرة واحدة فقط على المتصفح الفارغ (لا تمسح ما أدخله المستخدم).
const SEED_DATA: Loan[] = [
  { id: 'seed-loan-1',  date: '2026-03-23', funder: 'شركة عالم الترفيه',                    borrower: 'احمد عبد الحفيظ الجهني',   amount: 40000,  interestRate: 0, paymentMethod: 'lump',    installmentValue: 0, installmentCount: 0, firstInstallment: '',           lastInstallment: '2026-03-23', status: 'defaulted', phone: '', notes: '' },
  { id: 'seed-loan-2',  date: '2026-03-21', funder: 'إمكان',                                 borrower: 'نوره علي القرني',          amount: 38646,  interestRate: 0, paymentMethod: 'monthly', installmentValue: 0, installmentCount: 0, firstInstallment: '',           lastInstallment: '',           status: 'defaulted', phone: '', notes: '' },
  { id: 'seed-loan-3',  date: '2026-03-21', funder: 'خالد عبد الله الأحمدي',                 borrower: 'خالد عبد الله الاحمدي',    amount: 27000,  interestRate: 0, paymentMethod: 'monthly', installmentValue: 0, installmentCount: 0, firstInstallment: '',           lastInstallment: '',           status: 'paid',      phone: '', notes: '' },
  { id: 'seed-loan-4',  date: '2026-03-21', funder: 'إمكان',                                 borrower: 'نوره علي القرني',          amount: 18500,  interestRate: 0, paymentMethod: 'monthly', installmentValue: 0, installmentCount: 0, firstInstallment: '',           lastInstallment: '',           status: 'defaulted', phone: '', notes: '' },
  { id: 'seed-loan-5',  date: '2026-03-21', funder: 'إمكان',                                 borrower: 'خالد عبد الله الاحمدي',    amount: 16000,  interestRate: 0, paymentMethod: 'monthly', installmentValue: 0, installmentCount: 0, firstInstallment: '',           lastInstallment: '',           status: 'defaulted', phone: '', notes: '' },
  { id: 'seed-loan-6',  date: '2026-03-21', funder: 'شركة احمد الجهني',                      borrower: 'أحمد عبد الحفيظ الجهني',   amount: 25000,  interestRate: 0, paymentMethod: 'monthly', installmentValue: 0, installmentCount: 0, firstInstallment: '',           lastInstallment: '',           status: 'defaulted', phone: '', notes: '' },
  { id: 'seed-loan-7',  date: '2026-03-21', funder: 'عبد الله السريحي',                      borrower: 'خالد عبد الله الاحمدي',    amount: 19500,  interestRate: 0, paymentMethod: 'monthly', installmentValue: 0, installmentCount: 0, firstInstallment: '',           lastInstallment: '',           status: 'paid',      phone: '', notes: '' },
  { id: 'seed-loan-8',  date: '2026-03-21', funder: 'عبد الله السريحي',                      borrower: 'خالد عبد الله الاحمدي',    amount: 18000,  interestRate: 0, paymentMethod: 'monthly', installmentValue: 0, installmentCount: 0, firstInstallment: '',           lastInstallment: '',           status: 'paid',      phone: '', notes: '' },
  { id: 'seed-loan-9',  date: '2026-03-21', funder: 'نائلة عبد الحفيظ الجهني',               borrower: 'نائلة عبد الحفيظ الجهني',  amount: 15000,  interestRate: 0, paymentMethod: 'monthly', installmentValue: 0, installmentCount: 0, firstInstallment: '2026-03-21', lastInstallment: '2026-03-21', status: 'defaulted', phone: '', notes: '' },
  { id: 'seed-loan-10', date: '2026-03-18', funder: 'شركة عالم الترفيه',                    borrower: 'احمد عبد الحفيظ الجهني',   amount: 50000,  interestRate: 0, paymentMethod: 'lump',    installmentValue: 0, installmentCount: 0, firstInstallment: '',           lastInstallment: '',           status: 'defaulted', phone: '', notes: '' },
  { id: 'seed-loan-11', date: '2025-01-09', funder: 'مؤسسة احد الجهني ( عبد الرحيم ) سابقاً', borrower: 'احمد عبدالحفيظ الجهني',    amount: 286000, interestRate: 0, paymentMethod: 'lump',    installmentValue: 0, installmentCount: 0, firstInstallment: '',           lastInstallment: '2026-03-23', status: 'defaulted', phone: '', notes: '' },
  { id: 'seed-loan-12', date: '2024-04-30', funder: 'مكتب احمد للخدمات المبتكرة',            borrower: 'احمد عبد الحفيظ الجهني',   amount: 53000,  interestRate: 0, paymentMethod: 'lump',    installmentValue: 0, installmentCount: 0, firstInstallment: '',           lastInstallment: '',           status: 'defaulted', phone: '', notes: '' },
  { id: 'seed-loan-13', date: '2024-03-25', funder: 'مكتب احمد للخدمات المبتكرة',            borrower: 'احمد عبد الحفيظ الجهني',   amount: 35000,  interestRate: 0, paymentMethod: 'lump',    installmentValue: 0, installmentCount: 0, firstInstallment: '',           lastInstallment: '',           status: 'defaulted', phone: '', notes: '' },
];

function loadLoans(): Loan[] {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]') as Loan[];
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
function saveLoans(data: Loan[]) { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); }
function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

function fileToDataUrl(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
}

// ── خلية الإيصال: مصغّرة للمرفق أو زر رفع لو لا يوجد مرفق ──────────────────
function ReceiptCell({ loanId, fileName, onOpen, onAttach }: {
  loanId: string;
  fileName?: string;
  onOpen: (url: string) => void;
  onAttach: (id: string) => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const isPdf = /\.pdf$/i.test(fileName || '') || url?.startsWith('data:application/pdf');

  useEffect(() => {
    let cancelled = false;
    async function fetchBlob() {
      if (!fileName) { setUrl(null); return; }
      try { const d = await getFileData(loanId); if (!cancelled) setUrl(d || null); } catch { /* ignore */ }
    }
    fetchBlob();
    function onUpdated(e: Event) {
      const detail = (e as CustomEvent<{ id?: string }>).detail;
      if (!detail?.id || detail.id === loanId) fetchBlob();
    }
    window.addEventListener('aqar:loan-blob-updated', onUpdated as EventListener);
    return () => { cancelled = true; window.removeEventListener('aqar:loan-blob-updated', onUpdated as EventListener); };
  }, [loanId, fileName]);

  const box: React.CSSProperties = {
    width: 34, height: 34, borderRadius: 7, border: '1px solid #e0e0e0',
    background: '#fafafa', display: 'inline-flex', alignItems: 'center',
    justifyContent: 'center', cursor: 'pointer', padding: 0, overflow: 'hidden',
  };
  if (!fileName) {
    return (
      <button onClick={() => onAttach(loanId)} style={{ ...box, color: '#bbb' }} title="إرفاق إيصال">
        <Upload style={{ width: 13, height: 13 }} />
      </button>
    );
  }
  if (!url) {
    return <span style={{ ...box, cursor: 'default' }}><Loader2 style={{ width: 12, height: 12, color: '#bbb', animation: 'spin 1s linear infinite' }} /></span>;
  }
  if (isPdf) {
    return (
      <button onClick={() => onOpen(url)} style={{ ...box, flexDirection: 'column', gap: 1 }} title="فتح ملف PDF">
        <FileText style={{ width: 14, height: 14, color: '#b91c1c' }} />
        <span style={{ fontSize: 6, fontWeight: 800, color: '#b91c1c', fontFamily: "'Nunito',sans-serif" }}>PDF</span>
      </button>
    );
  }
  return (
    <button onClick={() => onOpen(url)} style={box} title="عرض الإيصال">
      <img src={url} alt="إيصال" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
    </button>
  );
}

const EMPTY: Omit<Loan, 'id'> = {
  date: '', funder: '', borrower: '', amount: 0, interestRate: 0,
  paymentMethod: 'monthly', installmentValue: 0, installmentCount: 0,
  firstInstallment: '', lastInstallment: '', status: 'regular', phone: '', notes: '',
};

export default function LoanObligations() {
  const [rows, setRows]       = useState<Loan[]>(loadLoans);
  const [search, setSearch]   = useState('');
  const [filter, setFilter]   = useState<'all' | Loan['status']>('all');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing]  = useState<Loan | null>(null);
  const [form, setForm]        = useState<Omit<Loan, 'id'>>({ ...EMPTY });
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const attachingIdRef = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const persist = (data: Loan[]) => { setRows(data); saveLoans(data); };

  // ── إرفاق إيصال لصف معيّن: الملف يُحفظ في IndexedDB بنفس id الصف ──
  const triggerAttach = (id: string) => { attachingIdRef.current = id; fileRef.current?.click(); };
  const handleReceiptFile = async (files: FileList | null) => {
    const id = attachingIdRef.current;
    if (!files || !files[0] || !id) return;
    const file = files[0];
    try {
      const dataUrl = await fileToDataUrl(file);
      await putFileData(id, dataUrl);
      setRows(prev => { const next = prev.map(r => r.id === id ? { ...r, receiptName: file.name } : r); saveLoans(next); return next; });
      window.dispatchEvent(new CustomEvent('aqar:loan-blob-updated', { detail: { id } }));
      toast.success('تم إرفاق الإيصال');
    } catch (e) {
      console.error('attach receipt failed', e);
      toast.error('تعذّر إرفاق الإيصال');
    } finally {
      attachingIdRef.current = null;
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const openAdd = () => { setEditing(null); setForm({ ...EMPTY }); setShowForm(true); };
  const openEdit = (r: Loan) => { setEditing(r); setForm({ date: r.date, funder: r.funder, borrower: r.borrower, amount: r.amount, interestRate: r.interestRate, paymentMethod: r.paymentMethod, installmentValue: r.installmentValue, installmentCount: r.installmentCount, firstInstallment: r.firstInstallment, lastInstallment: r.lastInstallment, status: r.status, phone: r.phone, notes: r.notes }); setShowForm(true); };
  const closeForm = () => { setShowForm(false); setEditing(null); };

  const handleSave = () => {
    if (!form.funder || !form.borrower || !form.amount) return;
    if (editing) {
      persist(rows.map(r => r.id === editing.id ? { id: editing.id, ...form } : r));
    } else {
      persist([{ id: uid(), ...form }, ...rows]);
    }
    closeForm();
  };

  const handleDelete = (id: string) => {
    persist(rows.filter(r => r.id !== id));
    deleteFileData(id).catch(() => { /* مرفق يتيم في IDB — تجاهل */ });
  };

  const filtered = useMemo(() => rows.filter(r => {
    const matchStatus = filter === 'all' || r.status === filter;
    const q = search.toLowerCase();
    const matchSearch = !q || r.funder.toLowerCase().includes(q) || r.borrower.toLowerCase().includes(q);
    return matchStatus && matchSearch;
  }), [rows, search, filter]);

  // KPIs
  const totalAmount      = rows.reduce((s, r) => s + r.amount, 0);
  const totalInstallments = rows.reduce((s, r) => s + (r.installmentValue * r.installmentCount), 0);
  const countPaid        = rows.filter(r => r.status === 'paid').length;
  const countRegular     = rows.filter(r => r.status === 'regular').length;
  const countDefaulted   = rows.filter(r => r.status === 'defaulted').length;

  const exportCSV = () => {
    const header = ['#', 'التاريخ', 'الجهة الممولة', 'المقترض', 'مبلغ التمويل', 'الفائدة%', 'طريقة السداد', 'قيمة القسط', 'عدد الأقساط', 'أول قسط', 'آخر قسط', 'الحالة', 'الهاتف'];
    const csvRows = filtered.map((r, i) => [i + 1, r.date, r.funder, r.borrower, r.amount, r.interestRate, METHOD_LABELS[r.paymentMethod], r.installmentValue, r.installmentCount, r.firstInstallment, r.lastInstallment, STATUS_LABELS[r.status], r.phone].join(','));
    const blob = new Blob(['\uFEFF' + [header.join(','), ...csvRows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'التزامات_القروض.csv'; a.click();
  };

  const inp: React.CSSProperties = { width: '100%', padding: '8px 11px', borderRadius: 8, border: '1px solid #d8d8d8', fontSize: 12, color: '#000', fontFamily: "'Cairo',sans-serif", outline: 'none', boxSizing: 'border-box', background: '#fff' };
  const lbl: React.CSSProperties = { fontSize: 11, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif", display: 'block', marginBottom: 4 };

  const statusStyle = (s: Loan['status']): React.CSSProperties => ({
    display: 'inline-flex', alignItems: 'center', gap: 4,
    padding: '3px 10px', borderRadius: 20, fontSize: 11, whiteSpace: 'nowrap',
    background: s === 'paid' ? '#f0f0f0' : s === 'regular' ? '#f5f5f5' : '#f8f8f8',
    color: s === 'paid' ? '#333' : s === 'regular' ? '#555' : '#888',
    border: `1px solid ${s === 'paid' ? '#ccc' : '#e0e0e0'}`,
  });

  const fmt = (n: number) => n.toLocaleString('en', { minimumFractionDigits: 2 });

  return (
    <div dir="rtl" style={{ padding: '24px 20px', fontFamily: "'Cairo',sans-serif" }}>

      {/* ── Header ── */}
      <div style={{ marginBottom: 22, textAlign: 'right' }}>
        <h1 style={{ fontSize: 22, fontWeight: 800, color: '#000', margin: 0 }}>التزامات القروض للبناء</h1>
        <p style={{ fontSize: 12, color: '#6a6a6a', margin: '4px 0 0' }}>إدارة ومتابعة جميع القروض والالتزامات المالية</p>
      </div>

      {/* ── KPI Cards ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 10, marginBottom: 22 }}>
        {[
          { label: 'إجمالي القروض',  value: fmt(totalAmount),       suffix: 'ر.س', icon: '🏦' },
          { label: 'إجمالي الأقساط', value: fmt(totalInstallments), suffix: 'ر.س', icon: '🏦' },
          { label: 'مسدد',            value: countPaid,              suffix: '',     icon: '✓'  },
          { label: 'منتظم',           value: countRegular,           suffix: '',     icon: '●'  },
          { label: 'متعثر',           value: countDefaulted,         suffix: '',     icon: '!'  },
        ].map((c, i) => (
          <div key={i} style={{ background: '#fafafa', border: '1px solid #e8e8e8', borderRadius: 12, padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ fontSize: 11, color: '#6a6a6a' }}>{c.label}</span>
              <span style={{ fontSize: 14, color: '#9a9a9a' }}>{c.icon}</span>
            </div>
            <p style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#000', fontFamily: "'Nunito',sans-serif" }}>{c.value}</p>
            {c.suffix && <p style={{ margin: '2px 0 0', fontSize: 10, color: '#9a9a9a' }}>{c.suffix}</p>}
          </div>
        ))}
      </div>

      {/* ── Toolbar ── */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', minWidth: 200, flex: 1 }}>
          <Search style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', width: 13, height: 13, color: '#9a9a9a' }} />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث..." style={{ ...inp, paddingRight: 30 }} />
        </div>
        <select value={filter} onChange={e => setFilter(e.target.value as typeof filter)} style={{ ...inp, width: 'auto', paddingLeft: 20, cursor: 'pointer' }}>
          <option value="all">جميع الحالات</option>
          <option value="regular">منتظم</option>
          <option value="paid">مسدد</option>
          <option value="defaulted">متعثر</option>
        </select>
        <button onClick={openAdd} className="aq-pri" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '8px 16px', borderRadius: 9, border: 'none', background: '#ececec', color: '#1f1f1f', fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
          <Plus style={{ width: 13, height: 13 }} /> إضافة قرض
        </button>
        <button onClick={exportCSV} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '8px 14px', borderRadius: 9, border: '1px solid #d8d8d8', background: '#fff', color: '#444', fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
          <Download style={{ width: 13, height: 13 }} /> تصدير
        </button>
      </div>

      {/* ── Table ── */}
      <div style={{ border: '1px solid #e8e8e8', borderRadius: 12, overflow: 'hidden' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5, fontFamily: "'Cairo',sans-serif", minWidth: 1200 }}>
            <thead>
              <tr style={{ background: '#fafafa', borderBottom: '1px solid #e8e8e8' }}>
                {['#','التاريخ','الجهة الممولة','المقترض','مبلغ التمويل','الفائدة %','طريقة السداد','قيمة القسط','عدد الأقساط','أول قسط','آخر قسط','الحالة','الإتصال','الإيصال','الإجراءات'].map((h, i) => (
                  <th key={i} style={{ padding: '10px 10px', textAlign: 'right', fontWeight: 700, color: '#444', whiteSpace: 'nowrap', borderBottom: '1px solid #e8e8e8' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={15} style={{ padding: '44px 20px', textAlign: 'center', color: '#9a9a9a', fontSize: 13 }}>
                  {rows.length === 0 ? 'لا توجد قروض مسجلة — اضغط "إضافة قرض" للبدء' : 'لا توجد نتائج'}
                </td></tr>
              ) : filtered.map((r, idx) => (
                <tr key={r.id}
                  style={{ borderBottom: '1px solid #f2f2f2', background: idx % 2 === 0 ? '#fff' : '#fafafa' }}
                  onMouseEnter={e => (e.currentTarget as HTMLTableRowElement).style.background = '#f5f5f5'}
                  onMouseLeave={e => (e.currentTarget as HTMLTableRowElement).style.background = idx % 2 === 0 ? '#fff' : '#fafafa'}
                >
                  <td style={{ padding: '9px 10px', color: '#888', fontFamily: "'Nunito',sans-serif" }}>{idx + 1}</td>
                  <td style={{ padding: '9px 10px', whiteSpace: 'nowrap', fontFamily: "'Nunito',sans-serif" }}>{r.date}</td>
                  <td style={{ padding: '9px 10px', fontWeight: 600, color: '#000', minWidth: 120 }}>{r.funder}</td>
                  <td style={{ padding: '9px 10px', color: '#333', minWidth: 120 }}>{r.borrower}</td>
                  <td style={{ padding: '9px 10px', fontFamily: "'Nunito',sans-serif", fontWeight: 700, color: '#000', whiteSpace: 'nowrap' }}>{fmt(r.amount)}</td>
                  <td style={{ padding: '9px 10px', textAlign: 'center', color: '#555' }}>{r.interestRate}%</td>
                  <td style={{ padding: '9px 10px', whiteSpace: 'nowrap', color: '#444' }}>{METHOD_LABELS[r.paymentMethod]}</td>
                  <td style={{ padding: '9px 10px', fontFamily: "'Nunito',sans-serif", whiteSpace: 'nowrap', color: '#555' }}>{fmt(r.installmentValue)}</td>
                  <td style={{ padding: '9px 10px', textAlign: 'center', color: '#555' }}>{r.installmentCount || 0}</td>
                  <td style={{ padding: '9px 10px', whiteSpace: 'nowrap', fontFamily: "'Nunito',sans-serif", color: '#555' }}>{r.firstInstallment || <Minus style={{ width: 10, height: 10, color: '#ccc' }} />}</td>
                  <td style={{ padding: '9px 10px', whiteSpace: 'nowrap', fontFamily: "'Nunito',sans-serif", color: '#555' }}>{r.lastInstallment || <Minus style={{ width: 10, height: 10, color: '#ccc' }} />}</td>
                  <td style={{ padding: '9px 10px' }}>
                    <span style={statusStyle(r.status)}>
                      {r.status === 'paid' && <Check style={{ width: 10, height: 10 }} />}
                      {r.status === 'defaulted' && <AlertTriangle style={{ width: 10, height: 10 }} />}
                      {STATUS_LABELS[r.status]}
                    </span>
                  </td>
                  <td style={{ padding: '9px 10px', textAlign: 'center' }}>
                    {r.phone ? (
                      <a href={`tel:${r.phone}`} style={{ display: 'inline-flex', padding: 5, borderRadius: 7, border: '1px solid #e0e0e0', background: '#fff', color: '#555', textDecoration: 'none' }}>
                        <Phone style={{ width: 12, height: 12 }} />
                      </a>
                    ) : (
                      <span style={{ color: '#ddd', fontSize: 11, display: 'flex', padding: 5, borderRadius: 7, border: '1px solid #f0f0f0', justifyContent: 'center' }}>
                        <Phone style={{ width: 12, height: 12, color: '#ddd' }} />
                      </span>
                    )}
                  </td>
                  <td style={{ padding: '9px 10px', textAlign: 'center' }}>
                    <ReceiptCell loanId={r.id} fileName={r.receiptName} onOpen={setPreviewUrl} onAttach={triggerAttach} />
                  </td>
                  <td style={{ padding: '9px 10px' }}>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button onClick={() => openEdit(r)} style={{ padding: 5, borderRadius: 6, border: '1px solid #e0e0e0', background: '#fff', cursor: 'pointer', display: 'flex' }}>
                        <Pencil style={{ width: 11, height: 11, color: '#555' }} />
                      </button>
                      <button onClick={() => handleDelete(r.id)} style={{ padding: 5, borderRadius: 6, border: '1px solid #e0e0e0', background: '#fff', cursor: 'pointer', display: 'flex' }}>
                        <Trash2 style={{ width: 11, height: 11, color: '#888' }} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {filtered.length > 0 && (
          <div style={{ padding: '10px 16px', borderTop: '1px solid #e8e8e8', background: '#fafafa', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 11, color: '#888' }}>{filtered.length} سجل</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#000', fontFamily: "'Nunito',sans-serif" }}>
              إجمالي: {fmt(filtered.reduce((s, r) => s + r.amount, 0))} ر.س
            </span>
          </div>
        )}
      </div>

      {/* ── حقل رفع الإيصال المخفي (إرفاق مباشر بدون ذكاء اصطناعي) ── */}
      <input
        ref={fileRef}
        type="file"
        accept="image/*,application/pdf"
        style={{ display: 'none' }}
        onChange={e => handleReceiptFile(e.target.files)}
      />

      {/* ── معاينة الإيصال ── */}
      {previewUrl && (
        <div
          onClick={() => setPreviewUrl(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.72)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}
        >
          <div onClick={e => e.stopPropagation()} style={{ position: 'relative', maxWidth: '92vw', maxHeight: '88vh' }}>
            <button
              onClick={() => setPreviewUrl(null)}
              style={{ position: 'absolute', top: -14, insetInlineEnd: -14, width: 34, height: 34, borderRadius: '50%', border: 'none', background: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 2px 10px rgba(0,0,0,0.3)' }}
            >
              <X style={{ width: 17, height: 17, color: '#333' }} />
            </button>
            {previewUrl.startsWith('data:application/pdf') ? (
              <iframe src={previewUrl} title="إيصال PDF" style={{ width: '88vw', height: '85vh', border: 'none', borderRadius: 10, background: '#fff' }} />
            ) : (
              <img src={previewUrl} alt="إيصال" style={{ maxWidth: '92vw', maxHeight: '88vh', borderRadius: 10, display: 'block', objectFit: 'contain' }} />
            )}
          </div>
        </div>
      )}

      {/* ── Modal ── */}
      {showForm && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 200, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onClick={e => { if (e.target === e.currentTarget) closeForm(); }}>
          <div style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 600, maxHeight: '93vh', overflowY: 'auto', boxShadow: '0 24px 64px rgba(0,0,0,0.18)' }}>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: '1px solid #ebebeb' }}>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: '#000', fontFamily: "'Cairo',sans-serif" }}>
                {editing ? 'تعديل القرض' : 'إضافة قرض جديد'}
              </h2>
              <button onClick={closeForm} style={{ border: 'none', background: 'none', cursor: 'pointer', display: 'flex', padding: 4 }}>
                <X style={{ width: 18, height: 18, color: '#888' }} />
              </button>
            </div>

            <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={lbl}>التاريخ *</label>
                  <input type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} style={inp} />
                </div>
                <div>
                  <label style={lbl}>مبلغ التمويل (ر.س) *</label>
                  <input type="number" value={form.amount || ''} onChange={e => setForm(f => ({ ...f, amount: Number(e.target.value) }))} placeholder="0.00" style={inp} />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={lbl}>الجهة الممولة *</label>
                  <input value={form.funder} onChange={e => setForm(f => ({ ...f, funder: e.target.value }))} placeholder="اسم البنك أو الجهة" style={inp} />
                </div>
                <div>
                  <label style={lbl}>المقترض *</label>
                  <input value={form.borrower} onChange={e => setForm(f => ({ ...f, borrower: e.target.value }))} placeholder="اسم المقترض" style={inp} />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
                <div>
                  <label style={lbl}>الفائدة %</label>
                  <input type="number" value={form.interestRate || ''} onChange={e => setForm(f => ({ ...f, interestRate: Number(e.target.value) }))} placeholder="0" style={inp} />
                </div>
                <div>
                  <label style={lbl}>طريقة السداد</label>
                  <select value={form.paymentMethod} onChange={e => setForm(f => ({ ...f, paymentMethod: e.target.value as Loan['paymentMethod'] }))} style={{ ...inp, cursor: 'pointer' }}>
                    <option value="monthly">شهري</option>
                    <option value="quarterly">ربع سنوي</option>
                    <option value="biannual">نصف سنوي</option>
                    <option value="annual">سنوي</option>
                    <option value="lump">دفعة واحدة</option>
                  </select>
                </div>
                <div>
                  <label style={lbl}>الحالة</label>
                  <select value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value as Loan['status'] }))} style={{ ...inp, cursor: 'pointer' }}>
                    <option value="regular">منتظم</option>
                    <option value="paid">مسدد</option>
                    <option value="defaulted">متعثر</option>
                  </select>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={lbl}>قيمة القسط (ر.س)</label>
                  <input type="number" value={form.installmentValue || ''} onChange={e => setForm(f => ({ ...f, installmentValue: Number(e.target.value) }))} placeholder="0.00" style={inp} />
                </div>
                <div>
                  <label style={lbl}>عدد الأقساط</label>
                  <input type="number" value={form.installmentCount || ''} onChange={e => setForm(f => ({ ...f, installmentCount: Number(e.target.value) }))} placeholder="0" style={inp} />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={lbl}>تاريخ أول قسط</label>
                  <input type="date" value={form.firstInstallment} onChange={e => setForm(f => ({ ...f, firstInstallment: e.target.value }))} style={inp} />
                </div>
                <div>
                  <label style={lbl}>تاريخ آخر قسط</label>
                  <input type="date" value={form.lastInstallment} onChange={e => setForm(f => ({ ...f, lastInstallment: e.target.value }))} style={inp} />
                </div>
              </div>
              <div>
                <label style={lbl}>رقم الهاتف (للإتصال)</label>
                <input type="tel" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="05xxxxxxxx" dir="ltr" style={{ ...inp, textAlign: 'left' }} />
              </div>
              <div>
                <label style={lbl}>ملاحظات</label>
                <textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} style={{ ...inp, resize: 'vertical' }} />
              </div>
            </div>

            <div style={{ padding: '14px 20px', borderTop: '1px solid #ebebeb', display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={closeForm} style={{ padding: '8px 20px', borderRadius: 9, border: '1px solid #d8d8d8', background: '#fff', fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>إلغاء</button>
              <button onClick={handleSave} disabled={!form.funder || !form.borrower || !form.amount}
                style={{ padding: '8px 22px', borderRadius: 9, border: 'none', background: form.funder && form.borrower && form.amount ? '#ececec' : '#f5f5f5', color: form.funder && form.borrower && form.amount ? '#1f1f1f' : '#bdbdbd', fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif", fontWeight: 700 }}>
                {editing ? 'حفظ التعديل' : 'إضافة'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
