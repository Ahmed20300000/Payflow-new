import { useEffect, useState, type CSSProperties } from 'react';
import { X, Calendar, MapPin, Camera, FolderInput, Trash2 } from 'lucide-react';
import { getFileData } from '@/lib/fileDb';
import { base64ToBlobUrl } from '@/lib/imageUtils';
import type { DevPhoto } from '@/lib/propertyDev';
import { PhotoThumb } from './PhotoThumb';
import { BORDER, MUTED, SOFT, FONT } from './devStyles';

// Small circular overlay control shown on each photo tile (move / delete).
const ctrlBtn = (bg: string): CSSProperties => ({
  width: 26, height: 26, borderRadius: 999, background: bg, color: '#fff',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
});

function fmtDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ar-SA-u-ca-gregory-nu-latn', {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function Lightbox({ photo, onClose }: { photo: DevPhoto; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let created: string | null = null;
    // Prefer the original (full-res, preserved) for the lightbox; only read the
    // display blob as a fallback when the original is missing, so we don't pull
    // two large base64 strings into memory on every open.
    getFileData(photo.originalBlobId)
      .then((b64) => b64 ?? getFileData(photo.displayBlobId))
      .then((b64) => {
        if (!alive || !b64) return;
        created = base64ToBlobUrl(b64);
        setUrl(created);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [photo]);

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 1300,
        background: 'rgba(0,0,0,0.88)',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        padding: 'calc(16px + var(--safe-top)) 12px calc(16px + var(--safe-bottom))',
      }}
      dir="rtl"
    >
      <button
        onClick={onClose}
        aria-label="إغلاق"
        style={{
          position: 'absolute', top: 'calc(12px + var(--safe-top))', insetInlineStart: 12,
          width: 40, height: 40, borderRadius: 999, border: 'none',
          background: 'rgba(255,255,255,0.16)', color: '#fff',
          display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
        }}
      >
        <X style={{ width: 22, height: 22 }} />
      </button>
      {url ? (
        <img
          src={url}
          alt={photo.filename}
          onClick={(e) => e.stopPropagation()}
          style={{ maxWidth: '100%', maxHeight: '78vh', objectFit: 'contain', borderRadius: 10 }}
        />
      ) : (
        <div style={{ color: '#fff', fontFamily: FONT }}>جارٍ التحميل…</div>
      )}
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          marginTop: 14, color: '#e5e5e5', fontFamily: FONT, fontSize: 12.5,
          display: 'flex', gap: 16, flexWrap: 'wrap', justifyContent: 'center', maxWidth: 600,
        }}
      >
        <span style={{ fontWeight: 700 }}>{photo.filename}</span>
        {photo.exif.takenAt && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Calendar style={{ width: 13, height: 13 }} /> {fmtDate(photo.exif.takenAt)}
          </span>
        )}
        {photo.exif.device && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Camera style={{ width: 13, height: 13 }} /> {photo.exif.device}
          </span>
        )}
        {typeof photo.exif.gpsLat === 'number' && (
          <a
            href={`https://maps.google.com/?q=${photo.exif.gpsLat},${photo.exif.gpsLng}`}
            target="_blank"
            rel="noreferrer"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#c4b5fd' }}
          >
            <MapPin style={{ width: 13, height: 13 }} /> الموقع
          </a>
        )}
      </div>
    </div>
  );
}

export function PhotoGrid({
  photos,
  empty = 'لا توجد صور هنا بعد',
  onManage,
  onDelete,
}: {
  photos: DevPhoto[];
  empty?: string;
  /** When set, each tile shows a "نقل إلى مجلد آخر" control that opens the manage sheet. */
  onManage?: (p: DevPhoto) => void;
  /** When set, each tile shows a delete control (confirms before removing). */
  onDelete?: (p: DevPhoto) => void;
}) {
  const [open, setOpen] = useState<DevPhoto | null>(null);

  if (!photos.length) {
    return (
      <div
        style={{
          background: SOFT, border: `1px dashed ${BORDER}`, borderRadius: 14,
          padding: '26px 18px', textAlign: 'center', color: MUTED,
          fontFamily: FONT, fontSize: 13,
        }}
      >
        {empty}
      </div>
    );
  }

  const tile: CSSProperties = {
    position: 'relative', aspectRatio: '1 / 1', borderRadius: 12, overflow: 'hidden',
    border: `1px solid ${BORDER}`, padding: 0, cursor: 'pointer', background: SOFT,
  };

  return (
    <>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(108px, 1fr))',
          gap: 9,
        }}
      >
        {photos.map((p) => (
          <button key={p.id} onClick={() => setOpen(p)} style={tile} title={p.filename}>
            <PhotoThumb blobId={p.displayBlobId} alt={p.filename} />
            {(onManage || onDelete) && (
              <span
                style={{
                  position: 'absolute', insetInlineStart: 5, top: 5,
                  display: 'inline-flex', gap: 5,
                }}
              >
                {onManage && (
                  <span
                    role="button"
                    tabIndex={0}
                    aria-label="نقل إلى مجلد آخر"
                    title="نقل إلى مجلد آخر"
                    onClick={(e) => { e.stopPropagation(); onManage(p); }}
                    style={ctrlBtn('rgba(0,0,0,0.55)')}
                  >
                    <FolderInput style={{ width: 14, height: 14 }} />
                  </span>
                )}
                {onDelete && (
                  <span
                    role="button"
                    tabIndex={0}
                    aria-label="حذف الصورة"
                    title="حذف الصورة"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (window.confirm('حذف هذه الصورة نهائياً؟ لا يمكن التراجع.')) onDelete(p);
                    }}
                    style={ctrlBtn('rgba(190,18,18,0.82)')}
                  >
                    <Trash2 style={{ width: 14, height: 14 }} />
                  </span>
                )}
              </span>
            )}
            {p.exif.takenAt && (
              <span
                style={{
                  position: 'absolute', insetInlineStart: 5, bottom: 5,
                  background: 'rgba(0,0,0,0.6)', color: '#fff', fontSize: 9.5,
                  padding: '2px 6px', borderRadius: 6, fontFamily: FONT,
                }}
              >
                {new Date(p.exif.takenAt).toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', {
                  month: 'short', day: 'numeric',
                })}
              </span>
            )}
          </button>
        ))}
      </div>
      {open && <Lightbox photo={open} onClose={() => setOpen(null)} />}
    </>
  );
}
