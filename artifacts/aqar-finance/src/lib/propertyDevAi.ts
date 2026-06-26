// ── AI stage + section suggestion for inbox photos ───────────────────────────
// Reuses the shared chat proxy (POST /api-dev-server/api/ai/chat) used by
// docExtract. Sends the compressed display image + a constrained prompt and
// expects strict JSON {stage, section, confidence, reasonAr}. The result is a
// SUGGESTION only — the user always confirms or edits before a photo is filed.

import {
  STAGE_DEFS,
  TRADE_DEFS,
  CHANGE_DEFS,
  type DevStage,
  type SectionKey,
  type DevExif,
  type DevAiSuggestion,
} from './propertyDev';

const AI_ENDPOINT = '/api-dev-server/api/ai/chat';

const VALID_STAGES = new Set<string>(STAGE_DEFS.map((s) => s.key));
const VALID_SECTIONS = new Set<string>([
  'general',
  ...TRADE_DEFS.map((t) => t.key),
  ...CHANGE_DEFS.map((c) => c.key),
]);

function safeParse(s: string): Record<string, unknown> {
  const m = (s || '').match(/\{[\s\S]*\}/);
  if (!m) return {};
  try {
    return JSON.parse(m[0]) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function normalize(raw: Record<string, unknown>): DevAiSuggestion {
  const stage = typeof raw.stage === 'string' && VALID_STAGES.has(raw.stage)
    ? (raw.stage as DevStage)
    : undefined;
  const section = typeof raw.section === 'string' && VALID_SECTIONS.has(raw.section)
    ? (raw.section as SectionKey)
    : undefined;
  let confidence = 0;
  if (typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)) {
    confidence = raw.confidence > 1 ? raw.confidence / 100 : raw.confidence;
  } else if (typeof raw.confidence === 'string') {
    const n = parseFloat(raw.confidence);
    if (Number.isFinite(n)) confidence = n > 1 ? n / 100 : n;
  }
  confidence = Math.max(0, Math.min(1, confidence));
  const reasonAr = typeof raw.reasonAr === 'string' ? raw.reasonAr.trim() : '';
  return { stage, section, confidence, reasonAr };
}

function buildPrompt(exif: DevExif, filename: string): string {
  const stageList = STAGE_DEFS.map((s) => `${s.key} (${s.ar})`).join('، ');
  const tradeList = TRADE_DEFS.map((t) => `${t.key} (${t.ar})`).join('، ');
  const exifHints: string[] = [];
  if (exif.takenAt) exifHints.push(`تاريخ الالتقاط: ${exif.takenAt}`);
  if (exif.device) exifHints.push(`الجهاز: ${exif.device}`);
  if (typeof exif.gpsLat === 'number') exifHints.push('تحتوي على موقع GPS');
  const exifBlock = exifHints.length ? `\nبيانات وصفية: ${exifHints.join(' · ')}` : '';

  return [
    'أنت مساعد متخصص في تصنيف صور أعمال تطوير وصيانة العقارات.',
    'حلّل الصورة المرفقة واقترح المرحلة والقسم الأنسب لها.',
    '',
    `1) المرحلة (stage) — اختر واحدة فقط من: ${stageList}.`,
    '   • before = توثيق الحالة قبل بدء الأعمال.',
    '   • during = أعمال جارية وغير مكتملة (أدوات، أسلاك مكشوفة، مواد بناء).',
    '   • after = نتيجة نهائية نظيفة ومكتملة.',
    '   • changes = أعمال تغيير/إضافة بارزة.',
    '',
    `2) القسم (section) — اختر التخصص الأنسب لمحتوى الصورة من: ${tradeList}.`,
    '   • ينطبق هذا على جميع المراحل (قبل/أثناء/بعد/تغييرات).',
    '   • إذا لم يتضح التخصص فاستخدم general.',
    exifBlock,
    `اسم الملف: ${filename}`,
    '',
    'أعد JSON فقط بدون أي نص إضافي بهذا الشكل تماماً:',
    '{"stage":"during","section":"plumbing","confidence":0.0,"reasonAr":"سبب موجز بالعربية"}',
    'حيث confidence رقم بين 0 و 1.',
  ].join('\n');
}

export async function suggestPhotoClassification(
  displayDataUrl: string,
  exif: DevExif,
  filename: string,
): Promise<DevAiSuggestion> {
  const mime = displayDataUrl.split(';')[0].split(':')[1] || 'image/jpeg';
  const b64 = displayDataUrl.split(',')[1] || '';
  const content = [
    { type: 'text', text: buildPrompt(exif, filename) },
    { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } },
  ];
  const res = await fetch(AI_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content }] }),
  });
  if (!res.ok) throw new Error(`AI request failed: ${res.status}`);
  const data = await res.json();
  return normalize(safeParse(data.reply || '{}'));
}
