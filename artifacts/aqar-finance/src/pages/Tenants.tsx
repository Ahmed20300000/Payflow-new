import { useState, useEffect, useRef } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  getTenants, saveTenant, updateTenant, deleteTenant,
  getProperties, type Tenant, type Property,
} from '@/lib/storage';
import { formatSAR, formatDate, daysUntil } from '@/lib/utils';
import { Plus, X, Printer, Upload, FileText, Pencil, Trash2, Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';

// ── Configure PDF.js worker (served from /public) ────────────────────────────
pdfjsLib.GlobalWorkerOptions.workerSrc = import.meta.env.BASE_URL + 'pdf.worker.min.mjs';

// Render one page of an already-loaded PDF to a JPEG data URL.
async function renderPdfPageImage(
  pdf: pdfjsLib.PDFDocumentProxy,
  pageNum: number,
  scale: number,
): Promise<string> {
  const page   = await pdf.getPage(pageNum);
  const vp     = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width  = vp.width;
  canvas.height = vp.height;
  await page.render({
    canvas,
    canvasContext: canvas.getContext('2d')!,
    viewport: vp,
  } as Parameters<typeof page.render>[0]).promise;
  return canvas.toDataURL('image/jpeg', 0.88);
}

// Pull embedded text out of the first N pages of a PDF using pdfjs's
// text layer. Reconstructs line breaks from item.hasEOL and from
// y-coordinate jumps (older PDF producers leave hasEOL false on every
// item). Returns '' for image-only / scanned PDFs so the caller falls
// back to vision OCR.
async function pdfToContractText(pdf: pdfjsLib.PDFDocumentProxy, maxPages: number): Promise<string> {
  const pageCount = Math.min(pdf.numPages, maxPages);
  const blocks: string[] = [];
  for (let i = 1; i <= pageCount; i++) {
    const page = await pdf.getPage(i);
    const tc   = await page.getTextContent();
    const lines: string[] = [];
    let current = '';
    let prevY: number | null = null;
    for (const it of tc.items) {
      const item = it as { str?: string; hasEOL?: boolean; height?: number; transform?: number[] };
      if (typeof item.str !== 'string') continue;
      const y = item.transform?.[5];
      const h = item.height ?? 12;
      const lineBreakByPosition = prevY != null && typeof y === 'number' && Math.abs(prevY - y) > h * 0.5;
      if (lineBreakByPosition && current) { lines.push(current); current = ''; }
      current += item.str;
      if (item.hasEOL) { lines.push(current); current = ''; prevY = null; }
      else if (typeof y === 'number') { prevY = y; }
    }
    if (current) lines.push(current);
    const pageText = lines.map(l => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n').trim();
    if (pageText) blocks.push(`--- صفحة ${i} ---\n${pageText}`);
  }
  return blocks.join('\n\n').trim();
}

// Single self-contained prompt — same JSON shape whether the AI is given
// raw text (extracted from PDF text layer) or page images (vision OCR).
const CONTRACT_PROMPT = `أنت محلل عقود إيجار سعودية. استخرج البيانات من هذا العقد وأرجع JSON فقط بدون أي نص إضافي:
{
  "name": "الاسم الكامل للمستأجر",
  "nationalId": "رقم الهوية أو الإقامة",
  "nationality": "سعودي أو مقيم",
  "phone": "رقم الجوال",
  "contractType": "سكني أو تجاري أو صناعي أو إداري",
  "contractNumber": "رقم العقد",
  "unitNumber": "رقم الوحدة أو الشقة",
  "floorNumber": "رقم الطابق",
  "monthlyRent": القيمة_الإيجارية_السنوية_رقم,
  "paymentSystem": "شهري أو ربع سنوي أو نصف سنوي أو سنوي",
  "contractStart": "YYYY-MM-DD",
  "contractEnd": "YYYY-MM-DD",
  "notes": "أي ملاحظات مهمة"
}
إذا لم تجد قيمة اكتب سلسلة فارغة أو 0. أرجع JSON فقط.`;

function normalizeContract(parsed: any): Partial<Omit<Tenant, 'id' | 'createdAt'>> {
  return {
    name:           parsed.name           || '',
    nationalId:     parsed.nationalId     || '',
    nationality:    parsed.nationality    || 'سعودي',
    phone:          parsed.phone          || '',
    contractType:   parsed.contractType   || 'سكني',
    contractNumber: parsed.contractNumber || '',
    unitNumber:     parsed.unitNumber     || '',
    floorNumber:    parsed.floorNumber    || '',
    monthlyRent:    Number(parsed.monthlyRent) || 0,
    paymentSystem:  parsed.paymentSystem  || 'شهري',
    contractStart:  parsed.contractStart  || '',
    contractEnd:    parsed.contractEnd    || '',
    notes:          parsed.notes          || '',
  };
}

function parseContractReply(reply: string): Partial<Omit<Tenant, 'id' | 'createdAt'>> {
  const match = (reply || '').match(/\{[\s\S]*\}/);
  if (!match) return {};
  try {
    return normalizeContract(JSON.parse(match[0]));
  } catch {
    return {};
  }
}

async function extractContractFromText(text: string): Promise<Partial<Omit<Tenant, 'id' | 'createdAt'>>> {
  try {
    const slice = (text || '').slice(0, 12000);
    const res = await fetch('/api-dev-server/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: `${CONTRACT_PROMPT}\n\n--- محتوى العقد ---\n${slice}` }],
      }),
    });
    if (!res.ok) return {};
    const data = await res.json();
    return parseContractReply(data.reply || '{}');
  } catch (err) {
    console.error('[Contract AI text]', err);
    return {};
  }
}

