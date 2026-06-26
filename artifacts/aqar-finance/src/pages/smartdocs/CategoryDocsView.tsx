import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ArrowRight, Search, FileDown, Printer, ArrowUpDown } from 'lucide-react';
import {
  getAllItemsAcrossFolders, updateItem, type SmartDoc, type SmartDocWithFolder,
} from '@/lib/smartDocs';
import { getFileData } from '@/lib/fileDb';
import { TC, LC, LN, CARD, Th, Td, Field, ModalShell, btnGhost, btnPrimary, inputStyle } from './ui';
import type { CategoryConfig, RowCtx } from './categories';

const EMAIL_STATUS_OPTIONS: { value: NonNullable<SmartDoc['emailStatus']> | ''; label: string }[] = [
  { value: '', label: 'غير محدد' },
  { value: 'unread', label: 'غير مقروء' },
  { value: 'read', label: 'مقروء' },
  { value: 'important', label: 'مهم' },
  { value: 'archived', label: 'مؤرشف' },
];

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function CategoryDocsView({ config, onBack }: { config: CategoryConfig; onBack: () => void }) {
  const [items, setItems] = useState<SmartDocWithFolder[]>([]);
  const [search, setSearch] = useState('');
  const [desc, setDesc] = useState(true);
  const [editing, setEditing] = useState<SmartDocWithFolder | null>(null);

  // Refresh from storage on mount + whenever the page regains focus, so docs
  // imported on another screen appear without a hard reload.
  useEffect(() => {
    const load = () => setItems(getAllItemsAcrossFolders().filter(config.filter));
    load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [config]);

  const reload = () => setItems(getAllItemsAcrossFolders().filter(config.filter));

  const sorted = useMemo(() => {
    const cp = [...items];
    cp.sort((a, b) => {
      const da = a.date || a.createdAt || '';
      const db = b.date || b.createdAt || '';
      return desc ? db.localeCompare(da) : da.localeCompare(db);
    });
    return cp;
  }, [items, desc]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter((it) => {
      const hay = [
        it.title, it.smartName, it.originalName, it.sender, it.recipient,
        it.senderPhone, it.recipientPhone, it.entity, it.companyName,
        it.summaryAr, it.operationType, it.caseNumber, it.notes, it.folderName,
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [sorted, search]);

  async function handlePreview(it: SmartDocWithFolder) {
    const data = await getFileData(it.id);
    if (!data) { toast.error('الملف غير موجود في المخزن المحلي'); return; }
    const w = window.open(data, '_blank', 'noopener');
    if (!w) toast.error('السماح بالنوافذ المنبثقة مطلوب للعرض');
  }
  async function handleDownload(it: SmartDocWithFolder) {
    const data = await getFileData(it.id);
    if (!data) { toast.error('الملف غير موجود في المخزن المحلي'); return; }
    const a = document.createElement('a');
    a.href = data;
    a.download = it.smartName || it.originalName;
    a.click();
  }

  function handleSave(patch: Partial<SmartDoc>) {
    if (!editing) return;
    updateItem(editing.folderId, editing.id, patch);
    setEditing(null);
    reload();
    toast.success('تم حفظ البيانات');
  }

  const csvCols = useMemo(() => config.columns.filter((c) => c.text), [config]);

  function handleCsv() {
    const esc = (s: string) => '"' + (s || '').replace(/"/g, '""') + '"';
    const lines = [csvCols.map((c) => esc(c.header)).join(',')];
    filtered.forEach((d, i) => lines.push(csvCols.map((c) => esc(c.text!(d, i))).join(',')));
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${config.title}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function handlePrint() {
    const rows = filtered.map((d, i) => csvCols.map((c) => c.text!(d, i)));
    const html =
      `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${escapeHtml(config.title)}</title>` +
      `<style>body{font-family:'Cairo',sans-serif;padding:24px;color:#111}` +
      `h1{font-size:18px;margin:0 0 4px}p{color:#666;font-size:12px;margin:0 0 16px}` +
      `table{width:100%;border-collapse:collapse;font-size:12px}` +
      `th,td{border:1px solid #ddd;padding:6px 8px;text-align:right}th{background:#f5f5f5}</style>` +
      `</head><body><h1>${escapeHtml(config.title)}</h1><p>عدد السجلات: ${filtered.length}</p>` +
      `<table><thead><tr>${csvCols.map((c) => `<th>${escapeHtml(c.header)}</th>`).join('')}</tr></thead>` +
      `<tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${escapeHtml(v || '-')}</td>`).join('')}</tr>`).join('')}</tbody>` +
      `</table><script>window.onload=function(){window.print()}</script></body></html>`;
    const w = window.open('', '_blank');
    if (!w) { toast.error('السماح بالنوافذ المنبثقة مطلوب للطباعة'); return; }
    w.document.write(html);
    w.document.close();
  }

  const ctxBase: Omit<RowCtx, 'index'> = {
    onEdit: setEditing,
    onPreview: handlePreview,
    onDownload: handleDownload,
  };

  return (
    <div style={{ fontFamily: "'Cairo','Plus Jakarta Sans',sans-serif" }} dir="rtl">
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <button onClick={onBack} title="رجوع للتصنيفات"
            style={{ ...btnGhost, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 12px' }}>
            <ArrowRight style={{ width: 15, height: 15 }} /> رجوع
          </button>
          <div>
            <h1 style={{ fontSize: 21, fontWeight: 800, color: TC, margin: 0, letterSpacing: '-0.3px' }}>{config.title}</h1>
            <p style={{ fontSize: 12, color: LC, margin: '4px 0 0' }}>{config.subtitle}</p>
          </div>
        </div>
        <div style={{ position: 'relative' }}>
          <Search style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', width: 14, height: 14, color: LC, pointerEvents: 'none' }} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={config.searchPlaceholder}
            style={{ width: 260, padding: '8px 32px 8px 10px', borderRadius: 10, border: `1px solid ${LN}`, background: '#fafafa', fontSize: 12, color: TC, outline: 'none', fontFamily: 'inherit' }} />
        </div>
      </div>

      {/* KPI tiles */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginBottom: 16 }}>
        {config.kpis.map((k) => (
          <div key={k.key} style={{ ...CARD, padding: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div>
              <div style={{ fontSize: 11, color: LC, marginBottom: 4 }}>{k.label}</div>
              <div style={{ fontSize: 18, fontWeight: 800, color: TC, fontVariantNumeric: 'tabular-nums' }}>{k.compute(filtered)}</div>
            </div>
            <div style={{ background: k.tint, padding: 9, borderRadius: 11, display: 'flex', flexShrink: 0 }}>{k.icon}</div>
          </div>
        ))}
      </div>

      {/* Toolbar */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <button onClick={handleCsv} style={{ ...btnGhost, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <FileDown style={{ width: 14, height: 14 }} /> تصدير CSV
        </button>
        <button onClick={handlePrint} style={{ ...btnGhost, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Printer style={{ width: 14, height: 14 }} /> طباعة
        </button>
        <button onClick={() => setDesc((v) => !v)} style={{ ...btnGhost, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <ArrowUpDown style={{ width: 14, height: 14 }} /> {desc ? 'الأحدث أولاً' : 'الأقدم أولاً'}
        </button>
      </div>

      {/* Table */}
      <div style={{ ...CARD, overflow: 'hidden' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ background: '#f9fafb', textAlign: 'right' }}>
                {config.columns.map((c) => (
                  <Th key={c.key} style={{ width: c.width, textAlign: c.align ?? 'right' }}>{c.header}</Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((it, i) => (
                <tr key={it.id} style={{ borderTop: `1px solid ${LN}` }}>
                  {config.columns.map((c) => (
                    <Td key={c.key} style={{ textAlign: c.align ?? 'right' }}>
                      {c.render(it, { ...ctxBase, index: i })}
                    </Td>
                  ))}
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={config.columns.length} style={{ padding: 40, textAlign: 'center', color: LC, lineHeight: 1.7 }}>
                    {items.length === 0 ? config.emptyText : 'لا توجد نتائج للبحث'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <EditMetaModal
          doc={editing}
          isEmail={config.key === 'email'}
          onClose={() => setEditing(null)}
          onSave={handleSave}
        />
      )}
    </div>
  );
}

function EditMetaModal({ doc, isEmail, onClose, onSave }: {
  doc: SmartDocWithFolder;
  isEmail: boolean;
  onClose: () => void;
  onSave: (patch: Partial<SmartDoc>) => void;
}) {
  const [caseNumber, setCaseNumber] = useState(doc.caseNumber || '');
  const [notes, setNotes] = useState(doc.notes || '');
  const [emailStatus, setEmailStatus] = useState<string>(doc.emailStatus || '');

  function save() {
    onSave({
      caseNumber: caseNumber.trim() || undefined,
      notes: notes.trim() || undefined,
      emailStatus: (emailStatus || undefined) as SmartDoc['emailStatus'],
    });
  }

  return (
    <ModalShell title="تعديل بيانات المستند" onClose={onClose} maxWidth={460}>
      <div style={{ display: 'grid', gap: 14 }}>
        <div style={{ fontSize: 12, color: LC }}>{doc.title || doc.smartName || doc.originalName}</div>
        <Field label="مرتبط بقضية (رقم القضية)">
          <input value={caseNumber} onChange={(e) => setCaseNumber(e.target.value)}
            placeholder="مثال: 1445/123" style={inputStyle as React.CSSProperties} />
        </Field>
        {isEmail && (
          <Field label="حالة الإيميل">
            <select value={emailStatus} onChange={(e) => setEmailStatus(e.target.value)}
              style={inputStyle as React.CSSProperties}>
              {EMAIL_STATUS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </Field>
        )}
        <Field label="ملاحظات" full>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3}
            placeholder="ملاحظة حرة..."
            style={{ ...(inputStyle as React.CSSProperties), resize: 'vertical', lineHeight: 1.6 }} />
        </Field>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button style={btnGhost} onClick={onClose}>إلغاء</button>
          <button style={btnPrimary} onClick={save}>حفظ</button>
        </div>
      </div>
    </ModalShell>
  );
}
