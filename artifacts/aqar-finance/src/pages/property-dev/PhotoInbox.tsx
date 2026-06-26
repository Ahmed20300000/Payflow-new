import { useState } from 'react';
import { Link } from 'wouter';
import { ChevronRight, Sparkles, Calendar, Camera, Tag, Wand2, X, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import { usePropertyDev } from '@/lib/usePropertyDev';
import { inboxPhotos, STAGE_DEFS, sectionLabel, type DevPhoto } from '@/lib/propertyDev';
import { runAutoSort } from '@/lib/autoSortEngine';
import { useAutoSortStatus } from '@/lib/useAutoSort';
import { PhotoThumb } from '@/components/property-dev/PhotoThumb';
import { ConfirmSheet } from '@/components/property-dev/ConfirmSheet';
import { PhotoUploader } from '@/components/property-dev/PhotoUploader';
import { DedupButton } from '@/components/property-dev/DedupButton';
import {
  CARD, TC, MUTED, BORDER, FONT, SOFT, ACCENT, ACCENT_TINT,
} from '@/components/property-dev/devStyles';

function fmt(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ar-SA-u-ca-gregory-nu-latn', { dateStyle: 'medium', timeStyle: 'short' });
}

interface SortReport {
  total: number;
  before: number;
  during: number;
  after: number;
  unrecognized: number;
}

export default function PhotoInbox() {
  const { state } = usePropertyDev();
  const [active, setActive] = useState<DevPhoto | null>(null);
  const [report, setReport] = useState<SortReport | null>(null);
  const photos = inboxPhotos(state);

  // Photos auto-sort on their own as soon as they land in the inbox — the shared
  // engine runs app-wide in the background (mounted in Layout), so it keeps going
  // even when this page is closed. The button below is a manual "re-sort
  // everything" (retries 'changes' / failed photos).
  const status = useAutoSortStatus();
  const sorting = status.running;

  const handleAutoSort = async () => {
    if (sorting) return;
    setReport(null);
    try {
      const applied = await runAutoSort({ force: true });
      if (!applied) return;
      const moved = applied.before + applied.during + applied.after;
      setReport({
        total: moved + applied.unrecognized,
        before: applied.before,
        during: applied.during,
        after: applied.after,
        unrecognized: applied.unrecognized,
      });
      toast.success(
        `تم فرز ${moved} صورة تلقائياً${applied.unrecognized ? ` — بقيت ${applied.unrecognized} بانتظار المراجعة` : ''}`,
      );
    } catch {
      toast.error('تعذّر إكمال الفرز التلقائي. حاول مرة أخرى.');
    }
  };

  const pct = status.total ? Math.round((status.done / status.total) * 100) : 0;

  return (
    <div dir="rtl" style={{ fontFamily: FONT, color: TC }}>
      <Link href="/property-development" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: MUTED, textDecoration: 'none', fontSize: 13, marginBottom: 14 }}>
        <ChevronRight style={{ width: 17, height: 17 }} /> تطوير العقار
      </Link>

      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 18, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: TC }}>مجلد فرز الصور</h1>
          <p style={{ margin: '3px 0 0', fontSize: 12.5, color: MUTED }}>
            {photos.length > 0 ? `${photos.length} صورة بانتظار التصنيف` : 'لا توجد صور بانتظار التصنيف'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {photos.length > 0 && (
            <button
              onClick={handleAutoSort}
              disabled={sorting}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 6,
                background: ACCENT, color: '#fff', border: 'none',
                padding: '10px 16px', borderRadius: 11, fontWeight: 800,
                fontSize: 13, fontFamily: FONT, cursor: sorting ? 'default' : 'pointer',
                opacity: sorting ? 0.7 : 1,
              }}
            >
              <Wand2 style={{ width: 15, height: 15 }} />
              {sorting ? `جارٍ الفرز… ${status.done}/${status.total}` : 'إعادة فرز الكل'}
            </button>
          )}
          {photos.length > 1 && <DedupButton photos={photos} guard={(p) => p.status === 'inbox'} />}
          <PhotoUploader label="تحميل صور" />
        </div>
      </div>

      {sorting && (
        <div style={{ ...CARD, padding: 14, marginBottom: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: MUTED, marginBottom: 8 }}>
            <span>جارٍ تصنيف الصور بالذكاء الاصطناعي…</span>
            <span>{status.done} / {status.total}</span>
          </div>
          <div style={{ height: 8, borderRadius: 999, background: SOFT, overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${pct}%`, background: ACCENT, transition: 'width .2s' }} />
          </div>
        </div>
      )}

      {report && !sorting && (
        <div style={{ ...CARD, padding: 16, marginBottom: 14, position: 'relative' }}>
          <button
            onClick={() => setReport(null)}
            aria-label="إغلاق التقرير"
            style={{ position: 'absolute', top: 10, insetInlineEnd: 10, background: 'transparent', border: 'none', cursor: 'pointer', color: MUTED }}
          >
            <X style={{ width: 16, height: 16 }} />
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <CheckCircle2 style={{ width: 18, height: 18, color: ACCENT }} />
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: TC }}>تقرير الفرز التلقائي</h2>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 10 }}>
            {[
              { label: 'إجمالي الصور', value: report.total, color: TC },
              { label: 'قبل التطوير', value: report.before, color: TC },
              { label: 'أثناء التطوير', value: report.during, color: TC },
              { label: 'بعد التطوير', value: report.after, color: TC },
              { label: 'لم يتم التعرف عليها', value: report.unrecognized, color: report.unrecognized ? '#dc2626' : TC },
            ].map((s) => (
              <div key={s.label} style={{ background: SOFT, borderRadius: 11, padding: '12px 10px', textAlign: 'center' }}>
                <div style={{ fontSize: 22, fontWeight: 800, color: s.color }}>{s.value}</div>
                <div style={{ fontSize: 11.5, color: MUTED, marginTop: 3 }}>{s.label}</div>
              </div>
            ))}
          </div>
          {report.unrecognized > 0 && (
            <p style={{ margin: '12px 0 0', fontSize: 12, color: MUTED }}>
              الصور التي لم يتم التعرف عليها بقيت في مجلد الفرز لمراجعتها وتصنيفها يدوياً.
            </p>
          )}
        </div>
      )}

      {photos.length === 0 ? (
        <div style={{ ...CARD, textAlign: 'center', padding: '38px 20px', color: MUTED }}>
          <Sparkles style={{ width: 30, height: 30, color: ACCENT, margin: '0 auto 10px', opacity: 0.7 }} />
          <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: TC }}>المجلد فارغ</p>
          <p style={{ margin: '5px 0 0', fontSize: 12.5 }}>ارفع صور التطوير وسيوزّعها الذكاء الاصطناعي تلقائياً على مراحل قبل/أثناء/بعد التطوير دون أي خطوة إضافية.</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
          {photos.map((p) => {
            const aiStage = p.ai?.stage ? STAGE_DEFS.find((s) => s.key === p.ai?.stage)?.ar : undefined;
            return (
              <button
                key={p.id}
                onClick={() => setActive(p)}
                style={{ ...CARD, padding: 12, display: 'flex', gap: 12, alignItems: 'stretch', cursor: 'pointer', textAlign: 'right', width: '100%' }}
              >
                <div style={{ width: 76, height: 76, borderRadius: 11, overflow: 'hidden', flexShrink: 0, border: `1px solid ${BORDER}` }}>
                  <PhotoThumb blobId={p.displayBlobId} alt={p.filename} />
                </div>
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 4 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: TC, wordBreak: 'break-word' }}>{p.filename}</div>
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 11.5, color: MUTED }}>
                    {p.exif.takenAt && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <Calendar style={{ width: 12, height: 12 }} /> {fmt(p.exif.takenAt)}
                      </span>
                    )}
                    {p.exif.device && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <Camera style={{ width: 12, height: 12 }} /> {p.exif.device}
                      </span>
                    )}
                  </div>
                  {p.ai && (aiStage || p.ai.section) ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, alignSelf: 'flex-start', background: ACCENT_TINT, color: '#71717a', fontSize: 11.5, fontWeight: 700, padding: '3px 9px', borderRadius: 999, marginTop: 2 }}>
                      <Sparkles style={{ width: 12, height: 12 }} />
                      {aiStage || '—'} · {sectionLabel(p.ai.section)}
                      {typeof p.ai.confidence === 'number' && ` (${Math.round(p.ai.confidence * 100)}%)`}
                    </span>
                  ) : (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, alignSelf: 'flex-start', background: SOFT, color: MUTED, fontSize: 11.5, fontWeight: 600, padding: '3px 9px', borderRadius: 999, marginTop: 2 }}>
                      <Tag style={{ width: 12, height: 12 }} /> بانتظار التصنيف اليدوي
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {active && (
        <ConfirmSheet photo={active} state={state} onClose={() => setActive(null)} />
      )}
    </div>
  );
}
