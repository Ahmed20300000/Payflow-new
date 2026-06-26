import { useEffect, useMemo, useState } from 'react';
import {
  Users, Plus, Search, Pencil, Trash2, Mail, Phone, Building2, X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  type Beneficiary,
  getBeneficiaries, createBeneficiary, updateBeneficiary, deleteBeneficiary,
  syncBeneficiariesFromServer,
} from '@/lib/beneficiaries';

const TC = '#2a2a2e';
const LC = '#6b7280';
const LN = '#e5e7eb';
const ACCENT_BG = '#dcfce7';
const ACCENT_FG = '#15803d';

export default function Beneficiaries() {
  const [list, setList] = useState<Beneficiary[]>([]);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Beneficiary | 'new' | null>(null);

  useEffect(() => {
    // Show whatever is in the local cache instantly, then refresh from server.
    setList(getBeneficiaries());
    syncBeneficiariesFromServer().then((fresh) => setList(fresh)).catch(() => {});
    // Re-render whenever any other place in the app mutates beneficiaries.
    const onChange = () => setList(getBeneficiaries());
    window.addEventListener('aqar:beneficiaries-changed', onChange);
    return () => window.removeEventListener('aqar:beneficiaries-changed', onChange);
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((b) =>
      [b.name, b.canonicalName, b.accountNumber, b.email, b.phone, b.role, b.organization]
        .some((v) => (v || '').toLowerCase().includes(q)),
    );
  }, [list, search]);

  async function handleSave(input: Omit<Beneficiary, 'id' | 'createdAt'>, id?: string) {
    try {
      if (id) {
        await updateBeneficiary(id, input);
        toast.success('تم تحديث المستفيد');
      } else {
        await createBeneficiary(input);
        toast.success('تمت إضافة المستفيد');
      }
      setEditing(null);
      setList(getBeneficiaries());
    } catch (e) {
      console.error(e);
      toast.error('تعذّر الحفظ — تحقق من الاتصال وحاول مرة أخرى');
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('حذف هذا المستفيد؟')) return;
    try {
      await deleteBeneficiary(id);
      setList(getBeneficiaries());
      toast.success('تم الحذف');
    } catch (e) {
      console.error(e);
      toast.error('تعذّر الحذف — حاول مرة أخرى');
    }
  }

  return (
    <div dir="rtl" style={{ padding: '24px clamp(16px, 3vw, 36px)', fontFamily: "'Cairo',sans-serif", color: TC, minHeight: '100%' }}>
      {/* Header */}
      <div style={{ textAlign: 'center', marginBottom: 18 }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <Users style={{ width: 22, height: 22, color: TC }} />
          <h1 style={{ fontSize: 20, fontWeight: 600, margin: 0 }}>المستفيدين</h1>
        </div>
        <p style={{ fontSize: 12, color: LC, margin: '6px 0 0' }}>
          تعريف الأشخاص لتمييز المرسل والمستلم في التسجيلات الصوتية والمستندات
        </p>
      </div>

      {/* Toolbar */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 16 }}>
        <button onClick={() => setEditing('new')}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 14px', borderRadius: 9, border: 'none', background: '#ececec', color: '#1f1f1f', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
          <Plus style={{ width: 14, height: 14 }} />
          إضافة مستفيد
        </button>
        <div style={{ flex: 1, position: 'relative', minWidth: 220 }}>
          <Search style={{ width: 14, height: 14, color: LC, position: 'absolute', insetInlineStart: 12, top: '50%', transform: 'translateY(-50%)' }} />
          <input value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="ابحث بالاسم أو الجوال أو الإيميل..."
            style={{ width: '100%', padding: '10px 36px', borderRadius: 9, border: `0.5px solid ${LN}`, background: '#fff', fontSize: 12, fontFamily: "'Cairo',sans-serif", color: TC, boxSizing: 'border-box' }} />
        </div>
      </div>

      {/* Cards grid — auto-fills based on viewport (iPhone, iPad, laptop) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 14 }}>
        {filtered.map((b) => (
          <BeneficiaryCard key={b.id} b={b}
            onEdit={() => setEditing(b)}
            onDelete={() => handleDelete(b.id)} />
        ))}
        {filtered.length === 0 && (
          <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '60px 20px', color: LC, background: '#fff', border: `0.5px dashed ${LN}`, borderRadius: 12 }}>
            <Users style={{ width: 32, height: 32, color: LN, margin: '0 auto 10px' }} />
            <p style={{ margin: 0, fontSize: 13 }}>
              {list.length === 0
                ? 'ابدأ بإضافة المستفيدين من زر "إضافة مستفيد"'
                : 'لا توجد نتائج للبحث'}
            </p>
          </div>
        )}
      </div>

      {/* Edit / new modal */}
      {editing && (
        <BeneficiaryModal
          initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={(data) => handleSave(data, editing === 'new' ? undefined : editing.id)} />
      )}
    </div>
  );
}

