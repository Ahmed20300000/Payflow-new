// ── Shared transfer-receipt extraction ───────────────────────────────────────
// Single source of truth for the AI receipt OCR prompt + the smart filename
// builder. Used by the TransferReceipts page (manual upload / import) AND the
// Google Drive auto-importer (lib/driveImport.ts) so both paths share one prompt
// and one naming convention — keeping extracted data consistent everywhere.

import type { ReceiptRow } from './receiptsStore';

// What the receipt OCR returns: the receipt fields plus an optional `isReceipt`
// flag the Drive importer uses to tell a real money-transfer apart from a
// non-financial image (e.g. a property/work photo sitting in a mixed folder).
// The manual upload path ignores `isReceipt`.
export type ReceiptExtraction = Partial<ReceiptRow> & { isReceipt?: boolean };

// Run the AI OCR over a single receipt image (data URL) and return the parsed,
// sanitized fields.
//
// Failure handling is opt-in via `throwOnFailure`:
// - default (manual upload): a hard failure (HTTP error / unparseable reply)
//   returns {} so the page still creates a blank row the user can fill in.
// - throwOnFailure:true (Drive auto-import): a hard failure THROWS so the
//   importer counts it as an error and leaves the source file UN-marked for a
//   later retry — instead of persisting a blank receipt and marking it imported
//   (which would make an AI outage silently swallow real transfers forever).
// A *successfully parsed* result is never a failure: {isReceipt:false} means the
// model is confident the image is non-financial, and an empty {} parse means the
// model returned no fields — both are returned normally, not thrown.
export async function extractReceiptFromDataUrl(
  dataUrl: string,
  opts: { throwOnFailure?: boolean } = {},
): Promise<ReceiptExtraction> {
  const mime = dataUrl.split(';')[0].split(':')[1] || 'image/jpeg';
  const b64  = dataUrl.split(',')[1] || '';
  // ملاحظة: لا نقل للـAI «اكتب فارغ» لأنه كان يرجّع كلمة "فارغ" حرفياً
  // كقيمة نصية، فتظهر في الجدول. نطلب سلسلة فارغة "" أو الرقم 0 فقط.
  const prompt = `أنت محلل إيصالات تحويل بنكي. استخرج البيانات من هذا الإيصال وأرجع JSON فقط بدون أي نص إضافي بهذا الشكل:
{"isReceipt":true,"date":"YYYY-MM-DD","operationType":"حوالة صادرة أو واردة","senderName":"اسم المحوِّل","senderAccount":"رقم الحساب","amount":0,"recipientName":"اسم المستلم","recipientAccount":"رقم حساب المستلم","referenceNumber":"رقم المرجع"}
قواعد صارمة:
- "isReceipt": أرجع true إذا كانت الصورة إيصال/سند تحويل أو عملية مالية بنكية، أو إذا وجدت أي مبلغ مالي أو رقم حساب/آيبان أو رقم مرجع عملية أو أي إشارة لتحويل/دفع. عند الشك أرجع true. لا ترجع false إلا إذا كنت متأكداً تماماً أنها صورة غير مالية (مبنى أو عقار أو أعمال إنشائية أو شخص أو منظر)، وفي هذه الحالة فقط اترك بقية الحقول فارغة.
- إذا لم تجد قيمة نصية أرجع سلسلة فارغة "" (لا تكتب "فارغ" ولا "غير محدد" ولا "—").
- إذا لم تجد المبلغ أرجع 0.
- التاريخ بصيغة YYYY-MM-DD ميلادي. إذا التاريخ هجري حوّله للميلادي.
- اقرأ الأسماء والأرقام بدقة حتى لو كانت بخط صغير أو ضمن صورة شاشة جوال.
أرجع JSON فقط بدون شرح.`;
  const res = await fetch('/api-dev-server/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: [
      { type: 'text', text: prompt },
      { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } },
    ]}] }),
  });
  if (!res.ok) {
    if (opts.throwOnFailure) {
      let detail = '';
      try { detail = String((await res.json())?.error || ''); } catch { /* body not JSON */ }
      throw new Error(`فشل طلب استخراج الإيصال (HTTP ${res.status})${detail ? ` — ${detail}` : ''}`);
    }
    return {};
  }
  const data = await res.json();
  const match = (data.reply || '{}').match(/\{[\s\S]*\}/);
  if (!match) {
    if (opts.throwOnFailure) throw new Error('تعذّر قراءة رد الذكاء الاصطناعي للإيصال');
    return {};
  }
  try {
    const p = JSON.parse(match[0]);
    // عقّم كل قيمة نصية: تجاهل أي شكل من أشكال "فارغ" أو placeholders.
    const EMPTY_TOKENS = new Set(['', 'فارغ', 'غير محدد', 'غير معروف', 'لا يوجد', 'لايوجد', '-', '—', '–', 'null', 'undefined', 'n/a', 'na', 'none']);
    const clean = (v: unknown): string => {
      if (v === null || v === undefined) return '';
      const s = String(v).trim();
      return EMPTY_TOKENS.has(s.toLowerCase()) ? '' : s;
    };
    return {
      isReceipt: typeof p.isReceipt === 'boolean' ? p.isReceipt : undefined,
      // ZERO-FABRICATION: return what the AI actually read. Empty stays empty —
      // do NOT default a missing date to "today" or a missing type to "صادرة"
      // here. The legacy manual-upload / Drive-import callers apply their own
      // `|| today` fallback at their call sites (intentional, unchanged); the
      // background bulk engine relies on these staying empty so a skeletal row
      // is never filled with invented data.
      date: clean(p.date),
      operationType: clean(p.operationType),
      senderName: clean(p.senderName),
      senderAccount: clean(p.senderAccount),
      amount: Number(p.amount) || 0,
      recipientName: clean(p.recipientName),
      recipientAccount: clean(p.recipientAccount),
      referenceNumber: clean(p.referenceNumber),
    };
  } catch {
    if (opts.throwOnFailure) throw new Error('رد الذكاء الاصطناعي للإيصال غير صالح');
    return {};
  }
}

// Build a meaningful filename from the receipt's extracted fields, e.g.
//   "إيصال - أحمد محمد - 2,500 ر.س - 2026-04-15.pdf"
// Falls back gracefully when fields are missing. Preserves the original
// extension if known; defaults to .pdf.
export function smartReceiptName(
  r: Pick<ReceiptRow, 'senderName' | 'recipientName' | 'amount' | 'date' | 'documentName' | 'referenceNumber'>,
): string {
  const orig = (r.documentName || '').trim();
  const extMatch = orig.match(/\.([a-zA-Z0-9]{2,5})$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'pdf';

  const sanitize = (s: string) => s.replace(/[\/\\?%*:|"<>]/g, '').trim();
  const sender = sanitize(r.senderName || '');
  const recipient = sanitize(r.recipientName || '');
  // للإيصال = اسم المُحوَّل له (المستلم) أولاً، ثم المُحوِّل كاحتياط.
  const party = recipient || sender || 'غير محدد';
  const amount = r.amount > 0 ? new Intl.NumberFormat('en-US').format(r.amount) : '';
  const date = (r.date || '').slice(0, 10);

  const parts = ['إيصال', party];
  if (amount) parts.push(`${amount} ر.س`);
  if (date) parts.push(date);
  if (!sender && !recipient && !amount && !date && r.referenceNumber) {
    parts.push(`#${sanitize(r.referenceNumber)}`);
  }
  return `${parts.join(' - ')}.${ext}`;
}
