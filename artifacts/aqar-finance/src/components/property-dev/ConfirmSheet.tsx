import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { X, Check, Trash2, Sparkles, Loader2, Plus } from 'lucide-react';
import {
  STAGE_DEFS,
  sectionsForStageWith,
  sectionLabelWith,
  addElement,
  confirmPhoto,
  removePhoto,
  type DevPhoto,
  type DevStage,
  type SectionKey,
  type PropertyDevState,
} from '@/lib/propertyDev';
import { PhotoThumb } from './PhotoThumb';
import { ACCENT, ACCENT_TINT, BORDER, FONT, LC, MUTED, SOFT, TC, stageTint } from './devStyles';

function chip(active: boolean, accentTint = ACCENT_TINT, accentFg = TC): CSSProperties {
  return {
    padding: '7px 13px', borderRadius: 999, cursor: 'pointer', fontFamily: FONT,
    fontSize: 12.5, fontWeight: active ? 800 : 600, whiteSpace: 'nowrap',
    border: `1px solid ${active ? accentFg : BORDER}`,
    background: active ? accentTint : '#fff',
    color: active ? accentFg : LC,
  };
}

export function ConfirmSheet({
  photo,
  state,
  onClose,
}: {
  photo: DevPhoto;
  state: PropertyDevState;
  onClose: () => void;
}) {
  const initStage: DevStage = photo.stage || photo.ai?.stage || 'during';
  const [stage, setStage] = useState<DevStage>(initStage);

  const initSections = sectionsForStageWith(state, initStage).map((s) => s.key);
  const initSection: SectionKey =
    photo.section && initSections.includes(photo.section)
      ? photo.section
      : photo.ai?.section && initSections.includes(photo.ai.section)
        ? photo.ai.section
        : initSections[0];
  const [section, setSection] = useState<SectionKey>(initSection);
  const [elementId, setElementId] = useState<string>(photo.elementId || '');
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [saving, setSaving] = useState(false);

  // Reset section to a valid one whenever the stage changes.
  useEffect(() => {
    const valid = sectionsForStageWith(state, stage).map((s) => s.key);
    setSection((cur) => (valid.includes(cur) ? cur : valid[0]));
  }, [stage, state]);

  // Clear element link when the section actually changes (elements are
  // section-scoped) — but not on first mount, so an edit keeps its link.
  const firstSection = useRef(true);
  useEffect(() => {
    if (firstSection.current) {
      firstSection.current = false;
      return;
    }
    setElementId('');
    setCreating(false);
    setNewTitle('');
  }, [section]);

  const sections = sectionsForStageWith(state, stage).map((s) => s.key);
  const elements = useMemo(
    () => state.elements.filter((e) => e.section === section),
    [state.elements, section],
  );

  const onConfirm = async () => {
    setSaving(true);
    try {
      let linkId = elementId || undefined;
      if (creating && newTitle.trim()) {
        const el = await addElement({ titleAr: newTitle.trim(), section });
        linkId = el.id;
      }
      await confirmPhoto(photo.id, { stage, section, elementId: linkId });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async () => {
    setSaving(true);
    try {
      await removePhoto(photo.id);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const label = (s: string, en?: string) => (
    <>
      {s}
      {en && <span style={{ fontSize: 9, opacity: 0.6, marginInlineStart: 4 }}>{en}</span>}
    </>
  );

  return (
    <div
      onClick={onClose}
      dir="rtl"
      style={{
        position: 'fixed', inset: 0, zIndex: 1200,
        background: 'rgba(0,0,0,0.5)',
        display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: '#fff', width: '100%', maxWidth: 560,
          borderTopLeftRadius: 22, borderTopRightRadius: 22,
          padding: '12px 18px calc(20px + var(--safe-bottom))',
          maxHeight: '90vh', overflowY: 'auto', fontFamily: FONT, color: TC,
          boxShadow: '0 -8px 40px rgba(0,0,0,0.18)',
        }}
      >
        {/* Grab handle */}
        <div
          style={{
            width: 40, height: 4, borderRadius: 99, background: '#dcdce0',
            margin: '0 auto 14px',
          }}
        />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 16.5, fontWeight: 800 }}>{photo.status === 'filed' ? 'نقل / تعديل التصنيف' : 'تصنيف الصورة'}</h3>
          <button
            onClick={onClose}
            aria-label="إغلاق"
            style={{ border: 'none', background: SOFT, width: 32, height: 32, borderRadius: 999, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <X style={{ width: 18, height: 18, color: MUTED }} />
          </button>
        </div>

        {/* Preview + filename + exif */}
        <div style={{ display: 'flex', gap: 12, marginBottom: 14 }}>
          <div style={{ width: 84, height: 84, borderRadius: 12, overflow: 'hidden', flexShrink: 0, border: `1px solid ${BORDER}` }}>
            <PhotoThumb blobId={photo.displayBlobId} alt={photo.filename} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, wordBreak: 'break-word' }}>{photo.filename}</div>
            {photo.exif.takenAt && (
              <div style={{ fontSize: 11.5, color: MUTED, marginTop: 3 }}>
                {new Date(photo.exif.takenAt).toLocaleString('ar-SA-u-ca-gregory-nu-latn', { dateStyle: 'medium', timeStyle: 'short' })}
              </div>
            )}
            {photo.exif.device && (
              <div style={{ fontSize: 11.5, color: MUTED, marginTop: 2 }}>{photo.exif.device}</div>
            )}
          </div>
        </div>

        {/* AI suggestion banner */}
        {photo.ai && (photo.ai.stage || photo.ai.section) && (
          <div
            style={{
              background: ACCENT_TINT, border: `1px solid #dcdce0`, borderRadius: 12,
              padding: '10px 12px', marginBottom: 16, display: 'flex', gap: 9, alignItems: 'flex-start',
            }}
          >
            <Sparkles style={{ width: 16, height: 16, color: ACCENT, flexShrink: 0, marginTop: 2 }} />
            <div style={{ fontSize: 12, color: '#71717a', lineHeight: 1.6 }}>
              <b>اقتراح الذكاء الاصطناعي:</b>{' '}
              {STAGE_DEFS.find((s) => s.key === photo.ai?.stage)?.ar || '—'} · {sectionLabelWith(state, photo.ai.section)}
              {typeof photo.ai.confidence === 'number' && ` (ثقة ${Math.round(photo.ai.confidence * 100)}%)`}
              {photo.ai.reasonAr && <div style={{ color: '#9a9a9a', marginTop: 3 }}>{photo.ai.reasonAr}</div>}
            </div>
          </div>
        )}

        {/* Stage */}
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: LC, marginBottom: 8 }}>المرحلة</div>
          <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
            {STAGE_DEFS.map((s) => {
              const active = stage === s.key;
              const tint = stageTint[s.key];
              return (
                <button key={s.key} onClick={() => setStage(s.key)} style={chip(active, tint.tint, tint.fg)}>
                  {label(s.ar)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Section */}
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: LC, marginBottom: 8 }}>القسم</div>
          <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
            {sections.map((sec) => (
              <button key={sec} onClick={() => setSection(sec)} style={chip(section === sec)}>
                {sectionLabelWith(state, sec)}
              </button>
            ))}
          </div>
        </div>

        {/* Element link (optional) */}
        <div style={{ marginBottom: 18 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: LC, marginBottom: 8 }}>
            ربط بعنصر <span style={{ color: MUTED, fontWeight: 500 }}>(اختياري)</span>
          </div>
          <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
            <button
              onClick={() => { setElementId(''); setCreating(false); }}
              style={chip(!elementId && !creating)}
            >
              بدون عنصر
            </button>
            {elements.map((el) => (
              <button
                key={el.id}
                onClick={() => { setElementId(el.id); setCreating(false); }}
                style={chip(elementId === el.id)}
              >
                {el.titleAr}
              </button>
            ))}
            <button
              onClick={() => { setCreating(true); setElementId(''); }}
              style={{ ...chip(creating), display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              <Plus style={{ width: 13, height: 13 }} /> عنصر جديد
            </button>
          </div>
          {creating && (
            <input
              autoFocus
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="اسم العنصر، مثال: دورة مياه الدور الأول"
              style={{
                marginTop: 10, width: '100%', padding: '10px 12px', borderRadius: 10,
                border: `1px solid ${BORDER}`, fontFamily: FONT, fontSize: 13, background: SOFT, color: TC,
              }}
            />
          )}
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', gap: 10 }}>
          <button
            onClick={onConfirm}
            disabled={saving || (creating && !newTitle.trim())}
            style={{
              flex: 1, background: TC, color: '#fff', border: 'none', borderRadius: 12,
              padding: '13px', fontWeight: 800, fontSize: 14, fontFamily: FONT,
              cursor: saving ? 'default' : 'pointer', opacity: saving || (creating && !newTitle.trim()) ? 0.7 : 1,
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 7,
            }}
          >
            {saving ? <Loader2 className="animate-spin" style={{ width: 16, height: 16 }} /> : <Check style={{ width: 16, height: 16 }} />}
            تأكيد التصنيف
          </button>
          <button
            onClick={onDelete}
            disabled={saving}
            aria-label="حذف"
            style={{
              background: '#fff', color: '#dc2626', border: `1px solid #fecaca`, borderRadius: 12,
              padding: '13px 16px', fontWeight: 700, fontSize: 14, fontFamily: FONT,
              cursor: saving ? 'default' : 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
            }}
          >
            <Trash2 style={{ width: 16, height: 16 }} />
          </button>
        </div>
      </div>
    </div>
  );
}