async function extractContractFromImages(dataUrls: string[]): Promise<Partial<Omit<Tenant, 'id' | 'createdAt'>>> {
  if (dataUrls.length === 0) return {};
  try {
    const content: Array<
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string } }
    > = [{ type: 'text', text: CONTRACT_PROMPT }];
    if (dataUrls.length > 1) {
      content.push({
        type: 'text',
        text: `\n\nملاحظة: العقد مكوّن من ${dataUrls.length} صفحات مرفقة بالترتيب. اقرأ كل الصفحات قبل بناء JSON، واعتبرها وثيقة واحدة متّصلة.`,
      });
    }
    for (const dataUrl of dataUrls) {
      const mime = dataUrl.split(';')[0].split(':')[1] || 'image/jpeg';
      const b64  = dataUrl.split(',')[1] || '';
      content.push({ type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } });
    }
    const res = await fetch('/api-dev-server/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content }] }),
    });
    if (!res.ok) return {};
    const data = await res.json();
    return parseContractReply(data.reply || '{}');
  } catch (err) {
    console.error('[Contract AI vision]', err);
    return {};
  }
}

// Top-level extractor for any contract file. Picks the best strategy:
//   1. PDF with embedded text layer → extract text from up to 8 pages,
//      send to AI as text. Fast, perfect Arabic, no OCR errors. Works
//      for ~95% of business PDFs (Word/Pages exports, generated contracts).
//   2. PDF without text (scan) → render up to 4 pages as JPEGs at scale 2.5,
//      send all to vision in one call. Cap keeps payload < 20MB.
//   3. Image file → send single image to vision.
function countFilled(extracted: Partial<Omit<Tenant, 'id' | 'createdAt'>>): number {
  return Object.values(extracted).filter(v => v !== '' && v !== 0 && v != null).length;
}

async function extractContractFromFile(file: File): Promise<Partial<Omit<Tenant, 'id' | 'createdAt'>>> {
  // Top-level guard: any unexpected error (PDF parse, canvas render
  // OOM on iOS, network failure, …) returns an empty object so the
  // caller can surface a clean "no fields extracted — please fill
  // manually" warning instead of the generic "couldn't analyze file"
  // error, and the user keeps the import modal open with the preview.
  try {
    // iOS Safari sometimes hands us a PDF with empty MIME, especially
    // from "Files" picker or drag-drop, so fall back to extension.
    const isPdf = file.type === 'application/pdf'
      || file.name.toLowerCase().endsWith('.pdf');
    if (isPdf) {
      const buffer = await file.arrayBuffer();
      const pdf    = await pdfjsLib.getDocument({ data: buffer }).promise;

      // Try text layer first (works for almost all generated PDFs).
      let textErr = false;
      try {
        const text = await pdfToContractText(pdf, 8);
        const hasTextLayer = text.length >= 60 || (text.match(/[\p{Letter}]/gu) || []).length >= 6;
        if (hasTextLayer) {
          const fromText = await extractContractFromText(text);
          if (countFilled(fromText) >= 3) return fromText;
        }
      } catch (e) { textErr = true; console.warn('[Contract] text path failed', e); }

      // Fall back to multi-page vision. Use a smaller scale on iOS or
      // narrow viewports — Safari has a hard ~16M-pixel canvas budget,
      // and a 4-page render at scale 2.5 can blow past that and throw.
      // iPads at desktop widths are still iOS Safari, so detect by UA.
      const ua       = typeof navigator !== 'undefined' ? navigator.userAgent : '';
      const isIos    = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in (globalThis as any));
      const isNarrow = typeof window !== 'undefined' && window.innerWidth < 760;
      const tight    = isIos || isNarrow;
      const scale    = tight ? 1.6 : 2.2;
      const pageCount = Math.min(pdf.numPages, tight ? 3 : 4);
      const dataUrls: string[] = [];
      for (let i = 1; i <= pageCount; i++) {
        try {
          dataUrls.push(await renderPdfPageImage(pdf, i, scale));
        } catch (e) {
          console.warn(`[Contract] page ${i} render failed`, e);
        }
      }
      if (dataUrls.length === 0) return {};
      const fromVision = await extractContractFromImages(dataUrls);
      if (textErr && countFilled(fromVision) === 0) {
        console.warn('[Contract] both text and vision extraction yielded no data');
      }
      return fromVision;
    }
    // Image
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload  = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    return await extractContractFromImages([dataUrl]);
  } catch (err) {
    console.error('[Contract] extractor crashed', err);
    return {};
  }
}

// ── Group tenants by person (nationalId or name) ──────────────────────────────
function groupTenants(list: Tenant[]): Array<{ key: string; contracts: Tenant[] }> {
  const map = new Map<string, Tenant[]>();
  for (const t of list) {
    const key = (t.nationalId?.trim() && t.nationalId.trim() !== '—')
      ? t.nationalId.trim()
      : t.name.trim();
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(t);
  }
  for (const [, arr] of map) {
    arr.sort((a, b) => {
      const rank = (x: Tenant) => x.status === 'active' ? 0 : x.status === 'expired' ? 1 : 2;
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      return new Date(b.contractStart || 0).getTime() - new Date(a.contractStart || 0).getTime();
    });
  }
  return Array.from(map.entries()).map(([key, contracts]) => ({ key, contracts }))
    .sort((a, b) => {
      const aActive = a.contracts.some(c => c.status === 'active') ? 0 : 1;
      const bActive = b.contracts.some(c => c.status === 'active') ? 0 : 1;
      return aActive - bActive;
    });
}

