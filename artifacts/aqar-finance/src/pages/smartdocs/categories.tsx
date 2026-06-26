import type { CSSProperties, ReactNode } from 'react';
import {
  MessageCircle, Mail, FileBox, FileText, FileSpreadsheet, FileImage,
  Eye, Download, Pencil, Paperclip,
  Files, CalendarPlus, Link2, Copy, Clock3, MailWarning, Scale,
} from 'lucide-react';
import { TC, LC, LN } from './ui';
import type { SmartDocWithFolder } from '@/lib/smartDocs';

export type CategoryKey = 'whatsapp' | 'email' | 'external' | 'word' | 'pdf' | 'excel' | 'jpg';

export interface RowCtx {
  index: number;
  onEdit: (d: SmartDocWithFolder) => void;
  onPreview: (d: SmartDocWithFolder) => void;
  onDownload: (d: SmartDocWithFolder) => void;
}

export interface ColumnDef {
  key: string;
  header: string;
  width?: number;
  align?: 'right' | 'left' | 'center';
  render: (d: SmartDocWithFolder, ctx: RowCtx) => ReactNode;
  text?: (d: SmartDocWithFolder, index: number) => string;
}

export interface KpiDef {
  key: string;
  label: string;
  icon: ReactNode;
  tint: string;
  compute: (items: SmartDocWithFolder[]) => string;
}

export interface CategoryConfig {
  key: CategoryKey;
  title: string;
  subtitle: string;
  navIcon: ReactNode;
  navTint: { bg: string; fg: string };
  searchPlaceholder: string;
  emptyText: string;
  filter: (d: SmartDocWithFolder) => boolean;
  columns: ColumnDef[];
  kpis: KpiDef[];
}

const dash = (v?: string | null) => {
  const s = (v ?? '').toString().trim();
  return s || '-';
};
const docName = (d: SmartDocWithFolder) =>
  (d.title || d.smartName || d.originalName || 'مستند').trim();
const snippet = (s?: string, n = 90) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
};
const subjectText = (d: SmartDocWithFolder) => (d.title || snippet(d.summaryAr)).trim();
const fmtDate = (iso?: string) => (iso ? String(iso).slice(0, 10) : '');

const TYPE_LABEL: Record<string, string> = {
  email: 'إيميل',
  whatsapp: 'محادثة واتساب',
  finance: 'مالي',
  agreement: 'اتفاقية / عقد',
  doc: 'مستند',
  other: 'مستند',
};
const docTypeLabel = (d: SmartDocWithFolder) => {
  if (d.contentType === 'finance' && d.operationType) return d.operationType;
  return TYPE_LABEL[d.contentType ?? 'doc'] ?? 'مستند';
};

const EMAIL_STATUS: Record<string, { label: string; bg: string; fg: string }> = {
  read: { label: 'مقروء', bg: '#dcfce7', fg: '#15803d' },
  unread: { label: 'غير مقروء', bg: '#fee2e2', fg: '#b91c1c' },
  important: { label: 'مهم', bg: '#fef3c7', fg: '#a16207' },
  archived: { label: 'مؤرشف', bg: '#e2e8f0', fg: '#475569' },
};

const isToday = (iso?: string) => {
  if (!iso) return false;
  const d = new Date(iso);
  if (isNaN(+d)) return false;
  const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
};
const signatureOf = (d: SmartDocWithFolder) =>
  `${(d.originalName || d.title || '').toLowerCase()}|${d.size || 0}`;

const countToday = (items: SmartDocWithFolder[]) => items.filter((x) => isToday(x.createdAt)).length;
const countLinked = (items: SmartDocWithFolder[]) => items.filter((x) => (x.caseNumber || '').trim()).length;
const countUnread = (items: SmartDocWithFolder[]) => items.filter((x) => x.emailStatus === 'unread').length;
const countLegal = (items: SmartDocWithFolder[]) => items.filter((x) => x.contentType === 'agreement').length;
const countDuplicates = (items: SmartDocWithFolder[]) => {
  const seen = new Set<string>();
  let dup = 0;
  for (const it of items) {
    const s = signatureOf(it);
    if (seen.has(s)) dup++;
    else seen.add(s);
  }
  return dup;
};
const lastUpdate = (items: SmartDocWithFolder[]) => {
  let max = '';
  for (const it of items) {
    const v = it.createdAt || it.date || '';
    if (v > max) max = v;
  }
  return max ? max.slice(0, 10) : '—';
};

