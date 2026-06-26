// ── Guardianship Payments page (مدفوعات الولي على القاصر) ────────────────
// A tracking page for a Saudi guardian who is making payments on behalf of
// a minor ward. Visually distinct from the rest of SmartDocs — softer
// shadows, lavender highlight on the active stat card, monospace tabular
// numbers in the table — to mirror the user-supplied design.

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, Home, Heart, Zap, Building2, DollarSign,
  Search, Plus, Upload, Trash2, FileSpreadsheet, Printer,
  Pencil, X, Mail, Phone, Paperclip, Eye, Download, FileText, Image as ImageIcon,
  Sparkles, Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  type GuardianshipCase, type GuardianshipPayment, type PaymentCategoryId,
  PAYMENT_CATEGORIES, getCase, saveCase, getPayments, savePayments,
  addPayment, updatePayment, deletePayment, dedupePayments,
  categoryTotals, grandTotal,
} from '../lib/guardianship';
import { findByName } from '../lib/beneficiaries';
import { maskAccount } from '../lib/financialDisplay';
import {
  type GuardianshipAttachment,
  getAttachments, addAttachment, deleteAttachment, updateAttachment, formatSize,
} from '../lib/guardianshipAttachments';
import { getFileData } from '../lib/fileDb';
import { processOne, extractedToPayment } from '../lib/docExtract';

// ── Tokens (page-local — softer than the rest of SmartDocs) ──────────────
const TC = '#0f172a';        // primary text
const LC = '#64748b';        // muted text
const LN = '#e2e8f0';        // hairline border
// Soft pastel palette adopted from the user's reference image. The bright
// blue/indigo previously used has been replaced with a muted slate-purple
// (the "LOW" tone in the reference) to keep things calm and neutral.
const ACCENT = '#6c70b3';    // muted slate-purple (was bright indigo #6366f1)
const ACCENT_BG = '#e2e4f5'; // soft lavender wash (was #eef2ff)
const ACCENT_BORDER = '#cbd0e8'; // pastel border to match
const PILL_OK_BG = '#dcfce7';
const PILL_OK_FG = '#15803d';
const LINK = '#6c70b3';      // no more bright blue links — same muted accent

// Card style — soft shadow, white background, gentle border.
const CARD: React.CSSProperties = {
  background: '#fff',
  border: `1px solid ${LN}`,
  borderRadius: 14,
  boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
};

interface Props {
  onBack: () => void;
}

