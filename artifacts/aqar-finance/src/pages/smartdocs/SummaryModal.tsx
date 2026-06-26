import { useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, RefreshCw, Copy, Printer, Mail, Phone } from 'lucide-react';
import { ModalShell, Stat, btnGhost, btnPrimary, TC, LC, LN } from './ui';
import { type ReExtractResult } from './types';
import { formatMoney, type ContentType } from '@/lib/docExtract';
import { type SmartDoc } from '@/lib/smartDocs';

export function SummaryModal(props: { doc: SmartDoc; onClose: () => void; onReExtract?: (doc: SmartDoc) => Promise<ReExtractResult> }) {
  const { doc } = props;
  const [reExtracting, setReExtracting] = useState(false);

  // Per-doc re-extract — fires the same pipeline as the toolbar button but for
  // just this document. Used when the user opens an old doc whose summary is
  // empty and wants to refill it without leaving the modal.
  // The returned status drives a *targeted* toast so the user understands
  // why the action couldn't help — the previous "تعذّر استخراج بيانات من هذا
  // المستند" message was misleading because the modal still shows the data
  // extracted on the original upload.
  async function handleReExtract() {
    if (!props.onReExtract) return;
    setReExtracting(true);
    try {
      const r = await props.onReExtract(doc);
      switch (r.status) {
        case 'ok':
          toast.success('تمت إعادة تفريغ المستند');
          break;
        case 'busy':
          toast.info('جارٍ تفريغ هذا المستند بالفعل، يرجى الانتظار…');
          break;
        case 'no-file':
          // The original blob is gone (browser data wiped, doc migrated
          // from another device, etc). Re-extraction physically can't run.
          toast.error('الملف الأصلي غير محفوظ على هذا الجهاز — لا يمكن إعادة التفريغ. ارفع الملف من جديد للحصول على ملخص.');
          break;
        case 'ai-empty':
          toast.warning('لم يتمكن الذكاء الاصطناعي من استخراج تفاصيل إضافية. البيانات الحالية محفوظة — يمكنك إضافة الملخص يدوياً من زر التعديل.');
          break;
      }
    } catch (e) {
      console.error('[smartDocs] per-doc re-extract failed', e);
      toast.error('فشل إعادة التفريغ — تأكد من اتصال الإنترنت');
    } finally {
      setReExtracting(false);
    }
  }

  // Open a clean printable window with just the document brief — the user can
  // then either print on paper or use the browser's "Save as PDF" option.
  // We render the HTML into a Blob URL and open that, then null `opener` so
  // the popup cannot reach back into the parent app.
  function handlePrint() {
    const html = buildPrintableHtml(doc);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const w = window.open(url, '_blank', 'width=900,height=1100');
    if (!w) {
      URL.revokeObjectURL(url);
      toast.error('السماح بالنوافذ المنبثقة مطلوب للطباعة');
      return;
    }
    try { w.opener = null; } catch (e) { void e; }
    w.onload = () => {
      try { w.focus(); w.print(); } catch (e) { void e; }
      // Free the blob URL after a delay (some browsers need it during print).
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };
  }

  return (
    <ModalShell title={doc.title || doc.originalName} onClose={props.onClose} maxWidth={720}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 14, fontSize: 12 }}>
        <Stat label="التاريخ" value={doc.date || '—'} />
        <Stat label="الجهة"   value={doc.entity || '—'} />
        {doc.operationType && <Stat label="نوع العملية" value={doc.operationType} />}
        {typeof doc.amount === 'number' && doc.amount > 0 && (
          <Stat label="المبلغ" value={formatMoney(doc.amount, doc.currency)} />
        )}
      </div>

      {/* Sender / Recipient cards — matches what user wants: name + role +
          email + phone in a clean grouped block. */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, marginTop: 14 }}>
        <ContactCard role="المرسل" name={doc.sender} title={doc.senderRole} email={doc.senderEmail} phone={doc.senderPhone} />
        <ContactCard role="المستلم" name={doc.recipient} title={doc.recipientRole} email={doc.recipientEmail} phone={doc.recipientPhone} />
      </div>

      {/* Alerts banner — surfaces risks/notes the AI flagged. Common for
          financial reports (losses, overruns) and contracts with deadlines. */}
      {doc.alerts && doc.alerts.length > 0 && (
        <div style={{ marginTop: 16, padding: 12, background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, color: '#7c2d12' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, fontSize: 12, fontWeight: 800 }}>
            <AlertTriangle style={{ width: 14, height: 14 }} />
            تنبيهات وملاحظات
          </div>
          <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 12, lineHeight: 1.8 }}>
            {doc.alerts.map((a, i) => (<li key={i}>{a}</li>))}
          </ul>
        </div>
      )}

      {/* Agreement parties — rendered for every contract/MOU. Each party is
          shown as a card with their name (large) and role (small/muted).
          When the AI couldn't extract structured parties we still render the
          section header so the classification is visible, plus a soft hint. */}
      {doc.contentType === 'agreement' && (
        <div style={{ marginTop: 16, padding: 12, background: '#f6f7fc', border: '1px solid #e2e4f5', borderRadius: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, fontSize: 12, fontWeight: 800, color: '#3f43a3' }}>
            أطراف الاتفاقية
            {doc.companyName && (
              <span style={{ marginInlineStart: 8, color: TC, fontWeight: 600, fontSize: 11 }}>
                — {doc.companyName}
              </span>
            )}
          </div>
          {doc.parties && doc.parties.length > 0 ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
              {doc.parties.map((p, i) => (
                <div key={i} style={{ padding: 10, background: '#fff', border: `1px solid ${LN}`, borderRadius: 6 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: TC, marginBottom: 2 }}>{p.name || '—'}</div>
                  {p.role && (<div style={{ fontSize: 11, color: LC }}>{p.role}</div>)}
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: 11, color: LC, fontStyle: 'italic' }}>
              لم يتم استخراج الأطراف من هذا المستند. افتح الملف الأصلي للاطلاع على التفاصيل.
            </div>
          )}
        </div>
      )}

      <div style={{ marginTop: 16 }}>
        <h4 style={{ fontSize: 12, fontWeight: 700, margin: '0 0 6px', color: LC, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span>
            {doc.contentType === 'whatsapp' ? 'نص الحوار (مترجم)'
              : doc.contentType === 'email' ? 'نص الرسالة (مترجم)'
              : doc.contentType === 'finance' ? 'الملخص المالي'
              : doc.contentType === 'agreement' ? 'ملخص الاتفاقية'
              : 'تفاصيل الموضوع — الملخص بالعربية'}
          </span>
          {/* Inline re-extract button — only visible when the summary is empty
              AND the parent passed an onReExtract handler. Lets a user refill
              an old doc without leaving the view modal. */}
          {!doc.summaryAr?.trim() && props.onReExtract && (
            <button
              onClick={handleReExtract}
              disabled={reExtracting}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 8, border: `1px solid ${LN}`, background: '#fff', color: TC, fontSize: 11, fontWeight: 700, cursor: reExtracting ? 'wait' : 'pointer', fontFamily: "'Cairo',sans-serif", opacity: reExtracting ? 0.6 : 1 }}
              title="تشغيل الذكاء الاصطناعي على هذا المستند لاستخراج التفاصيل"
            >
              <RefreshCw style={{ width: 11, height: 11 }} />
              {reExtracting ? 'جارٍ التفريغ…' : 'إعادة تفريغ هذا المستند'}
            </button>
          )}
        </h4>
        <FormattedSummary text={doc.summaryAr} contentType={doc.contentType} />
      </div>
      <div style={{ marginTop: 14 }}>
        <h4 style={{ fontSize: 12, fontWeight: 700, margin: '0 0 6px', color: LC }}>English summary</h4>
        <p dir="ltr" style={{ margin: 0, fontSize: 13, lineHeight: 1.8, color: TC, fontFamily: 'system-ui, sans-serif', padding: 12, background: '#fafafa', border: `1px solid ${LN}`, borderRadius: 8, whiteSpace: 'pre-wrap' }}>
          {doc.summaryEn || <span style={{ color: LC }}>No translation available</span>}
        </p>
      </div>

      <p style={{ marginTop: 14, fontSize: 11, color: LC }}>
        <Copy style={{ width: 11, height: 11, display: 'inline', verticalAlign: 'middle', marginLeft: 4 }} />
        الاسم الذكي: {doc.smartName}
      </p>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
        <button onClick={props.onClose} style={btnGhost}>إغلاق</button>
        <button onClick={handlePrint} style={{ ...btnPrimary, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Printer style={{ width: 13, height: 13 }} />
          طباعة / تصدير PDF
        </button>
      </div>
    </ModalShell>
  );
}

