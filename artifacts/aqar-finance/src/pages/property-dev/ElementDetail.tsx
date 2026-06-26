import { useState } from 'react';
import { Link } from 'wouter';
import { ChevronRight, Layers3 } from 'lucide-react';
import { usePropertyDev } from '@/lib/usePropertyDev';
import {
  getElement, photosForElement, sectionLabelWith, removePhoto, STAGE_DEFS, type DevStage, type DevPhoto,
} from '@/lib/propertyDev';
import { PhotoGrid } from '@/components/property-dev/PhotoGrid';
import { PhotoUploader } from '@/components/property-dev/PhotoUploader';
import { ConfirmSheet } from '@/components/property-dev/ConfirmSheet';
import {
  TC, LC, MUTED, BORDER, FONT, SOFT, ACCENT, stageTint,
} from '@/components/property-dev/devStyles';

const TABS: DevStage[] = ['before', 'during', 'after'];

function NotFound() {
  return (
    <div dir="rtl" style={{ fontFamily: FONT, color: TC, textAlign: 'center', padding: 40 }}>
      <p style={{ color: MUTED }}>العنصر غير موجود.</p>
      <Link href="/property-development" style={{ color: ACCENT }}>العودة إلى تطوير العقار</Link>
    </div>
  );
}

export default function ElementDetail({ elementId }: { elementId: string }) {
  const { state } = usePropertyDev();
  const [tab, setTab] = useState<DevStage>('before');
  const [manage, setManage] = useState<DevPhoto | null>(null);

  const el = getElement(state, elementId);
  if (!el) return <NotFound />;

  const photos = photosForElement(state, elementId, tab);

  return (
    <div dir="rtl" style={{ fontFamily: FONT, color: TC }}>
      <button
        onClick={() => window.history.back()}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: MUTED, background: 'none', border: 'none', cursor: 'pointer', fontSize: 13, fontFamily: FONT, marginBottom: 14, padding: 0 }}
      >
        <ChevronRight style={{ width: 17, height: 17 }} /> رجوع
      </button>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18, justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <div style={{ width: 46, height: 46, borderRadius: 13, background: SOFT, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Layers3 style={{ width: 23, height: 23, color: ACCENT }} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: TC }}>{el.titleAr}</h1>
            <p style={{ margin: '2px 0 0', fontSize: 12.5, color: MUTED }}>{sectionLabelWith(state, el.section)}</p>
          </div>
        </div>
        <PhotoUploader
          label={`إضافة صور — ${STAGE_DEFS.find((s) => s.key === tab)?.ar}`}
          variant="plain"
          target={{ stage: tab, section: el.section, elementId }}
        />
      </div>

      {el.notes && (
        <p style={{ fontSize: 13, color: LC, lineHeight: 1.7, background: SOFT, border: `1px solid ${BORDER}`, borderRadius: 12, padding: '12px 14px', margin: '0 0 18px' }}>
          {el.notes}
        </p>
      )}

      {/* Tabs: before / during / after */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 16, background: SOFT, padding: 4, borderRadius: 12, border: `1px solid ${BORDER}` }}>
        {TABS.map((t) => {
          const def = STAGE_DEFS.find((s) => s.key === t)!;
          const active = tab === t;
          const tint = stageTint[t];
          const count = photosForElement(state, elementId, t).length;
          return (
            <button
              key={t}
              onClick={() => setTab(t)}
              style={{
                flex: 1, padding: '9px 6px', borderRadius: 9, border: 'none', cursor: 'pointer',
                fontFamily: FONT, fontSize: 13, fontWeight: active ? 800 : 600,
                background: active ? '#fff' : 'transparent',
                color: active ? tint.fg : MUTED,
                boxShadow: active ? '0 1px 4px rgba(0,0,0,0.08)' : 'none',
              }}
            >
              {def.ar}
              {count > 0 && (
                <span style={{ marginInlineStart: 5, fontSize: 11, opacity: 0.8 }}>({count})</span>
              )}
            </button>
          );
        })}
      </div>

      <PhotoGrid photos={photos} onManage={setManage} onDelete={(p) => removePhoto(p.id)} empty={`لا توجد صور لمرحلة «${STAGE_DEFS.find((s) => s.key === tab)?.ar}» لهذا العنصر.`} />

      {manage && <ConfirmSheet photo={manage} state={state} onClose={() => setManage(null)} />}
    </div>
  );
}
