import { useRef, useState, type CSSProperties } from 'react';
import { CopyMinus } from 'lucide-react';
import { toast } from 'sonner';
import { findDuplicatePhotoIds, removePhotos, type DevPhoto } from '@/lib/propertyDev';
import { BORDER, TC, FONT } from './devStyles';

/**
 * "حذف المكرر" — scans the given photos for byte-identical duplicates and, after
 * a confirm, deletes all but one copy of each. Reusable across the inbox and the
 * before/during/after stage pages; manages its own scan progress + busy state.
 */
export function DedupButton({
  photos,
  guard,
  style,
}: {
  photos: DevPhoto[];
  /** Re-checked against the latest state at delete time so a photo that moved out
   *  of this view while the confirm was open is never wrongly removed. */
  guard?: (p: DevPhoto) => boolean;
  style?: CSSProperties;
}) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const tickRef = useRef(0);

  const run = async () => {
    if (busy) return;
    if (photos.length < 2) {
      toast.info('لا توجد صور كافية للفحص');
      return;
    }
    setBusy(true);
    setProgress({ done: 0, total: photos.length });
    tickRef.current = 0;
    try {
      const dupIds = await findDuplicatePhotoIds(photos, (done, total) => {
        const now = Date.now();
        if (now - tickRef.current > 200 || done === total) {
          tickRef.current = now;
          setProgress({ done, total });
        }
      });
      if (dupIds.length === 0) {
        toast.success('لا توجد صور مكررة');
        return;
      }
      const ok = window.confirm(
        `تم العثور على ${dupIds.length} صورة مكررة. حذفها؟ سيتم الإبقاء على نسخة واحدة من كل صورة.`,
      );
      if (!ok) return;
      const deleted = await removePhotos(dupIds, guard);
      if (deleted > 0) toast.success(`تم حذف ${deleted} صورة مكررة`);
      else toast.info('لم يتم حذف أي صورة (ربما تغيّرت الصور).');
    } catch {
      toast.error('تعذّر فحص الصور المكررة. حاول مرة أخرى.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      onClick={run}
      disabled={busy}
      title="حذف الصور المكررة"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        background: '#fff',
        color: TC,
        border: `1px solid ${BORDER}`,
        padding: '9px 14px',
        borderRadius: 11,
        fontWeight: 700,
        fontSize: 13,
        fontFamily: FONT,
        cursor: busy ? 'default' : 'pointer',
        opacity: busy ? 0.7 : 1,
        ...style,
      }}
    >
      <CopyMinus style={{ width: 15, height: 15 }} />
      {busy ? `جارٍ الفحص… ${progress.done}/${progress.total}` : 'حذف المكرر'}
    </button>
  );
}