// ── Design tokens ──────────────────────────────────────────────────────────────
const BK = '#000';
const LC = '#6a6a6a';
const LN = '#d8d8d8';

// Soft pastel palette — same family as VAT report cards.
const PASTELS = [
  { bg: '#ede9fe', fg: '#6d28d9' }, // lavender
  { bg: '#fce7f3', fg: '#be185d' }, // pink
  { bg: '#ffedd5', fg: '#c2410c' }, // peach
  { bg: '#fef3c7', fg: '#a16207' }, // yellow
  { bg: '#ddd6fe', fg: '#5b21b6' }, // violet
  { bg: '#cffafe', fg: '#0e7490' }, // sky
];
function tintForName(name: string | undefined): { bg: string; fg: string } {
  if (!name) return PASTELS[0];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
  return PASTELS[Math.abs(h) % PASTELS.length];
}

const BTN_PRIMARY: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 6,
  padding: '8px 16px', borderRadius: 6, background: '#ececec', color: '#1f1f1f',
  fontSize: 13, fontWeight: 600, border: 'none', cursor: 'pointer',
  fontFamily: "'Cairo','Plus Jakarta Sans',sans-serif",
};
const BTN_OUTLINE: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 6,
  padding: '8px 16px', borderRadius: 6, background: '#fff', color: BK,
  fontSize: 13, fontWeight: 600, border: `1.5px solid ${LN}`, cursor: 'pointer',
  fontFamily: "'Cairo','Plus Jakarta Sans',sans-serif",
};
const INPUT_STYLE: React.CSSProperties = {
  width: '100%', padding: '9px 12px', borderRadius: 6,
  border: `1.5px solid ${LN}`, fontSize: 13, color: BK, outline: 'none',
  background: '#fafafa', boxSizing: 'border-box',
  fontFamily: "'Cairo','Plus Jakarta Sans',sans-serif",
};

const CONTRACT_TYPES  = ['سكني', 'تجاري', 'صناعي', 'إداري'];
const PAYMENT_SYSTEMS = ['شهري', 'ربع سنوي', 'نصف سنوي', 'سنوي'];
const NATIONALITIES   = ['سعودي', 'مقيم'];
const DOC_STATUSES    = ['موثق للمستأجر', 'موثق للمالك', 'موثق للطرفين', 'قيد التوثيق', 'غير موثق'];

const EMPTY: Omit<Tenant, 'id' | 'createdAt'> = {
  propertyId: '', name: '', phone: '', nationalId: '',
  nationality: 'سعودي', unitNumber: '', floorNumber: '',
  contractType: 'سكني', contractNumber: '',
  monthlyRent: 0, contractStart: '', contractEnd: '',
  paymentSystem: 'شهري', paymentDates: '',
  electricityMeter: '', documentationStatus: '',
  status: 'active', notes: '',
};

