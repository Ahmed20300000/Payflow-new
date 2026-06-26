import { useState } from 'react';
import { Folder, FolderPlus, FolderOpen, Pencil, Trash2 } from 'lucide-react';
import { CARD, TC, LC, LN } from './ui';
import { type Folder as DocFolder, DEFAULT_FOLDER_NAME } from '@/lib/smartDocs';
import { CATEGORIES, CATEGORY_ORDER, type CategoryKey } from './categories';
import { DriveImportBar } from '@/components/DriveImportBar';

// ──────────────────────────────────────────────────────────────────────────
// FOLDERS VIEW
// ──────────────────────────────────────────────────────────────────────────
export function FoldersView(props: {
  folders: DocFolder[];
  counts: Record<string, number>;
  categoryCounts: Record<CategoryKey, number>;
  onOpen: (id: string) => void;
  onOpenCategory: (k: CategoryKey) => void;
  onNew: () => void;
  onRename: (id: string) => void;
  onDelete: (id: string) => void;
  onOpenGuardianship: () => void;
  onRefresh: () => void;
}) {
  const { folders, counts, categoryCounts, onOpen, onOpenCategory, onNew, onRename, onDelete, onOpenGuardianship, onRefresh } = props;
  // Drive-import target folder. Defaults to the standard "مرفقات المستندات"
  // folder; the user can redirect the pull to any folder via the dropdown.
  const defaultTarget = folders.find((f) => f.name === DEFAULT_FOLDER_NAME)?.id ?? folders[folders.length - 1]?.id ?? '';
  const [override, setOverride] = useState<string | null>(null);
  const target = (override && folders.some((f) => f.id === override)) ? override : defaultTarget;
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 22, gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ fontSize: 26, fontWeight: 800, margin: 0, color: TC }}>المستندات الشاملة</h1>
          <p style={{ fontSize: 13, color: LC, margin: '6px 0 0' }}>
            عدّة مجلدات لتنظيم مستنداتك حسب الموضوع أو القضية
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button onClick={onOpenGuardianship} title="فتح صفحة مدفوعات الولي على القاصر"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 18px', borderRadius: 10, border: `1px solid ${LN}`, background: '#fff', color: '#1f1f1f', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
            <FolderOpen style={{ width: 16, height: 16 }} />
            مدفوعات الولاية
          </button>
          <button onClick={onNew}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 18px', borderRadius: 10, border: 'none', background: '#ececec', color: '#1f1f1f', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
            <FolderPlus style={{ width: 16, height: 16 }} />
            مجلد جديد
          </button>
        </div>
      </div>

      {/* Google Drive import — pulls Word / Excel / PDF / WhatsApp / images
          from the configured "documents" Drive folder into the chosen folder. */}
      {folders.length > 0 && target && (
        <div style={{ marginBottom: 22 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: TC, fontFamily: "'Cairo',sans-serif" }}>السحب من درايف إلى مجلد:</span>
            <select value={target} onChange={(e) => setOverride(e.target.value)}
              style={{ padding: '7px 10px', borderRadius: 9, border: `1px solid ${LN}`, background: '#fff', color: TC, fontSize: 12.5, fontFamily: "'Cairo',sans-serif", cursor: 'pointer' }}>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          </div>
          <DriveImportBar category="documents" targetFolderId={target} onDone={onRefresh} />
        </div>
      )}

      {/* Categorized cross-folder views — filtered tables over every folder */}
      <div style={{ marginBottom: 26 }}>
        <h2 style={{ fontSize: 15, fontWeight: 800, margin: '0 0 12px', color: TC }}>التصنيفات</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 12 }}>
          {CATEGORY_ORDER.map((k) => {
            const c = CATEGORIES[k];
            return (
              <button key={k} onClick={() => onOpenCategory(k)} title={c.title}
                style={{ ...CARD, padding: 14, display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer', textAlign: 'right', fontFamily: "'Cairo',sans-serif" }}>
                <div style={{ background: c.navTint.bg, padding: 9, borderRadius: 11, display: 'flex', flexShrink: 0 }}>
                  {c.navIcon}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: TC, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</div>
                  <div style={{ fontSize: 11, color: LC, marginTop: 2 }}>{categoryCounts[k] || 0} مستند</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <h2 style={{ fontSize: 15, fontWeight: 800, margin: '0 0 12px', color: TC }}>المجلدات</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 14 }}>
        {folders.map((f) => (
          <div key={f.id} style={{ ...CARD, padding: 16, position: 'relative', cursor: 'pointer' }}
               onClick={() => onOpen(f.id)}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <div style={{ background: '#dcfce7', padding: 8, borderRadius: 10, display: 'flex' }}>
                  <Folder style={{ width: 18, height: 18, color: '#15803d' }} />
                </div>
                <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0, color: TC, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={f.name}>
                  {f.name}
                </h3>
              </div>
              <div style={{ display: 'flex', gap: 4 }} onClick={(e) => e.stopPropagation()}>
                <button onClick={() => onRename(f.id)} title="إعادة تسمية"
                  style={{ padding: 5, borderRadius: 6, border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex' }}>
                  <Pencil style={{ width: 13, height: 13, color: LC }} />
                </button>
                <button onClick={() => onDelete(f.id)} title="حذف"
                  style={{ padding: 5, borderRadius: 6, border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex' }}>
                  <Trash2 style={{ width: 13, height: 13, color: '#b91c1c' }} />
                </button>
              </div>
            </div>
            <p style={{ fontSize: 11, color: LC, margin: '12px 0 0' }}>
              {counts[f.id] || 0} مستند · {new Date(f.createdAt).toLocaleDateString('ar-SA')}
            </p>
          </div>
        ))}
        {folders.length === 0 && (
          <div style={{ ...CARD, padding: 40, textAlign: 'center', gridColumn: '1 / -1' }}>
            <FolderOpen style={{ width: 40, height: 40, color: LN, margin: '0 auto 10px' }} />
            <p style={{ margin: 0, fontSize: 13, color: LC }}>لا توجد مجلدات بعد — أنشئ أول مجلد للبدء</p>
          </div>
        )}
      </div>
    </>
  );
}