const iconBtn: CSSProperties = {
  padding: 5, borderRadius: 6, border: `1px solid ${LN}`, background: '#fff',
  cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
};
const linkBtn: CSSProperties = {
  border: 'none', background: 'transparent', cursor: 'pointer', padding: 0,
  font: 'inherit', fontFamily: "'Cairo',sans-serif",
};
const badge = (bg: string, fg: string, label: string): ReactNode => (
  <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 12, background: bg, color: fg, fontSize: 10, fontWeight: 700, whiteSpace: 'nowrap' }}>
    {label}
  </span>
);

const dashCell = (v?: string): ReactNode => {
  const s = (v ?? '').trim();
  return s ? <span style={{ color: TC }}>{s}</span> : <span style={{ color: LC }}>-</span>;
};

// ── Column factories (shared across categories) ───────────────────────────
const colSeq: ColumnDef = {
  key: 'seq', header: 'التسلسل', width: 64,
  render: (_d, ctx) => <span style={{ color: LC }}>{ctx.index + 1}</span>,
  text: (_d, i) => String(i + 1),
};
const colName = (header: string): ColumnDef => ({
  key: 'name', header,
  render: (d) => <span style={{ fontWeight: 600, color: TC }}>{docName(d)}</span>,
  text: (d) => docName(d),
});
const colDate = (header: string): ColumnDef => ({
  key: 'date', header, width: 112,
  render: (d) => <span style={{ color: LC, whiteSpace: 'nowrap' }}>{dash(fmtDate(d.date))}</span>,
  text: (d) => fmtDate(d.date),
});
const colSender = (header: string): ColumnDef => ({
  key: 'sender', header,
  render: (d) => dashCell(d.sender),
  text: (d) => d.sender || '',
});
const colRecipient = (header: string): ColumnDef => ({
  key: 'recipient', header,
  render: (d) => dashCell(d.recipient),
  text: (d) => d.recipient || '',
});
const colSubject: ColumnDef = {
  key: 'subject', header: 'الموضوع',
  render: (d) => dashCell(subjectText(d)),
  text: (d) => subjectText(d),
};
const colEntity: ColumnDef = {
  key: 'entity', header: 'الجهة الخارجية',
  render: (d) => dashCell(d.entity || d.companyName),
  text: (d) => d.entity || d.companyName || '',
};
const colType: ColumnDef = {
  key: 'type', header: 'نوع المستند', width: 130,
  render: (d) => badge('#f0f0f0', TC, docTypeLabel(d)),
  text: (d) => docTypeLabel(d),
};
const colDetails: ColumnDef = {
  key: 'details', header: 'تفاصيل الرسالة',
  render: (d) => dashCell(snippet(d.summaryAr)),
  text: (d) => snippet(d.summaryAr, 200),
};
const colPhone: ColumnDef = {
  key: 'phone', header: 'رقم الطرف الآخر', width: 140,
  render: (d) => dashCell(d.senderPhone || d.recipientPhone),
  text: (d) => d.senderPhone || d.recipientPhone || '',
};
const colFirstMsg: ColumnDef = {
  key: 'firstMsg', header: 'تاريخ أول رسالة', width: 124,
  render: (d) => <span style={{ whiteSpace: 'nowrap' }}>{dashCell(fmtDate(d.firstMessageDate))}</span>,
  text: (d) => fmtDate(d.firstMessageDate),
};
const colLastMsg: ColumnDef = {
  key: 'lastMsg', header: 'تاريخ آخر إرسال', width: 124,
  render: (d) => <span style={{ whiteSpace: 'nowrap' }}>{dashCell(fmtDate(d.lastMessageDate || d.date))}</span>,
  text: (d) => fmtDate(d.lastMessageDate || d.date),
};
const colCase: ColumnDef = {
  key: 'case', header: 'مرتبط بقضية', width: 124,
  render: (d, ctx) => {
    const v = (d.caseNumber || '').trim();
    return (
      <button style={{ ...linkBtn, color: v ? TC : LC, fontSize: 12, fontWeight: v ? 700 : 400 }}
        title="ربط برقم قضية" onClick={() => ctx.onEdit(d)}>
        {v ? `#${v}` : '-'}
      </button>
    );
  },
  text: (d) => d.caseNumber || '',
};
const colNotes: ColumnDef = {
  key: 'notes', header: 'ملاحظات',
  render: (d, ctx) => {
    const v = (d.notes || '').trim();
    return (
      <button style={{ ...linkBtn, color: v ? TC : LC, fontSize: 12, textAlign: 'right' }}
        title="إضافة / تعديل ملاحظة" onClick={() => ctx.onEdit(d)}>
        {v ? snippet(v, 40) : '-'}
      </button>
    );
  },
  text: (d) => d.notes || '',
};
const colStatus: ColumnDef = {
  key: 'status', header: 'الحالة', width: 116, align: 'center',
  render: (d, ctx) => {
    const st = d.emailStatus ? EMAIL_STATUS[d.emailStatus] : null;
    return (
      <button style={{ ...linkBtn }} title="تغيير الحالة" onClick={() => ctx.onEdit(d)}>
        {st ? badge(st.bg, st.fg, st.label) : <span style={{ color: LC, fontSize: 11 }}>غير محدد</span>}
      </button>
    );
  },
  text: (d) => (d.emailStatus ? EMAIL_STATUS[d.emailStatus]?.label || '' : ''),
};
const colMedia: ColumnDef = {
  key: 'media', header: 'الوسائط', width: 86, align: 'center',
  render: () => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: LC, fontSize: 12 }}>
      <Paperclip style={{ width: 13, height: 13 }} /> 1
    </span>
  ),
  text: () => '1',
};
const colAttachCount = (header: string): ColumnDef => ({
  key: 'attachCount', header, width: 86, align: 'center',
  render: () => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: LC, fontSize: 12 }}>
      <Paperclip style={{ width: 13, height: 13 }} /> 1
    </span>
  ),
  text: () => '1',
});
const colAttach = (header: string): ColumnDef => ({
  key: 'attach', header, width: 96, align: 'center',
  render: (d, ctx) => (
    <div style={{ display: 'inline-flex', gap: 4 }}>
      <button style={iconBtn} title="معاينة" onClick={() => ctx.onPreview(d)}>
        <Eye style={{ width: 14, height: 14, color: TC }} />
      </button>
      <button style={iconBtn} title="تحميل" onClick={() => ctx.onDownload(d)}>
        <Download style={{ width: 14, height: 14, color: TC }} />
      </button>
    </div>
  ),
});
const colActions: ColumnDef = {
  key: 'actions', header: 'الإجراءات', width: 80, align: 'center',
  render: (d, ctx) => (
    <button style={iconBtn} title="تعديل البيانات" onClick={() => ctx.onEdit(d)}>
      <Pencil style={{ width: 14, height: 14, color: TC }} />
    </button>
  ),
};
const colActionsFull: ColumnDef = {
  key: 'actions', header: 'الإجراءات', width: 116, align: 'center',
  render: (d, ctx) => (
    <div style={{ display: 'inline-flex', gap: 4 }}>
      <button style={iconBtn} title="معاينة" onClick={() => ctx.onPreview(d)}>
        <Eye style={{ width: 14, height: 14, color: TC }} />
      </button>
      <button style={iconBtn} title="تحميل" onClick={() => ctx.onDownload(d)}>
        <Download style={{ width: 14, height: 14, color: TC }} />
      </button>
      <button style={iconBtn} title="تعديل البيانات" onClick={() => ctx.onEdit(d)}>
        <Pencil style={{ width: 14, height: 14, color: TC }} />
      </button>
    </div>
  ),
};

