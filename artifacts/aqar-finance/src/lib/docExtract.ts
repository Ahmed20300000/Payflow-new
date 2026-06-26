// ── Document AI extraction (shared) ───────────────────────────────────────
// Extracted from SmartDocs.tsx so other pages (notably the Guardianship
// Payments page) can reuse the exact same vision/text → structured-fields
// pipeline. Keeping a single implementation avoids prompt drift and means
// improvements in one place benefit every consumer.
//
// Usage:
//   import { processOne, extractedToPayment } from '@/lib/docExtract';
//   const data = await processOne(file);
//   const patch = extractedToPayment(data);

import * as pdfjsLib from 'pdfjs-dist';
import { fileExtension } from '@/lib/smartDocs';
import type { GuardianshipPayment, PaymentCategoryId } from '@/lib/guardianship';

// pdfjs needs its worker URL set before any getDocument() call. Setting it
// here covers any consumer of this module (SmartDocs, Tenants, Guardianship).
pdfjsLib.GlobalWorkerOptions.workerSrc = import.meta.env.BASE_URL + 'pdf.worker.min.mjs';

// ── Number / money parsing ────────────────────────────────────────────────
// Parse a numeric string from any locale (English, Arabic-Indic ٠-٩,
// Eastern-Arabic ۰-۹, with comma- or dot-decimal). Returns 0 on failure.
//
// Examples that must round-trip correctly:
//   "1,000.50"      → 1000.5   (US)
//   "1.234,56"      → 1234.56  (DE / many AR contexts)
//   "١٬٢٣٤٫٥٠"     → 1234.5   (Arabic-Indic)
//   "1234٫50 ر.س"  → 1234.5   (mixed Latin digits + Arabic decimal mark)
//   "SAR 2,500"    → 2500
//   "(123.45)"     → -123.45  (accounting-style negatives)
export function parseLocaleNumber(raw: string): number {
  if (!raw) return 0;
  let s = raw.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  s = s.replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
  s = s.replace(/\u066B/g, '.').replace(/\u066C/g, ',');
  const negative = /^\s*\(.*\)\s*$/.test(s) || /^\s*-/.test(s);
  s = s.replace(/(?<!\d)[.,]|[.,](?!\d)/g, '');
  s = s.replace(/[^\d.,]/g, '');
  if (!s) return 0;
  const dots   = (s.match(/\./g) || []).length;
  const commas = (s.match(/,/g)  || []).length;
  let normalized: string;
  if (dots > 0 && commas > 0) {
    if (s.lastIndexOf('.') > s.lastIndexOf(',')) {
      normalized = s.replace(/,/g, '');
    } else {
      normalized = s.replace(/\./g, '').replace(',', '.');
    }
  } else if (dots === 0 && commas === 0) {
    normalized = s;
  } else {
    const sep = dots > 0 ? '.' : ',';
    const count = dots > 0 ? dots : commas;
    const trailing = s.length - s.lastIndexOf(sep) - 1;
    const isThousands = count > 1 || trailing === 3;
    if (isThousands) {
      normalized = s.split(sep).join('');
    } else {
      normalized = sep === '.' ? s : s.replace(',', '.');
    }
  }
  const n = parseFloat(normalized);
  if (!Number.isFinite(n)) return 0;
  return negative && n > 0 ? -n : n;
}

// Format an amount + currency for display, e.g. (1000.5, "SAR") → "1,000.50 ر.س".
export function formatMoney(amount: number, currency?: string): string {
  const cur = (currency || 'SAR').toUpperCase();
  const symbol: Record<string, string> = {
    SAR: 'ر.س', AED: 'د.إ', EGP: 'ج.م', KWD: 'د.ك', BHD: 'د.ب',
    USD: '$',   EUR: '€',   GBP: '£',
  };
  const n = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(amount);
  const sym = symbol[cur] || cur;
  return `${n} ${sym}`;
}

// ── File reading helpers ──────────────────────────────────────────────────
export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload  = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
}

// Inverse of fileToDataUrl — used by the bulk re-process flow to feed an
// already-stored blob back through the upload pipeline.
export async function dataUrlToFile(dataUrl: string, filename: string, mime: string): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], filename, { type: mime || blob.type || 'application/octet-stream' });
}

export function fileToText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload  = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsText(file);
  });
}

// Render a single PDF page to a JPEG data URL. Kept for callers that need
// a thumbnail of just the cover page (e.g. preview tiles).
export async function pdfPageToDataUrl(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const pdf    = await pdfjsLib.getDocument({ data: buffer }).promise;
  return await renderPdfPageToDataUrl(pdf, 1, 2);
}

// Internal: render a specific page of an already-loaded PDF document at the
// given scale. Higher scale = clearer Arabic glyphs for the vision model
// (small diacritics get crushed at scale ≤ 1.5).
async function renderPdfPageToDataUrl(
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
  return canvas.toDataURL('image/jpeg', 0.85);
}

