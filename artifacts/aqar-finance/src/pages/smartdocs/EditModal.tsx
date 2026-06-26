import { useEffect, useRef, useState } from 'react';
import { ModalShell, Field, Input, inputStyle, btnGhost, btnPrimary, LN, LC, TC } from './ui';
import { type Beneficiary, searchBeneficiaries } from '@/lib/beneficiaries';
import { type SmartDoc, type DocFileType } from '@/lib/smartDocs';

export function EditModal(props: { doc: SmartDoc; onClose: () => void; onSave: (d: SmartDoc) => void }) {
  const [draft, setDraft] = useState<SmartDoc>(props.doc);
  function set<K extends keyof SmartDoc>(k: K, v: SmartDoc[K]) {
    setDraft((d) => ({ ...d, [k]: v }));
  }
  // Pull a beneficiary into either the sender or recipient role.
  function applyBeneficiary(role: 'sender' | 'recipient', b: Beneficiary) {
    setDraft((d) => ({
      ...d,
      [role]: b.name,
      [`${role}Email`]: b.email,
      [`${role}Phone`]: b.phone,
      [`${role}Role`]: b.role,
      // Auto-fill entity if empty.
      entity: d.entity || b.organization,
    }));
  }

  return (
    <ModalShell title="تعديل المستند" onClose={props.onClose} maxWidth={780}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <Field label="العنوان"><Input value={draft.title} onChange={(v) => set('title', v)} /></Field>
        <Field label="التاريخ"><Input type="date" value={draft.date} onChange={(v) => set('date', v)} /></Field>
        <Field label="الجهة" full><Input value={draft.entity} onChange={(v) => set('entity', v)} /></Field>

        <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, padding: 12, borderRadius: 10, background: '#fafafa', border: `1px solid ${LN}` }}>
          <div style={{ gridColumn: '1 / -1', fontSize: 11, fontWeight: 700, color: LC, marginBottom: -4 }}>
            بيانات المرسل
          </div>
          <Field label="اسم المرسل">
            <BeneficiaryAutocompleteInput
              value={draft.sender}
              onChange={(v) => set('sender', v)}
              onPick={(b) => applyBeneficiary('sender', b)} />
          </Field>
          <Field label="المسمى / الدور">
            <Input value={draft.senderRole || ''} onChange={(v) => set('senderRole', v)} />
          </Field>
          <Field label="البريد الإلكتروني">
            <Input value={draft.senderEmail || ''} onChange={(v) => set('senderEmail', v)} />
          </Field>
          <Field label="الجوال">
            <Input value={draft.senderPhone || ''} onChange={(v) => set('senderPhone', v)} />
          </Field>
        </div>

        <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, padding: 12, borderRadius: 10, background: '#fafafa', border: `1px solid ${LN}` }}>
          <div style={{ gridColumn: '1 / -1', fontSize: 11, fontWeight: 700, color: LC, marginBottom: -4 }}>
            بيانات المستلم
          </div>
          <Field label="اسم المستلم">
            <BeneficiaryAutocompleteInput
              value={draft.recipient}
              onChange={(v) => set('recipient', v)}
              onPick={(b) => applyBeneficiary('recipient', b)} />
          </Field>
          <Field label="المسمى / الدور">
            <Input value={draft.recipientRole || ''} onChange={(v) => set('recipientRole', v)} />
          </Field>
          <Field label="البريد الإلكتروني">
            <Input value={draft.recipientEmail || ''} onChange={(v) => set('recipientEmail', v)} />
          </Field>
          <Field label="الجوال">
            <Input value={draft.recipientPhone || ''} onChange={(v) => set('recipientPhone', v)} />
          </Field>
        </div>

        <Field label="نوع الملف">
          <select value={draft.fileType} onChange={(e) => set('fileType', e.target.value as DocFileType)}
            style={inputStyle as React.CSSProperties}>
            <option value="word">وورد</option>
            <option value="pdf">PDF</option>
            <option value="excel">إكسل</option>
            <option value="jpg">صور (JPG)</option>
            <option value="other">أخرى</option>
          </select>
        </Field>
        <div /> {/* spacer */}

        {/* Financial transaction details — optional fields, populated by AI
            for SADAD bills, transfers, receipts. Editable here. */}
        <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, padding: 12, borderRadius: 10, background: '#fafafa', border: `1px solid ${LN}` }}>
          <div style={{ gridColumn: '1 / -1', fontSize: 11, fontWeight: 700, color: LC, marginBottom: -4 }}>
            تفاصيل العملية المالية (اختياري)
          </div>
          <Field label="نوع العملية">
            <select value={draft.operationType || ''} onChange={(e) => set('operationType', e.target.value || undefined)}
              style={inputStyle as React.CSSProperties}>
              <option value="">— لا ينطبق —</option>
              <option value="حوالة بنكية">حوالة بنكية</option>
              <option value="سداد فاتورة">سداد فاتورة</option>
              <option value="إيصال استلام">إيصال استلام</option>
              <option value="إيداع نقدي">إيداع نقدي</option>
              <option value="سحب نقدي">سحب نقدي</option>
              <option value="شيك">شيك</option>
              <option value="فاتورة">فاتورة</option>
              <option value="أخرى">أخرى</option>
            </select>
          </Field>
          <Field label="المبلغ">
            <input type="number" step="0.01" min="0" inputMode="decimal" dir="ltr"
              value={draft.amount ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                // Empty input → clear amount entirely (and currency along with it).
                if (v === '') { set('amount', undefined); set('currency', undefined); return; }
                const n = parseFloat(v);
                if (Number.isFinite(n)) {
                  set('amount', n);
                  if (!draft.currency) set('currency', 'SAR');
                }
              }}
              style={{ ...inputStyle, fontVariantNumeric: 'tabular-nums' } as React.CSSProperties} />
          </Field>
          <Field label="العملة">
            <select value={draft.currency || ''}
              onChange={(e) => set('currency', e.target.value || undefined)}
              disabled={!draft.amount || draft.amount <= 0}
              style={inputStyle as React.CSSProperties}>
              <option value="SAR">SAR — ر.س</option>
              <option value="USD">USD — $</option>
              <option value="EUR">EUR — €</option>
              <option value="GBP">GBP — £</option>
              <option value="AED">AED — د.إ</option>
              <option value="EGP">EGP — ج.م</option>
              <option value="KWD">KWD — د.ك</option>
              <option value="BHD">BHD — د.ب</option>
            </select>
          </Field>
        </div>

        <Field label="ملخص بالعربية" full>
          <textarea value={draft.summaryAr} onChange={(e) => set('summaryAr', e.target.value)}
            rows={3} style={{ ...inputStyle, resize: 'vertical' }} />
        </Field>
        <Field label="English summary / translation" full>
          <textarea dir="ltr" value={draft.summaryEn} onChange={(e) => set('summaryEn', e.target.value)}
            rows={3} style={{ ...inputStyle, resize: 'vertical', fontFamily: 'system-ui, sans-serif' }} />
        </Field>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
        <button onClick={props.onClose} style={btnGhost}>إلغاء</button>
        <button onClick={() => props.onSave(draft)} style={btnPrimary}>حفظ</button>
      </div>
    </ModalShell>
  );
}

