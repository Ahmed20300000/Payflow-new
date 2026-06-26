import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ImageOff } from 'lucide-react';
import { getFileData } from '@/lib/fileDb';
import { base64ToBlobUrl } from '@/lib/imageUtils';
import { MUTED, SOFT } from './devStyles';

/**
 * Loads a blob from IndexedDB by key and renders it as an <img>.
 *
 * Decoding is gated on visibility via IntersectionObserver: a thumbnail only
 * reads its base64 from IDB, decodes it, and holds an object URL while it is
 * on (or near) screen, and frees that memory once scrolled well out of view.
 * Without this, a gallery of thousands of photos would trigger thousands of
 * simultaneous IDB reads + base64 decodes + object URLs and crash iOS Safari.
 */
export function PhotoThumb({
  blobId,
  alt = '',
  style,
}: {
  blobId: string;
  alt?: string;
  style?: CSSProperties;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    // Environments without IntersectionObserver just load eagerly.
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) setVisible(e.isIntersecting);
      },
      { rootMargin: '300px' }, // start loading slightly before it enters view
    );
    io.observe(node);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) {
      // The previous (visible) run's cleanup already revoked its object URL;
      // just drop the reference so the bytes are released while off-screen.
      setUrl(null);
      return;
    }
    let alive = true;
    let created: string | null = null;
    setFailed(false);
    getFileData(blobId)
      .then((b64) => {
        if (!alive) return;
        if (!b64) {
          setFailed(true);
          return;
        }
        created = base64ToBlobUrl(b64);
        setUrl(created);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [visible, blobId]);

  const base: CSSProperties = {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block',
    background: SOFT,
    ...style,
  };

  return (
    <div ref={wrapRef} style={{ width: '100%', height: '100%' }}>
      {failed ? (
        <div
          style={{
            ...base,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: MUTED,
          }}
        >
          <ImageOff style={{ width: 22, height: 22 }} />
        </div>
      ) : url ? (
        <img src={url} alt={alt} loading="lazy" style={base} />
      ) : (
        <div style={{ ...base, animation: 'pulse 1.2s ease-in-out infinite' }} />
      )}
    </div>
  );
}