// Pull embedded text out of a PDF using pdfjs's text layer. Most PDFs
// produced by email clients, Word, Pages, and even WhatsApp share-as-PDF
// have a real text layer — extracting it directly is *vastly* more
// reliable than OCRing a rasterised page (no lost diacritics, no garbled
// Arabic, no 5x latency). Returns '' for image-only / scanned PDFs so the
// caller can fall back to vision OCR.
async function pdfToEmbeddedText(
  pdf: pdfjsLib.PDFDocumentProxy,
  maxPages: number,
): Promise<string> {
  const pageCount = Math.min(pdf.numPages, maxPages);
  const blocks: string[] = [];
  for (let i = 1; i <= pageCount; i++) {
    const page = await pdf.getPage(i);
    const tc   = await page.getTextContent();
    // pdfjs returns each text item as { str, transform[6], hasEOL? }.
    // Reconstruct line breaks via a two-signal heuristic so the output
    // stays readable even when `hasEOL` is unset (older / non-standard
    // PDF producers leave it false on every item, which would otherwise
    // collapse the entire page into one line):
    //   1. `hasEOL === true` → definitive line break.
    //   2. y-coordinate (transform[5]) drops by more than half the item
    //      height vs. the previous item → new visual line.
    const lines: string[] = [];
    let current = '';
    let prevY: number | null = null;
    for (const it of tc.items) {
      const item = it as {
        str?: string;
        hasEOL?: boolean;
        height?: number;
        transform?: number[];
      };
      if (typeof item.str !== 'string') continue;
      const y = item.transform?.[5];
      const h = item.height ?? 12;
      const yDelta = prevY != null && typeof y === 'number' ? Math.abs(prevY - y) : 0;
      const lineBreakByPosition = prevY != null && typeof y === 'number' && yDelta > h * 0.5;
      if (lineBreakByPosition && current) {
        lines.push(current);
        current = '';
      }
      current += item.str;
      if (item.hasEOL) {
        lines.push(current);
        current = '';
        prevY = null;
      } else if (typeof y === 'number') {
        prevY = y;
      }
    }
    if (current) lines.push(current);
    const pageText = lines
      .map((l) => l.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
      .trim();
    if (pageText) blocks.push(`--- صفحة ${i} ---\n${pageText}`);
  }
  return blocks.join('\n\n').trim();
}

// Heuristic: a PDF text layer is "useful" if it has at least 60 chars OR
// contains a minimum density of Arabic / Latin word characters. The 200-char
// gate was too aggressive — short but perfectly-extracted receipts (e.g.
// "إيصال 250 ر.س — تحويل من فهد") would have been unnecessarily OCRed,
// trading perfect text for fuzzy vision output.
function isPdfTextLayerUseful(text: string): boolean {
  const t = (text || '').trim();
  if (t.length >= 60) return true;
  // Need at least 6 letter-like characters in any script — filters out
  // PDFs whose only "text" is a page-number footer like "1/3".
  const letterCount = (t.match(/[\p{Letter}]/gu) || []).length;
  return letterCount >= 6;
}

// ── AI extraction ─────────────────────────────────────────────────────────
export type ContentType = 'email' | 'whatsapp' | 'finance' | 'agreement' | 'doc' | 'other';

// One party in an agreement / contract — e.g.
//   { name: "أحمد عبدالله", role: "الطرف الأول — البائع" }
//   { name: "شركة التطوير العقاري", role: "الطرف الثاني — المشتري" }
export type AgreementParty = { name: string; role: string };

export type Extracted = {
  contentType: ContentType;
  title: string; entity: string; sender: string; recipient: string;
  date: string; summaryAr: string; summaryEn: string;
  alerts: string[];
  // Optional transaction fields — populated when the document is a payment,
  // transfer, receipt, etc. Left empty/zero for non-financial documents.
  operationType: string;
  amount: number;
  currency: string;
  // Agreement-specific structured fields. Populated only when
  // contentType === 'agreement'. Left empty for everything else.
  parties: AgreementParty[];
  companyName: string;
};

export const EMPTY_EXTRACTED: Extracted = {
  contentType: 'other',
  title: '', entity: '', sender: '', recipient: '',
  date: '', summaryAr: '', summaryEn: '',
  alerts: [],
  operationType: '', amount: 0, currency: '',
  parties: [], companyName: '',
};

// Single self-classifying prompt — works for vision (images / PDF pages)
// and text input.
export const PROMPT_TEMPLATE = `أنت محلل مستندات أعمال خبير. ستستلم محتوى مستند (إيميل، محادثة واتساب، عقد/اتفاقية، تقرير مالي/موازنة، صورة وثيقة، أو غيره).

⚠️ قواعد ذهبية فوق كل شيء (لا تتجاوزها أبداً):

[الترجمة الإلزامية] — إذا كان أي جزء من المحتوى الأصلي بلغة غير العربية (إنجليزية، فرنسية، أوردو، هندية، …) فيجب ترجمة كل النص إلى عربية فصيحة طبيعية مهنية أثناء التفريغ. هذا يشمل: عنوان الإيميل (Subject)، نص الإيميل، التوقيعات، التحيات، الكلمات المفتاحية، حتى التعليقات. **لا تكتب نصاً أصلياً بالإنجليزية في الحقول العربية**. الاستثناء الوحيد: أسماء الأعلام والشركات والروابط (URLs) وأسماء الملفات وعناوين البريد الإلكتروني وأرقام الجوال — هذه أبقها بحروفها الأصلية. إذا كان النص أصلاً بالعربية فاكتبه كما هو دون تعديل أسلوبي.

**استثناء خاص لمحادثات الواتساب (contentType="whatsapp")**: المحادثات قد تُستخدم كدليل قضائي، لذلك القاعدة المركّبة التالية إلزامية:
   • الرسائل **العربية** تُنسخ **حرفياً كما هي** بدون أي تعديل أسلوبي أو تفصيح أو تصحيح إملائي أو تعديل علامات ترقيم — حتى لو كانت عامية.
   • الرسائل **الإنجليزية أو بأي لغة أخرى** تُترجم إلى **عربية طبيعية** بنفس مستوى ولهجة الرسائل العربية المجاورة في نفس المحادثة (عامية تُترجم لعامية، فصحى تُترجم فصحى) — حتى يستطيع القاضي قراءة المحادثة كاملة بالعربية. لا تُبقِ نصاً إنجليزياً داخل أسطر الرسائل.
   • أسماء الأعلام والشركات والملفات والروابط (مثل "Botim"، "Hesham FFS Calculation.pdf") تبقى بحروفها اللاتينية الأصلية حتى داخل الرسائل المترجمة.
هذا الاستثناء يلغي شرط "الفصحى المهنية" من قاعدة [الترجمة الإلزامية] لمحادثات الواتساب فقط. راجع قسم "محادثة واتساب" أدناه للقواعد التفصيلية.

[التاريخ الحقيقي للمستند] — حقل "date" هو **التاريخ الفعلي للمستند نفسه** (تاريخ كتابة الإيميل، تاريخ المحادثة، تاريخ توقيع العقد، تاريخ إصدار الفاتورة، …) **بصيغة YYYY-MM-DD ميلادية فقط**. ابحث عنه في:
   - ترويسة الإيميل: حقل "Date" / "Sent" / "التاريخ" / "أُرسل في".
   - رأس صفحة الواتساب أو الفواصل بين الرسائل (مثل "Today", "Yesterday", "Sun, 29 Mar", "أمس", "الأحد 29 مارس") — استنتج السنة من السياق.
   - ختم/تاريخ التوقيع في العقود والفواتير والإيصالات.
   - الطوابع الزمنية المرئية في الصور (top status bar للهاتف، أو timestamp مدمج).
   إذا كان التاريخ هجرياً حوّله للميلادي. **ممنوع** إرجاع تاريخ اليوم الحالي أو تاريخ رفع الملف كقيمة افتراضية. إذا تعذّر استخراج التاريخ تماماً من المحتوى، اترك الحقل فارغاً "" — ولا تخمّن.

[القراءة الكاملة] — اقرأ المحتوى كاملاً قبل التفريغ، بما في ذلك جميع الصفحات وكل فقاعات المحادثة وكل سلاسل الردود.

مهمتك:
1) صنّف نوع المحتوى في حقل "contentType" بأحد القيم:
   "email" | "whatsapp" | "finance" | "agreement" | "doc" | "other"

   - استخدم "agreement" لأي عقد أو اتفاقية أو مذكرة تفاهم أو "Memorandum of Understanding" / "MOU" / "Contract" / "Agreement" / "اتفاقية" / "عقد" / "مذكرة" / "تعهد" بين طرفين أو أكثر.
   - "email" — لأي رسالة إلكترونية أو **سكرين شوت لإيميل** من Gmail/Outlook/Apple Mail/Hotmail/Yahoo/أي تطبيق بريد. علامات تعريفية: ترويسة فيها From/To/Subject/Date (أو من/إلى/الموضوع/التاريخ)، أو وجود عنوان بريد إلكتروني، أو أيقونات Reply/Forward/Archive، أو زر "Compose"، أو صورة شخصية دائرية مع اسم بجانبها يليها فقرة نصية.
   - "whatsapp" لمحادثات الواتساب، "finance" للتقارير المالية والموازنات.
   - "doc" / "other" لكل ما عدا ذلك.

2) استخرج: العنوان، الجهة، المرسل، المستلم، التاريخ.
   - التاريخ بصيغة YYYY-MM-DD. إذا لم يكن صريحاً، استنتجه من الطوابع الزمنية في المحادثة، أو من سياق المحتوى (مثل "أمس"، "الأسبوع الماضي")، أو من ترويسات الإيميل.
   - لا تترك التاريخ فارغاً إلا إذا تعذّر الاستنتاج تماماً.

3) "summaryAr" — اتبع القاعدة المناسبة لنوع المحتوى. **قاعدة عامة فوق كل شيء**: إذا كان المحتوى الأصلي بأي لغة غير العربية (إنجليزية، فرنسية، أوردو، إلخ) فيجب **ترجمة كل النص الأصلي إلى عربية طبيعية ومحترفة** — لا تكتفِ بالملخص. الترجمة الكاملة هي الافتراضي.

   ▸ إيميل (email):
     **استخرج أولاً ترويسة الإيميل بدقة قبل أي شيء آخر:**
     - حقل **العنوان (title)** = موضوع الإيميل بالضبط كما يظهر في خانة Subject / الموضوع. ترجمه للعربية إذا كان بالإنجليزية. **ممنوع** ترك العنوان فارغاً أو كتابة اسم الملف (مثل "IMG_4950") — إذا تعذّر قراءة الموضوع تماماً، ابتكر عنواناً مختصراً (5-10 كلمات) يلخّص فحوى الإيميل.
     - حقل **المرسل (sender)** = اسم المرسل من حقل "From" / "من" (الاسم وليس البريد الإلكتروني وحده). إن لم يظهر إلا البريد، استخدم البريد كاسم.
     - حقل **المستلم (recipient)** = اسم/أسماء المستلمين من حقل "To" / "إلى". إذا تعدد المستلمون، اذكر الأول وأضف "وآخرون".
     - حقل **التاريخ (date)** = تاريخ إرسال الإيميل بصيغة YYYY-MM-DD.
     - عناوين البريد وأرقام الهواتف إذا ظهرت في التوقيع أو الترويسة، اذكرها داخل سطور الترويسة في "summaryAr" بين قوسين بجانب الاسم.

     **في حالة الإيميلات المُعاد توجيهها (Forwarded) أو سلاسل الردود (Threaded / Reply Chain)** التي تحتوي على عدة كتل ترويسة (From/To/Subject/Date) متعاقبة:
     - استخدم بيانات **الإيميل العلوي/الأحدث** (الذي تم فتحه فعلياً) لحقول title, sender, recipient, date.
     - النصوص المقتبسة الأقدم اذكرها داخل "summaryAr" بعد جسم الإيميل الحالي تحت عنوان فرعي: "--- رسائل سابقة مقتبسة ---" مع ترجمتها للعربية أيضاً.
     - **لا** تجعل عناوين الإيميلات السابقة المقتبسة تُلغي بيانات الإيميل العلوي.

     **حقل التفاصيل (summaryAr) — صيغة إلزامية للإيميل (ممنوع منعاً باتاً تركه فارغاً)**:
     السطر الأول: المرسل: <اسم المرسل> <البريد إن ظهر بين قوسين>
     السطر الثاني: المستلم: <اسم المستلم> <البريد إن ظهر بين قوسين>
     السطر الثالث: التاريخ: <التاريخ كما يظهر في الإيميل>
     السطر الرابع: الموضوع: <موضوع الإيميل>
     ثم سطر فارغ.
     ثم سطر مفرد: نص الرسالة:
     ثم سطر فارغ.
     ثم **نص الإيميل كاملاً** مترجماً للعربية الفصيحة الطبيعية المهنية (لا ملخص مختصر). احتفظ بالفقرات والأسطر الفاصلة كما في الأصل. إذا كان النص أصلاً بالعربية فاكتبه كما هو منسّقاً. أبقِ أسماء الأعلام والشركات والمنتجات والروابط وأسماء الملفات بحروفها اللاتينية. إذا انتهى الإيميل بتوقيع (Best regards, …) ترجم التوقيع أيضاً.

     **قاعدة قطعية**: لا تُرجِع أبداً قيمة summaryAr فارغة "" أو ناقصة لإيميل. إذا كان نص الإيميل قصيراً (سطر واحد فقط) فاكتبه كاملاً مترجماً. إذا تعذّرت قراءة جزء من النص بسبب جودة الصورة فاكتب ما تمكنت من قراءته كاملاً مع وضع [...] مكان الأجزاء غير الواضحة — لا تُسلّم summaryAr فارغاً.

     **ملاحظة على تمثيل الأسماء**: الأسماء الأجنبية (English/French personal names، شركات أجنبية، منتجات، روابط، أسماء ملفات) تبقى بحروفها اللاتينية. أمّا أسماء الأعلام العربية المكتوبة بحروف لاتينية في النص الأصلي (مثل "Mutab Alhamr" أو "Noura Alqarni") فأعِدها إلى صورتها العربية الطبيعية ("متعب الحمر"، "نوره القرني") لأنها أسماء عربية أصلاً.

     **مثال محسوم (إيميل إنجليزي يجب إخراجه مترجماً بالكامل في summaryAr)**:
       النص الأصلي للإيميل:
         From: Mutab Alhamr <muteb.hamr@ghazzawilawfirm.com>
         To: Noura Ali Alqarni <noralqarni08@hotmail.com>
         Date: April 19, 2026
         Subject: Follow-up on Pending Settlement Agreement

         Dear Noura,
         I hope this message finds you well. I am following up regarding the settlement
         agreement we discussed last week. We are still awaiting the signed copy from
         your side to proceed with the next steps. Kindly let me know the expected
         timeline so we can update our records accordingly.

         Best regards,
         Mutab Alhamr
         Ghazzawi Law Firm

       ناتج summaryAr الصحيح (ترجمة كاملة، ليست ملخصاً):
         المرسل: متعب الحمر (muteb.hamr@ghazzawilawfirm.com)
         المستلم: نوره علي القرني (noralqarni08@hotmail.com)
         التاريخ: 2026-04-19
         الموضوع: متابعة بخصوص اتفاقية التسوية المعلّقة

         نص الرسالة:

         عزيزتي نوره،
         أتمنى أن يصلك هذا الإيميل وأنتِ بخير. أتابع معكم بخصوص اتفاقية التسوية التي
         ناقشناها الأسبوع الماضي. ما زلنا في انتظار النسخة الموقّعة من جانبكم
         للمضي في الخطوات التالية. أرجو إفادتي بالموعد المتوقّع حتى نُحدّث سجلاتنا
         وفقاً لذلك.

         مع أطيب التحيات،
         متعب الحمر
         Ghazzawi Law Firm

   ▸ محادثة واتساب (whatsapp):
     **حدّد المتحدثين أولاً**: اسم جهة الاتصال يظهر عادةً في أعلى الشاشة بجانب صورة الملف الشخصي (مثلاً "Mr. Roy" أو "أحمد"). الفقاعات الخضراء على اليمين هي رسائل صاحب الجهاز (المرسل/المستخدم)، والفقاعات الرمادية على اليسار هي رسائل الطرف الآخر (جهة الاتصال). إذا كان اسم صاحب الجهاز غير ظاهر بوضوح، استنتجه من سياق الرسائل (مثلاً إذا قال الطرف الآخر "Hi Majed" فالمستخدم اسمه ماجد) أو استخدم "أنا" كاسم بديل.

     **حقول المرسل/المستلم (قاعدة موحّدة لحقل sender/recipient JSON ولسطور "المرسل/المستلم" داخل summaryAr)**: ضع اسم **جهة الاتصال** (الطرف الآخر، فقاعاته الرمادية) في "sender" دائماً، واسم **صاحب الجهاز** (فقاعاته الخضراء) في "recipient" دائماً — بصرف النظر عمن بدأ الموضوع أو من أرسل الرسالة الأولى. هذا التطابق إلزامي بين JSON والسطور الموجودة في summaryAr. **في المحادثات الجماعية**: ضع اسم المجموعة في "sender" (مثلاً "مجموعة لجنة الإيجار") وفي "recipient" اكتب "أعضاء المجموعة". احرص داخل نص المحادثة على إبقاء كل اسم متحدث فعلي كما يظهر في كل رسالة.

     **عنوان الرسالة (title)**: ابتكر عنواناً وصفياً (8-18 كلمة بالعربية) يلخّص موضوع المحادثة بدقّة مع ذكر الأشخاص والقضية المحورية، **وإذا ظهر في المحادثة مبلغ مالي أو رقم مرجعي مهم اذكره داخل قوسين في العنوان** — أمثلة:
       • "مماطلة السيد/ روي شقرة بعد حصوله على توقيع أحمد الجهني على اتفاقية مستحقات أحمد"
       • "اعتذار روي عن الرد بسبب وعكة صحية ومراجعته للمستشفى"
       • "قيام روي شقرة بإرسال اتفاقية مستحقات الموظف هشام بمبلغ (14,364 ريال)"
     لا تكتب أبداً "محادثة واتساب" أو عنواناً عاماً مبهماً.

     **التفاصيل (summaryAr) — صيغة إلزامية يجب اتباعها حرفياً**:
     السطر الأول: الموضوع: <نفس عنوان title بالضبط — يظهر مرة واحدة فقط في أول السطر الأول، ممنوع تكراره أو ذكره مرة ثانية في أي موضع لاحق>
     سطر فارغ.
     السطر الثالث: المرسل: <نفس قيمة حقل sender أعلاه — جهة الاتصال (الفقاعة الرمادية)>
     السطر الرابع: المستلم: <نفس قيمة حقل recipient أعلاه — صاحب الجهاز (الفقاعة الخضراء)>
     سطر فارغ.
     سطر مفرد يحتوي فقط على الفاصل: ⸻
     سطر فارغ.
     سطر مفرد: نص المحادثة (مترجم):
     سطر فارغ.
     ثم اعرض المحادثة **مجمّعة بالمتحدث** بهذا الشكل بالضبط:
       <اسم المتحدث>:
       * <الرسالة الأولى>
       * <الرسالة الثانية>
       * <الرسالة الثالثة>

       <اسم المتحدث الآخر>:
       * <الرسالة الأولى>
       * <الرسالة الثانية>

     قواعد التجميع الإلزامية:
     - اسم المتحدث على سطر مستقل ينتهي بنقطتين رأسيتين ":" بدون أي نص بعدها.
     - كل رسالة على سطر مستقل تبدأ بنجمة + مسافة "* " ثم نص الرسالة. **لا** تضع نقطتين بين النجمة والنص.
     - الرسائل المتتالية من نفس المتحدث تُجمع تحت اسمه مرة واحدة، كل رسالة كنقطة "* " منفصلة، بدون تكرار اسمه.
     - عند تغيّر المتحدث: اترك **سطراً فارغاً واحداً** ثم اكتب اسم المتحدث الجديد على سطر مستقل ثم نقاطه.
     - **العربي يبقى حرفياً، الإنجليزي يُترجم للعربي** (قاعدة مزدوجة):
         • إذا كانت الرسالة مكتوبة أصلاً بالعربية: انسخها **حرفياً كما هي بدون تغيير حرف واحد** — لا تُحسّن الصياغة، لا تُفصِّحها، لا تُعدّل علامات الترقيم، حتى لو كانت عامية أو فيها أخطاء إملائية.
         • إذا كانت الرسالة بالإنجليزية أو لغة أخرى: **ترجمها إلى عربية طبيعية** بنفس مستوى ولهجة الرسائل العربية المجاورة في نفس المحادثة (إذا كان المحاور يكتب عامية سعودية فترجم بنفس النَفَس، وإذا يكتب فصيحاً فترجم فصيحاً). أمثلة محسومة من محادثة Mr Roy ↔ هشام عبر Botim:
             "Let me try botim" → دعني أجرب تطبيق "Botim".
             "OK" → حسنًا.
             "Let me know if you think something is missing" → أخبرني إذا كنت ترى أن هناك شيئًا ناقصًا.
             "Sure 🙏" → بالتأكيد.
             "Called you to see if correct?" → اتصلت بك للتأكد، هل هو صحيح؟
             "Is it missing anything?" → هل يوجد أي شيء ناقص؟
             "Allow me some time to review; I'm currently in a long call and haven't opened it yet" → اسمح لي ببعض الوقت للمراجعة، أنا حاليًا في مكالمة طويلة ولم أقم بفتح الملف بعد.
             "Ok" → حسنًا.
             "Let me know" → أخبرني.
         **ممنوع** ترك أي جملة إنجليزية بدون ترجمة داخل أسطر الرسائل.
     - أبقِ أسماء الأعلام والشركات والملفات (مثل "Botim" أو "Hesham FFS Calculation.pdf") بحروفها اللاتينية الأصلية حتى داخل الرسائل المترجمة، لكن ترجم باقي الجملة.
     - **معالجة المرفقات (ملف PDF / صورة / فيديو / صوت / مستند داخل المحادثة)**: تعامل مع كل مرفق كرسالة منفصلة من المتحدث الذي أرسله. هذا **استثناء صريح** من قاعدة "كل رسالة سطر واحد فقط" — يُسمح للمرفق باستخدام **سطرين**: السطر الأول يبدأ بـ "* " ويذكر اسم الملف، والسطر الثاني (اختياري) يكون مُزاحاً بأربع مسافات ويحوي وصفاً للمحتوى داخل قوسين. الصيغة بالحرف:
         * أرسل ملف بعنوان: <اسم الملف كما يظهر بحروفه الأصلية مع امتداده>
             (يتضمن <وصف موجز للمحتوى المتوقع مستنبط من اسم الملف وسياق المحادثة، 5-12 كلمة>).
       مثال محسوم (انسخ هذا التنسيق بالضبط عند ظهور مرفق PDF بعنوان "Hesham FFS Calculation.pdf" من المتحدث Roy):
         روي شقرة:
         * أرسل ملف بعنوان: Hesham FFS Calculation.pdf
             (يتضمن احتساب مستحقات الموظف هشام).
       استخدم نوع المرفق المناسب: "أرسل ملف" للمستندات، "أرسل صورة" للصور، "أرسل تسجيلاً صوتياً" للصوت، "أرسل مقطع فيديو" للفيديو، "أرسل جهة اتصال" لبطاقة جهة الاتصال، "أرسل موقعاً" للموقع الجغرافي. إذا تعذّر استنباط محتوى الملف من اسمه أو السياق، احذف سطر الوصف بالقوسين تماماً واكتفِ بالسطر الأول — ولا تخمّن.
     - تجاهل الطوابع الزمنية الفردية (9:29 AM, 1:15 PM) داخل المتن — استخرج التاريخ الإجمالي في حقل "date" المنفصل. إذا ظهرت سنة كاملة في أي مكان (شريط الحالة، طابع زمني مدمج، نص رسالة) استخدمها. إذا لم تظهر السنة إطلاقاً (مثلاً "Mon, 30 Mar" فقط بدون سياق سنة)، اترك "date" فارغاً "" — لا تخمّن.
     - تجاهل علامات القراءة المكررة (✓✓) وكلمة "Edited" وأيقونات الإيموجي البحتة المنفردة.

   ▸ تقرير مالي / موازنة (finance):
     ملخص مالي احترافي يتضمن (بحسب المتاح): إجمالي الإيرادات، إجمالي المصروفات، صافي الربح/الخسارة، أهم البنود، نسب التغير أو الفروقات. استخدم تعدادات نقطية بسيطة بدون أسطر فارغة بينها.

   ▸ عقد / اتفاقية (agreement):
     ملخص قصير في 3-6 أسطر يغطي: موضوع الاتفاقية، الالتزامات الأساسية لكل طرف، المدة، أي مقابل مالي إن وجد، تاريخ السريان والانتهاء. لا تكرر هنا أسماء الأطراف بصيغة قائمة — فهذه تذهب في حقل "parties" المنفصل.

   ▸ مستند آخر (doc / other) — يشمل: الخطابات الرسمية (خطاب، رسالة رسمية، Official Letter)، المذكرات الداخلية، التعاميم، الإفادات، الشهادات، التقارير غير المالية، أوامر الدفع، الإشعارات القضائية، أي مستند منسّق على ورق رسمي:

     **تصنيف فرعي**: إذا كان المستند **خطاباً رسمياً** (يحتوي على ترويسة جهة مصدِرة + سطر "إلى/إلى السادة" + موضوع + جسم + توقيع/ختم) فعامله كإيميل من حيث استخراج البيانات والترجمة الكاملة:
     - حقل **entity** = اسم الجهة المُصدِرة للخطاب (الموجودة في الترويسة/الـletterhead).
     - حقل **sender** = اسم وصفة الموقّع على الخطاب من أسفله (مثلاً "د. محمد العتيبي — مدير عام مكتب المراجع المالي"). إن لم يظهر اسم شخصي، اكتب اسم الجهة المُصدِرة.
     - حقل **recipient** = الاسم/الجهة المخاطَبة بعد "إلى السادة" / "Attention" / "To" (مثلاً "السادة شركة الغزاوي المحدودة"). إن تعدّد المخاطَبون اذكر الأول وأضف "وآخرون".
     - حقل **title** = موضوع الخطاب الفعلي بالضبط كما يظهر بعد كلمة "الموضوع:" / "Re:" / "Subject:" (لا تكتب "خطاب" أو وصفاً عاماً).
     - حقل **date** = التاريخ الموجود في رأس الخطاب أو بجانب التوقيع.

     **حقل التفاصيل (summaryAr) — صيغة إلزامية للخطاب (ممنوع منعاً باتاً تركه فارغاً)**:
     السطر الأول: المُرسِل: <اسم الجهة المُصدِرة>
     السطر الثاني: الموقّع: <اسم وصفة الموقّع إن وُجد>
     السطر الثالث: المُرسَل إليه: <اسم الجهة المخاطَبة>
     السطر الرابع: التاريخ: <التاريخ كما يظهر>
     السطر الخامس: الموضوع: <موضوع الخطاب>
     ثم سطر فارغ.
     ثم سطر مفرد: نص الخطاب:
     ثم سطر فارغ.
     ثم **نص الخطاب كاملاً** مترجماً للعربية الفصيحة المهنية (لا ملخص مختصر). احتفظ بالفقرات. إذا كان النص أصلاً بالعربية فاكتبه كما هو منسّقاً. أبقِ أسماء الأعلام والشركات والأرقام بحروفها الأصلية. ترجم التحية والتوقيع أيضاً.

     **بقية أنواع المستندات** (تقارير غير مالية، شهادات، إفادات، تعاميم، …):
     اكتب في summaryAr نصاً منظماً يبدأ بسطور التعريف المتاحة (الجهة، التاريخ، الموضوع، الأطراف) ثم سطر "محتوى المستند:" ثم النص الكامل مترجماً للعربية إذا كان أصله أجنبياً، أو ملخصاً وافياً (لا أقل من 6 أسطر) يغطي الموضوع والأطراف والقرار/المطلوب والمواعيد إن كان أصلاً بالعربية.

     **قاعدة قطعية**: لا تُرجِع أبداً قيمة summaryAr فارغة "" أو ناقصة لأي مستند يحتوي على نص قابل للقراءة. إذا تعذّرت قراءة جزء بسبب جودة الصورة فاكتب ما تمكنت من قراءته كاملاً مع وضع [...] مكان الأجزاء غير الواضحة.

4) "summaryEn" — ترجمة/ملخص إنجليزي مختصر في 2-4 أسطر.

5) "alerts" — مصفوفة تنبيهات حرجة يحتاج المستخدم الانتباه لها (خسائر، تجاوزات في الميزانية، مواعيد عاجلة، التزامات قانونية، أرقام مقلقة، إلخ).
   - للتقارير المالية: أبرز أي خسارة، تأخر، تجاوز، أو اختلال نسبي.
   - للعقود: أبرز أي شرط جزائي ثقيل، تاريخ انتهاء قريب، أو التزام مفتوح.
   - للمستندات الأخرى: اتركها مصفوفة فارغة [] ما لم يكن هناك تحذير حقيقي.
   - كل تنبيه جملة واحدة قصيرة بالعربية.

6) "operationType" + "amount" + "currency" — املأها فقط إذا كان المستند معاملة مالية (إيصال سداد، حوالة بنكية، فاتورة، إيداع، شيك، ...). وإلا اتركها فارغة (operationType="" و amount=0 و currency="").

   قيم operationType المسموحة (اختر الأقرب، أو اكتب وصفاً عربياً مشابهاً):
   - "حوالة بنكية"  (Bank transfer / Sarie / IBAN)
   - "سداد فاتورة"  (SADAD / Bill payment / دفع فاتورة)
   - "إيصال استلام" (Receipt of payment)
   - "إيداع نقدي"   (Cash deposit)
   - "سحب نقدي"    (Cash withdrawal)
   - "شيك"         (Cheque)
   - "فاتورة"      (Invoice issued)
   - "أخرى"        (other financial doc)

   "amount" — رقم فقط (بدون فواصل ولا رمز عملة). استخدم القيمة الإجمالية للمعاملة (أو "Amount Value" / "Total" / "المبلغ الإجمالي" إن وجدت). اكتبه كرقم JSON صحيح مثل 1000.5 وليس كنص.

   "currency" — رمز العملة بثلاثة أحرف لاتينية: "SAR" / "USD" / "EUR" / "AED" / "EGP" / إلخ. الافتراضي "SAR" إذا كان واضحاً أنه ريال سعودي أو بالـ ر.س.

7) "parties" + "companyName" — املأهما فقط إذا كان contentType="agreement". وإلا اتركهما فارغين (parties=[] و companyName="").

   ▸ "parties" — مصفوفة من الأطراف. كل عنصر كائن JSON بالشكل:
     { "name": "اسم الطرف", "role": "صفته في الاتفاقية" }
     - "name": الاسم الكامل (شخص أو شركة) كما ورد في العقد بالعربية. ترجم الأسماء الأجنبية صوتياً إذا لزم لكن أبقها قابلة للقراءة.
     - "role": الصفة كما يصفها العقد، مثلاً: "الطرف الأول — البائع"، "الطرف الثاني — المشتري"، "المؤجر"، "المستأجر"، "الشاهد"، "الكفيل"، "الوكيل"، "المقاول"، "صاحب العمل".
     - أدرج كل الأطراف الفعليين (لا تتجاوز 6).

   ▸ "companyName" — الاسم التجاري الرئيسي للشركة المعنية بالاتفاقية إذا كان أحد الأطراف شركة (وليس شخصاً طبيعياً). إذا كان أكثر من طرف شركة، اختر أبرزهم. إذا كان كل الأطراف أفراداً اتركها "".

قواعد التنسيق الصارمة في summaryAr و summaryEn:
- لا تترك أبداً أكثر من سطر فارغ واحد متتابع.
- لا تبدأ ولا تنتهي بسطر فارغ.
- لا تكرر "الموضوع:" أكثر من مرة.
- اكتب الأرقام والإيميلات وأرقام الجوال بحروف لاتينية كما هي. **استثناء**: داخل أسطر نص محادثة الواتساب (contentType="whatsapp")، تُنسخ الأرقام والرموز داخل الرسائل العربية بنفس الخط الذي تظهر به في الصورة الأصلية بدون أي تحويل، حفاظاً على نسخ النص العربي حرفياً.

أرجع JSON صالحاً فقط، بدون أي نص قبله أو بعده، بهذا الشكل بالضبط (المثال أدناه JSON صحيح وقابل للتحليل، وحقل contentType يجب أن يحمل إحدى القيم الست المذكورة في الفقرة 1):
{
  "contentType": "doc",
  "title": "",
  "entity": "",
  "sender": "",
  "recipient": "",
  "date": "",
  "summaryAr": "",
  "summaryEn": "",
  "alerts": [],
  "operationType": "",
  "amount": 0,
  "currency": "",
  "parties": [],
  "companyName": ""
}
إذا لم تجد قيمة لحقل نصي اكتب "" — **باستثناء summaryAr** فيجب ألّا يكون فارغاً مطلقاً لأي مستند يحتوي على نص قابل للقراءة (راجع القواعد المفصّلة لكل نوع أعلاه). إذا لم تجد تنبيهات اكتب []. إذا لم تجد مبلغاً اكتب 0. إذا لم تجد أطرافاً اكتب []. التاريخ بصيغة "YYYY-MM-DD" أو سلسلة فارغة "".`;

export function safeJson(s: string): Partial<Extracted> {
  const m = (s || '').match(/\{[\s\S]*\}/);
  if (!m) return {};
  try { return JSON.parse(m[0]) as Partial<Extracted>; } catch { return {}; }
}

export function tidyMultiline(s: string): string {
  return (s || '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\s*\n+|\n+\s*$/g, '')
    .trim();
}

export function normalizeExtracted(raw: Partial<Extracted>): Extracted {
  const ct = (raw.contentType || '') as string;
  const valid: ContentType[] = ['email', 'whatsapp', 'finance', 'agreement', 'doc', 'other'];
  const contentType: ContentType = (valid as string[]).includes(ct)
    ? (ct as ContentType)
    : 'other';
  const alerts = Array.isArray(raw.alerts)
    ? raw.alerts.map((a) => String(a || '').trim()).filter(Boolean).slice(0, 8)
    : [];
  let amount = 0;
  const rawAmt: unknown = raw.amount;
  if (typeof rawAmt === 'number' && Number.isFinite(rawAmt)) {
    amount = rawAmt;
  } else if (typeof rawAmt === 'string') {
    amount = parseLocaleNumber(rawAmt);
  }
  let currency = String(raw.currency || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) currency = '';

  // Parties: only meaningful for agreements. Defensively coerce each entry
  // so a malformed AI response (string instead of object, missing fields)
  // doesn't crash the table. We cap at 8 to avoid pathologically long rows.
  const parties: AgreementParty[] = Array.isArray(raw.parties)
    ? raw.parties
        .map((p): AgreementParty | null => {
          if (!p || typeof p !== 'object') return null;
          const pp = p as { name?: unknown; role?: unknown };
          const name = String(pp.name || '').trim();
          const role = String(pp.role || '').trim();
          if (!name && !role) return null;
          return { name, role };
        })
        .filter((p): p is AgreementParty => p !== null)
        .slice(0, 8)
    : [];
  const companyName = String(raw.companyName || '').trim();

  return {
    contentType,
    title: (raw.title || '').trim(),
    entity: (raw.entity || '').trim(),
    sender: (raw.sender || '').trim(),
    recipient: (raw.recipient || '').trim(),
    date: (raw.date || '').trim(),
    summaryAr: tidyMultiline(raw.summaryAr || ''),
    summaryEn: tidyMultiline(raw.summaryEn || ''),
    alerts,
    operationType: (raw.operationType || '').trim(),
    amount,
    currency,
    parties,
    companyName,
  };
}

const AI_ENDPOINT = '/api-dev-server/api/ai/chat';

export async function extractFromImage(dataUrl: string): Promise<Extracted> {
  return extractFromImages([dataUrl]);
}

// Send one or more page images to the vision model in a single request.
// Used for multi-page PDFs that have no embedded text (scanned documents).
// All pages share the same prompt so the model treats them as one document.
export async function extractFromImages(dataUrls: string[]): Promise<Extracted> {
  if (dataUrls.length === 0) return { ...EMPTY_EXTRACTED };
  const content: Array<
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string } }
  > = [{ type: 'text', text: PROMPT_TEMPLATE }];
  if (dataUrls.length > 1) {
    content.push({
      type: 'text',
      text: `\n\nملاحظة: المستند مكوّن من ${dataUrls.length} صفحات مرفقة بالترتيب. اقرأ كل الصفحات قبل بناء الملخص، واعتبرها وثيقة واحدة متّصلة.`,
    });
  }
  for (const dataUrl of dataUrls) {
    const mime = dataUrl.split(';')[0].split(':')[1] || 'image/jpeg';
    const b64  = dataUrl.split(',')[1] || '';
    content.push({ type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } });
  }
  const res = await fetch(AI_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content }] }),
  });
  if (!res.ok) throw new Error(`AI request failed: ${res.status}`);
  const data = await res.json();
  return normalizeExtracted(safeJson(data.reply || '{}'));
}