// ── Main component ─────────────────────────────────────────────────────────────
export default function Tenants() {
  const [properties, setProperties] = useState<Property[]>([]);
  const [selectedProp, setSelectedProp] = useState('');
  const [tenants, setTenants]  = useState<Tenant[]>([]);
  const [filter, setFilter]    = useState<'all' | 'active' | 'expired' | 'terminated'>('all');
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId]    = useState<string | null>(null);
  const [form, setForm]        = useState<Omit<Tenant, 'id' | 'createdAt'>>(EMPTY);
  const [showImport, setShowImport] = useState(false);
  const [importSrc, setImportSrc]   = useState<string | null>(null);
  const [aiLoading, setAiLoading]   = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const props = getProperties();
    setProperties(props);
    if (props.length > 0) setSelectedProp(props[0].id);
  }, []);
  useEffect(() => { if (selectedProp) refresh(); }, [selectedProp]);
  function refresh() { setTenants(getTenants(selectedProp)); }

  function openNew(prefill?: Partial<Omit<Tenant, 'id' | 'createdAt'>>) {
    setForm({ ...EMPTY, propertyId: selectedProp, ...prefill });
    setEditId(null);
    setShowForm(true);
  }
  function openEdit(t: Tenant) {
    setForm({
      propertyId: t.propertyId, name: t.name, phone: t.phone,
      nationalId: t.nationalId, nationality: t.nationality || 'سعودي',
      unitNumber: t.unitNumber, floorNumber: t.floorNumber,
      contractType: t.contractType || 'سكني', contractNumber: t.contractNumber || '',
      monthlyRent: t.monthlyRent, contractStart: t.contractStart, contractEnd: t.contractEnd,
      paymentSystem: t.paymentSystem || 'شهري', paymentDates: t.paymentDates || '',
      electricityMeter: t.electricityMeter || '', documentationStatus: t.documentationStatus || '',
      status: t.status, notes: t.notes,
    });
    setEditId(t.id); setShowForm(true);
  }
  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name || !form.contractStart || !form.contractEnd) {
      toast.error('يرجى ملء الحقول المطلوبة'); return;
    }
    if (editId) { updateTenant(editId, form); toast.success('تم تحديث العقد'); }
    else { saveTenant({ ...form, propertyId: selectedProp }); toast.success('تم إضافة العقد'); }
    setShowForm(false); refresh();
  }
  function handleImportSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name || !form.contractStart || !form.contractEnd) {
      toast.error('يرجى ملء الحقول المطلوبة'); return;
    }
    saveTenant({ ...form, propertyId: selectedProp });
    toast.success('تم حفظ العقد');
    setShowImport(false); setImportSrc(null); refresh();
  }
  function handleDelete(id: string) {
    if (!confirm('هل تريد حذف هذا العقد؟')) return;
    deleteTenant(id); refresh(); toast.success('تم الحذف');
  }

  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    // Open modal immediately so the user sees the loading state.
    if (!showImport) setShowImport(true);
    setForm({ ...EMPTY, propertyId: selectedProp });
    // Show preview right away — for images we read it now, for PDFs we
    // can build a blob URL synchronously without waiting for AI parsing.
    if (file.type === 'application/pdf') {
      setImportSrc('pdf:' + URL.createObjectURL(file));
    } else {
      const reader = new FileReader();
      reader.onload = () => setImportSrc(reader.result as string);
      reader.readAsDataURL(file);
    }
    setAiLoading(true);
    toast.info('جاري تحليل العقد بالذكاء الاصطناعي…');
    try {
      const extracted = await extractContractFromFile(file);
      const filledCount = Object.values(extracted).filter(v => v !== '' && v !== 0 && v != null).length;
      setForm(v => ({ ...v, ...extracted, propertyId: selectedProp }));
      if (filledCount === 0) {
        toast.warning('لم يتمكن الذكاء الاصطناعي من استخراج أي بيانات — يرجى ملء الحقول يدوياً');
      } else {
        toast.success(`✓ تم استخراج ${filledCount} حقل — راجع البيانات وعدّل إن لزم`);
      }
    } catch (err) {
      console.error('[Import]', err);
      toast.error('تعذّر تحليل الملف، يرجى المحاولة مجدداً');
    } finally {
      setAiLoading(false);
    }
  }

  // Open the picker straight from the toolbar — no need to first open
  // the modal then click again. The modal opens automatically inside
  // handleImportFile() as soon as the file is chosen.
  function openImportPicker() {
    setImportSrc(null);
    setForm({ ...EMPTY, propertyId: selectedProp });
    importRef.current?.click();
  }

  // ── Derived ────────────────────────────────────────────────────────────────
  const active    = tenants.filter(t => t.status === 'active');
  const nonActive = tenants.filter(t => t.status !== 'active');
  // Per the user's requirement, the headline annual revenue must aggregate
  // both active AND expired/terminated contracts (lifetime recognized
  // revenue), not just the currently-running ones.
  const totalAnnual = tenants.reduce((s, t) => s + (t.monthlyRent || 0), 0);

  // عند اختيار فلتر (نشط/منتهي/شاغر) نعرض فقط العقود المطابقة، لا كامل
  // سجل المستأجر. كان السلوك السابق يُظهر كل عقود المستأجر حتى لو واحد فقط
  // يطابق — وهذا أربك المستخدم لأن "نشط" كانت تظهر عقوداً منتهية.
  const groupsAll = groupTenants(tenants);
  const groups = filter === 'all'
    ? groupsAll
    : groupsAll
        .map(g => ({ ...g, contracts: g.contracts.filter(c => c.status === filter) }))
        .filter(g => g.contracts.length > 0);

  const STATS = [
    { label: 'إجمالي المستأجرين', value: groupsAll.length },
    { label: 'نشط',               value: active.length },
    { label: 'منتهي / شاغر',      value: nonActive.length },
    { label: 'الإيجار السنوي',    value: formatSAR(totalAnnual) },
  ];

  // ── Form fields ──────────────────────────────────────────────────────────────
  const FormFields = ({ onCancel, onSubmit, submitLabel }: {
    onCancel: () => void;
    onSubmit: (e: React.FormEvent) => void;
    submitLabel: string;
  }) => (
    <form onSubmit={onSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Fld label="اسم المستأجر *">
          <input required value={form.name} onChange={e => setForm(v => ({ ...v, name: e.target.value }))} style={INPUT_STYLE} />
        </Fld>
        <Fld label="رقم الهوية">
          <input value={form.nationalId} onChange={e => setForm(v => ({ ...v, nationalId: e.target.value }))} style={INPUT_STYLE} />
        </Fld>
        <Fld label="الجنسية">
          <select value={form.nationality} onChange={e => setForm(v => ({ ...v, nationality: e.target.value }))} style={INPUT_STYLE}>
            {NATIONALITIES.map(n => <option key={n}>{n}</option>)}
          </select>
        </Fld>
        <Fld label="رقم الجوال">
          <input value={form.phone} onChange={e => setForm(v => ({ ...v, phone: e.target.value }))} style={INPUT_STYLE} />
        </Fld>
        <Fld label="نوع العقد">
          <select value={form.contractType} onChange={e => setForm(v => ({ ...v, contractType: e.target.value }))} style={INPUT_STYLE}>
            {CONTRACT_TYPES.map(c => <option key={c}>{c}</option>)}
          </select>
        </Fld>
        <Fld label="رقم العقد">
          <input value={form.contractNumber} onChange={e => setForm(v => ({ ...v, contractNumber: e.target.value }))} style={INPUT_STYLE} />
        </Fld>
        <Fld label="رقم الوحدة">
          <input value={form.unitNumber} onChange={e => setForm(v => ({ ...v, unitNumber: e.target.value }))} style={INPUT_STYLE} />
        </Fld>
        <Fld label="الطابق">
          <input value={form.floorNumber} onChange={e => setForm(v => ({ ...v, floorNumber: e.target.value }))} style={INPUT_STYLE} />
        </Fld>
        <Fld label="الإيجار السنوي (ريال) *">
          <input type="number" required value={form.monthlyRent || ''} onChange={e => setForm(v => ({ ...v, monthlyRent: +e.target.value }))} style={INPUT_STYLE} />
        </Fld>
        <Fld label="نظام الدفع">
          <select value={form.paymentSystem} onChange={e => setForm(v => ({ ...v, paymentSystem: e.target.value }))} style={INPUT_STYLE}>
            {PAYMENT_SYSTEMS.map(p => <option key={p}>{p}</option>)}
          </select>
        </Fld>
        <Fld label="بداية العقد *">
          <input type="date" required value={form.contractStart} onChange={e => setForm(v => ({ ...v, contractStart: e.target.value }))} style={INPUT_STYLE} />
        </Fld>
        <Fld label="نهاية العقد *">
          <input type="date" required value={form.contractEnd} onChange={e => setForm(v => ({ ...v, contractEnd: e.target.value }))} style={INPUT_STYLE} />
        </Fld>
      </div>
      <Fld label="تاريخ الدفعات (مثال: 1 يناير، 1 أبريل …)">
        <input value={form.paymentDates} onChange={e => setForm(v => ({ ...v, paymentDates: e.target.value }))} style={INPUT_STYLE} />
      </Fld>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Fld label="عداد الكهرباء">
          <input value={form.electricityMeter || ''} onChange={e => setForm(v => ({ ...v, electricityMeter: e.target.value }))} placeholder="رقم العداد" style={INPUT_STYLE} />
        </Fld>
        <Fld label="حالة التوثيق">
          <select value={form.documentationStatus || ''} onChange={e => setForm(v => ({ ...v, documentationStatus: e.target.value }))} style={INPUT_STYLE}>
            <option value="">غير محدد</option>
            {DOC_STATUSES.map(d => <option key={d}>{d}</option>)}
          </select>
        </Fld>
      </div>
      <Fld label="الحالة">
        <select value={form.status} onChange={e => setForm(v => ({ ...v, status: e.target.value as Tenant['status'] }))} style={INPUT_STYLE}>
          <option value="active">نشط</option>
          <option value="expired">منتهي</option>
          <option value="terminated">شاغر</option>
        </select>
      </Fld>
      <Fld label="ملاحظات">
        <textarea value={form.notes} onChange={e => setForm(v => ({ ...v, notes: e.target.value }))} rows={2} style={{ ...INPUT_STYLE, resize: 'none' }} />
      </Fld>
      <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
        <button type="submit" className="aq-pri" style={BTN_PRIMARY}>{submitLabel}</button>
        <button type="button" onClick={onCancel} style={BTN_OUTLINE}>إلغاء</button>
      </div>
    </form>
  );

  return (
    <div dir="rtl" style={{ color: BK, fontFamily: "'Cairo','Plus Jakarta Sans',sans-serif" }}>
      <style>{`
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        /* Mobile-friendly import modal: stack the preview pane on top of
           the form so the user sees the upload zone first instead of
           empty form fields squeezed off-screen. */
        @media (max-width: 760px) {
          .aq-import-row    { flex-direction: column !important; overflow-y: auto !important; }
          .aq-import-form   { width: 100% !important; max-width: 100% !important; }
          .aq-import-preview{ width: 100% !important; min-height: 240px !important; max-height: 45vh !important; }
        }
      `}</style>

      {/* ── Header ── */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18, flexWrap: 'wrap', gap: 10 }}>
        <h1 style={{ fontSize: 22, fontWeight: 800, color: BK }}>المستأجرون</h1>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {properties.length > 1 && (
            <select value={selectedProp} onChange={e => setSelectedProp(e.target.value)}
              style={{ padding: '7px 12px', borderRadius: 6, border: `1.5px solid ${LN}`, background: '#fff', fontSize: 13, color: BK, outline: 'none' }}>
              {properties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          {(['all', 'active', 'expired', 'terminated'] as const).map(f => (
            <button key={f} onClick={() => setFilter(f)} style={{
              padding: '5px 14px', borderRadius: 4, fontSize: 12, fontWeight: 600, cursor: 'pointer',
              border: `1.5px solid ${filter === f ? '#bdbdbd' : LN}`,
              background: filter === f ? '#ececec' : '#fff',
              color: filter === f ? '#1f1f1f' : BK,
              fontFamily: "'Cairo',sans-serif",
            }}>
              {{ all: 'الكل', active: 'نشط', expired: 'منتهي', terminated: 'شاغر' }[f]}
            </button>
          ))}
        </div>
      </div>

      {/* ── Summary boxes ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 12, marginBottom: 20 }}>
        {STATS.map((s, i) => (
          <div key={i} style={{ border: `1px solid ${LN}`, borderRadius: 8, padding: '14px 18px', background: '#fff' }}>
            <p style={{ fontSize: 11, color: LC, marginBottom: 4, fontWeight: 600 }}>{s.label}</p>
            <p style={{ fontSize: 22, fontWeight: 800, color: BK }}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* ── Toolbar ── */}
      {/* The AI-upload button is now the primary action. Users almost
          always have a contract document — going straight to the file
          picker is the natural flow. The manual entry button is kept
          as a clearly-labeled secondary action for edge cases. */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <button onClick={openImportPicker} className="aq-pri" style={BTN_PRIMARY} title="ارفع صورة أو PDF للعقد وسيقوم الذكاء الاصطناعي بتفريغ البيانات تلقائياً">
          <Sparkles style={{ width: 14, height: 14, color: '#1f1f1f' }} /> رفع عقد جديد (تفريغ تلقائي)
        </button>
        <button onClick={() => openNew()} style={BTN_OUTLINE}>
          <Plus style={{ width: 14, height: 14 }} /> إضافة يدوياً
        </button>
        <button onClick={() => window.print()} style={BTN_OUTLINE}>
          <Printer style={{ width: 14, height: 14 }} /> طباعة
        </button>
        <input ref={importRef} type="file" accept="image/*,application/pdf" style={{ display: 'none' }} onChange={handleImportFile} />
      </div>

      {/* ── Tenant Cards ── */}
      {groups.length === 0 ? (
        <div style={{ padding: 60, textAlign: 'center', color: LC, border: `1.5px solid ${LN}`, borderRadius: 10, background: '#fff', fontSize: 14 }}>
          لا يوجد مستأجرون
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {groups.map(({ key, contracts }) => {
            const rep       = contracts[0];
            const hasActive = contracts.some(c => c.status === 'active');
            const initials  = rep.name.trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('');
            return (
              <div key={key} style={{
                border: `1.5px solid ${hasActive ? LN : '#e8e8e8'}`,
                borderRadius: 12, background: '#fff', overflow: 'hidden',
              }}>
                {/* ── Tenant header ── */}
                <div style={{
                  padding: '14px 20px', borderBottom: `1px solid ${LN}`,
                  display: 'flex', alignItems: 'center', gap: 14,
                  background: hasActive ? '#fff' : '#fafafa',
                }}>
                  {/* Avatar */}
                  {(() => { const tn = tintForName(rep.name); return (
                    <div style={{
                      width: 44, height: 44, borderRadius: '50%',
                      background: hasActive ? tn.bg : '#f0f0f0',
                      color: hasActive ? tn.fg : '#9a9a9a',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 15, fontWeight: 800, flexShrink: 0, letterSpacing: 1,
                    }}>
                      {initials}
                    </div>
                  ); })()}
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 15, fontWeight: 800, color: BK }}>{rep.name}</div>
                    <div style={{ fontSize: 11.5, color: LC, marginTop: 3, display: 'flex', flexWrap: 'wrap', gap: '4px 16px' }}>
                      {rep.nationalId && <span>رقم الهوية: {rep.nationalId}</span>}
                      {rep.phone && <span>جوال: {rep.phone}</span>}
                      {rep.nationality && <span>{rep.nationality}</span>}
                    </div>
                  </div>
                  {/* عقد جديد لنفس المستأجر */}
                  <button
                    onClick={() => openNew({ name: rep.name, nationalId: rep.nationalId, phone: rep.phone, nationality: rep.nationality })}
                    title="إضافة عقد جديد لهذا المستأجر"
                    style={{
                      display: 'flex', alignItems: 'center', gap: 5,
                      padding: '5px 12px', borderRadius: 6, fontSize: 11.5, fontWeight: 600,
                      border: `1px solid ${LN}`, background: '#fff', color: LC, cursor: 'pointer',
                      fontFamily: "'Cairo',sans-serif", whiteSpace: 'nowrap',
                    }}
                  >
                    <Plus style={{ width: 12, height: 12 }} /> عقد جديد
                  </button>
                </div>

                {/* ── Contracts list ── */}
                <div style={{ padding: '10px 20px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {contracts.map((c, ci) => {
                    const isActive     = c.status === 'active';
                    const isTerminated = c.status === 'terminated';
                    const days         = daysUntil(c.contractEnd);
                    const expireSoon   = isActive && days >= 0 && days <= 60;
                    const barColor     = isActive ? BK : '#c0c0c0';
                    const statusLabel  = { active: 'نشط', expired: 'منتهي', terminated: 'شاغر' }[c.status] || c.status;
                    const statusColor  = isActive ? '#1a6e1a' : '#888';
                    const statusDot    = isActive ? '#2a8a2a' : '#bbb';

                    return (
                      <div key={c.id} style={{
                        display: 'flex', gap: 0, borderRadius: 8,
                        border: `1px solid ${isActive ? '#d0d0d0' : '#ebebeb'}`,
                        background: isActive ? '#fff' : '#fafafa',
                        overflow: 'hidden',
                      }}>
                        {/* Colored side bar */}
                        <div style={{ width: 4, background: barColor, flexShrink: 0 }} />

                        {/* Contract body */}
                        <div style={{ flex: 1, padding: '10px 14px' }}>
                          {/* Top row: label + status + actions */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 7 }}>
                            <span style={{ fontSize: 10.5, fontWeight: 700, color: LC, letterSpacing: 0.5 }}>
                              {ci === 0 && isActive ? 'العقد الحالي' : `عقد ${ci === 0 ? '' : 'سابق'}`}
                              {ci > 0 && ` (${ci})`}
                            </span>
                            {/* Status badge */}
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 700, color: statusColor }}>
                              <span style={{ width: 6, height: 6, borderRadius: '50%', background: statusDot, display: 'inline-block' }} />
                              {statusLabel}
                            </span>
                            {expireSoon && (
                              <span style={{ fontSize: 10, border: `1px solid ${BK}`, borderRadius: 3, padding: '1px 6px', color: BK, fontWeight: 700 }}>
                                ينتهي خلال {days} يوم
                              </span>
                            )}
                            <div style={{ flex: 1 }} />
                            <button onClick={() => openEdit(c)} title="تعديل" style={{ padding: '4px 8px', borderRadius: 5, border: `1px solid ${LN}`, background: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
                              <Pencil style={{ width: 11, height: 11, color: '#9a9a9a' }} />
                            </button>
                            <button onClick={() => handleDelete(c.id)} title="حذف" style={{ padding: '4px 8px', borderRadius: 5, border: `1px solid ${LN}`, background: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
                              <Trash2 style={{ width: 11, height: 11, color: '#9a9a9a' }} />
                            </button>
                          </div>

                          {/* Contract details grid */}
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '4px 20px' }}>
                            {c.unitNumber && (
                              <Detail label="الوحدة" value={c.unitNumber + (c.floorNumber ? ` / طابق ${c.floorNumber}` : '')} bold />
                            )}
                            {c.contractNumber && (
                              <Detail label="رقم العقد" value={c.contractNumber} />
                            )}
                            <Detail label="نوع العقد" value={c.contractType || 'سكني'} />
                            <Detail label="نظام الدفع" value={c.paymentSystem || 'شهري'} />
                            <Detail label="الإيجار السنوي" value={formatSAR(c.monthlyRent)} bold />
                            <Detail
                              label="مدة العقد"
                              value={`${formatDate(c.contractStart)} → ${formatDate(c.contractEnd)}`}
                            />
                          </div>
                          {c.notes && (
                            <div style={{ marginTop: 6, fontSize: 11, color: LC }}>ملاحظة: {c.notes}</div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Add / Edit Modal ── */}
      {showForm && (
        <Modal title={editId ? 'تعديل العقد' : 'إضافة عقد جديد'} onClose={() => setShowForm(false)}>
          <FormFields
            submitLabel={editId ? 'حفظ التعديلات' : 'إضافة العقد'}
            onCancel={() => setShowForm(false)}
            onSubmit={handleSave}
          />
        </Modal>
      )}

      {/* ── Import Contract Modal ── */}
      {showImport && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 12, padding: 24, width: '100%', maxWidth: 960, maxHeight: '94vh', display: 'flex', flexDirection: 'column', border: `1.5px solid ${LN}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h2 style={{ fontSize: 17, fontWeight: 800, color: BK }}>استيراد عقد المستأجر</h2>
              <button onClick={() => { setShowImport(false); setImportSrc(null); }} style={{ padding: 6, borderRadius: 6, border: 'none', background: '#f0f0f0', cursor: 'pointer' }}>
                <X style={{ width: 16, height: 16 }} />
              </button>
            </div>
            <div className="aq-import-row" style={{ display: 'flex', gap: 16, flex: 1, minHeight: 0, overflowY: 'auto' }}>
              {/* Left (or top on mobile): Contract preview */}
              <div className="aq-import-preview" style={{ flex: 1, border: `1.5px solid ${LN}`, borderRadius: 8, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 400 }}>
                {!importSrc ? (
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 32, cursor: 'pointer', background: '#f0f0f0' }}
                    onClick={() => importRef.current?.click()}>
                    <FileText style={{ width: 44, height: 44, color: '#c8c8c8' }} />
                    <p style={{ fontSize: 15, color: BK, fontWeight: 600 }}>انقر لرفع صورة أو PDF للعقد</p>
                    <p style={{ fontSize: 12, color: LC }}>سيقوم الذكاء الاصطناعي بتفريغ البيانات تلقائياً</p>
                    <button style={BTN_OUTLINE} onClick={e => { e.stopPropagation(); importRef.current?.click(); }}>
                      <Upload style={{ width: 14, height: 14 }} /> اختيار ملف
                    </button>
                  </div>
                ) : importSrc.startsWith('pdf:') ? (
                  <iframe src={importSrc.slice(4)} style={{ flex: 1, border: 'none', width: '100%' }} title="contract-pdf" />
                ) : (
                  <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column' }}>
                    <img src={importSrc} alt="contract" style={{ width: '100%', objectFit: 'contain' }} />
                    <button onClick={() => importRef.current?.click()} style={{ ...BTN_OUTLINE, margin: 10, justifyContent: 'center' }}>
                      <Upload style={{ width: 13, height: 13 }} /> تغيير الملف
                    </button>
                  </div>
                )}
              </div>
              {/* Right (or bottom on mobile): Form */}
              <div className="aq-import-form" style={{ width: 340, overflowY: 'auto', flexShrink: 0, position: 'relative' }}>
                {aiLoading && (
                  <div style={{ position: 'absolute', inset: 0, background: 'rgba(255,255,255,0.88)', zIndex: 10, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, borderRadius: 8 }}>
                    <Loader2 style={{ width: 28, height: 28, color: '#6a6a6a', animation: 'spin 1s linear infinite' }} />
                    <p style={{ fontSize: 13, fontWeight: 700, color: BK, fontFamily: "'Cairo',sans-serif" }}>يتم تحليل العقد…</p>
                    <p style={{ fontSize: 11, color: LC, fontFamily: "'Cairo',sans-serif" }}>الذكاء الاصطناعي يستخرج البيانات</p>
                  </div>
                )}
                <p style={{ fontSize: 12, color: BK, marginBottom: 12, fontWeight: 600 }}>
                  {importSrc && !aiLoading ? '✓ تم استخراج البيانات — راجعها وعدّل إن لزم' : 'فرّغ بيانات العقد في الحقول أدناه'}
                </p>
                <form onSubmit={handleImportSave} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <Fld label="اسم المستأجر *">
                    <input required value={form.name} onChange={e => setForm(v => ({ ...v, name: e.target.value }))} style={INPUT_STYLE} />
                  </Fld>
                  <Fld label="رقم الهوية">
                    <input value={form.nationalId} onChange={e => setForm(v => ({ ...v, nationalId: e.target.value }))} style={INPUT_STYLE} />
                  </Fld>
                  <Fld label="الجنسية">
                    <select value={form.nationality} onChange={e => setForm(v => ({ ...v, nationality: e.target.value }))} style={INPUT_STYLE}>
                      {NATIONALITIES.map(n => <option key={n}>{n}</option>)}
                    </select>
                  </Fld>
                  <Fld label="رقم الجوال">
                    <input value={form.phone} onChange={e => setForm(v => ({ ...v, phone: e.target.value }))} style={INPUT_STYLE} />
                  </Fld>
                  <Fld label="نوع العقد">
                    <select value={form.contractType} onChange={e => setForm(v => ({ ...v, contractType: e.target.value }))} style={INPUT_STYLE}>
                      {CONTRACT_TYPES.map(c => <option key={c}>{c}</option>)}
                    </select>
                  </Fld>
                  <Fld label="رقم العقد">
                    <input value={form.contractNumber} onChange={e => setForm(v => ({ ...v, contractNumber: e.target.value }))} style={INPUT_STYLE} />
                  </Fld>
                  <Fld label="رقم الوحدة">
                    <input value={form.unitNumber} onChange={e => setForm(v => ({ ...v, unitNumber: e.target.value }))} style={INPUT_STYLE} />
                  </Fld>
                  <Fld label="الطابق">
                    <input value={form.floorNumber} onChange={e => setForm(v => ({ ...v, floorNumber: e.target.value }))} style={INPUT_STYLE} />
                  </Fld>
                  <Fld label="الإيجار السنوي (ريال) *">
                    <input type="number" required value={form.monthlyRent || ''} onChange={e => setForm(v => ({ ...v, monthlyRent: +e.target.value }))} style={INPUT_STYLE} />
                  </Fld>
                  <Fld label="نظام الدفع">
                    <select value={form.paymentSystem} onChange={e => setForm(v => ({ ...v, paymentSystem: e.target.value }))} style={INPUT_STYLE}>
                      {PAYMENT_SYSTEMS.map(p => <option key={p}>{p}</option>)}
                    </select>
                  </Fld>
                  <Fld label="تاريخ الدفعات">
                    <input value={form.paymentDates} onChange={e => setForm(v => ({ ...v, paymentDates: e.target.value }))} placeholder="مثال: 1 يناير، 1 أبريل …" style={INPUT_STYLE} />
                  </Fld>
                  <Fld label="عداد الكهرباء">
                    <input value={form.electricityMeter || ''} onChange={e => setForm(v => ({ ...v, electricityMeter: e.target.value }))} placeholder="رقم العداد" style={INPUT_STYLE} />
                  </Fld>
                  <Fld label="حالة التوثيق">
                    <select value={form.documentationStatus || ''} onChange={e => setForm(v => ({ ...v, documentationStatus: e.target.value }))} style={INPUT_STYLE}>
                      <option value="">غير محدد</option>
                      {DOC_STATUSES.map(d => <option key={d}>{d}</option>)}
                    </select>
                  </Fld>
                  <Fld label="بداية العقد *">
                    <input type="date" required value={form.contractStart} onChange={e => setForm(v => ({ ...v, contractStart: e.target.value }))} style={INPUT_STYLE} />
                  </Fld>
                  <Fld label="نهاية العقد *">
                    <input type="date" required value={form.contractEnd} onChange={e => setForm(v => ({ ...v, contractEnd: e.target.value }))} style={INPUT_STYLE} />
                  </Fld>
                  <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                    <button type="submit" className="aq-pri" style={BTN_PRIMARY}>حفظ في السجل</button>
                    <button type="button" onClick={() => { setShowImport(false); setImportSrc(null); }} style={BTN_OUTLINE}>إلغاء</button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Helper: detail label+value ─────────────────────────────────────────────────
function Detail({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <span style={{ fontSize: 10, color: '#9a9a9a', fontFamily: "'Cairo',sans-serif" }}>{label}</span>
      <span style={{ fontSize: 12.5, color: '#000', fontWeight: bold ? 700 : 500, fontFamily: "'Cairo',sans-serif" }}>{value}</span>
    </div>
  );
}

function Fld({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label style={{ fontSize: 11, color: '#000', fontWeight: 600, display: 'block', marginBottom: 4 }}>
        {label}
      </label>
      {children}
    </div>
  );
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ background: '#fff', borderRadius: 12, padding: 24, width: '100%', maxWidth: 640, maxHeight: '92vh', overflowY: 'auto', border: `1.5px solid #d8d8d8` }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
          <h2 style={{ fontSize: 17, fontWeight: 800, color: '#000' }}>{title}</h2>
          <button onClick={onClose} style={{ padding: 6, borderRadius: 6, border: 'none', background: '#f0f0f0', cursor: 'pointer' }}>
            <X style={{ width: 16, height: 16 }} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
