import { useState, useEffect } from 'react';
import { getProperties, saveProperty, updateProperty, deleteProperty, getSummary, type Property } from '@/lib/storage';
import { formatSAR } from '@/lib/utils';
import { Plus, Pencil, Trash2, X, Home, Building2 } from 'lucide-react';
import { toast } from 'sonner';

const TC = '#000';
const LC = '#6a6a6a';
const LN = '#d8d8d8';
const CARD: React.CSSProperties = { background: '#fff', border: '1px solid #d8d8d8', borderRadius: 16, padding: '20px 22px' };

// Soft pastel palette — same family as VAT report cards.
const PASTELS = [
  { bg: '#ede9fe', fg: '#6d28d9' }, // lavender
  { bg: '#fce7f3', fg: '#be185d' }, // pink
  { bg: '#ffedd5', fg: '#c2410c' }, // peach
  { bg: '#fef3c7', fg: '#a16207' }, // yellow
  { bg: '#ddd6fe', fg: '#5b21b6' }, // violet
  { bg: '#cffafe', fg: '#0e7490' }, // sky
];

const EMPTY: Omit<Property, 'id' | 'createdAt'> = {
  name: '', address: '', type: 'residential', totalUnits: 1,
};

export default function Properties() {
  const [properties, setProperties] = useState<Property[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<Omit<Property, 'id' | 'createdAt'>>(EMPTY);

  useEffect(() => { refresh(); }, []);

  function refresh() { setProperties(getProperties()); }

  function openNew() { setForm(EMPTY); setEditId(null); setShowForm(true); }
  function openEdit(p: Property) {
    setForm({ name: p.name, address: p.address, type: p.type, totalUnits: p.totalUnits });
    setEditId(p.id); setShowForm(true);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name) { toast.error('يرجى إدخال اسم العقار'); return; }
    if (editId) { updateProperty(editId, form); toast.success('تم تحديث العقار'); }
    else { saveProperty(form); toast.success('تم إضافة العقار'); }
    setShowForm(false); refresh();
  }

  function handleDelete(id: string) {
    if (!confirm('حذف هذا العقار وجميع بياناته؟')) return;
    deleteProperty(id); refresh(); toast.success('تم حذف العقار');
  }

  return (
    <div dir="rtl" style={{ color: TC }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
        <h1 style={{ fontSize: 20, fontWeight: 600 }}>العقارات</h1>
        <button onClick={openNew} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 10, background: '#ececec', color: '#1f1f1f', fontSize: 13, fontWeight: 600, border: 'none', cursor: 'pointer' }}>
          <Plus style={{ width: 14, height: 14 }} /> إضافة عقار
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
        {properties.map((p, i) => {
          const s = getSummary(p.id);
          const tint = PASTELS[i % PASTELS.length];
          return (
            <div key={p.id} style={{ ...CARD }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{ width: 40, height: 40, borderRadius: 10, background: tint.bg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {p.type === 'residential' ? <Home style={{ width: 18, height: 18, color: tint.fg }} /> : <Building2 style={{ width: 18, height: 18, color: tint.fg }} />}
                  </div>
                  <div>
                    <p style={{ fontSize: 15, fontWeight: 600, color: TC }}>{p.name}</p>
                    <p style={{ fontSize: 12, color: LC }}>{p.address}</p>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button onClick={() => openEdit(p)} style={{ padding: 7, borderRadius: 8, background: '#fff', border: `1px solid ${LN}`, cursor: 'pointer', display: 'flex' }}><Pencil style={{ width: 12, height: 12, color: LC }} /></button>
                  <button onClick={() => handleDelete(p.id)} style={{ padding: 7, borderRadius: 8, background: '#fff', border: `1px solid ${LN}`, cursor: 'pointer', display: 'flex' }}><Trash2 style={{ width: 12, height: 12, color: '#9a9a9a' }} /></button>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                {[
                  { label: 'الوحدات المؤجّرة', value: `${s.occupiedUnits} / ${p.totalUnits}` },
                  { label: 'الإيجار السنوي', value: formatSAR(s.totalRent) },
                  { label: 'المحصّل', value: formatSAR(s.totalCollected) },
                  { label: 'صافي الربح', value: formatSAR(s.netProfit) },
                ].map(item => (
                  <div key={item.label} style={{ background: '#fff', borderRadius: 10, padding: '10px 12px' }}>
                    <p style={{ fontSize: 10, color: LC, fontWeight: 600, marginBottom: 3, textTransform: 'uppercase' }}>{item.label}</p>
                    <p style={{ fontSize: 14, fontWeight: 600, color: TC }}>{item.value}</p>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {showForm && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 20, padding: 28, width: '100%', maxWidth: 460 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <h2 style={{ fontSize: 18, fontWeight: 700, color: TC }}>{editId ? 'تعديل العقار' : 'إضافة عقار جديد'}</h2>
              <button onClick={() => setShowForm(false)} style={{ padding: 6, borderRadius: 8, border: 'none', background: '#f0f0f0', cursor: 'pointer' }}><X style={{ width: 16, height: 16 }} /></button>
            </div>
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {[
                { label: 'اسم العقار *', key: 'name', type: 'text' },
                { label: 'العنوان', key: 'address', type: 'text' },
                { label: 'عدد الوحدات', key: 'totalUnits', type: 'number' },
              ].map(f => (
                <div key={f.key}>
                  <label style={{ fontSize: 12, color: LC, fontWeight: 600, display: 'block', marginBottom: 5 }}>{f.label}</label>
                  <input type={f.type} value={(form as any)[f.key] || ''} onChange={e => setForm(v => ({ ...v, [f.key]: f.type === 'number' ? +e.target.value : e.target.value }))}
                    style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: `1.5px solid ${LN}`, fontSize: 14, color: TC, outline: 'none', background: '#fff', boxSizing: 'border-box' }}
                  />
                </div>
              ))}
              <div>
                <label style={{ fontSize: 12, color: LC, fontWeight: 600, display: 'block', marginBottom: 5 }}>نوع العقار</label>
                <select value={form.type} onChange={e => setForm(v => ({ ...v, type: e.target.value as any }))} style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: `1.5px solid ${LN}`, fontSize: 14, color: TC, outline: 'none', background: '#fff', boxSizing: 'border-box' }}>
                  <option value="residential">سكني</option>
                  <option value="commercial">تجاري</option>
                </select>
              </div>
              <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
                <button type="submit" style={{ flex: 1, padding: '12px', borderRadius: 12, background: '#ececec', color: '#1f1f1f', fontSize: 14, fontWeight: 700, border: 'none', cursor: 'pointer' }}>{editId ? 'حفظ' : 'إضافة'}</button>
                <button type="button" onClick={() => setShowForm(false)} style={{ flex: 1, padding: '12px', borderRadius: 12, background: '#f0f0f0', color: TC, fontSize: 14, fontWeight: 600, border: `1px solid ${LN}`, cursor: 'pointer' }}>إلغاء</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