// Pick the best extraction strategy for a PDF:
//   1. Try pdfjs's embedded text layer first — instant, no OCR errors,
//      perfect Arabic. Works for ~95% of business PDFs (email exports,
//      Word/Pages prints, generated reports, signed agreements).
//   2. If the PDF is image-only (scan, photo-of-paper saved as PDF), fall
//      back to rasterising the first few pages and sending them to vision.
//      Cap at 4 pages to keep payload size + token cost bounded.
export async function extractFromPdf(file: File): Promise<Extracted> {
  const buffer = await file.arrayBuffer();
  const pdf    = await pdfjsLib.getDocument({ data: buffer }).promise;
  // Try embedded text from the first 8 pages — that's enough for a
  // header + body summary even for medium-length contracts. We don't
  // process the entire 100-page PDF because the AI can't ingest that
  // much anyway and extractFromText slices to 12k chars downstream.
  const embedded = await pdfToEmbeddedText(pdf, 8);
  if (isPdfTextLayerUseful(embedded)) {
    return await extractFromText(embedded, file.name);
  }
  // No usable text layer — render up to 4 pages as JPEGs and OCR via
  // vision. 2.5x scale is a sweet spot for Arabic (smaller diacritics
  // stay legible, payload stays well under 20MB).
  const pageCount  = Math.min(pdf.numPages, 4);
  const dataUrls: string[] = [];
  for (let i = 1; i <= pageCount; i++) {
    dataUrls.push(await renderPdfPageToDataUrl(pdf, i, 2.5));
  }
  return await extractFromImages(dataUrls);
}

