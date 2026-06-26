import { useRef, useState } from 'react';
import { TC, LC, LN } from './ui';
import { type SmartDoc } from '@/lib/smartDocs';

// "تفاصيل الموضوع" cell. Shows a short ~6-word single-line preview to keep the
// table tidy (no wrapping); hovering reveals a floating box with the full
// content, and clicking opens the full summary modal. Mobile (no hover) falls
// back to the tap → modal path.
function firstWords(s: string, n = 6): string {
  const w = s.trim().split(/\s+/).filter(Boolean);
  return w.length <= n ? s.trim() : w.slice(0, n).join(' ') + '…';
}

export function DetailsCell({ doc, onOpen }: { doc: SmartDoc; onOpen: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const isAgreement = doc.contentType === 'agreement';
  const parties = doc.parties || [];
  const hasContent = !!doc.summaryAr || isAgreement;

  // Short single-line label shown inside the cell.
  let preview: string;
  if (isAgreement) {
    preview = doc.companyName
      ? doc.companyName
      : doc.summaryAr ? firstWords(doc.summaryAr) : 'عقد / اتفاقية';
  } else {
    preview = doc.summaryAr ? firstWords(doc.summaryAr) : '';
  }

  function show() {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const W = 340, H = 240;
    let left = r.left;
    if (left + W > window.innerWidth - 12) left = window.innerWidth - W - 12;
    if (left < 12) left = 12;
    // Flip above the cell when a below-placement would overflow the viewport.
    let top = r.bottom + 6;
    if (top + H > window.innerHeight - 12) top = Math.max(12, r.top - H - 6);
    setPos({ top, left });
  }
  function hide() { setPos(null); }

  return (
    <div style={{ position: 'relative' }}
      onMouseEnter={hasContent ? show : undefined}
      onMouseLeave={hide}>
      <button ref={ref} onClick={onOpen}
        style={{ display: 'flex', alignItems: 'center', gap: 5, width: '100%', background: 'none',
          border: 'none', padding: 0, cursor: 'pointer', fontFamily: "'Cairo',sans-serif", textAlign: 'right' }}>
        {isAgreement && (
          <span style={{ flexShrink: 0, padding: '1px 6px', borderRadius: 10, background: '#e2e4f5', color: '#3f43a3', fontSize: 9, fontWeight: 700 }}>
            عقد
          </span>
        )}
        <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          color: preview ? TC : LC, fontSize: 12 }}>
          {preview || 'اضغط للعرض'}
        </span>
      </button>

      {pos && hasContent && (
        <div style={{ position: 'fixed', top: pos.top, left: pos.left, width: 340, maxWidth: '92vw',
          background: '#fff', border: `1px solid ${LN}`, borderRadius: 10, boxShadow: '0 10px 30px rgba(0,0,0,0.18)',
          padding: 12, zIndex: 9999, direction: 'rtl', fontFamily: "'Cairo',sans-serif", pointerEvents: 'none',
          maxHeight: '70vh', overflow: 'hidden' }}>
          {isAgreement && (
            <div style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: parties.length ? 6 : 0 }}>
                <span style={{ padding: '2px 8px', borderRadius: 12, background: '#e2e4f5', color: '#3f43a3', fontSize: 10, fontWeight: 700 }}>عقد / اتفاقية</span>
                {doc.companyName && <span style={{ fontSize: 11.5, color: TC, fontWeight: 700 }}>{doc.companyName}</span>}
              </div>
              {parties.length > 0 && (
                <div style={{ fontSize: 11, color: TC, lineHeight: 1.7 }}>
                  {parties.slice(0, 5).map((p, i) => (
                    <div key={i}>
                      <span style={{ color: LC, fontWeight: 700 }}>• </span>
                      {p.name || '—'}{p.role && <span style={{ color: LC }}> — {p.role}</span>}
                    </div>
                  ))}
                  {parties.length > 5 && <div style={{ color: LC, fontSize: 10 }}>+ {parties.length - 5} طرف آخر</div>}
                </div>
              )}
            </div>
          )}
          {doc.summaryAr
            ? <div style={{ fontSize: 11.5, color: TC, lineHeight: 1.75, whiteSpace: 'pre-wrap' }}>{doc.summaryAr}</div>
            : !isAgreement && <div style={{ fontSize: 11, color: LC }}>لا يوجد ملخص — اضغط لعرض المستند</div>}
          <div style={{ fontSize: 9.5, color: LC, marginTop: 8, textAlign: 'left' }}>اضغط لعرض التفاصيل الكاملة</div>
        </div>
      )}
    </div>
  );
}
