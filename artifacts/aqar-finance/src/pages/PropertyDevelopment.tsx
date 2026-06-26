import { Link } from 'wouter';
import {
  Clock, Hammer, CheckCircle2, ArrowLeftRight, Inbox, ScrollText, ChevronLeft,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { usePropertyDev } from '@/lib/usePropertyDev';
import { STAGE_DEFS, inboxPhotos, countFiled, type DevStage } from '@/lib/propertyDev';
import { useAutoSortStatus } from '@/lib/useAutoSort';
import { PhotoUploader } from '@/components/property-dev/PhotoUploader';
import { DriveImportBar } from '@/components/DriveImportBar';
import StageMatrix from './property-dev/StageMatrix';
import {
  CARD, TC, LC, MUTED, BORDER, FONT, ACCENT, ACCENT_TINT, SOFT, stageTint,
} from '@/components/property-dev/devStyles';

const STAGE_ICON: Record<DevStage, LucideIcon> = {
  before: Clock,
  during: Hammer,
  after: CheckCircle2,
  changes: ArrowLeftRight,
};

const STAGE_DESC: Record<DevStage, string> = {
  before: 'توثيق حالة العقار قبل بدء الأعمال',
  during: 'الأعمال الجارية مصنّفة حسب التخصص',
  after: 'النتيجة النهائية بعد اكتمال الأعمال',
  changes: 'الأعمال الخارجية والداخلية التي تمت',
};

export default function PropertyDevelopment() {
  const { state } = usePropertyDev();
  const pending = inboxPhotos(state).length;
  // Photos distribute themselves into before / during / after automatically —
  // the shared engine runs app-wide in the background (mounted in Layout), so
  // here we only read its live status for the progress label.
  const sort = useAutoSortStatus();

  return (
    <div dir="rtl" style={{ color: TC, fontFamily: FONT }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 20, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>تطوير العقار</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: MUTED }}>
            توثيق مراحل التطوير بالصور وفرزها تلقائيًا بمساعدة الذكاء الاصطناعي
          </p>
        </div>
        <PhotoUploader label="تحميل صور" />
      </div>

      {/* السحب التلقائي من Google Drive — صور المبنى/الأعمال */}
      <DriveImportBar category="photos" accent={ACCENT} />

      {/* Inbox card */}
      <Link href="/property-development/inbox" style={{ textDecoration: 'none' }}>
          <div
            style={{
              ...CARD,
              display: 'flex', alignItems: 'center', gap: 14, marginBottom: 18,
              borderColor: pending > 0 ? '#dcdce0' : BORDER,
              background: pending > 0 ? ACCENT_TINT : '#fff',
              cursor: 'pointer',
            }}
          >
            <div style={{ width: 48, height: 48, borderRadius: 13, background: pending > 0 ? '#fff' : SOFT, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <Inbox style={{ width: 24, height: 24, color: ACCENT }} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 15.5, fontWeight: 800, color: TC }}>مجلد فرز الصور</div>
              <div style={{ fontSize: 12.5, color: pending > 0 || sort.running ? ACCENT : MUTED, marginTop: 2 }}>
                {sort.running
                  ? `جارٍ الفرز التلقائي… ${sort.done}/${sort.total}`
                  : pending > 0
                    ? `${pending} صورة بانتظار التصنيف`
                    : 'لا توجد صور بانتظار التصنيف'}
              </div>
            </div>
            {pending > 0 && (
              <span style={{ background: ACCENT, color: '#fff', minWidth: 26, height: 26, borderRadius: 999, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12.5, fontWeight: 800, padding: '0 8px' }}>
                {pending}
              </span>
            )}
            <ChevronLeft style={{ width: 20, height: 20, color: MUTED, flexShrink: 0 }} />
          </div>
      </Link>

      {/* Trades × stages matrix — ONE page, the 3 stages side-by-side as columns */}
      <div style={{ fontSize: 13.5, fontWeight: 800, color: TC, margin: '4px 0 10px' }}>
        الأعمال حسب المرحلة
      </div>
      <StageMatrix />

      {/* تغييرات التطوير — the 4th stage, kept out of the 3-stage matrix */}
      {(() => {
        const ChangesIcon = STAGE_ICON.changes;
        const t = stageTint.changes;
        const count = countFiled(state, 'changes');
        return (
          <Link href="/property-development/changes" style={{ textDecoration: 'none' }}>
            <div style={{ ...CARD, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 14, marginBottom: 18 }}>
              <div style={{ width: 44, height: 44, borderRadius: 12, background: t.tint, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <ChangesIcon style={{ width: 22, height: 22, color: t.fg }} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, color: TC }}>{STAGE_DEFS.find((s) => s.key === 'changes')?.ar}</h3>
                <p style={{ margin: '3px 0 0', fontSize: 12.5, color: LC, lineHeight: 1.6 }}>{STAGE_DESC.changes}</p>
              </div>
              <span style={{ fontSize: 12, color: MUTED, fontWeight: 700, flexShrink: 0 }}>{count} صورة</span>
              <ChevronLeft style={{ width: 20, height: 20, color: MUTED, flexShrink: 0 }} />
            </div>
          </Link>
        );
      })()}

      {/* Audit link */}
      <Link href="/property-development/audit" style={{ textDecoration: 'none' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '13px 16px', borderRadius: 13, border: `1px solid ${BORDER}`, background: '#fff', cursor: 'pointer' }}>
            <ScrollText style={{ width: 18, height: 18, color: MUTED }} />
            <span style={{ fontSize: 13.5, fontWeight: 700, color: TC, flex: 1 }}>سجل العمليات</span>
            <span style={{ fontSize: 12, color: MUTED }}>{state.audit.length}</span>
            <ChevronLeft style={{ width: 18, height: 18, color: MUTED }} />
          </div>
      </Link>
    </div>
  );
}