export async function extractFromText(text: string, hint: string): Promise<Extracted> {
  const slice = (text || '').slice(0, 12000);
  const res = await fetch(AI_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content:
      `${PROMPT_TEMPLATE}\n\nاسم الملف: ${hint}\n\n--- المحتوى ---\n${slice}`,
    }] }),
  });
  if (!res.ok) throw new Error(`AI request failed: ${res.status}`);
  const data = await res.json();
  return normalizeExtracted(safeJson(data.reply || '{}'));
}

export async function extractFromFilenameOnly(name: string): Promise<Extracted> {
  const res = await fetch(AI_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content:
      `${PROMPT_TEMPLATE}\n\nليس لدي محتوى نصي قابل للقراءة، فقط اسم الملف التالي:\n"${name}"\nاستنتج ما تستطيع منه واترك الباقي فارغاً.`,
    }] }),
  });
  if (!res.ok) return { ...EMPTY_EXTRACTED };
  const data = await res.json();
  return normalizeExtracted(safeJson(data.reply || '{}'));
}

const TEXT_LIKE_EXTS = new Set(['txt', 'csv', 'eml', 'html', 'htm', 'md', 'json', 'log']);
const EXCEL_EXTS = new Set(['xlsx', 'xls', 'xlsm', 'xlsb', 'ods']);
const WORD_EXTS  = new Set(['docx']); // .doc (legacy binary) has no good browser parser