// ── Card ────────────────────────────────────────────────────────────────────
function BeneficiaryCard({ b, onEdit, onDelete }: {
  b: Beneficiary; onEdit: () => void; onDelete: () => void;
}) {
  return (
    <div style={{ background: '#fff', border: `0.5px solid ${LN}`, borderRadius: 12, padding: 14, display: 'flex', flexDirection: 'column', gap: 10, position: 'relative' }}>
      {/* top: avatar + name + actions */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flex: 1, minWidth: 0 }}>
          <div style={{ flexShrink: 0, width: 38, height: 38, borderRadius: '50%', background: ACCENT_BG, color: ACCENT_FG, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 14 }}>
            {(b.name || '?').trim().charAt(0)}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: TC, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {b.name || '—'}
            </p>
            {b.role && (
              <p style={{ margin: '2px 0 0', fontSize: 11, color: LC }}>{b.role}</p>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button onClick={onEdit} title="تعديل"
            style={{ padding: 5, borderRadius: 6, border: `0.5px solid ${LN}`, background: '#fff', cursor: 'pointer', display: 'flex' }}>
            <Pencil style={{ width: 12, height: 12, color: TC }} />
          </button>
          <button onClick={onDelete} title="حذف"
            style={{ padding: 5, borderRadius: 6, border: `0.5px solid ${LN}`, background: '#fff', cursor: 'pointer', display: 'flex' }}>
            <Trash2 style={{ width: 12, height: 12, color: '#b91c1c' }} />
          </button>
        </div>
      </div>
      {/* contact lines */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        {b.email && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: LC }} dir="ltr">
            <Mail style={{ width: 12, height: 12, color: LC, flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.email}</span>
          </div>
        )}
        {b.phone && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: LC }} dir="ltr">
            <Phone style={{ width: 12, height: 12, color: LC, flexShrink: 0 }} />
            <span>{b.phone}</span>
          </div>
        )}
        {b.organization && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: LC }}>
            <Building2 style={{ width: 12, height: 12, color: LC, flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.organization}</span>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Modal ────────────────────────────────────────────────────────────────────
function BeneficiaryModal(props: {
  initial: Beneficiary | null;
  onClose: () => void;
  onSave: (b: Omit<Beneficiary, 'id' | 'createdAt'>) => void;
}) {
  const [form, setForm] = useState({
    name: props.initial?.name || '',
    role: props.initial?.role || '',
    email: props.initial?.email || '',
    phone: props.initial?.phone || '',
    organization: props.initial?.organization || '',
    notes: props.initial?.notes || '',
  });

  // Escape closes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') props.onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props]);

  function set<K extends keyof typeof form>(k: K, v: string) { setForm((f) => ({ ...f, [k]: v })); }

  function handleSubmit() {
    if (!form.name.trim()) {
      toast.error('الاسم مطلوب');
      return;
    }
    props.onSave(form);
  }

  const inputStyle: React.CSSProperties = {
    width: '100%', padding: '8px 10px', borderRadius: 8, border: `0.5px solid ${LN}`,
    fontSize: 12, fontFamily: "'Cairo',sans-serif", background: '#fff', color: TC, boxSizing: 'border-box',
  };

  return (
    <div onClick={props.onClose} role="dialog" aria-modal="true"
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} dir="rtl"
        style={{ background: '#fff', borderRadius: 14, padding: 22, width: '100%', maxWidth: 580, maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 14px 40px rgba(0,0,0,0.18)', fontFamily: "'Cairo',sans-serif" }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h3 style={{ fontSize: 16, fontWeight: 800, margin: 0, color: TC }}>
            {props.initial ? 'تعديل المستفيد' : 'إضافة مستفيد جديد'}
          </h3>
          <button onClick={props.onClose} style={{ padding: 6, borderRadius: 8, border: 'none', background: '#f0f0f0', cursor: 'pointer', display: 'flex' }}>
            <X style={{ width: 15, height: 15, color: TC }} />
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Field label="الاسم *">
            <input value={form.name} onChange={(e) => set('name', e.target.value)} style={inputStyle} />
          </Field>
          <Field label="المسمى / الدور">
            <input value={form.role} onChange={(e) => set('role', e.target.value)} placeholder="مثال: رئيس مجلس الإدارة" style={inputStyle} />
          </Field>
          <Field label="البريد الإلكتروني">
            <input dir="ltr" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="name@example.com" style={inputStyle} />
          </Field>
          <Field label="الجوال">
            <input dir="ltr" value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+9665XXXXXXXX" style={inputStyle} />
          </Field>
          <Field label="الجهة" full>
            <input value={form.organization} onChange={(e) => set('organization', e.target.value)} placeholder="مثال: مكتب الفرج للمراجعة المالية" style={inputStyle} />
          </Field>
          <Field label="ملاحظات" full>
            <textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} style={{ ...inputStyle, resize: 'vertical' }} />
          </Field>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
          <button onClick={props.onClose}
            style={{ padding: '8px 16px', borderRadius: 9, border: `0.5px solid ${LN}`, background: '#fff', color: TC, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
            إلغاء
          </button>
          <button onClick={handleSubmit}
            style={{ padding: '8px 18px', borderRadius: 9, border: 'none', background: '#ececec', color: '#1f1f1f', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
            حفظ
          </button>
        </div>
      </div>
    </div>
  );
}

function Field(props: { label: string; full?: boolean; children: React.ReactNode }) {
  return (
    <label style={{ display: 'block', gridColumn: props.full ? '1 / -1' : 'auto' }}>
      <span style={{ display: 'block', fontSize: 11, color: LC, marginBottom: 4 }}>{props.label}</span>
      {props.children}
    </label>
  );
}
