import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  type Folder as DocFolder,
  getFolders, createFolder, renameFolder, deleteFolder,
  getItems, getAllItemsAcrossFolders,
} from '@/lib/smartDocs';
import { deleteFileData } from '@/lib/fileDb';
import GuardianshipPayments from './GuardianshipPayments';
import { FoldersView } from './smartdocs/FoldersView';
import { FolderDetail } from './smartdocs/FolderDetail';
import { CategoryDocsView } from './smartdocs/CategoryDocsView';
import { CATEGORIES, categoryCounts as computeCategoryCounts, type CategoryKey } from './smartdocs/categories';

// ──────────────────────────────────────────────────────────────────────────
// COMPONENT
// ──────────────────────────────────────────────────────────────────────────
export default function SmartDocs() {
  const [folders, setFolders] = useState<DocFolder[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  // In-page categorized view (واتساب / إيميل / مستندات خارجية / Word / PDF /
  // Excel / JPG). Mutually exclusive with the folder-detail view — no routes.
  const [activeCategory, setActiveCategory] = useState<CategoryKey | null>(null);
  // Top-level extra view: مدفوعات الولي على القاصر. Sits alongside the
  // folders/folder-detail views — picks up the whole canvas.
  const [showGuardianship, setShowGuardianship] = useState(false);

  useEffect(() => { setFolders(getFolders()); }, []);

  // Per-folder doc count for the folder grid (cheap — just metadata).
  const folderCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const f of folders) out[f.id] = getItems(f.id).length;
    return out;
  }, [folders]);

  // Per-category counts for the التصنيفات nav cards — computed once across all
  // folders. Recomputed whenever the folder set changes (covers add/delete).
  const categoryCounts = useMemo(
    () => computeCategoryCounts(getAllItemsAcrossFolders()),
    [folders],
  );

  function handleNewFolder() {
    const name = window.prompt('اسم المجلد الجديد:', '');
    if (!name) return;
    const f = createFolder(name);
    setFolders(getFolders());
    setActiveId(f.id);
  }

  function handleRenameFolder(id: string) {
    const current = folders.find((f) => f.id === id);
    const name = window.prompt('اسم المجلد:', current?.name || '');
    if (name === null) return;
    renameFolder(id, name);
    setFolders(getFolders());
  }

  async function handleDeleteFolder(id: string) {
    const f = folders.find((x) => x.id === id);
    if (!f) return;
    const items = getItems(id);
    if (!window.confirm(`سيتم حذف المجلد "${f.name}" مع ${items.length} مستند بداخله — هل تريد المتابعة؟`)) return;
    await Promise.allSettled(items.map((it) => deleteFileData(it.id)));
    deleteFolder(id);
    setFolders(getFolders());
    if (activeId === id) setActiveId(null);
    toast.success('تم حذف المجلد');
  }

  const activeFolder = activeId ? folders.find((f) => f.id === activeId) ?? null : null;

  // The guardianship view takes the entire canvas (its own layout + bg),
  // so we render it WITHOUT the outer rtl/padding wrapper.
  if (showGuardianship) {
    // The Guardianship page is a fully self-contained workspace with its
    // own attachments — no longer cross-linked with SmartDocs folders.
    return <GuardianshipPayments onBack={() => setShowGuardianship(false)} />;
  }

  return (
    <div style={{ direction: 'rtl', fontFamily: "'Cairo',sans-serif", padding: 'clamp(10px, 1.5vw, 18px)', width: '100%', boxSizing: 'border-box' }}>
      {activeCategory ? (
        <CategoryDocsView
          config={CATEGORIES[activeCategory]}
          onBack={() => setActiveCategory(null)}
        />
      ) : !activeFolder ? (
        <FoldersView
          folders={folders}
          counts={folderCounts}
          categoryCounts={categoryCounts}
          onOpen={(id) => setActiveId(id)}
          onOpenCategory={(k) => setActiveCategory(k)}
          onNew={handleNewFolder}
          onRename={handleRenameFolder}
          onDelete={handleDeleteFolder}
          onOpenGuardianship={() => setShowGuardianship(true)}
          onRefresh={() => setFolders(getFolders())}
        />
      ) : (
        <FolderDetail
          folder={activeFolder}
          onBack={() => { setActiveId(null); setFolders(getFolders()); }}
          onRename={() => handleRenameFolder(activeFolder.id)}
        />
      )}
    </div>
  );
}