// Convert an Excel/ODS workbook to a compact text representation that
// preserves enough structure for the AI to summarize. Each sheet is dumped
// as TSV with a header line, separated by a blank line. Empty cells become
// "" so column alignment survives. We cap the total at ~12k chars (the same
// limit `extractFromText` uses for slicing) so massive workbooks don't blow
// past the model's context window.
async function workbookToText(file: File): Promise<string> {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  // cellDates: true so date columns surface as ISO strings instead of
  // serial numbers, which the AI parses far more reliably.
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });
  const parts: string[] = [];
  let total = 0;
  const HARD_CAP = 12000;
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    // sheet_to_csv with FS='\t' gives TSV which is more compact than JSON
    // and easier on the eye for both the AI and any human inspection.
    const tsv = XLSX.utils.sheet_to_csv(ws, { FS: '\t', blankrows: false });
    const block = `### ورقة: ${name}\n${tsv}`;
    if (total + block.length > HARD_CAP) {
      parts.push(block.slice(0, Math.max(0, HARD_CAP - total)));
      parts.push('\n…[تم اقتطاع باقي الأوراق لتجاوز الحد]');
      break;
    }
    parts.push(block);
    total += block.length + 2;
  }
  return parts.join('\n\n');
}

// Convert a .docx file to plain text via mammoth. We deliberately use
// extractRawText (not convertToHtml) because the AI just needs the words,
// not the formatting — and raw text is half the size of HTML.
async function docxToText(file: File): Promise<string> {
  const mammoth = await import('mammoth');
  const buf = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer: buf });
  return result.value || '';
}