// Renders the Arabic summary with light formatting:
//   - WhatsApp dialogues: speaker lines (lines ending with ":") are bolded
//     and given a left border so the conversation reads naturally.
//   - Financial summaries: bullet lines starting with "-" / "•" become a
//     proper list.
//   - Everything else: pre-wrap with collapsed blank lines.
function FormattedSummary(props: { text: string; contentType?: ContentType }) {
  const text = (props.text || '').trim();
  if (!text) {
    return (
      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.8, color: LC, padding: 12, background: '#fafafa', border: `1px solid ${LN}`, borderRadius: 8 }}>
        لا يوجد ملخص
      </p>
    );
  }

  // WhatsApp: parse two header lines (المرسل / المستلم), an optional
  // "ترجمة المحادثة:" marker, then a stream of lines in the form
  // "<speaker>: <message>". Consecutive lines from the same speaker collapse
  // into one bordered "turn" block. Older summaries that put the speaker
  // name alone on a line followed by message lines are still supported.
  //
  // Mode detection: we run a quick first pass to decide whether the summary
  // uses the legacy "speaker-alone-on-a-line" format. Once detected, we never
  // treat inline "X: Y" lines as new speakers — that prevents body lines like
  // "Time: 9:30" or "URL: https://..." from being misread as speaker turns.
  if (props.contentType === 'whatsapp') {
    const allLines = text.split('\n');
    const aloneRe = /^([^:：]{1,40})\s*[:：]\s*$/;
    const inlineRe = /^([^:：]{1,40})\s*[:：]\s*(.+)$/;
    const legacyMode = allLines.some((l) => aloneRe.test(l.trim()));

    let header: { sender?: string; recipient?: string } = {};
    type Turn = { speaker: string; body: string[] };
    const turns: Turn[] = [];
    let cur: Turn | null = null;
    let convStarted = false;
    for (const raw of allLines) {
      const ln = raw.trim();
      if (!ln) { continue; }
      // Header lines: "المرسل: ..." / "المستلم: ..." — only before the
      // conversation marker.
      if (!convStarted) {
        const senderHdr = ln.match(/^المرسل\s*[:：]\s*(.+)$/);
        if (senderHdr) { header.sender = senderHdr[1].trim(); continue; }
        const recipientHdr = ln.match(/^المستلم\s*[:：]\s*(.+)$/);
        if (recipientHdr) { header.recipient = recipientHdr[1].trim(); continue; }
        if (/^ترجمة\s+المحادثة\s*[:：]?\s*$/.test(ln)) { convStarted = true; continue; }
      }
      const aloneSpeaker = ln.match(aloneRe);
      if (aloneSpeaker) {
        cur = { speaker: aloneSpeaker[1].trim(), body: [] };
        turns.push(cur);
        continue;
      }
      // In legacy mode, inline lines are body — never a new speaker.
      if (!legacyMode) {
        const inline = ln.match(inlineRe);
        if (inline) {
          const sp = inline[1].trim();
          const msg = inline[2].trim();
          if (cur && cur.speaker === sp) {
            cur.body.push(msg);
          } else {
            cur = { speaker: sp, body: [msg] };
            turns.push(cur);
          }
          continue;
        }
      }
      if (cur) {
        cur.body.push(ln);
      } else {
        cur = { speaker: '', body: [ln] };
        turns.push(cur);
      }
    }
    return (
      <div style={{ padding: 12, background: '#fafafa', border: `1px solid ${LN}`, borderRadius: 8, fontSize: 13, lineHeight: 1.8, color: TC, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {(header.sender || header.recipient) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingBottom: 8, borderBottom: `1px dashed ${LN}` }}>
            {header.sender && (
              <div style={{ fontSize: 12 }}>
                <span style={{ color: LC, fontWeight: 600 }}>المرسل: </span>
                <span style={{ color: TC, fontWeight: 700 }}>{header.sender}</span>
              </div>
            )}
            {header.recipient && (
              <div style={{ fontSize: 12 }}>
                <span style={{ color: LC, fontWeight: 600 }}>المستلم: </span>
                <span style={{ color: TC, fontWeight: 700 }}>{header.recipient}</span>
              </div>
            )}
          </div>
        )}
        {convStarted && (
          <div style={{ fontWeight: 700, color: LC, fontSize: 12, marginTop: -2 }}>ترجمة المحادثة:</div>
        )}
        {turns.map((t, i) => (
          <div key={i} style={{ borderInlineStart: t.speaker ? '3px solid #16a34a' : 'none', paddingInlineStart: t.speaker ? 10 : 0 }}>
            {t.speaker && (
              <div style={{ fontWeight: 800, color: '#15803d', marginBottom: 2 }}>{t.speaker}</div>
            )}
            {t.body.map((b, j) => (<div key={j}>{b}</div>))}
          </div>
        ))}
      </div>
    );
  }

  // Email: parse the optional 4-line header (المرسل / المستلم / التاريخ /
  // الموضوع), an optional "نص الرسالة:" marker, and render the body as
  // paragraphs. Falls back to plain pre-wrap when no header is present (back
  // compat with older summaries).
  if (props.contentType === 'email') {
    const lines = text.split('\n');
    const header: { sender?: string; recipient?: string; date?: string; subject?: string } = {};
    let bodyStart = 0;
    let inHeader = true;
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i].trim();
      if (!inHeader) { break; }
      if (!ln) { bodyStart = i + 1; continue; }
      const m1 = ln.match(/^المرسل\s*[:：]\s*(.+)$/);
      if (m1) { header.sender = m1[1].trim(); bodyStart = i + 1; continue; }
      const m2 = ln.match(/^المستلم\s*[:：]\s*(.+)$/);
      if (m2) { header.recipient = m2[1].trim(); bodyStart = i + 1; continue; }
      const m3 = ln.match(/^التاريخ\s*[:：]\s*(.+)$/);
      if (m3) { header.date = m3[1].trim(); bodyStart = i + 1; continue; }
      const m4 = ln.match(/^الموضوع\s*[:：]\s*(.+)$/);
      if (m4) { header.subject = m4[1].trim(); bodyStart = i + 1; continue; }
      if (/^نص\s+الرسالة\s*[:：]?\s*$/.test(ln)) { bodyStart = i + 1; inHeader = false; continue; }
      // First non-header line ⇒ stop header parsing here.
      inHeader = false;
    }
    const hasHeader = !!(header.sender || header.recipient || header.date || header.subject);
    const body = lines.slice(bodyStart).join('\n').trim();
    const HeaderRow = (label: string, value?: string) => value ? (
      <div style={{ display: 'flex', gap: 8, fontSize: 12 }}>
        <span style={{ color: LC, fontWeight: 700, minWidth: 60 }}>{label}:</span>
        <span style={{ color: TC, flex: 1 }}>{value}</span>
      </div>
    ) : null;
    return (
      <div style={{ padding: 12, background: '#fafafa', border: `1px solid ${LN}`, borderRadius: 8, fontSize: 13, lineHeight: 1.8, color: TC, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {hasHeader && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, paddingBottom: 8, borderBottom: `1px dashed ${LN}` }}>
            {HeaderRow('المرسل', header.sender)}
            {HeaderRow('المستلم', header.recipient)}
            {HeaderRow('التاريخ', header.date)}
            {HeaderRow('الموضوع', header.subject)}
          </div>
        )}
        <div style={{ whiteSpace: 'pre-wrap' }}>{body || text}</div>
      </div>
    );
  }

  // Finance: turn dash/bullet lines into a list, keep other lines as paragraphs.
  if (props.contentType === 'finance') {
    const blocks = text.split(/\n+/);
    return (
      <div style={{ padding: 12, background: '#fafafa', border: `1px solid ${LN}`, borderRadius: 8, fontSize: 13, lineHeight: 1.9, color: TC }}>
        {blocks.map((b, i) => {
          const m = b.match(/^\s*[-•*]\s+(.*)$/);
          if (m) {
            return (
              <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                <span style={{ color: '#16a34a', fontWeight: 700 }}>•</span>
                <span style={{ flex: 1 }}>{m[1]}</span>
              </div>
            );
          }
          return <p key={i} style={{ margin: i === 0 ? '0 0 6px' : '6px 0' }}>{b}</p>;
        })}
      </div>
    );
  }

  // Default: pre-wrap. The tidyMultiline pass already removed extra blanks.
  return (
    <p style={{ margin: 0, fontSize: 13, lineHeight: 1.8, color: TC, padding: 12, background: '#fafafa', border: `1px solid ${LN}`, borderRadius: 8, whiteSpace: 'pre-wrap' }}>
      {text}
    </p>
  );
}

