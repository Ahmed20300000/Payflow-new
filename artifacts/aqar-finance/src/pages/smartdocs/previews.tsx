import { useEffect, useState } from 'react';
import { File as FileIcon } from 'lucide-react';
import { ModalShell, TC, LC, LN } from './ui';
import { type SmartDoc } from '@/lib/smartDocs';

export function FilePreviewModal(props: { doc: SmartDoc; url: string; onClose: () => void }) {
  const { doc, url } = props;
  const isImage = doc.mime.startsWith('image/') || doc.fileType === 'jpg';
  const isPdf = doc.mime === 'application/pdf' || doc.fileType === 'pdf';
  const isText = doc.mime.startsWith('text/') || ['txt', 'csv', 'json', 'log', 'md'].includes(doc.ext);
  const isExcel = ['xlsx', 'xls', 'xlsm', 'xlsb', 'ods'].includes(doc.ext);
  const isDocx  = doc.ext === 'docx';
  return (
    <ModalShell title={doc.smartName || doc.originalName} onClose={props.onClose} maxWidth={900}>
      <div style={{ background: '#f5f5f7', borderRadius: 10, padding: 12, minHeight: 360, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'auto' }}>
        {isImage ? (
          <img src={url} alt={doc.title} style={{ maxWidth: '100%', maxHeight: '60vh', borderRadius: 8 }} />
        ) : isPdf ? (
          <iframe src={url} title={doc.title} style={{ width: '100%', height: '60vh', border: 'none', borderRadius: 8, background: '#fff' }} />
        ) : isText ? (
          <TextPreview url={url} />
        ) : isExcel ? (
          <ExcelPreview url={url} />
        ) : isDocx ? (
          <DocxPreview url={url} />
        ) : (
          <div style={{ textAlign: 'center', color: LC }}>
            <FileIcon style={{ width: 48, height: 48, color: LN, margin: '0 auto 10px' }} />
            <p style={{ margin: 0, fontSize: 13 }}>لا يمكن المعاينة في المتصفح — استخدم زر التحميل لفتح الملف</p>
          </div>
        )}
      </div>
    </ModalShell>
  );
}

function TextPreview({ url }: { url: string }) {
  const [text, setText] = useState<string>('...جاري التحميل');
  useEffect(() => {
    let alive = true;
    fetch(url).then((r) => r.text()).then((t) => { if (alive) setText(t); }).catch(() => { if (alive) setText('تعذّر القراءة'); });
    return () => { alive = false; };
  }, [url]);
  return (
    <pre dir="ltr" style={{ width: '100%', maxHeight: '60vh', overflow: 'auto', background: '#fff', padding: 14, borderRadius: 8, fontFamily: 'ui-monospace, monospace', fontSize: 12, margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{text}</pre>
  );
}

// In-browser preview for Excel workbooks. Each sheet is rendered as an HTML
// table via SheetJS — gives the user the *content* of the file directly,
// rather than the old "can't preview, please download" dead-end.
function ExcelPreview({ url }: { url: string }) {
  const [sheets, setSheets] = useState<{ name: string; html: string }[] | null>(null);
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string>('');
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const XLSX = await import('xlsx');
        const buf = await fetch(url).then((r) => r.arrayBuffer());
        const wb = XLSX.read(buf, { type: 'array', cellDates: true });
        const out: { name: string; html: string }[] = [];
        for (const name of wb.SheetNames) {
          const ws = wb.Sheets[name];
          if (!ws) continue;
          out.push({ name, html: XLSX.utils.sheet_to_html(ws, { header: '', footer: '' }) });
        }
        if (alive) setSheets(out);
      } catch (e) {
        console.error('[ExcelPreview] failed to render workbook', e);
        if (alive) setError('تعذّر عرض الملف');
      }
    })();
    return () => { alive = false; };
  }, [url]);
  if (error) return <div style={{ color: LC, fontSize: 13 }}>{error}</div>;
  if (!sheets) return <div style={{ color: LC, fontSize: 13 }}>...جاري تحميل ورقة البيانات</div>;
  if (sheets.length === 0) return <div style={{ color: LC, fontSize: 13 }}>الملف لا يحتوي على أوراق بيانات</div>;
  return (
    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}>
      {sheets.length > 1 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {sheets.map((s, i) => (
            <button key={i} onClick={() => setActive(i)}
              style={{ padding: '4px 10px', borderRadius: 6, border: `1px solid ${i === active ? '#bdbdbd' : LN}`,
                background: i === active ? '#ececec' : '#fff', color: i === active ? '#1f1f1f' : TC,
                fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
              {s.name}
            </button>
          ))}
        </div>
      )}
      <div dir="ltr"
        style={{ width: '100%', maxHeight: '58vh', overflow: 'auto', background: '#fff',
          padding: 10, borderRadius: 8, fontFamily: 'ui-monospace, monospace', fontSize: 11 }}
        // SheetJS-generated table HTML; safe because content originates from
        // the user's own uploaded blob URL fetched above.
        dangerouslySetInnerHTML={{ __html: wrapExcelHtml(sheets[active]?.html || '') }}
      />
    </div>
  );
}

// Apply minimal styling to SheetJS's bare <table> output so it doesn't look
// completely unstyled inside our modal (no borders, default font, etc.).
function wrapExcelHtml(html: string): string {
  const css = `
    <style>
      table { border-collapse: collapse; width: 100%; }
      td, th { border: 1px solid #e5e5e5; padding: 4px 8px; vertical-align: top;
               white-space: nowrap; min-width: 60px; }
      tr:nth-child(even) td { background: #fafafa; }
    </style>`;
  return css + html;
}

// In-browser preview for .docx via mammoth. Rendered as styled HTML so
// headings, lists, and basic formatting carry through.
function DocxPreview({ url }: { url: string }) {
  const [html, setHtml] = useState<string>('');
  const [error, setError] = useState<string>('');
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const mammoth = await import('mammoth');
        const buf = await fetch(url).then((r) => r.arrayBuffer());
        const result = await mammoth.convertToHtml({ arrayBuffer: buf });
        if (alive) setHtml(result.value || '<em>المستند فارغ</em>');
      } catch (e) {
        console.error('[DocxPreview] failed to render document', e);
        if (alive) setError('تعذّر عرض الملف');
      }
    })();
    return () => { alive = false; };
  }, [url]);
  if (error) return <div style={{ color: LC, fontSize: 13 }}>{error}</div>;
  if (!html) return <div style={{ color: LC, fontSize: 13 }}>...جاري تحميل المستند</div>;
  return (
    <div
      style={{ width: '100%', maxHeight: '60vh', overflow: 'auto', background: '#fff',
        padding: 18, borderRadius: 8, fontSize: 13, color: TC, lineHeight: 1.7 }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