// Top-level: pick the right extractor for the file type and run it.
// Catches all errors and returns EMPTY_EXTRACTED so callers don't have to
// wrap in their own try/catch.
//
// Order matters: more specific binary formats (Excel, Word) are checked
// before falling back to filename-only extraction. Without this, .xlsx /
// .docx uploads (very common: sales reports, contracts exported from
// Word) would only see their filename and produce empty summaries.
export async function processOne(file: File): Promise<Extracted> {
  const ext = fileExtension(file.name);
  const mime = file.type || '';
  try {
    let result: Extracted;
    if (mime.startsWith('image/')) {
      const dataUrl = await fileToDataUrl(file);
      result = await extractFromImage(dataUrl);
    } else if (mime === 'application/pdf' || ext === 'pdf') {
      // Prefers embedded text layer (fast, accurate Arabic) and falls back
      // to multi-page vision OCR for scanned PDFs. Replaces the old single-
      // page-only path that left page 2+ unread.
      result = await extractFromPdf(file);
    } else if (EXCEL_EXTS.has(ext)) {
      const text = await workbookToText(file);
      // If the workbook was empty (no sheets, no data) fall through to the
      // filename-only path so we still emit *some* metadata.
      result = text.trim().length > 0
        ? await extractFromText(text, file.name)
        : await extractFromFilenameOnly(file.name);
    } else if (WORD_EXTS.has(ext)) {
      const text = await docxToText(file);
      result = text.trim().length > 0
        ? await extractFromText(text, file.name)
        : await extractFromFilenameOnly(file.name);
    } else if (TEXT_LIKE_EXTS.has(ext) || mime.startsWith('text/')) {
      const text = await fileToText(file);
      result = await extractFromText(text, file.name);
    } else {
      result = await extractFromFilenameOnly(file.name);
    }
    // Fallback summary: when the AI extracted metadata (sender / recipient /
    // date / title) but left summaryAr empty, the modal would render an
    // unhelpful "لا يوجد ملخص" placeholder. Build a 4-line header summary
    // from the fields we DO have so the user always sees something useful
    // and the printable / English-summary paths don't render blank.
    if (!result.summaryAr.trim()) {
      const fallback = buildFallbackSummary(result);
      if (fallback) result.summaryAr = fallback;
    }
    if (!result.summaryEn.trim()) {
      const fallbackEn = buildFallbackSummaryEn(result);
      if (fallbackEn) result.summaryEn = fallbackEn;
    }
    return result;
  } catch (e) {
    console.error('[docExtract] AI extraction failed', file.name, e);
    return { ...EMPTY_EXTRACTED };
  }
}