// ── KPI factories ─────────────────────────────────────────────────────────
const ic = (Comp: typeof Files, fg: string): ReactNode => <Comp style={{ width: 16, height: 16, color: fg }} />;
const kpiTotal = (label: string): KpiDef => ({ key: 'total', label, icon: ic(Files, '#52525b'), tint: '#ececec', compute: (it) => String(it.length) });
const kpiToday = (label: string): KpiDef => ({ key: 'today', label, icon: ic(CalendarPlus, '#6c70b3'), tint: '#e2e4f5', compute: (it) => String(countToday(it)) });
const kpiLinked: KpiDef = { key: 'linked', label: 'مرتبطة بقضايا', icon: ic(Link2, '#15803d'), tint: '#dcfce7', compute: (it) => String(countLinked(it)) };
const kpiDuplicates: KpiDef = { key: 'duplicates', label: 'مكررة', icon: ic(Copy, '#b91c1c'), tint: '#fee2e2', compute: (it) => String(countDuplicates(it)) };
const kpiLast: KpiDef = { key: 'last', label: 'آخر تحديث', icon: ic(Clock3, '#a16207'), tint: '#fef3c7', compute: (it) => lastUpdate(it) };
const kpiUnread: KpiDef = { key: 'unread', label: 'غير مقروءة', icon: ic(MailWarning, '#b91c1c'), tint: '#fee2e2', compute: (it) => String(countUnread(it)) };
const kpiLegal: KpiDef = { key: 'legal', label: 'مستندات قانونية', icon: ic(Scale, '#6c70b3'), tint: '#e2e4f5', compute: (it) => String(countLegal(it)) };