// Inline autocomplete that pulls suggestions from the beneficiaries store.
// Picking a suggestion invokes onPick with the full record so the parent can
// auto-fill the related contact fields.
function BeneficiaryAutocompleteInput(props: {
  value: string;
  onChange: (v: string) => void;
  onPick: (b: Beneficiary) => void;
}) {
  const [open, setOpen] = useState(false);
  const [matches, setMatches] = useState<Beneficiary[]>([]);
  const [active, setActive] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Refresh suggestions as the user types. Reset highlight to top.
  useEffect(() => {
    const m = searchBeneficiaries(props.value);
    setMatches(m);
    setActive(0);
  }, [props.value]);

  // Close on outside click.
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  // Keep the highlighted item scrolled into view.
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.children[active] as HTMLElement | undefined;
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [active, open]);

  function pick(b: Beneficiary) {
    props.onPick(b);
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open || matches.length === 0) {
      if (e.key === 'ArrowDown' && matches.length > 0) { e.preventDefault(); setOpen(true); }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const pickItem = matches[active];
      if (pickItem) pick(pickItem);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      // Stop the modal-level Escape handler from also closing the dialog.
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'Tab') {
      // Tab leaves the field — close the dropdown but let the focus move on.
      setOpen(false);
    }
  }

  return (
    <div ref={containerRef} style={{ position: 'relative' }}>
      <input value={props.value}
        onChange={(e) => { props.onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        role="combobox"
        aria-expanded={open && matches.length > 0}
        aria-autocomplete="list"
        placeholder="اكتب الاسم لاختيار من المستفيدين..."
        style={inputStyle as React.CSSProperties} />
      {open && matches.length > 0 && (
        <div ref={listRef} role="listbox"
          style={{ position: 'absolute', top: '100%', insetInlineStart: 0, insetInlineEnd: 0, marginTop: 4, background: '#fff', border: `1px solid ${LN}`, borderRadius: 8, boxShadow: '0 6px 20px rgba(0,0,0,0.10)', zIndex: 220, maxHeight: 220, overflowY: 'auto' }}>
          {matches.map((b, i) => (
            <button key={b.id} type="button" role="option" aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(b)}
              style={{ width: '100%', textAlign: 'right', background: i === active ? '#f3f4f6' : 'transparent', border: 'none', padding: '8px 10px', cursor: 'pointer', borderBottom: `1px solid ${LN}`, fontFamily: "'Cairo',sans-serif", display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ flexShrink: 0, width: 26, height: 26, borderRadius: '50%', background: '#dcfce7', color: '#15803d', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 11 }}>
                {(b.name || '?').trim().charAt(0)}
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 12, fontWeight: 700, color: TC, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.name}</span>
                <span style={{ display: 'block', fontSize: 10, color: LC, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {[b.role, b.organization].filter(Boolean).join(' — ')}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