// Compose a short Arabic header-summary from extracted metadata. Used when
// the AI couldn't produce a real body summary (common for cover-page-only
// PDFs and short emails where there's nothing to translate). Returns ''
// when there's not enough data to be worth showing.
//
// For emails specifically we use the same 4-line header format the prompt
// mandates ("المرسل / المستلم / التاريخ / الموضوع") followed by a
// "نص الرسالة:" placeholder marker, so even if the body translation
// failed the user gets a proper email card structure they can fill in
// from the edit modal.
function buildFallbackSummary(e: Extracted): string {
  const lines: string[] = [];
  if (e.sender)    lines.push(`المرسل: ${e.sender}`);
  if (e.recipient) lines.push(`المستلم: ${e.recipient}`);
  if (e.date)      lines.push(`التاريخ: ${e.date}`);
  if (e.title)     lines.push(`الموضوع: ${e.title}`);
  if (e.entity && !lines.some((l) => l.includes(e.entity))) {
    lines.push(`الجهة: ${e.entity}`);
  }
  // Need at least two header fields to be worth synthesising — a single
  // "Date: 2026-04-19" line on its own is worse than a blank.
  if (lines.length < 2) return '';
  lines.push('');
  if (e.contentType === 'email') {
    lines.push('نص الرسالة:');
    lines.push('');
    lines.push('(تعذّر على الذكاء الاصطناعي استخراج نص الرسالة الكامل. افتح الملف الأصلي للاطلاع على المحتوى أو استخدم زر التعديل لإضافة الترجمة يدوياً.)');
  } else {
    lines.push('(لم يتمكن الذكاء الاصطناعي من استخراج تفاصيل إضافية من هذا المستند. استخدم زر التعديل لإضافة الملخص يدوياً.)');
  }
  return lines.join('\n');
}

function buildFallbackSummaryEn(e: Extracted): string {
  const parts: string[] = [];
  if (e.sender || e.recipient) {
    parts.push(`From: ${e.sender || '—'} → To: ${e.recipient || '—'}`);
  }
  if (e.date)   parts.push(`Date: ${e.date}`);
  if (e.title)  parts.push(`Subject: ${e.title}`);
  if (e.entity) parts.push(`Organization: ${e.entity}`);
  if (parts.length < 2) return '';
  parts.push('');
  parts.push('(AI could not extract a detailed summary from this document.)');
  return parts.join('\n');
}

// ── Contract-specific extraction ──────────────────────────────────────────
// Pulls the structured fields a property manager needs from a rental
// contract: tenant name, contract number, dates, value, payment system,
// and the dates of each instalment. Used by the Revenues page upload flow
// so the form can be pre-filled by the AI instead of typed by hand.

export type ContractFields = {
  name: string;
  contractNumber: string;
  contractStart: string;  // YYYY-MM-DD (Gregorian)
  contractEnd: string;    // YYYY-MM-DD (Gregorian)
  annualRent: number;     // total annual contract value in SAR
  paymentSystem: '' | 'شهري' | 'ربع سنوي' | 'نصف سنوي' | 'سنوي';
  paymentDates: string;   // free-text summary of instalment dates
  unitNumber: string;
  phone: string;
  nationalId: string;
};

export const EMPTY_CONTRACT: ContractFields = {
  name: '', contractNumber: '', contractStart: '', contractEnd: '',
  annualRent: 0, paymentSystem: '', paymentDates: '',
  unitNumber: '', phone: '', nationalId: '',
};

const CONTRACT_PROMPT = `أنت محلل عقود إيجار سعودي. سأرفق صورة/نص عقد إيجار. استخرج الحقول التالية وأعدها كـ JSON خام فقط (بدون أي شرح أو نص قبل/بعد):
{
  "name": "اسم المستأجر بالعربية كاملاً (ابحث عن «المستأجر» في العقد، لا تستخدم اسم الملف)",
  "contractNumber": "رقم العقد كما يظهر",
  "contractStart": "YYYY-MM-DD",
  "contractEnd": "YYYY-MM-DD",
  "annualRent": <رقم بدون فواصل>,
  "paymentSystem": "شهري|ربع سنوي|نصف سنوي|سنوي",
  "paymentDates": "ملخص نصي لتواريخ كل دفعة (مثال: 4 دفعات: 1/3, 1/6, 1/9, 1/12)",
  "unitNumber": "رقم الوحدة/الشقة",
  "phone": "رقم جوال المستأجر",
  "nationalId": "رقم الهوية"
}
قواعد صارمة:
- إذا لم تجد قيمة، استخدم "" للنص و 0 للرقم.
- التواريخ ميلادية بصيغة ISO (YYYY-MM-DD). إن كان العقد هجرياً حوّله للميلادي.
- annualRent = القيمة السنوية الإجمالية بالريال السعودي (ليست الشهرية).
- paymentSystem لا يقبل إلا واحدة من القيم الأربع المذكورة بنفس الكتابة.`;

// Arabic-Indic digits → ASCII so values like "٣٢٠٠٠" or "١٤٤٧" survive
// JSON parsing. Saudi contracts very commonly use both digit families,
// sometimes mixed in the same number; without this, num() returns 0 and
// the contract value silently drops to nothing.
function arabicDigitsToAscii(s: string): string {
  return s
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))    // ٠-٩  Arabic-Indic
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));   // ۰-۹  Extended Arabic-Indic (Persian/Urdu)
}