export default function GuardianshipPayments({ onBack }: Props) {
  const [caseInfo, setCaseInfo] = useState<GuardianshipCase>(getCase());
  const [payments, setPayments] = useState<GuardianshipPayment[]>(getPayments());
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | PaymentCategoryId>('all');
  const [hideBelow, setHideBelow] = useState<number>(0);
  const [editingCase, setEditingCase] = useState(false);
  const [editingPayment, setEditingPayment] = useState<GuardianshipPayment | null>(null);
  const [creating, setCreating] = useState(false);

  // ── Standalone attachments (case-local, NOT shared with SmartDocs) ──────
  // The user explicitly asked for this page to be its own self-contained
  // workspace, so attachments live in their own localStorage namespace
  // and IndexedDB IDs (see lib/guardianshipAttachments.ts).
  const [attachments, setAttachments] = useState<GuardianshipAttachment[]>(getAttachments());
  const [showAttachments, setShowAttachments] = useState(false);
  const [previewing, setPreviewing] = useState<GuardianshipAttachment | null>(null);
  const [uploading, setUploading] = useState(false);
  // While true, the upload pipeline is running AI extraction on freshly
  // saved attachments. We surface this in the toolbar button label so the
  // user can see "جاري الاستخراج..." instead of a silent pause.
  const [extracting, setExtracting] = useState(false);
  const [extractProgress, setExtractProgress] = useState({ done: 0, total: 0 });
  const [linkAttachmentTo, setLinkAttachmentTo] = useState<string | null>(null); // paymentId being attached to
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachmentsCount = attachments.length;

  function refreshAttachments() {
    setAttachments(getAttachments());
  }

  // ── Contact lookup ───────────────────────────────────────────────────────
  // Resolves a name to the user's curated Beneficiaries record (entity
  // = organization, email, phone). Used to render the small contact
  // icons next to sender/recipient names in the table, without taking
  // the user away from this page.
  type Contact = { entity?: string; email?: string; phone?: string };
  const contactLookup = useMemo(() => ({
    get(name: string): Contact {
      if (!name) return {};
      const ben = findByName(name);
      if (!ben) return {};
      return {
        entity: ben.organization || undefined,
        email: ben.email || undefined,
        phone: ben.phone || undefined,
      };
    },
  }), []);

  // ── Aggregations ────────────────────────────────────────────────────────
  const totals = useMemo(() => categoryTotals(payments), [payments]);
  const total = useMemo(() => grandTotal(payments), [payments]);

  // ── Filter ──────────────────────────────────────────────────────────────
  const filtered = useMemo(() => {
    let list = payments;
    if (categoryFilter !== 'all') list = list.filter((p) => p.category === categoryFilter);
    if (hideBelow > 0) list = list.filter((p) => p.amount >= hideBelow);
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((p) =>
        [p.operationType, p.description, p.senderName, p.recipientName, p.senderAccount, p.recipientAccount]
          .some((v) => (v || '').toLowerCase().includes(q)),
      );
    }
    // Most recent first.
    return [...list].sort((a, b) => (a.date < b.date ? 1 : -1));
  }, [payments, categoryFilter, hideBelow, search]);

  const filteredTotal = useMemo(() => grandTotal(filtered), [filtered]);

  // ── Actions ─────────────────────────────────────────────────────────────
  function refresh() { setPayments(getPayments()); }

  function handleSaveCase(c: GuardianshipCase) {
    saveCase(c);
    setCaseInfo(c);
    setEditingCase(false);
    toast.success('تم حفظ بيانات الولاية');
  }

  function handleAdd(p: Omit<GuardianshipPayment, 'id' | 'createdAt'>) {
    addPayment(p);
    refresh();
    setCreating(false);
    toast.success('تم إضافة العملية');
  }

  function handleUpdate(id: string, patch: Partial<GuardianshipPayment>) {
    updatePayment(id, patch);
    refresh();
    setEditingPayment(null);
    toast.success('تم تحديث العملية');
  }

  function handleDelete(id: string) {
    if (!window.confirm('حذف هذه العملية؟')) return;
    deletePayment(id);
    refresh();
    toast.success('تم الحذف');
  }

  function handleDedupe() {
    const removed = dedupePayments();
    refresh();
    toast.success(removed > 0 ? `تم حذف ${removed} عملية مكررة` : 'لا توجد عمليات مكررة');
  }

  function handleExportExcel() {
    // Build a CSV (Excel opens it natively, with BOM for Arabic UTF-8).
    const headers = ['التاريخ', 'نوع العملية', 'اسم المحول', 'الصفة', 'حساب المحول منه',
      'المبلغ', 'وصف العملية', 'المحول إليه', 'حساب المحول إليه', 'الحالة'];
    const rows = filtered.map((p) => [
      p.date, p.operationType, p.senderName, p.senderRelation, p.senderAccount,
      p.amount.toFixed(2), p.description, p.recipientName, p.recipientAccount,
      p.status === 'completed' ? 'مكتمل' : 'قيد التنفيذ',
    ]);
    const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csv = '\uFEFF' + [headers, ...rows].map((r) => r.map(escape).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `مدفوعات-${caseInfo.guardianName}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // ── Attachment handlers ──────────────────────────────────────────────────
  // Triggered by either the toolbar "رفع إيصال" button (no payment link)
  // or by the row-level 📎 button (links the upload to that payment).
  function pickFiles(paymentId?: string) {
    setLinkAttachmentTo(paymentId ?? null);
    fileInputRef.current?.click();
  }

  // The flagship "just attach an invoice and the row fills itself" flow.
  //
  // For each selected file we:
  //   1. Save it as a guardianship attachment (so the receipt is preserved
  //      even if AI extraction fails — the user never loses their upload).
  //   2. Run AI vision/text extraction on the file (processOne) to pull out
  //      date / operationType / amount / sender / recipient / description.
  //   3. If the upload was triggered from a row (linkTo != null): merge the
  //      detected fields into that existing payment, only filling fields
  //      that are currently blank/zero so we never overwrite real data.
  //   4. Otherwise: auto-create a new payment row from the extracted data,
  //      defaulting senderName/Relation from the case's guardian, and link
  //      the saved attachment to that new payment.
  //
  // The user can always edit the row afterwards — extraction is best-effort,
  // not authoritative.
  async function handleFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    e.target.value = ''; // allow re-selecting same file
    if (files.length === 0) return;
    const linkTo = linkAttachmentTo;
    setLinkAttachmentTo(null);

    // Step 1 — save attachments first (fast, local IndexedDB write) so the
    // user keeps the file even if AI fails. We track the saved attachment
    // alongside its original File so we can re-feed it into the extractor.
    setUploading(true);
    const saved: { att: GuardianshipAttachment; file: File }[] = [];
    let savedFail = 0;
    for (const f of files) {
      try {
        const att = await addAttachment(f, linkTo ? { paymentId: linkTo } : {});
        saved.push({ att, file: f });
      } catch (err) {
        console.error('[guardianship] upload failed', f.name, err);
        savedFail++;
      }
    }
    setUploading(false);
    refreshAttachments();
    if (saved.length === 0) {
      toast.error('فشل الرفع — تأكد من حجم الملفات');
      return;
    }
    if (savedFail > 0) toast.warning(`تم رفع ${saved.length}، وفشل ${savedFail}`);

    // Step 2 — AI extraction. Sequential to keep the UI responsive and
    // because the AI endpoint is rate-limited; users typically upload
    // a handful of receipts at a time, not hundreds.
    setExtracting(true);
    setExtractProgress({ done: 0, total: saved.length });
    let createdRows = 0;
    let filledFields = 0;
    let extractFail = 0;

    for (let i = 0; i < saved.length; i++) {
      const { att, file } = saved[i];
      try {
        const data = await processOne(file);
        const patch = extractedToPayment(data);

        // Treat "nothing useful detected" as an extraction miss so we don't
        // create empty rows. We require at least one of: amount, date,
        // operationType, or a sender/recipient name to consider it a hit.
        const hasSignal = (patch.amount && patch.amount > 0)
          || patch.date || patch.operationType
          || patch.senderName || patch.recipientName;
        if (!hasSignal) {
          extractFail++;
          continue;
        }

        if (linkTo) {
          // Merge into the existing row — only fill fields that are blank.
          const current = getPayments().find((p) => p.id === linkTo);
          if (!current) { extractFail++; continue; }
          const mergePatch: Partial<GuardianshipPayment> = {};
          let touched = 0;
          if (patch.date && !current.date) { mergePatch.date = patch.date; touched++; }
          if (patch.operationType && !current.operationType) { mergePatch.operationType = patch.operationType; touched++; }
          if (patch.amount && !current.amount) { mergePatch.amount = patch.amount; touched++; }
          if (patch.description && !current.description) { mergePatch.description = patch.description; touched++; }
          if (patch.senderName && !current.senderName) { mergePatch.senderName = patch.senderName; touched++; }
          if (patch.recipientName && !current.recipientName) { mergePatch.recipientName = patch.recipientName; touched++; }
          if (patch.category && current.category === 'other') { mergePatch.category = patch.category; touched++; }
          if (touched > 0) {
            updatePayment(linkTo, mergePatch);
            filledFields += touched;
          }
        } else {
          // Auto-create a new payment row, defaulting the sender side from
          // the case's guardian when the AI didn't detect a sender (most
          // receipts are from the guardian's own account).
          const newPayment = addPayment({
            date: patch.date || new Date().toISOString().slice(0, 10),
            operationType: patch.operationType || '',
            description: patch.description || '',
            category: patch.category || 'other',
            amount: patch.amount || 0,
            senderName: patch.senderName || caseInfo.guardianName,
            senderRelation: caseInfo.guardianRelation,
            senderAccount: '',
            recipientName: patch.recipientName || '',
            recipientAccount: '',
            status: 'completed',
          });
          // Link the saved attachment to the freshly created payment so the
          // 📎 cell on the new row immediately shows the receipt.
          updateAttachment(att.id, { paymentId: newPayment.id });
          createdRows++;
        }
      } catch (err) {
        console.error('[guardianship] AI extraction failed', file.name, err);
        extractFail++;
      }
      setExtractProgress({ done: i + 1, total: saved.length });
    }

    setExtracting(false);
    setExtractProgress({ done: 0, total: 0 });
    refresh();
    refreshAttachments();

    // Final toasts — be specific so the user knows what happened.
    if (linkTo) {
      if (filledFields > 0) {
        toast.success(`تم تعبئة ${filledFields} حقل من الإيصال تلقائياً`);
      } else if (extractFail === saved.length) {
        toast.warning('لم يتمكن الذكاء الاصطناعي من قراءة الإيصال — يمكنك التعديل يدوياً');
      } else {
        toast.info('الحقول مكتملة بالفعل — لم تتم إضافة بيانات جديدة');
      }
    } else {
      if (createdRows > 0 && extractFail === 0) {
        toast.success(`تم استخراج وإضافة ${createdRows} عملية تلقائياً من الإيصالات`);
      } else if (createdRows > 0) {
        toast.warning(`تم إضافة ${createdRows} عملية، وفشل قراءة ${extractFail}`);
      } else {
        toast.warning('لم يتمكن الذكاء الاصطناعي من قراءة أي إيصال — تم حفظ الملفات في المرفقات للمراجعة اليدوية');
        setShowAttachments(true);
      }
    }
  }

  async function handleDeleteAttachment(id: string) {
    if (!window.confirm('حذف هذا المرفق نهائياً؟')) return;
    await deleteAttachment(id);
    refreshAttachments();
    if (previewing?.id === id) setPreviewing(null);
    toast.success('تم الحذف');
  }

  async function handlePreviewAttachment(att: GuardianshipAttachment) {
    setPreviewing(att);
  }

  // Re-link an attachment to a different payment (or unlink with empty string).
  function handleRelinkAttachment(id: string, paymentId: string) {
    updateAttachment(id, { paymentId: paymentId || undefined });
    refreshAttachments();
  }

  function handlePrint() {
    const html = buildPrintableHtml(caseInfo, filtered, filteredTotal);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const w = window.open(url, '_blank', 'width=1100,height=900');
    if (!w) { URL.revokeObjectURL(url); toast.error('السماح بالنوافذ المنبثقة مطلوب'); return; }
    try { w.opener = null; } catch (e) { void e; }
    w.onload = () => {
      try { w.focus(); w.print(); } catch (e) { void e; }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };
  }

  // ── Render ──────────────────────────────────────────────────────────────
  return (
    <div style={{
      direction: 'rtl', fontFamily: "'Cairo',sans-serif",
      padding: 'clamp(20px, 3vw, 40px)', width: '100%', boxSizing: 'border-box',
      background: '#f8fafc', minHeight: '100vh',
    }}>
      {/* Hidden file input — shared by toolbar button and per-row 📎 buttons */}
      <input ref={fileInputRef} type="file" multiple
        accept="application/pdf,image/*"
        onChange={handleFilesSelected}
        style={{ display: 'none' }} />

      {/* Back button — returns to wherever the user came from. */}
      <button onClick={onBack} title="رجوع"
        style={{ marginBottom: 18, padding: '8px 14px', borderRadius: 9, border: `1px solid ${LN}`,
                 background: '#fff', cursor: 'pointer', display: 'inline-flex', alignItems: 'center',
                 gap: 6, fontSize: 12, color: TC, fontFamily: "'Cairo',sans-serif" }}>
        <ArrowRight style={{ width: 14, height: 14 }} />
        رجوع
      </button>

      {/* Centered header */}
      <div style={{ textAlign: 'center', marginBottom: 26, position: 'relative' }}>
        <h1 style={{ fontSize: 26, fontWeight: 800, margin: 0, color: TC, letterSpacing: '-0.01em' }}>
          مدفوعات الوصي {caseInfo.guardianName}
        </h1>
        <p style={{ fontSize: 12, color: LC, margin: '8px 0 0' }}>
          للقاصر {caseInfo.wardName}
          <span style={{ margin: '0 8px', color: LN }}>—</span>
          صك ولاية رقم: {caseInfo.deedNumber}
          <span style={{ margin: '0 8px', color: LN }}>—</span>
          تاريخ: {caseInfo.deedDateHijri}
        </p>
        <button onClick={() => setEditingCase(true)} title="تعديل بيانات الولاية"
          style={{ position: 'absolute', top: 0, left: 0, padding: 6, borderRadius: 8, border: `1px solid ${LN}`,
                   background: '#fff', cursor: 'pointer', display: 'flex' }}>
          <Pencil style={{ width: 13, height: 13, color: LC }} />
        </button>
      </div>

      {/* Stat cards row — 7 cards in a responsive grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 18 }}>
        {/* Attachments card — opens an in-page modal with this case's
            receipts. Self-contained: never navigates to SmartDocs. */}
        <button onClick={() => setShowAttachments(true)}
          title="عرض مرفقات الولاية"
          style={{
            ...CARD, padding: 14, background: ACCENT_BG, borderColor: ACCENT,
            borderStyle: 'dashed', cursor: 'pointer', textAlign: 'right',
            fontFamily: "'Cairo',sans-serif", display: 'flex', flexDirection: 'column',
            alignItems: 'flex-start', justifyContent: 'space-between', minHeight: 110,
          }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'flex-start' }}>
            <div style={{ background: '#fff', padding: 8, borderRadius: 10, border: `1px dashed ${ACCENT}`, display: 'flex' }}>
              <Paperclip style={{ width: 16, height: 16, color: ACCENT }} />
            </div>
            <p style={{ fontSize: 11, color: ACCENT, margin: 0, fontWeight: 700 }}>
              مرفقات الولاية
            </p>
          </div>
          <div style={{ textAlign: 'center', width: '100%' }}>
            <p style={{ fontSize: 26, fontWeight: 800, color: TC, margin: 0, fontVariantNumeric: 'tabular-nums' }}>
              {attachmentsCount}
            </p>
            <p style={{ fontSize: 10, color: ACCENT, margin: '2px 0 0', fontWeight: 600 }}>
              {attachmentsCount === 0 ? 'لا توجد مرفقات' : 'اضغط للعرض'}
            </p>
          </div>
        </button>

        {/* Category cards */}
        <StatCard icon={<Home style={{ width: 16, height: 16, color: LC }} />}     label="مصاريف المنزل"     amount={totals.home} />
        <StatCard icon={<Heart style={{ width: 16, height: 16, color: LC }} />}    label="مدفوعات العلاج"     amount={totals.medical} />
        <StatCard icon={<Zap style={{ width: 16, height: 16, color: LC }} />}      label="مدفوعات الفواتير"  amount={totals.bills} />
        <StatCard icon={<Building2 style={{ width: 16, height: 16, color: LC }} />} label="مصاريف السكن"     amount={totals.housing} />
        <StatCard icon={<DollarSign style={{ width: 16, height: 16, color: LC }} />} label="إجمالي المبالغ المدفوعة" amount={total} bold />
      </div>

      {/* Toolbar */}
      <div style={{ ...CARD, padding: 12, marginBottom: 14, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <div style={{ flex: 1, minWidth: 200, position: 'relative' }}>
          <Search style={{ width: 13, height: 13, color: LC, position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)' }} />
          <input value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالاسم أو الحساب أو الوصف..."
            style={{ width: '100%', padding: '8px 30px 8px 10px', borderRadius: 8, border: `1px solid ${LN}`,
                     fontSize: 12, fontFamily: "'Cairo',sans-serif", background: '#fff' }} />
        </div>

        <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value as 'all' | PaymentCategoryId)}
          style={{ padding: '8px 12px', borderRadius: 8, border: `1px solid ${LN}`, fontSize: 12,
                   fontFamily: "'Cairo',sans-serif", background: '#fff', minWidth: 110 }}>
          <option value="all">الكل</option>
          {PAYMENT_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>{c.label}</option>
          ))}
        </select>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderRadius: 8, border: `1px solid ${LN}`, background: '#fff' }}>
          <span style={{ fontSize: 11, color: LC }}>إخفاء أقل من</span>
          <input type="number" min={0} value={hideBelow}
            onChange={(e) => setHideBelow(Math.max(0, Number(e.target.value) || 0))}
            style={{ width: 60, padding: '2px 6px', borderRadius: 5, border: `1px solid ${LN}`,
                     fontSize: 12, fontFamily: "'Cairo',sans-serif", textAlign: 'center' }} />
        </div>

        <button onClick={() => setCreating(true)} style={{ ...btnPrimary }}>
          <Plus style={{ width: 12, height: 12 }} /> إضافة
        </button>
        <button onClick={() => pickFiles()} disabled={uploading || extracting}
          title="ارفع صورة الإيصال أو الفاتورة وسيقوم الذكاء الاصطناعي بقراءتها وإضافة العملية تلقائياً (التاريخ، النوع، المبلغ، المرسل، المستلم)"
          style={{ ...btnGhost, opacity: (uploading || extracting) ? 0.7 : 1, cursor: (uploading || extracting) ? 'wait' : 'pointer' }}>
          {extracting
            ? <Loader2 style={{ width: 12, height: 12, animation: 'spin 1s linear infinite' }} />
            : <Sparkles style={{ width: 12, height: 12 }} />}
          {uploading
            ? 'جاري الرفع...'
            : extracting
              ? `جاري قراءة الإيصال... (${extractProgress.done}/${extractProgress.total})`
              : 'رفع إيصال (تعبئة تلقائية)'}
        </button>
        <button onClick={handleDedupe} style={{ ...btnGhost }}>
          <Trash2 style={{ width: 12, height: 12 }} /> منع التكرار
        </button>
        <button onClick={handleExportExcel} style={{ ...btnGhost }}>
          <FileSpreadsheet style={{ width: 12, height: 12 }} /> تصدير Excel
        </button>
        <button onClick={handlePrint} style={{ ...btnGhost }}>
          <Printer style={{ width: 12, height: 12 }} /> طباعة
        </button>
      </div>

      {/* Table */}
      <div style={{ ...CARD, overflow: 'hidden' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, fontFamily: "'Cairo',sans-serif" }}>
            <thead>
              <tr style={{ background: '#f8fafc', borderBottom: `1px solid ${LN}` }}>
                <Th>#</Th>
                <Th>التاريخ</Th>
                <Th>نوع العملية</Th>
                <Th>اسم المحول</Th>
                <Th>الصفة</Th>
                <Th>حساب المحول منه</Th>
                <Th align="left">المبلغ</Th>
                <Th>وصف العملية</Th>
                <Th>المحول إليه</Th>
                <Th>حساب المحول إليه</Th>
                <Th align="center">المستند</Th>
                <Th align="center">الحالة</Th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p, i) => {
                const senderContact = contactLookup.get(p.senderName);
                const recipientContact = contactLookup.get(p.recipientName);
                return (
                <tr key={p.id}
                    style={{ borderBottom: `1px solid ${LN}`, background: i % 2 === 0 ? '#fff' : '#fafbfc' }}
                    onDoubleClick={() => setEditingPayment(p)}>
                  <Td>{i + 1}</Td>
                  <Td><span style={{ fontVariantNumeric: 'tabular-nums', direction: 'ltr', display: 'inline-block' }}>{p.date}</span></Td>
                  <Td>{p.operationType}</Td>
                  <Td>
                    <span style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap' }}>
                      <span>{p.senderName}</span>
                      <ContactIcons {...senderContact} />
                    </span>
                  </Td>
                  <Td><span style={{ color: LC }}>{p.senderRelation}</span></Td>
                  <Td><span title={p.senderAccount || undefined} style={{ direction: 'ltr', display: 'inline-block', fontFamily: 'system-ui, monospace', fontSize: 11 }}>{maskAccount(p.senderAccount)}</span></Td>
                  <Td align="left">
                    <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700, direction: 'ltr', display: 'inline-block' }}>
                      {fmtAmount(p.amount)}
                    </span>
                  </Td>
                  <Td>{p.description}</Td>
                  <Td>
                    <span style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap' }}>
                      <span>{p.recipientName}</span>
                      <ContactIcons {...recipientContact} />
                    </span>
                  </Td>
                  <Td><span title={p.recipientAccount || undefined} style={{ direction: 'ltr', display: 'inline-block', fontFamily: 'system-ui, monospace', fontSize: 11 }}>{maskAccount(p.recipientAccount)}</span></Td>
                  <Td align="center">
                    <PaymentAttachmentCell
                      payment={p}
                      attachments={attachments.filter((a) => a.paymentId === p.id)}
                      onAttach={() => pickFiles(p.id)}
                      onPreview={handlePreviewAttachment}
                      uploading={uploading} />
                  </Td>
                  <Td align="center">
                    <span style={{ display: 'inline-block', padding: '2px 10px', borderRadius: 999,
                                   background: PILL_OK_BG, color: PILL_OK_FG, fontSize: 11, fontWeight: 700 }}>
                      {p.status === 'completed' ? 'مكتمل' : 'قيد التنفيذ'}
                    </span>
                  </Td>
                </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={12} style={{ padding: 50, textAlign: 'center', color: LC }}>
                  {payments.length === 0
                    ? 'لا توجد عمليات بعد — أضف أول عملية من زر "إضافة"'
                    : 'لا توجد نتائج للبحث الحالي'}
                </td></tr>
              )}
            </tbody>
            {filtered.length > 0 && (
              <tfoot>
                <tr style={{ background: '#f8fafc', borderTop: `2px solid ${LN}` }}>
                  <td colSpan={6} style={{ padding: '12px 16px', fontWeight: 700, color: TC }}>
                    الإجمالي ({filtered.length} عملية)
                  </td>
                  <td style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 800, color: TC,
                               fontVariantNumeric: 'tabular-nums' }}>
                    <span style={{ direction: 'ltr', display: 'inline-block' }}>{fmtAmount(filteredTotal)}</span>
                  </td>
                  <td colSpan={5} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Modals */}
      {editingCase && (
        <CaseEditModal initial={caseInfo} onClose={() => setEditingCase(false)} onSave={handleSaveCase} />
      )}
      {creating && (
        <PaymentEditModal
          initial={blankPayment(caseInfo)}
          title="إضافة عملية جديدة"
          onClose={() => setCreating(false)}
          onSave={(p) => handleAdd(p)}
        />
      )}
      {editingPayment && (
        <PaymentEditModal
          initial={editingPayment}
          title="تعديل العملية"
          onClose={() => setEditingPayment(null)}
          onSave={(p) => handleUpdate(editingPayment.id, p)}
          onDelete={() => { handleDelete(editingPayment.id); setEditingPayment(null); }}
        />
      )}

      {showAttachments && (
        <AttachmentsListModal
          attachments={attachments}
          payments={payments}
          onClose={() => setShowAttachments(false)}
          onUpload={() => pickFiles()}
          onPreview={handlePreviewAttachment}
          onDelete={handleDeleteAttachment}
          onRelink={handleRelinkAttachment}
          uploading={uploading}
        />
      )}
      {previewing && (
        <AttachmentPreviewModal
          attachment={previewing}
          onClose={() => setPreviewing(null)}
          onDelete={() => handleDeleteAttachment(previewing.id)}
        />
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────────
// Sub-components
// ──────────────────────────────────────────────────────────────────────────
function StatCard(props: { icon: React.ReactNode; label: string; amount: number; bold?: boolean }) {
  return (
    <div style={{ ...CARD, padding: 14, display: 'flex', flexDirection: 'column',
                  justifyContent: 'space-between', minHeight: 110 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div style={{ background: '#f1f5f9', padding: 8, borderRadius: 999, display: 'flex' }}>
          {props.icon}
        </div>
        <p style={{ fontSize: 11, color: LC, margin: 0, fontWeight: 600, textAlign: 'right' }}>{props.label}</p>
      </div>
      <div style={{ textAlign: 'left', marginTop: 12 }}>
        <p style={{ fontSize: props.bold ? 22 : 20, fontWeight: 800, color: TC, margin: 0,
                    fontVariantNumeric: 'tabular-nums', direction: 'ltr' }}>
          {fmtAmount(props.amount)}
        </p>
        <p style={{ fontSize: 10, color: LC, margin: '2px 0 0', direction: 'ltr', textAlign: 'left' }}>SAR</p>
      </div>
    </div>
  );
}

function Th(props: { children: React.ReactNode; align?: 'right' | 'left' | 'center' }) {
  return (
    <th style={{
      padding: '12px 14px', textAlign: props.align || 'right',
      fontSize: 11, fontWeight: 700, color: LC, whiteSpace: 'nowrap',
    }}>{props.children}</th>
  );
}

function Td(props: { children: React.ReactNode; align?: 'right' | 'left' | 'center' }) {
  return (
    <td style={{
      padding: '11px 14px', textAlign: props.align || 'right',
      color: TC, verticalAlign: 'middle',
    }}>{props.children}</td>
  );
}

// ── ContactIcons ──────────────────────────────────────────────────────────
// Renders a compact strip of clickable icons for entity / email / phone.
// Each icon is only shown when its data exists, so a row with no contact
// info renders nothing extra. Email opens mailto:, phone opens tel:, entity
// is a non-clickable badge with the organization name in a tooltip.
function ContactIcons(props: { entity?: string; email?: string; phone?: string }) {
  const { entity, email, phone } = props;
  if (!entity && !email && !phone) return null;
  const ICON: React.CSSProperties = {
    width: 14, height: 14, color: LC,
  };
  const BTN: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    width: 22, height: 22, padding: 0, borderRadius: 6,
    border: `1px solid ${LN}`, background: '#fff', cursor: 'pointer',
    flex: '0 0 auto',
  };
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  return (
    <span style={{ display: 'inline-flex', gap: 4, marginInlineStart: 6, verticalAlign: 'middle' }}>
      {entity && (
        <span title={entity} aria-label={entity}
          style={{ ...BTN, background: ACCENT_BG, borderColor: ACCENT_BORDER, cursor: 'help' }}>
          <Building2 style={{ ...ICON, color: ACCENT }} />
        </span>
      )}
      {email && (
        <a href={`mailto:${email}`} title={email} aria-label={email}
          onClick={stop} style={{ ...BTN, color: LC, textDecoration: 'none' }}>
          <Mail style={ICON} />
        </a>
      )}
      {phone && (
        <a href={`tel:${phone.replace(/\s+/g, '')}`} title={phone} aria-label={phone}
          onClick={stop} style={{ ...BTN, color: LC, textDecoration: 'none' }}>
          <Phone style={ICON} />
        </a>
      )}
    </span>
  );
}

// ── Format helpers ────────────────────────────────────────────────────────
function fmtAmount(n: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(n);
}

function blankPayment(c: GuardianshipCase): GuardianshipPayment {
  return {
    id: '',
    date: new Date().toISOString().slice(0, 10),
    operationType: '',
    description: '',
    category: 'other',
    amount: 0,
    senderName: c.guardianName,
    senderRelation: c.guardianRelation,
    senderAccount: '',
    recipientName: '',
    recipientAccount: '',
    status: 'completed',
    createdAt: '',
  };
}

// ── Modals ────────────────────────────────────────────────────────────────
function ModalShell(props: { title: string; onClose: () => void; children: React.ReactNode; maxWidth?: number }) {
  // Close on Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') props.onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props]);
  return (
    <div onClick={props.onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.5)',
               display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }}>
      <div onClick={(e) => e.stopPropagation()} dir="rtl"
        style={{ background: '#fff', borderRadius: 14, maxWidth: props.maxWidth || 640, width: '100%',
                 maxHeight: '90vh', overflowY: 'auto', padding: 24, fontFamily: "'Cairo',sans-serif" }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <h3 style={{ fontSize: 16, fontWeight: 800, margin: 0, color: TC }}>{props.title}</h3>
          <button onClick={props.onClose} style={{ padding: 6, borderRadius: 8, border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex' }}>
            <X style={{ width: 16, height: 16, color: LC }} />
          </button>
        </div>
        {props.children}
      </div>
    </div>
  );
}

function CaseEditModal(props: {
  initial: GuardianshipCase;
  onClose: () => void;
  onSave: (c: GuardianshipCase) => void;
}) {
  const [c, setC] = useState<GuardianshipCase>(props.initial);
  const set = <K extends keyof GuardianshipCase>(k: K, v: GuardianshipCase[K]) =>
    setC((prev) => ({ ...prev, [k]: v }));
  return (
    <ModalShell title="بيانات الولاية" onClose={props.onClose}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <Field label="اسم الولي / الوصي" full>
          <Input value={c.guardianName} onChange={(v) => set('guardianName', v)} />
        </Field>
        <Field label="صفة الولي">
          <select value={c.guardianRelation} onChange={(e) => set('guardianRelation', e.target.value)} style={inputStyle}>
            <option value="ولي القاصر">ولي القاصر</option>
            <option value="وكيل الولي">وكيل الولي</option>
            <option value="وصي شرعي">وصي شرعي</option>
          </select>
        </Field>
        <Field label="اسم القاصر" full>
          <Input value={c.wardName} onChange={(v) => set('wardName', v)} />
        </Field>
        <Field label="رقم صك الولاية">
          <Input value={c.deedNumber} onChange={(v) => set('deedNumber', v)} />
        </Field>
        <Field label="تاريخ الصك (هجري)">
          <Input value={c.deedDateHijri} onChange={(v) => set('deedDateHijri', v)} placeholder="1445-04-24" />
        </Field>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
        <button onClick={props.onClose} style={btnGhost}>إلغاء</button>
        <button onClick={() => props.onSave(c)} style={btnPrimary}>حفظ</button>
      </div>
    </ModalShell>
  );
}

function PaymentEditModal(props: {
  initial: GuardianshipPayment;
  title: string;
  onClose: () => void;
  onSave: (p: Omit<GuardianshipPayment, 'id' | 'createdAt'>) => void;
  onDelete?: () => void;
}) {
  const [p, setP] = useState<GuardianshipPayment>(props.initial);
  const set = <K extends keyof GuardianshipPayment>(k: K, v: GuardianshipPayment[K]) =>
    setP((prev) => ({ ...prev, [k]: v }));

  function submit() {
    if (!p.operationType.trim()) { toast.error('نوع العملية مطلوب'); return; }
    if (p.amount <= 0)            { toast.error('المبلغ يجب أن يكون أكبر من صفر'); return; }
    if (!p.recipientName.trim())  { toast.error('اسم المحول إليه مطلوب'); return; }
    const { id: _id, createdAt: _ca, ...payload } = p;
    void _id; void _ca;
    props.onSave(payload);
  }

  return (
    <ModalShell title={props.title} onClose={props.onClose} maxWidth={760}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
        <Field label="التاريخ">
          <Input type="date" value={p.date} onChange={(v) => set('date', v)} />
        </Field>
        <Field label="التصنيف">
          <select value={p.category} onChange={(e) => set('category', e.target.value as PaymentCategoryId)} style={inputStyle}>
            {PAYMENT_CATEGORIES.map((c) => (<option key={c.id} value={c.id}>{c.label}</option>))}
          </select>
        </Field>
        <Field label="المبلغ (SAR)">
          <input type="number" step="0.01" min="0" inputMode="decimal" dir="ltr"
            value={p.amount || ''}
            onChange={(e) => set('amount', parseFloat(e.target.value) || 0)}
            style={{ ...inputStyle, fontVariantNumeric: 'tabular-nums' }} />
        </Field>

        <Field label="نوع العملية" full>
          <Input value={p.operationType} onChange={(v) => set('operationType', v)} placeholder="مثل: سداد فاتورة كهرباء" />
        </Field>
        <Field label="وصف العملية" full>
          <Input value={p.description} onChange={(v) => set('description', v)} placeholder="ملاحظات إضافية" />
        </Field>

        <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12,
                      padding: 12, borderRadius: 10, background: '#f8fafc', border: `1px solid ${LN}` }}>
          <div style={{ gridColumn: '1 / -1', fontSize: 11, fontWeight: 700, color: LC }}>
            المحول (الدافع)
          </div>
          <Field label="اسم المحول">
            <Input value={p.senderName} onChange={(v) => set('senderName', v)} />
          </Field>
          <Field label="الصفة">
            <select value={p.senderRelation} onChange={(e) => set('senderRelation', e.target.value)} style={inputStyle}>
              <option value="ولي القاصر">ولي القاصر</option>
              <option value="وكيل الولي">وكيل الولي</option>
              <option value="آخر">آخر</option>
            </select>
          </Field>
          <Field label="حساب المحول منه">
            <Input value={p.senderAccount} onChange={(v) => set('senderAccount', v)} placeholder="رقم الحساب / IBAN" />
          </Field>
        </div>

        <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12,
                      padding: 12, borderRadius: 10, background: '#f8fafc', border: `1px solid ${LN}` }}>
          <div style={{ gridColumn: '1 / -1', fontSize: 11, fontWeight: 700, color: LC }}>
            المحول إليه (المستفيد)
          </div>
          <Field label="اسم المحول إليه">
            <Input value={p.recipientName} onChange={(v) => set('recipientName', v)} />
          </Field>
          <Field label="حساب المحول إليه">
            <Input value={p.recipientAccount} onChange={(v) => set('recipientAccount', v)} placeholder="رقم الحساب / IBAN" />
          </Field>
        </div>

        <Field label="الحالة">
          <select value={p.status} onChange={(e) => set('status', e.target.value as 'completed' | 'pending')} style={inputStyle}>
            <option value="completed">مكتمل</option>
            <option value="pending">قيد التنفيذ</option>
          </select>
        </Field>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 18 }}>
        <div>
          {props.onDelete && (
            <button onClick={props.onDelete} style={{ ...btnGhost, color: '#dc2626', borderColor: '#fecaca' }}>
              <Trash2 style={{ width: 12, height: 12 }} /> حذف
            </button>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={props.onClose} style={btnGhost}>إلغاء</button>
          <button onClick={submit} style={btnPrimary}>حفظ</button>
        </div>
      </div>
    </ModalShell>
  );
}

// ── Form atoms ────────────────────────────────────────────────────────────
function Field(props: { label: string; full?: boolean; children: React.ReactNode }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, gridColumn: props.full ? '1 / -1' : undefined }}>
      <span style={{ fontSize: 11, color: LC, fontWeight: 600 }}>{props.label}</span>
      {props.children}
    </label>
  );
}

function Input(props: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <input value={props.value} onChange={(e) => props.onChange(e.target.value)}
      placeholder={props.placeholder} type={props.type || 'text'}
      style={inputStyle} />
  );
}

const inputStyle: React.CSSProperties = {
  padding: '8px 10px', borderRadius: 8, border: `1px solid ${LN}`,
  fontSize: 12, fontFamily: "'Cairo',sans-serif", background: '#fff', color: TC,
  width: '100%', boxSizing: 'border-box',
};

const btnPrimary: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 5, padding: '8px 14px',
  borderRadius: 8, border: 'none', background: ACCENT, color: '#fff',
  fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: "'Cairo',sans-serif",
};

const btnGhost: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 5, padding: '8px 12px',
  borderRadius: 8, border: `1px solid ${LN}`, background: '#fff', color: TC,
  fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif",
};

// ── Printable HTML ─────────────────────────────────────────────────────────
function buildPrintableHtml(c: GuardianshipCase, payments: GuardianshipPayment[], total: number): string {
  const esc = (s: string) => (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const rows = payments.map((p, i) => `
    <tr>
      <td>${i + 1}</td>
      <td dir="ltr">${esc(p.date)}</td>
      <td>${esc(p.operationType)}</td>
      <td>${esc(p.senderName)}</td>
      <td>${esc(p.senderRelation)}</td>
      <td dir="ltr" class="mono">${esc(maskAccount(p.senderAccount))}</td>
      <td dir="ltr" class="num">${fmtAmount(p.amount)}</td>
      <td>${esc(p.description)}</td>
      <td>${esc(p.recipientName)}</td>
      <td dir="ltr" class="mono">${esc(maskAccount(p.recipientAccount))}</td>
      <td>${p.status === 'completed' ? 'مكتمل' : 'قيد التنفيذ'}</td>
    </tr>`).join('');
  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8" />
<title>مدفوعات ${esc(c.guardianName)}</title>
<style>
  @page { margin: 12mm; size: A4 landscape; }
  * { box-sizing: border-box; }
  body { font-family: 'Cairo','Segoe UI',Tahoma,sans-serif; color:#0f172a; margin:0; }
  h1 { font-size:18px; margin:0 0 4px; text-align:center; }
  .sub { color:#64748b; font-size:11px; margin:0 0 14px; text-align:center; }
  table { width:100%; border-collapse:collapse; font-size:10px; }
  th,td { padding:6px 8px; border:1px solid #e2e8f0; }
  th { background:#f8fafc; font-weight:700; color:#475569; font-size:10px; }
  tr:nth-child(even) td { background:#fafbfc; }
  .num { font-variant-numeric: tabular-nums; font-weight:700; text-align:left; }
  .mono { font-family: ui-monospace, monospace; font-size:9px; }
  tfoot td { background:#f1f5f9; font-weight:700; }
</style></head>
<body>
  <h1>مدفوعات الوصي ${esc(c.guardianName)}</h1>
  <p class="sub">للقاصر ${esc(c.wardName)} — صك ولاية رقم: ${esc(c.deedNumber)} — تاريخ: ${esc(c.deedDateHijri)}</p>
  <table>
    <thead><tr>
      <th>#</th><th>التاريخ</th><th>نوع العملية</th><th>اسم المحول</th><th>الصفة</th>
      <th>حساب المحول منه</th><th>المبلغ</th><th>وصف العملية</th><th>المحول إليه</th>
      <th>حساب المحول إليه</th><th>الحالة</th>
    </tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr>
      <td colspan="6">الإجمالي (${payments.length} عملية)</td>
      <td class="num">${fmtAmount(total)}</td>
      <td colspan="4"></td>
    </tr></tfoot>
  </table>
</body></html>`;
}

// ──────────────────────────────────────────────────────────────────────────
// Attachment sub-components
// ──────────────────────────────────────────────────────────────────────────

// Renders inside the table's "المستند" column. Three states:
//   - empty: subtle "إرفاق" button that opens the file picker for this row.
//   - one attachment: paperclip + filename, clickable to preview.
//   - many attachments: paperclip with count badge, click previews the latest.
function PaymentAttachmentCell(props: {
  payment: GuardianshipPayment;
  attachments: GuardianshipAttachment[];
  onAttach: () => void;
  onPreview: (a: GuardianshipAttachment) => void;
  uploading: boolean;
}) {
  const { attachments: atts, onAttach, onPreview, uploading } = props;
  if (atts.length === 0) {
    return (
      <button onClick={onAttach} disabled={uploading} title="إرفاق إيصال لهذه العملية"
        style={{ display: 'inline-flex', alignItems: 'center', gap: 3, padding: '3px 8px', borderRadius: 6,
                 border: `1px dashed ${LN}`, background: '#fff', cursor: uploading ? 'wait' : 'pointer',
                 color: LC, fontSize: 11, fontFamily: "'Cairo',sans-serif", opacity: uploading ? 0.5 : 1 }}>
        <Paperclip style={{ width: 10, height: 10 }} /> إرفاق
      </button>
    );
  }
  // Click previews the most recent (atts is already newest-first from getAttachments).
  const latest = atts[0];
  return (
    <button onClick={() => onPreview(latest)} title={`عرض المرفق (${atts.length})`}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 8px', borderRadius: 6,
               border: `1px solid ${ACCENT}`, background: ACCENT_BG, cursor: 'pointer',
               color: ACCENT, fontSize: 11, fontFamily: "'Cairo',sans-serif", fontWeight: 700 }}>
      <Paperclip style={{ width: 10, height: 10 }} />
      {atts.length > 1 ? `${atts.length} مرفقات` : 'مرفق'}
    </button>
  );
}

