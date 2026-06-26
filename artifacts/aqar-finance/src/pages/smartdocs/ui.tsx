import { useEffect } from 'react';
import { FileText, FileSpreadsheet, FileImage, FileCode2, X } from 'lucide-react';
import { type DocFileType } from '@/lib/smartDocs';

// ── Design tokens (match the rest of the app) ────────────────────────────
export const TC = '#000';
export const LC = '#6a6a6a';
export const LN = '#d8d8d8';
export const CARD: React.CSSProperties = {
  background: '#fff',
  border: `1px solid ${LN}`,
  borderRadius: 14,
};

// Pastel tile colors per file-type stat card.
export const TYPE_TINT: Record<DocFileType, { bg: string; fg: string; label: string }> = {
  word:  { bg: '#e2e4f5', fg: '#6c70b3', label: 'وورد'   },
  pdf:   { bg: '#fee2e2', fg: '#b91c1c', label: 'PDF'    },
  excel: { bg: '#dcfce7', fg: '#15803d', label: 'إكسل'   },
  jpg:   { bg: '#fef3c7', fg: '#a16207', label: 'صور (JPG)' },
  other: { bg: '#ede9fe', fg: '#6d28d9', label: 'أخرى'  },
};

export function typeIcon(t: DocFileType, size = 18) {
  const style = { width: size, height: size, color: TYPE_TINT[t].fg };
  switch (t) {
    case 'word':  return <FileText style={style} />;
    case 'pdf':   return <FileText style={style} />;
    case 'excel': return <FileSpreadsheet style={style} />;
    case 'jpg':   return <FileImage style={style} />;
    case 'other': return <FileCode2 style={style} />;
  }
}

// ── Sub-components ──────────────────────────────────────────────
export function Th({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <th style={{ padding: '11px 12px', fontSize: 11, fontWeight: 700, color: LC, textAlign: 'right', ...style }}>
      {children}
    </th>
  );
}
export function Td({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <td style={{ padding: '10px 12px', verticalAlign: 'middle', ...style }}>
      {children}
    </td>
  );
}

// ── Form primitives ──────────────────────────────────────────────────────
export const inputStyle = {
  width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${LN}`,
  fontSize: 12, fontFamily: "'Cairo',sans-serif", background: '#fff', color: TC,
};
export const btnGhost: React.CSSProperties = {
  padding: '8px 16px', borderRadius: 9, border: `1px solid ${LN}`, background: '#fff',
  color: TC, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: "'Cairo',sans-serif",
};
export const btnPrimary: React.CSSProperties = {
  padding: '8px 18px', borderRadius: 9, border: 'none', background: '#ececec',
  color: '#1f1f1f', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: "'Cairo',sans-serif",
};

export function Field(props: { label: string; full?: boolean; children: React.ReactNode }) {
  return (
    <label style={{ display: 'block', gridColumn: props.full ? '1 / -1' : 'auto' }}>
      <span style={{ display: 'block', fontSize: 11, color: LC, marginBottom: 4 }}>{props.label}</span>
      {props.children}
    </label>
  );
}

export function Input(props: { value: string; onChange: (v: string) => void; type?: string }) {
  return (
    <input type={props.type || 'text'} value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
      style={inputStyle as React.CSSProperties} />
  );
}

export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p style={{ fontSize: 11, color: LC, margin: '0 0 3px' }}>{label}</p>
      <p style={{ fontSize: 13, fontWeight: 600, color: TC, margin: 0 }}>{value}</p>
    </div>
  );
}

export function ModalShell(props: { title: string; onClose: () => void; children: React.ReactNode; maxWidth?: number }) {
  // Close on Escape key — keeps keyboard accessibility consistent with the
  // click-outside behavior already provided by the backdrop.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') props.onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props]);
  return (
    <div onClick={props.onClose}
      role="dialog" aria-modal="true" aria-label={props.title}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()}
        style={{ background: '#fff', borderRadius: 14, padding: 22, width: '100%', maxWidth: props.maxWidth ?? 720, maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 14px 40px rgba(0,0,0,0.18)', fontFamily: "'Cairo',sans-serif" }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, gap: 12 }}>
          <h3 style={{ fontSize: 16, fontWeight: 800, margin: 0, color: TC }}>{props.title}</h3>
          <button onClick={props.onClose} style={{ padding: 6, borderRadius: 8, border: 'none', background: '#f0f0f0', cursor: 'pointer', display: 'flex' }}>
            <X style={{ width: 15, height: 15, color: TC }} />
          </button>
        </div>
        {props.children}
      </div>
    </div>
  );
}