function normalizeContract(raw: Partial<Record<keyof ContractFields, unknown>>): ContractFields {
  const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const num = (v: unknown): number => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    if (typeof v === 'string') {
      // Strip thousands separators (Latin comma, NBSP, Arabic comma) AND
      // convert Arabic-Indic digits before parseFloat sees them.
      const cleaned = arabicDigitsToAscii(v).replace(/[,\s\u00A0٬]/g, '');
      const n = parseFloat(cleaned);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    }
    return 0;
  };
  // Validate ISO date semantically (real calendar date), not just by regex —
  // e.g. "2026-13-40" matches the regex but isn't a real date and would
  // confuse the form's <input type="date">.
  const isoDate = (v: unknown): string => {
    const s = arabicDigitsToAscii(str(v));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return '';
    return s;
  };
  const ALLOWED_SYS = ['شهري', 'ربع سنوي', 'نصف سنوي', 'سنوي'] as const;
  const sys = str(raw.paymentSystem);
  const paymentSystem = (ALLOWED_SYS as readonly string[]).includes(sys)
    ? (sys as ContractFields['paymentSystem'])
    : '';
  let contractStart = isoDate(raw.contractStart);
  let contractEnd   = isoDate(raw.contractEnd);
  // Enforce start <= end. If the AI flipped them, we can't tell which is
  // wrong, so we keep both as-is and let the user fix in the form rather
  // than silently swapping (which could hide a real extraction error).
  if (contractStart && contractEnd && contractStart > contractEnd) {
    // log only — leave both populated so the user sees what was extracted
    console.warn('[docExtract] contractStart > contractEnd', { contractStart, contractEnd });
  }
  return {
    name: str(raw.name),
    contractNumber: str(raw.contractNumber),
    contractStart,
    contractEnd,
    annualRent: num(raw.annualRent),
    paymentSystem,
    paymentDates: str(raw.paymentDates),
    unitNumber: str(raw.unitNumber),
    phone: str(raw.phone),
    nationalId: str(raw.nationalId),
  };
}

async function extractContractFromImage(dataUrl: string): Promise<ContractFields> {
  const mime = dataUrl.split(';')[0].split(':')[1] || 'image/jpeg';
  const b64  = dataUrl.split(',')[1] || '';
  const res = await fetch(AI_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: [
      { type: 'text', text: CONTRACT_PROMPT },
      { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } },
    ]}] }),
  });
  if (!res.ok) throw new Error(`AI request failed: ${res.status}`);
  const data = await res.json();
  return normalizeContract(safeJson(data.reply || '{}') as Partial<Record<keyof ContractFields, unknown>>);
}

async function extractContractFromText(text: string): Promise<ContractFields> {
  const slice = (text || '').slice(0, 12000);
  const res = await fetch(AI_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content:
      `${CONTRACT_PROMPT}\n\n--- نص العقد ---\n${slice}`,
    }] }),
  });
  if (!res.ok) throw new Error(`AI request failed: ${res.status}`);
  const data = await res.json();
  return normalizeContract(safeJson(data.reply || '{}') as Partial<Record<keyof ContractFields, unknown>>);
}

// Top-level: pick the right extractor for the contract file. PDFs and
// images go through vision; .docx and plain text use the text-based path.
// Anything else returns empty so the caller can show "no fields detected".
export async function extractContract(file: File): Promise<ContractFields> {
  const ext = fileExtension(file.name);
  const mime = file.type || '';
  try {
    if (mime.startsWith('image/')) {
      const dataUrl = await fileToDataUrl(file);
      return await extractContractFromImage(dataUrl);
    }
    if (mime === 'application/pdf' || ext === 'pdf') {
      const dataUrl = await pdfPageToDataUrl(file);
      return await extractContractFromImage(dataUrl);
    }
    if (WORD_EXTS.has(ext)) {
      const text = await docxToText(file);
      if (text.trim().length > 0) return await extractContractFromText(text);
    }
    if (TEXT_LIKE_EXTS.has(ext) || mime.startsWith('text/')) {
      const text = await fileToText(file);
      if (text.trim().length > 0) return await extractContractFromText(text);
    }
    return { ...EMPTY_CONTRACT };
  } catch (e) {
    console.error('[docExtract] contract extract failed', file.name, e);
    return { ...EMPTY_CONTRACT };
  }
}

// ── Concurrency helper ────────────────────────────────────────────────────
export async function runConcurrent<T>(items: T[], limit: number, worker: (x: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const runners = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) {
      const next = queue.shift();
      if (next === undefined) break;
      await worker(next);
    }
  });
  await Promise.all(runners);
}

// ── Mapping helpers (Extracted → domain types) ────────────────────────────

// Heuristic: classify a payment into one of the canonical guardianship
// categories based on Arabic keywords in the operation type / description /
// recipient name. Falls back to "other".
//
// Keywords are intentionally simple substring checks — Arabic morphology
// makes regex-based stemming brittle, and substring matches handle 95% of
// the real-world receipts we've seen so far.
//
// Check order matters: more specific categories (housing → "إيجار", medical
// → "مستشفى", home → "بقالة") are tested BEFORE the broader bills bucket.
// We deliberately do NOT include the bare word "سداد" anywhere because it
// just means "payment/settlement" in Arabic — it appears in seeded housing
// rows like "سداد قيمة عقد ايجار" and would otherwise pull them into bills.
export function inferPaymentCategory(extracted: Pick<Extracted, 'operationType' | 'summaryAr' | 'recipient' | 'entity' | 'title'>): PaymentCategoryId {
  const haystack = [
    extracted.operationType, extracted.title, extracted.summaryAr,
    extracted.recipient, extracted.entity,
  ].join(' ').toLowerCase();
  const has = (s: string) => haystack.includes(s);
  // Housing — rent & real-estate. CHECK FIRST so "سداد قيمة عقد ايجار"
  // doesn't get swallowed by the bills rule via the word "فاتورة"/"سداد".
  if (has('إيجار') || has('ايجار') || has('سكن') || has('عقار') ||
      has('عمارة') || has('شقة') || has('فيلا') || has('عقد ايجار') ||
      has('عقد إيجار')) return 'housing';
  // Medical — clinics, hospitals, pharmacies
  if (has('علاج') || has('طبي') || has('مستشفى') || has('صيدلية') ||
      has('عيادة') || has('دواء') || has('طبيب') || has('clinic') ||
      has('hospital') || has('pharmacy')) return 'medical';
  // Home — groceries, household, school, transport
  if (has('بقالة') || has('سوبرماركت') || has('مدرسة') || has('مدارس') ||
      has('مواصلات') || has('بنزين') || has('وقود') || has('منزل') ||
      has('أثاث') || has('اثاث') || has('تموين')) return 'home';
  // Bills — utilities & telecom. Generic "فاتورة" is OK here as a fallback
  // because more specific buckets (housing/medical/home) already grabbed
  // their receipts; a leftover "فاتورة" is overwhelmingly a utility bill.
  if (has('فاتورة') || has('كهرباء') || has('ماء') || has('مياه') ||
      has('غاز') || has('اتصالات') || has('انترنت') || has('إنترنت') ||
      has('stc') || has('موبايلي') || has('زين') ||
      has('السعودية للطاقة')) return 'bills';
  return 'other';
}

// Map an Extracted result to a partial GuardianshipPayment, leaving fields
// the AI couldn't determine as `undefined` so callers can decide whether
// to merge into an existing row or fall back to defaults for a new one.
//
// Only fills fields when there's actual content — empty strings / 0 amount
// are treated as "not detected" and omitted.
export function extractedToPayment(
  extracted: Extracted,
): Partial<Omit<GuardianshipPayment, 'id' | 'createdAt'>> {
  const out: Partial<Omit<GuardianshipPayment, 'id' | 'createdAt'>> = {};
  if (extracted.date && /^\d{4}-\d{2}-\d{2}$/.test(extracted.date)) {
    out.date = extracted.date;
  }
  if (extracted.operationType) out.operationType = extracted.operationType;
  if (extracted.amount > 0) out.amount = extracted.amount;
  // Description: prefer the document title; fall back to the first line of
  // the Arabic summary so the row isn't completely blank.
  if (extracted.title) {
    out.description = extracted.title;
  } else if (extracted.summaryAr) {
    const firstLine = extracted.summaryAr.split('\n').find((l) => l.trim());
    if (firstLine) out.description = firstLine.trim().slice(0, 200);
  }
  if (extracted.sender) out.senderName = extracted.sender;
  // Recipient name: prefer the explicit "recipient" field; fall back to the
  // organisation/"entity" — many receipts list the payee organisation but
  // not a recipient person (e.g. "السعودية للطاقة").
  if (extracted.recipient) {
    out.recipientName = extracted.recipient;
  } else if (extracted.entity) {
    out.recipientName = extracted.entity;
  }
  // Category inference — always populated (defaults to "other").
  out.category = inferPaymentCategory(extracted);
  return out;
}