const navIcon = (Comp: typeof Files, fg: string): ReactNode => <Comp style={{ width: 20, height: 20, color: fg }} />;

const genericDocColumns: ColumnDef[] = [
  colSeq, colName('اسم المستند'), colDate('التاريخ'),
  colSender('اسم المرسل'), colRecipient('الجهة المرسل إليها'),
  colSubject, colAttach('إرفاق المستند'), colActions,
];

export const CATEGORIES: Record<CategoryKey, CategoryConfig> = {
  whatsapp: {
    key: 'whatsapp',
    title: 'محادثات واتساب',
    subtitle: 'كل المحادثات المصنّفة «واتساب» — مسحوبة تلقائياً من جميع المجلدات',
    navIcon: navIcon(MessageCircle, '#15803d'),
    navTint: { bg: '#dcfce7', fg: '#15803d' },
    searchPlaceholder: 'بحث في المحادثات...',
    emptyText: 'لا توجد محادثات واتساب بعد — استورد مستنداتك من درايف أو ارفعها في المجلدات وستظهر هنا تلقائياً.',
    filter: (d) => d.contentType === 'whatsapp',
    columns: [
      colName('اسم المحادثة'), colPhone, colFirstMsg, colLastMsg, colCase,
      colMedia, colAttach('إرفاق المحادثة'), colNotes, colActions,
    ],
    kpis: [kpiTotal('إجمالي المحادثات'), kpiToday('محادثات مضافة اليوم'), kpiLinked, kpiDuplicates, kpiLast],
  },
  email: {
    key: 'email',
    title: 'الإيميلات',
    subtitle: 'كل الرسائل المصنّفة «إيميل» — مسحوبة تلقائياً من جميع المجلدات',
    navIcon: navIcon(Mail, '#6c70b3'),
    navTint: { bg: '#e2e4f5', fg: '#6c70b3' },
    searchPlaceholder: 'بحث في الإيميلات...',
    emptyText: 'لا توجد إيميلات بعد — استورد مستنداتك من درايف أو ارفعها في المجلدات وستظهر هنا تلقائياً.',
    filter: (d) => d.contentType === 'email',
    columns: [
      colDate('التاريخ'), colName('عنوان الإيميل'), colRecipient('اسم المستلم'),
      colDetails, colAttachCount('المرفقات'), colCase, colStatus, colActionsFull,
    ],
    kpis: [kpiTotal('إجمالي الإيميلات'), kpiToday('وارد اليوم'), kpiUnread, kpiLinked, kpiLast],
  },
  external: {
    key: 'external',
    title: 'مستندات خارجية',
    subtitle: 'كل المستندات الخارجية المضافة من جهازك أو درايف (عدا محادثات واتساب والإيميلات)',
    navIcon: navIcon(FileBox, '#6d28d9'),
    navTint: { bg: '#ede9fe', fg: '#6d28d9' },
    searchPlaceholder: 'بحث في المستندات الخارجية...',
    emptyText: 'لا توجد مستندات خارجية بعد — استورد مستنداتك من درايف أو ارفعها في المجلدات وستظهر هنا تلقائياً.',
    filter: (d) => d.contentType !== 'whatsapp' && d.contentType !== 'email',
    columns: [
      colName('اسم المستند'), colEntity, colType, colDate('التاريخ'),
      colSender('اسم المرسل'), colRecipient('الجهة المرسل إليها'),
      colSubject, colAttach('إرفاق المستند'), colActions,
    ],
    kpis: [kpiTotal('إجمالي المستندات الخارجية'), kpiToday('مضافة اليوم'), kpiLinked, kpiDuplicates, kpiLast],
  },
  word: {
    key: 'word',
    title: 'مستندات Word',
    subtitle: 'كل ملفات Word — مسحوبة تلقائياً من جميع المجلدات',
    navIcon: navIcon(FileText, '#6c70b3'),
    navTint: { bg: '#e2e4f5', fg: '#6c70b3' },
    searchPlaceholder: 'بحث في مستندات Word...',
    emptyText: 'لا توجد ملفات Word بعد — استورد مستنداتك من درايف أو ارفعها في المجلدات وستظهر هنا تلقائياً.',
    filter: (d) => d.fileType === 'word',
    columns: genericDocColumns,
    kpis: [kpiTotal('إجمالي مستندات Word'), kpiLegal, kpiToday('مرفوعة اليوم'), kpiDuplicates, kpiLast],
  },
  pdf: {
    key: 'pdf',
    title: 'مستندات PDF',
    subtitle: 'كل ملفات PDF — مسحوبة تلقائياً من جميع المجلدات',
    navIcon: navIcon(FileText, '#b91c1c'),
    navTint: { bg: '#fee2e2', fg: '#b91c1c' },
    searchPlaceholder: 'بحث في مستندات PDF...',
    emptyText: 'لا توجد ملفات PDF بعد — استورد مستنداتك من درايف أو ارفعها في المجلدات وستظهر هنا تلقائياً.',
    filter: (d) => d.fileType === 'pdf',
    columns: genericDocColumns,
    kpis: [kpiTotal('إجمالي مستندات PDF'), kpiLegal, kpiToday('مرفوعة اليوم'), kpiDuplicates, kpiLast],
  },
  excel: {
    key: 'excel',
    title: 'مستندات Excel',
    subtitle: 'كل ملفات Excel — مسحوبة تلقائياً من جميع المجلدات',
    navIcon: navIcon(FileSpreadsheet, '#15803d'),
    navTint: { bg: '#dcfce7', fg: '#15803d' },
    searchPlaceholder: 'بحث في مستندات Excel...',
    emptyText: 'لا توجد ملفات Excel بعد — استورد مستنداتك من درايف أو ارفعها في المجلدات وستظهر هنا تلقائياً.',
    filter: (d) => d.fileType === 'excel',
    columns: genericDocColumns,
    kpis: [kpiTotal('إجمالي مستندات Excel'), kpiToday('مرفوعة اليوم'), kpiLinked, kpiDuplicates, kpiLast],
  },
  jpg: {
    key: 'jpg',
    title: 'صور JPG',
    subtitle: 'كل الصور — مسحوبة تلقائياً من جميع المجلدات',
    navIcon: navIcon(FileImage, '#a16207'),
    navTint: { bg: '#fef3c7', fg: '#a16207' },
    searchPlaceholder: 'بحث في الصور...',
    emptyText: 'لا توجد صور بعد — استورد مستنداتك من درايف أو ارفعها في المجلدات وستظهر هنا تلقائياً.',
    filter: (d) => d.fileType === 'jpg',
    columns: genericDocColumns,
    kpis: [kpiTotal('إجمالي الصور'), kpiToday('مضافة اليوم'), kpiLinked, kpiDuplicates, kpiLast],
  },
};

export const CATEGORY_ORDER: CategoryKey[] = ['whatsapp', 'email', 'external', 'word', 'pdf', 'excel', 'jpg'];

export function categoryCounts(items: SmartDocWithFolder[]): Record<CategoryKey, number> {
  const out = { whatsapp: 0, email: 0, external: 0, word: 0, pdf: 0, excel: 0, jpg: 0 } as Record<CategoryKey, number>;
  for (const k of CATEGORY_ORDER) out[k] = items.filter(CATEGORIES[k].filter).length;
  return out;
}