// In-page modal that lists every attachment in this case.
function AttachmentsListModal(props: {
  attachments: GuardianshipAttachment[];
  payments: GuardianshipPayment[];
  onClose: () => void;
  onUpload: () => void;
  onPreview: (a: GuardianshipAttachment) => void;
  onDelete: (id: string) => void;
  onRelink: (id: string, paymentId: string) => void;
  uploading: boolean;
}) {
  const { attachments: atts, payments, onClose, onUpload, onPreview, onDelete, onRelink, uploading } = props;
  const paymentLabel = (id?: string) => {
    if (!id) return null;
    const p = payments.find((x) => x.id === id);
    if (!p) return 'عملية محذوفة';
    return `${p.date} — ${p.operationType} — ${fmtAmount(p.amount)}`;
  };
  return (
    <ModalShell title={`مرفقات الولاية (${atts.length})`} onClose={onClose} maxWidth={820}>
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <p style={{ fontSize: 12, color: LC, margin: 0 }}>
            مرفقات خاصة بهذه الولاية فقط — منفصلة تماماً عن المستندات الشاملة.
          </p>
          <button onClick={onUpload} disabled={uploading}
            style={{ ...btnPrimary, opacity: uploading ? 0.6 : 1, cursor: uploading ? 'wait' : 'pointer' }}>
            <Upload style={{ width: 12, height: 12 }} />
            {uploading ? 'جاري الرفع...' : 'رفع مرفق جديد'}
          </button>
        </div>

        {atts.length === 0 ? (
          <div style={{ ...CARD, padding: 30, textAlign: 'center', color: LC, fontSize: 13 }}>
            لا توجد مرفقات بعد — اضغط "رفع مرفق جديد" لإضافة أول إيصال.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '60vh', overflowY: 'auto' }}>
            {atts.map((a) => {
              const isImg = a.mime.startsWith('image/');
              return (
                <div key={a.id} style={{ ...CARD, padding: 10, display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{ width: 36, height: 36, borderRadius: 8, background: ACCENT_BG,
                                display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    {isImg
                      ? <ImageIcon style={{ width: 16, height: 16, color: ACCENT }} />
                      : <FileText  style={{ width: 16, height: 16, color: ACCENT }} />}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: TC, overflow: 'hidden',
                                  textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</div>
                    <div style={{ fontSize: 10, color: LC, marginTop: 2 }}>
                      {formatSize(a.size)}
                      <span style={{ margin: '0 6px', color: LN }}>•</span>
                      {new Date(a.addedAt).toLocaleDateString('ar-SA-u-nu-latn', { year: 'numeric', month: '2-digit', day: '2-digit' })}
                      {a.paymentId && (
                        <>
                          <span style={{ margin: '0 6px', color: LN }}>•</span>
                          <span style={{ color: ACCENT, fontWeight: 600 }}>{paymentLabel(a.paymentId)}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <select value={a.paymentId || ''} onChange={(e) => onRelink(a.id, e.target.value)}
                    title="ربط بعملية"
                    style={{ padding: '4px 6px', borderRadius: 6, border: `1px solid ${LN}`,
                             fontSize: 10, fontFamily: "'Cairo',sans-serif", background: '#fff', maxWidth: 180 }}>
                    <option value="">— غير مرتبط —</option>
                    {payments.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.date} — {p.operationType} ({fmtAmount(p.amount)})
                      </option>
                    ))}
                  </select>
                  <button onClick={() => onPreview(a)} title="عرض"
                    style={{ padding: 6, borderRadius: 6, border: `1px solid ${LN}`, background: '#fff',
                             cursor: 'pointer', display: 'flex' }}>
                    <Eye style={{ width: 13, height: 13, color: LINK }} />
                  </button>
                  <button onClick={() => onDelete(a.id)} title="حذف"
                    style={{ padding: 6, borderRadius: 6, border: `1px solid ${LN}`, background: '#fff',
                             cursor: 'pointer', display: 'flex' }}>
                    <Trash2 style={{ width: 13, height: 13, color: '#dc2626' }} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </ModalShell>
  );
}

// Full-screen-ish preview for a single attachment. Renders images directly
// and PDFs in a sandboxed iframe. Falls back to a download link for any
// other MIME (rare since the picker only accepts image/* and pdf).
function AttachmentPreviewModal(props: {
  attachment: GuardianshipAttachment;
  onClose: () => void;
  onDelete: () => void;
}) {
  const { attachment: a, onClose, onDelete } = props;
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getFileData(a.id)
      .then((d) => {
        if (!alive) return;
        // Metadata exists but the IndexedDB blob is gone — most likely
        // browser storage was cleared or evicted. Surface a clear error
        // instead of leaving the user staring at a spinner forever.
        if (d == null) setError('الملف غير موجود في التخزين المحلي — قد يكون التخزين قد تم مسحه');
        else setDataUrl(d);
      })
      .catch((e) => { if (alive) setError(String(e?.message || e)); });
    return () => { alive = false; };
  }, [a.id]);

  function handleDownload() {
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = a.name;
    link.click();
  }

  const isImage = a.mime.startsWith('image/');
  const isPdf   = a.mime === 'application/pdf';

  return (
    <ModalShell title={a.name} onClose={onClose} maxWidth={1000}>
      <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
          <button onClick={handleDownload} disabled={!dataUrl} style={{ ...btnGhost }}>
            <Download style={{ width: 12, height: 12 }} /> تنزيل
          </button>
          <button onClick={onDelete} style={{ ...btnGhost, color: '#dc2626', borderColor: '#fecaca' }}>
            <Trash2 style={{ width: 12, height: 12 }} /> حذف
          </button>
        </div>
        <div style={{ ...CARD, padding: 0, overflow: 'hidden', minHeight: 480, maxHeight: '70vh',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0f172a' }}>
          {error ? (
            <div style={{ color: '#fca5a5', fontSize: 13, padding: 30 }}>تعذّر تحميل المرفق: {error}</div>
          ) : !dataUrl ? (
            <div style={{ color: '#94a3b8', fontSize: 13 }}>جاري التحميل...</div>
          ) : isImage ? (
            <img src={dataUrl} alt={a.name}
              style={{ maxWidth: '100%', maxHeight: '70vh', objectFit: 'contain' }} />
          ) : isPdf ? (
            <iframe src={dataUrl} title={a.name}
              style={{ width: '100%', height: '70vh', border: 'none', background: '#fff' }} />
          ) : (
            <div style={{ color: '#cbd5e1', fontSize: 13, padding: 30 }}>
              نوع الملف غير مدعوم للعرض — استخدم زر التنزيل
            </div>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