// Compact contact card used inside the summary modal (and printable view).
function ContactCard(props: {
  role: string;
  name: string;
  title?: string;
  email?: string;
  phone?: string;
}) {
  return (
    <div style={{ background: '#fafafa', border: `1px solid ${LN}`, borderRadius: 10, padding: 12 }}>
      <p style={{ margin: '0 0 6px', fontSize: 11, color: LC, fontWeight: 700 }}>{props.role}</p>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ width: 32, height: 32, borderRadius: '50%', background: '#dcfce7', color: '#15803d', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 12, flexShrink: 0 }}>
          {(props.name || '?').trim().charAt(0)}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: TC, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {props.name || '—'}
          </p>
          {props.title && (
            <p style={{ margin: '2px 0 0', fontSize: 11, color: LC }}>{props.title}</p>
          )}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
        {props.email && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: LC }} dir="ltr">
            <Mail style={{ width: 11, height: 11, color: LC }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{props.email}</span>
          </div>
        )}
        {props.phone && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: LC }} dir="ltr">
            <Phone style={{ width: 11, height: 11, color: LC }} />
            <span>{props.phone}</span>
          </div>
        )}
      </div>
    </div>
  );
}

// Build the printable HTML page used by the print/PDF action. Self-contained
// (no external CSS) so it survives across windows and mobile browsers.
function buildPrintableHtml(doc: SmartDoc): string {
  const esc = (s: string | undefined) =>
    (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const contactBlock = (
    role: string, name: string, title?: string, email?: string, phone?: string,
  ) => `
    <div class="contact">
      <div class="contact-role">${esc(role)}</div>
      <div class="contact-name">${esc(name) || '—'}</div>
      ${title ? `<div class="contact-line">${esc(title)}</div>` : ''}
      ${email ? `<div class="contact-line ltr">✉ ${esc(email)}</div>` : ''}
      ${phone ? `<div class="contact-line ltr">☎ ${esc(phone)}</div>` : ''}
    </div>`;
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>${esc(doc.title || doc.originalName)}</title>
<style>
  @page { margin: 18mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif; color: #1a1a1a; margin: 0; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  .sub { color: #666; font-size: 12px; margin: 0 0 18px; }
  .meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 14px; margin: 0 0 18px; padding: 14px; background: #fafafa; border: 1px solid #e5e7eb; border-radius: 10px; font-size: 13px; }
  .meta b { color: #555; font-size: 11px; display: block; margin-bottom: 2px; font-weight: 600; }
  .contacts { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 0 0 18px; }
  .contact { padding: 12px; border: 1px solid #e5e7eb; border-radius: 10px; background: #fff; }
  .contact-role { font-size: 11px; font-weight: 700; color: #555; margin-bottom: 6px; }
  .contact-name { font-size: 14px; font-weight: 800; color: #111; }
  .contact-line { font-size: 12px; color: #555; margin-top: 3px; }
  .ltr { direction: ltr; text-align: right; }
  h3 { font-size: 13px; color: #555; margin: 16px 0 6px; }
  .summary { font-size: 13px; line-height: 1.8; padding: 12px 14px; background: #fafafa; border: 1px solid #e5e7eb; border-radius: 10px; white-space: pre-wrap; }
  .summary.ltr { direction: ltr; font-family: 'Segoe UI', system-ui, sans-serif; }
  .alerts { margin: 0 0 18px; padding: 12px 14px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 10px; color: #7c2d12; font-size: 12px; line-height: 1.8; }
  .alerts h4 { margin: 0 0 6px; font-size: 13px; color: #92400e; }
  .alerts ul { margin: 0; padding-inline-start: 20px; }
  footer { margin-top: 28px; padding-top: 12px; border-top: 1px solid #e5e7eb; font-size: 10px; color: #888; text-align: center; }
  @media print {
    body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
</style>
</head>
<body>
  <h1>${esc(doc.title || doc.originalName)}</h1>
  <p class="sub">${esc(doc.smartName)}</p>

  <div class="meta">
    <div><b>التاريخ</b>${esc(doc.date) || '—'}</div>
    <div><b>الجهة</b>${esc(doc.entity) || '—'}</div>
    ${doc.operationType ? `<div><b>نوع العملية</b>${esc(doc.operationType)}</div>` : ''}
    ${typeof doc.amount === 'number' && doc.amount > 0
      ? `<div><b>المبلغ</b>${esc(formatMoney(doc.amount, doc.currency))}</div>`
      : ''}
  </div>

  <div class="contacts">
    ${contactBlock('المرسل', doc.sender, doc.senderRole, doc.senderEmail, doc.senderPhone)}
    ${contactBlock('المستلم', doc.recipient, doc.recipientRole, doc.recipientEmail, doc.recipientPhone)}
  </div>

  ${doc.alerts && doc.alerts.length > 0 ? `
  <div class="alerts">
    <h4>⚠ تنبيهات وملاحظات</h4>
    <ul>${doc.alerts.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>
  </div>
  ` : ''}

  <h3>${doc.contentType === 'whatsapp' ? 'نص الحوار (مترجم)'
        : doc.contentType === 'email' ? 'نص الرسالة (مترجم)'
        : doc.contentType === 'finance' ? 'الملخص المالي'
        : 'تفاصيل الموضوع — الملخص بالعربية'}</h3>
  <div class="summary">${esc(doc.summaryAr) || 'لا يوجد ملخص'}</div>

  ${doc.summaryEn ? `
  <h3>English summary</h3>
  <div class="summary ltr">${esc(doc.summaryEn)}</div>
  ` : ''}

  <footer>تمت الطباعة من نظام إدارة المستندات — ${new Date().toLocaleString('ar-SA')}</footer>
</body>
</html>`;
}
