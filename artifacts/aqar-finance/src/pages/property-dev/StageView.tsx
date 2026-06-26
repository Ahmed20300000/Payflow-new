import { useState } from 'react';
import { Link } from 'wouter';
import { ChevronRight, ChevronLeft, FolderPlus, X, Trash2, type LucideIcon } from 'lucide-react';
import { usePropertyDev } from '@/lib/usePropertyDev';
import {
  STAGE_DEFS, sectionsForStageWith, filedPhotos, countFiled,
  addCustomFolder, removeFolder, type DevStage, type SectionKey,
} from '@/lib/propertyDev';
import { DedupButton } from '@/components/property-dev/DedupButton';
import {
  CARD, TC, MUTED, FONT, SOFT, BORDER, ACCENT, stageTint, TRADE_ICON, CHANGE_ICON, FOLDER_ICON,
} from '@/components/property-dev/devStyles';

const ALL_STAGES: DevStage[] = ['before', 'during', 'after', 'changes'];

/** Resolve a folder icon from any section key (built-in trade, change kind,
 *  legacy 'general', or a user-added custom folder). */
function iconFor(sec: SectionKey): LucideIcon {
  const trade = (TRADE_ICON as Record<string, LucideIcon>)[sec as string];
  if (trade) return trade;
  const change = (CHANGE_ICON as Record<string, LucideIcon>)[sec as string];
  if (change) return change;
  return FOLDER_ICON;
}

function NotFound() {
  return (
    <div dir="rtl" style={{ fontFamily: FONT, color: TC, textAlign: 'center', padding: 40 }}>
      <p style={{ color: MUTED }}>المرحلة غير موجودة.</p>
      <Link href="/property-development" style={{ color: ACCENT }}>العودة إلى تطوير العقار</Link>
    </div>
  );
}

export default function StageView({ stage }: { stage: string }) {
  const { state } = usePropertyDev();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  const def = STAGE_DEFS.find((s) => s.key === stage);
  if (!def) return <NotFound />;
  const key = def.key as DevStage;
  const tint = stageTint[key];
  // All four stages now share ONE set of trade folders, so all are manageable
  // (add folder / delete folder / dedup) and render the same distribution.
  const manageable = true;
  const customKeys = new Set((state.customFolders ?? []).map((c) => c.key));

  const backBar = (
    <Link href="/property-development" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: MUTED, textDecoration: 'none', fontFamily: FONT, fontSize: 13, marginBottom: 14 }}>
      <ChevronRight style={{ width: 17, height: 17 }} /> تطوير العقار
    </Link>
  );

  const header = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
      <div style={{ width: 46, height: 46, borderRadius: 13, background: tint.tint, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        <span style={{ color: tint.fg, fontWeight: 800, fontSize: 18 }}>{STAGE_DEFS.findIndex((s) => s.key === key) + 1}</span>
      </div>
      <div>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: TC }}>{def.ar}</h1>
        <p style={{ margin: '2px 0 0', fontSize: 12.5, color: MUTED }}>{countFiled(state, key)} صورة مصنّفة</p>
      </div>
    </div>
  );

  // Every stage shows the same shared trade folders (+ any legacy section that
  // still holds photos for this stage, so nothing is ever orphaned).
  const items = sectionsForStageWith(state, key).map((f) => ({
    key: f.key,
    ar: f.ar,
    Icon: iconFor(f.key),
    custom: customKeys.has(f.key),
  }));

  const onAddFolder = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      await addCustomFolder(name.trim());
      setName('');
      setAdding(false);
    } finally {
      setSaving(false);
    }
  };

  const onDeleteFolder = async (k: SectionKey, ar: string) => {
    // Folders are shared across ALL stages, and removeFolder re-files every photo
    // in the folder back to the inbox — so report the combined count across stages.
    const n = ALL_STAGES.reduce((sum, s) => sum + countFiled(state, s, k), 0);
    const msg = n > 0
      ? `حذف المجلد «${ar}»؟ سيتم إرجاع ${n} صورة إلى مجلد الفرز حتى لا تُفقد.`
      : `حذف المجلد «${ar}»؟`;
    if (!window.confirm(msg)) return;
    await removeFolder(k);
  };

  return (
    <div dir="rtl" style={{ fontFamily: FONT, color: TC }}>
      {backBar}
      {header}

      {manageable && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
          {filedPhotos(state, key).length > 1 && (
            <DedupButton
              photos={filedPhotos(state, key)}
              guard={(p) => p.status === 'filed' && p.stage === key}
            />
          )}
          <button
            onClick={() => setAdding((v) => !v)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#fff', color: TC, border: `1px solid ${BORDER}`, padding: '9px 14px', borderRadius: 11, fontWeight: 700, fontSize: 13, fontFamily: FONT, cursor: 'pointer' }}
          >
            {adding ? <X style={{ width: 15, height: 15 }} /> : <FolderPlus style={{ width: 15, height: 15 }} />}
            {adding ? 'إلغاء' : 'إضافة مجلد'}
          </button>
        </div>
      )}

      {manageable && adding && (
        <div style={{ ...CARD, display: 'flex', gap: 8, marginBottom: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onAddFolder()}
            placeholder="اسم المجلد، مثال: أعمال العزل"
            style={{ flex: 1, minWidth: 200, padding: '10px 12px', borderRadius: 10, border: `1px solid ${BORDER}`, fontFamily: FONT, fontSize: 13, background: SOFT, color: TC }}
          />
          <button
            onClick={onAddFolder}
            disabled={!name.trim() || saving}
            style={{ background: TC, color: '#fff', border: 'none', padding: '10px 18px', borderRadius: 10, fontWeight: 800, fontSize: 13, fontFamily: FONT, cursor: 'pointer', opacity: !name.trim() || saving ? 0.6 : 1 }}
          >
            حفظ
          </button>
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
          gap: 11,
        }}
      >
        {items.map(({ key: sec, ar, Icon, custom }) => {
          const count = countFiled(state, key, sec);
          return (
            <div key={sec} style={{ position: 'relative' }}>
              <Link href={`/property-development/${key}/${sec}`} style={{ textDecoration: 'none' }}>
                <div style={{ ...CARD, padding: '15px 14px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 11 }}>
                  <div style={{ width: 40, height: 40, borderRadius: 11, background: SOFT, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <Icon style={{ width: 20, height: 20, color: tint.fg }} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: TC, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {ar}
                      {custom && <span style={{ fontSize: 10, color: MUTED, fontWeight: 600, marginInlineStart: 5 }}>مخصّص</span>}
                    </div>
                    <div style={{ fontSize: 11.5, color: MUTED, marginTop: 1 }}>{count} صورة</div>
                  </div>
                  <ChevronLeft style={{ width: 17, height: 17, color: MUTED, flexShrink: 0 }} />
                </div>
              </Link>
              {manageable && (
                <span
                  role="button"
                  tabIndex={0}
                  aria-label={`حذف مجلد ${ar}`}
                  title="حذف المجلد"
                  onClick={() => onDeleteFolder(sec, ar)}
                  style={{
                    position: 'absolute', top: -7, insetInlineEnd: -7,
                    width: 24, height: 24, borderRadius: 999,
                    background: '#fff', border: `1px solid ${BORDER}`, color: '#dc2626',
                    boxShadow: '0 1px 4px rgba(0,0,0,0.12)',
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
                  }}
                >
                  <Trash2 style={{ width: 12.5, height: 12.5 }} />
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
