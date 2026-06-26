import { Fragment, useState, type CSSProperties } from 'react';
import { Link } from 'wouter';
import { FolderPlus, X, FolderCog, type LucideIcon } from 'lucide-react';
import { usePropertyDev } from '@/lib/usePropertyDev';
import {
  STAGE_DEFS, sectionsForStageWith, countFiled,
  addCustomFolder,
  type DevStage, type SectionKey,
} from '@/lib/propertyDev';
import {
  CARD, TC, MUTED, BORDER, SOFT, FONT, stageTint, TRADE_ICON, CHANGE_ICON, FOLDER_ICON,
} from '@/components/property-dev/devStyles';

// The three development stages shown side-by-side as columns. The 4th stage
// (تغييرات التطوير) is shown separately below the matrix on the parent page.
const MATRIX_STAGES: DevStage[] = ['before', 'during', 'after'];

function iconFor(sec: SectionKey): LucideIcon {
  const trade = (TRADE_ICON as Record<string, LucideIcon>)[sec as string];
  if (trade) return trade;
  const change = (CHANGE_ICON as Record<string, LucideIcon>)[sec as string];
  if (change) return change;
  return FOLDER_ICON;
}

/**
 * One unified page: every development trade is a ROW, and the three stages
 * (قبل / أثناء / بعد) are COLUMNS shown side-by-side — so the same trade
 * (e.g. السباكة) is visible across all three stages at once, instead of
 * navigating into three separate stage folders.
 *
 * Folder management:
 * - «إضافة مجلد» here adds a folder that appears as a new row under ALL stages.
 * - Each stage HEADER links into that stage's folder grid (StageView), which
 *   has the spacious delete-folder / dedup controls — readable on iPhone.
 * - Each CELL links into that stage+section's photos (SectionView), where
 *   photos can be added / moved / deleted.
 */
export default function StageMatrix() {
  const { state } = usePropertyDev();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  // Union of all trade/section folders that appear in any of the three stages,
  // preserving order (built-in trades first, then any legacy/custom sections).
  const rowMap = new Map<SectionKey, string>();
  for (const s of MATRIX_STAGES) {
    for (const f of sectionsForStageWith(state, s)) {
      if (!rowMap.has(f.key)) rowMap.set(f.key, f.ar);
    }
  }
  const rows = [...rowMap.entries()].map(([key, ar]) => ({ key, ar, Icon: iconFor(key) }));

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

  const GRID: CSSProperties = {
    minWidth: 350,
    display: 'grid',
    gridTemplateColumns: 'minmax(116px, 1.3fr) repeat(3, minmax(74px, 1fr))',
    gap: 7,
  };

  return (
    <div style={{ fontFamily: FONT, marginBottom: 18 }}>
      {/* ── Add-folder toolbar ── */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 12 }}>
        <button
          onClick={() => setAdding((v) => !v)}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#fff', color: TC, border: `1px solid ${BORDER}`, padding: '9px 14px', borderRadius: 11, fontWeight: 700, fontSize: 13, fontFamily: FONT, cursor: 'pointer' }}
        >
          {adding ? <X style={{ width: 15, height: 15 }} /> : <FolderPlus style={{ width: 15, height: 15 }} />}
          {adding ? 'إلغاء' : 'إضافة مجلد'}
        </button>
      </div>

      {adding && (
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

      <div style={{ overflowX: 'auto', paddingBottom: 4 }}>
        <div style={GRID}>
          {/* ── Header row ── */}
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 12.5, fontWeight: 800, color: MUTED,
          }}>
            العمل
          </div>
          {MATRIX_STAGES.map((s) => {
            const def = STAGE_DEFS.find((d) => d.key === s)!;
            const t = stageTint[s];
            return (
              <Link
                key={s}
                href={`/property-development/${s}`}
                aria-label={`إدارة مجلدات ${def.ar}`}
                title={`إدارة مجلدات ${def.ar} (إضافة / حذف)`}
                style={{ textDecoration: 'none' }}
              >
                <div
                  style={{
                    background: t.tint, color: t.fg, borderRadius: 11,
                    padding: '8px 6px', textAlign: 'center', cursor: 'pointer',
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 800, whiteSpace: 'nowrap' }}>{def.ar}</div>
                  <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.85, marginTop: 1 }}>
                    {countFiled(state, s)} صورة
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 9.5, fontWeight: 700, opacity: 0.85, marginTop: 3 }}>
                    <FolderCog style={{ width: 11, height: 11 }} /> إدارة
                  </div>
                </div>
              </Link>
            );
          })}

          {/* ── One row per trade ── */}
          {rows.map(({ key: sec, ar, Icon }) => (
            <Fragment key={sec}>
              {/* Row label (right-most in RTL) */}
              <div style={{
                display: 'flex', alignItems: 'center', gap: 8,
                padding: '0 10px', minHeight: 56,
                borderRadius: 11, border: `1px solid ${BORDER}`, background: '#fff',
              }}>
                <div style={{
                  width: 32, height: 32, borderRadius: 9, background: SOFT, flexShrink: 0,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <Icon style={{ width: 17, height: 17, color: MUTED }} />
                </div>
                <span style={{
                  flex: 1, minWidth: 0,
                  fontSize: 13, fontWeight: 700, color: TC,
                  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                }}>
                  {ar}
                </span>
              </div>

              {/* One cell per stage */}
              {MATRIX_STAGES.map((s) => {
                const count = countFiled(state, s, sec);
                const t = stageTint[s];
                const stageAr = STAGE_DEFS.find((d) => d.key === s)?.ar ?? '';
                const cellLabel = `${ar} — ${stageAr} — ${count} صورة`;
                return (
                  <Link
                    key={s}
                    href={`/property-development/${s}/${sec}`}
                    style={{ textDecoration: 'none' }}
                    aria-label={cellLabel}
                  >
                    <div
                      title={cellLabel}
                      style={{
                        minHeight: 56, borderRadius: 11,
                        border: `1px solid ${BORDER}`, background: '#fff',
                        display: 'flex', flexDirection: 'column',
                        alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
                      }}
                    >
                      <span style={{
                        fontSize: 18, fontWeight: 800, lineHeight: 1,
                        color: count > 0 ? t.fg : '#c4c4c8',
                      }}>
                        {count}
                      </span>
                      <span style={{ fontSize: 10.5, fontWeight: 600, color: MUTED, marginTop: 3 }}>
                        صورة
                      </span>
                    </div>
                  </Link>
                );
              })}
            </Fragment>
          ))}
        </div>
      </div>
    </div>
  );
}
