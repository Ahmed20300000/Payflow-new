import { useState } from 'react';
import { Link } from 'wouter';
import { ChevronRight, ChevronLeft, Plus, Layers3, X } from 'lucide-react';
import { usePropertyDev } from '@/lib/usePropertyDev';
import {
  STAGE_DEFS, sectionsForStageWith, sectionLabelWith, elementsBySection, filedPhotos,
  photosForElement, addElement, removePhoto, type DevStage, type SectionKey, type DevPhoto,
} from '@/lib/propertyDev';
import { PhotoGrid } from '@/components/property-dev/PhotoGrid';
import { PhotoUploader } from '@/components/property-dev/PhotoUploader';
import { ConfirmSheet } from '@/components/property-dev/ConfirmSheet';
import {
  CARD, TC, LC, MUTED, BORDER, FONT, SOFT, ACCENT, stageTint,
} from '@/components/property-dev/devStyles';

function NotFound() {
  return (
    <div dir="rtl" style={{ fontFamily: FONT, color: TC, textAlign: 'center', padding: 40 }}>
      <p style={{ color: MUTED }}>القسم غير موجود.</p>
      <Link href="/property-development" style={{ color: ACCENT }}>العودة إلى تطوير العقار</Link>
    </div>
  );
}

export default function SectionView({ stage, section }: { stage: string; section: string }) {
  const { state } = usePropertyDev();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [manage, setManage] = useState<DevPhoto | null>(null);

  const stageDef = STAGE_DEFS.find((s) => s.key === stage);
  if (!stageDef) return <NotFound />;
  const key = stageDef.key as DevStage;
  const validSections = sectionsForStageWith(state, key).map((s) => s.key);
  if (!validSections.includes(section as SectionKey)) return <NotFound />;
  const sec = section as SectionKey;
  const tint = stageTint[key];

  const elements = elementsBySection(state, sec);
  const unlinked = filedPhotos(state, key, sec).filter((p) => !p.elementId);

  const onAdd = async () => {
    if (!title.trim()) return;
    setSaving(true);
    try {
      await addElement({ titleAr: title.trim(), section: sec });
      setTitle('');
      setAdding(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div dir="rtl" style={{ fontFamily: FONT, color: TC }}>
      <Link href={`/property-development/${key}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: MUTED, textDecoration: 'none', fontSize: 13, marginBottom: 14 }}>
        <ChevronRight style={{ width: 17, height: 17 }} /> {stageDef.ar}
      </Link>

      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 18, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: TC }}>{sectionLabelWith(state, sec)}</h1>
          <p style={{ margin: '3px 0 0', fontSize: 12.5, color: MUTED }}>
            <span style={{ color: tint.fg, fontWeight: 700 }}>{stageDef.ar}</span>
            {' · '}{elements.length} عنصر · {unlinked.length} صورة غير مرتبطة
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <PhotoUploader label="إضافة صور" variant="plain" target={{ stage: key, section: sec }} />
          <button
            onClick={() => setAdding((v) => !v)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#fff', color: TC, border: `1px solid ${BORDER}`, padding: '9px 14px', borderRadius: 11, fontWeight: 700, fontSize: 13, fontFamily: FONT, cursor: 'pointer' }}
          >
            {adding ? <X style={{ width: 15, height: 15 }} /> : <Plus style={{ width: 15, height: 15 }} />}
            {adding ? 'إلغاء' : 'إضافة عنصر'}
          </button>
        </div>
      </div>

      {adding && (
        <div style={{ ...CARD, display: 'flex', gap: 8, marginBottom: 16, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onAdd()}
            placeholder="اسم العنصر، مثال: دورة مياه الدور الأول"
            style={{ flex: 1, minWidth: 200, padding: '10px 12px', borderRadius: 10, border: `1px solid ${BORDER}`, fontFamily: FONT, fontSize: 13, background: SOFT, color: TC }}
          />
          <button
            onClick={onAdd}
            disabled={!title.trim() || saving}
            style={{ background: TC, color: '#fff', border: 'none', padding: '10px 18px', borderRadius: 10, fontWeight: 800, fontSize: 13, fontFamily: FONT, cursor: 'pointer', opacity: !title.trim() || saving ? 0.6 : 1 }}
          >
            حفظ
          </button>
        </div>
      )}

      {/* Elements */}
      {elements.length > 0 && (
        <div style={{ marginBottom: 22 }}>
          <h2 style={{ fontSize: 13.5, fontWeight: 800, color: LC, margin: '0 0 10px' }}>العناصر</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 11 }}>
            {elements.map((el) => {
              const total = photosForElement(state, el.id).length;
              return (
                <Link key={el.id} href={`/property-development/element/${el.id}`} style={{ textDecoration: 'none' }}>
                    <div style={{ ...CARD, padding: '14px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 11 }}>
                      <div style={{ width: 38, height: 38, borderRadius: 10, background: SOFT, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        <Layers3 style={{ width: 19, height: 19, color: tint.fg }} />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13.5, fontWeight: 700, color: TC, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{el.titleAr}</div>
                        <div style={{ fontSize: 11.5, color: MUTED, marginTop: 1 }}>{total} صورة</div>
                      </div>
                      <ChevronLeft style={{ width: 16, height: 16, color: MUTED, flexShrink: 0 }} />
                    </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {/* Unlinked photos in this section */}
      <div>
        <h2 style={{ fontSize: 13.5, fontWeight: 800, color: LC, margin: '0 0 10px' }}>
          صور القسم {unlinked.length > 0 && <span style={{ color: MUTED, fontWeight: 500 }}>({unlinked.length})</span>}
        </h2>
        <PhotoGrid photos={unlinked} onManage={setManage} onDelete={(p) => removePhoto(p.id)} empty="لا توجد صور غير مرتبطة في هذا القسم." />
      </div>

      {manage && <ConfirmSheet photo={manage} state={state} onClose={() => setManage(null)} />}
    </div>
  );
}
