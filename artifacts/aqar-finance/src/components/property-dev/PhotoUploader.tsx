import { useRef, useState, type CSSProperties } from 'react';
import { Upload, Loader2 } from 'lucide-react';
import { compressImage } from '@/lib/imageUtils';
import { fileToDataUrl } from '@/lib/docExtract';
import { parsePhotoExif } from '@/lib/photoExif';
import { suggestPhotoClassification } from '@/lib/propertyDevAi';
import {
  addInboxPhoto,
  addFiledPhoto,
  setPhotoAi,
  uid,
  origBlobKey,
  dispBlobKey,
  type DevPhoto,
  type DevStage,
  type SectionKey,
} from '@/lib/propertyDev';
import { putFileData, deleteFilesData } from '@/lib/fileDb';
import { ACCENT, BORDER, FONT, TC } from './devStyles';

/**
 * Hidden multi-file input + the full upload pipeline:
 *   read EXIF (from ORIGINAL, before compression) → store original blob →
 *   store compressed display blob → add to inbox → ask AI for a suggestion.
 * Files are processed sequentially to bound mobile-Safari memory use.
 */
export function PhotoUploader({
  label = 'تحميل صور',
  variant = 'primary',
  onDone,
  target,
}: {
  label?: string;
  variant?: 'primary' | 'plain';
  onDone?: () => void;
  /** When set, photos are filed DIRECTLY into this folder (stage + section,
   *  optional element) instead of landing in the sorting inbox. */
  target?: { stage: DevStage; section: SectionKey; elementId?: string };
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  const process = async (files: FileList) => {
    const imgs = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return;
    setBusy(true);
    let i = 0;
    for (const file of imgs) {
      i++;
      setStatus(`جارٍ المعالجة ${i}/${imgs.length}`);
      try {
        const exif = await parsePhotoExif(file); // BEFORE compression strips it
        const original = await fileToDataUrl(file);
        const { base64: display, type } = await compressImage(file, {});
        const id = uid('ph_');
        const oKey = origBlobKey(id);
        const dKey = dispBlobKey(id);
        try {
          await putFileData(oKey, original);
          await putFileData(dKey, display);
          const photo: DevPhoto = {
            id,
            originalBlobId: oKey,
            displayBlobId: dKey,
            filename: file.name,
            mime: file.type || type,
            uploadedAt: new Date().toISOString(),
            exif,
            // With a target, the user is filing the photo DIRECTLY into a folder —
            // skip the sorting inbox (and the AI suggestion below).
            status: target ? 'filed' : 'inbox',
            ...(target
              ? { stage: target.stage, section: target.section, elementId: target.elementId }
              : {}),
          };
          if (target) await addFiledPhoto(photo);
          else await addInboxPhoto(photo);
        } catch (writeErr) {
          // Any failure before the inbox metadata is committed can orphan one or
          // both blobs (e.g. the display write fails after the original landed).
          // Delete both so we never leak storage with no record pointing at them.
          try {
            await deleteFilesData([oKey, dKey]);
          } catch {
            /* blob may already be gone */
          }
          throw writeErr;
        }
        // AI auto-classification only matters for inbox photos awaiting sorting;
        // a directly-filed photo is already in its chosen folder.
        if (!target) {
          setStatus(`تحليل ${i}/${imgs.length} بالذكاء الاصطناعي…`);
          try {
            const ai = await suggestPhotoClassification(display, exif, file.name);
            await setPhotoAi(id, ai);
          } catch {
            /* AI suggestion is best-effort; user can still classify manually */
          }
        }
      } catch (err) {
        console.error('property-dev photo upload failed', file.name, err);
      }
    }
    setBusy(false);
    setStatus('');
    if (ref.current) ref.current.value = '';
    onDone?.();
  };

  const btn: CSSProperties =
    variant === 'primary'
      ? {
          background: ACCENT, color: '#fff', border: 'none',
          padding: '11px 18px', borderRadius: 12, fontWeight: 800,
        }
      : {
          background: '#fff', color: TC, border: `1px solid ${BORDER}`,
          padding: '10px 16px', borderRadius: 12, fontWeight: 700,
        };

  return (
    <>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => e.target.files && process(e.target.files)}
      />
      <button
        onClick={() => ref.current?.click()}
        disabled={busy}
        style={{
          ...btn,
          display: 'inline-flex', alignItems: 'center', gap: 8,
          fontSize: 13.5, cursor: busy ? 'default' : 'pointer',
          fontFamily: FONT, opacity: busy ? 0.75 : 1, whiteSpace: 'nowrap',
        }}
      >
        {busy ? (
          <Loader2 className="animate-spin" style={{ width: 16, height: 16 }} />
        ) : (
          <Upload style={{ width: 16, height: 16 }} />
        )}
        {busy ? status || 'جارٍ المعالجة…' : label}
      </button>
    </>
  );
}
