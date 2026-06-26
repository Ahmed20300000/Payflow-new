import { useState } from 'react';
import { PlusCircle, Trash2, CheckCircle, Clock } from 'lucide-react';

interface Loan {
  id: string;
  creditor: string;
  amount: number;
  remaining: number;
  interestRate: number;
  startDate: string;
  dueDate: string;
  notes: string;
  status: 'active' | 'paid';
  createdAt: string;
}

function loadLoans(): Loan[] {
  try { return JSON.parse(localStorage.getItem('aqar_loans') || '[]'); } catch { return []; }
}
function saveLoans(data: Loan[]) {
  localStorage.setItem('aqar_loans', JSON.stringify(data));
}
function uid() { return Math.random().toString(36).slice(2, 10); }

export default function Loans() {
  const [loans, setLoans] = useState<Loan[]>(loadLoans);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    creditor: '', amount: '', remaining: '', interestRate: '',
    startDate: '', dueDate: '', notes: '',
  });

  const persist = (data: Loan[]) => { setLoans(data); saveLoans(data); };

  const handleAdd = () => {
    if (!form.creditor || !form.amount) return;
    const loan: Loan = {
      id: uid(),
      creditor: form.creditor,
      amount: Number(form.amount),
      remaining: Number(form.remaining || form.amount),
      interestRate: Number(form.interestRate || 0),
      startDate: form.startDate,
      dueDate: form.dueDate,
      notes: form.notes,
      status: 'active',
      createdAt: new Date().toISOString(),
    };
    persist([loan, ...loans]);
    setForm({ creditor: '', amount: '', remaining: '', interestRate: '', startDate: '', dueDate: '', notes: '' });
    setShowForm(false);
  };

  const toggleStatus = (id: string) => {
    persist(loans.map(l => l.id === id ? { ...l, status: l.status === 'active' ? 'paid' : 'active' } : l));
  };
  const remove = (id: string) => persist(loans.filter(l => l.id !== id));

  const activeLoans = loans.filter(l => l.status === 'active');
  const paidLoans   = loans.filter(l => l.status === 'paid');
  const totalDebt   = activeLoans.reduce((s, l) => s + l.remaining, 0);
  const totalPaid   = paidLoans.reduce((s, l) => s + l.amount, 0);

  const inputStyle: React.CSSProperties = {
    width: '100%', padding: '9px 12px', borderRadius: 8,
    border: '1px solid #d8d8d8', fontSize: 12, color: '#000',
    fontFamily: "'Cairo',sans-serif", outline: 'none', boxSizing: 'border-box',
    background: '#fff',
  };

  return (
    <div dir="rtl" style={{ padding: '28px 24px', fontFamily: "'Cairo','Plus Jakarta Sans',sans-serif" }}>

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 28 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 800, color: '#000', margin: 0, fontFamily: "'Cairo',sans-serif" }}>القروض</h1>
          <p style={{ fontSize: 13, color: '#6a6a6a', margin: '4px 0 0', fontFamily: "'Cairo',sans-serif" }}>إدارة القروض والالتزامات المالية</p>
        </div>
        <button onClick={() => setShowForm(!showForm)} style={{
          display: 'flex', alignItems: 'center', gap: 6,
          padding: '9px 18px', borderRadius: 10, border: '1.5px solid #000',
          background: '#ececec', color: '#1f1f1f', fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif",
        }}>
          <PlusCircle style={{ width: 14, height: 14 }} />
          إضافة قرض
        </button>
      </div>

      {/* KPI cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 14, marginBottom: 28 }}>
        {[
          { label: 'إجمالي الديون النشطة', value: `${totalDebt.toLocaleString('en-US')} ر.س`, sub: `${activeLoans.length} قرض نشط` },
          { label: 'قروض مسددة', value: `${totalPaid.toLocaleString('en-US')} ر.س`, sub: `${paidLoans.length} قرض` },
        ].map((c, i) => (
          <div key={i} style={{ background: '#fafafa', border: '1px solid #ebebeb', borderRadius: 12, padding: '16px 18px' }}>
            <p style={{ margin: '0 0 6px', fontSize: 11, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>{c.label}</p>
            <p style={{ margin: 0, fontSize: 20, fontWeight: 800, color: '#000', fontFamily: "'Nunito','Cairo',sans-serif" }}>{c.value}</p>
            <p style={{ margin: '4px 0 0', fontSize: 10, color: '#9a9a9a', fontFamily: "'Cairo',sans-serif" }}>{c.sub}</p>
          </div>
        ))}
      </div>

      {/* Add form */}
      {showForm && (
        <div style={{ background: '#fafafa', border: '1px solid #ebebeb', borderRadius: 14, padding: 20, marginBottom: 24 }}>
          <p style={{ margin: '0 0 14px', fontSize: 14, fontWeight: 700, color: '#000', fontFamily: "'Cairo',sans-serif" }}>قرض جديد</p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginBottom: 10 }}>
            <div><label style={{ fontSize: 11, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>الجهة المُقرِضة *</label><input value={form.creditor} onChange={e => setForm(f => ({ ...f, creditor: e.target.value }))} placeholder="البنك / الشخص" style={inputStyle} /></div>
            <div><label style={{ fontSize: 11, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>المبلغ الأصلي (ر.س) *</label><input type="number" value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} placeholder="0" style={inputStyle} /></div>
            <div><label style={{ fontSize: 11, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>المتبقي (ر.س)</label><input type="number" value={form.remaining} onChange={e => setForm(f => ({ ...f, remaining: e.target.value }))} placeholder="مثل المبلغ الأصلي" style={inputStyle} /></div>
            <div><label style={{ fontSize: 11, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>نسبة الفائدة %</label><input type="number" value={form.interestRate} onChange={e => setForm(f => ({ ...f, interestRate: e.target.value }))} placeholder="0" style={inputStyle} /></div>
            <div><label style={{ fontSize: 11, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>تاريخ البداية</label><input type="date" value={form.startDate} onChange={e => setForm(f => ({ ...f, startDate: e.target.value }))} style={inputStyle} /></div>
            <div><label style={{ fontSize: 11, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>تاريخ الاستحقاق</label><input type="date" value={form.dueDate} onChange={e => setForm(f => ({ ...f, dueDate: e.target.value }))} style={inputStyle} /></div>
          </div>
          <div style={{ marginBottom: 14 }}><label style={{ fontSize: 11, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>ملاحظات</label><textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} style={{ ...inputStyle, resize: 'vertical' }} /></div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={handleAdd} className="aq-pri" style={{ padding: '8px 20px', borderRadius: 8, border: 'none', background: '#ececec', color: '#1f1f1f', fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>حفظ</button>
            <button onClick={() => setShowForm(false)} style={{ padding: '8px 20px', borderRadius: 8, border: '1px solid #d8d8d8', background: '#fff', fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>إلغاء</button>
          </div>
        </div>
      )}

      {/* Loans list */}
      {loans.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '60px 20px', color: '#9a9a9a' }}>
          <p style={{ fontFamily: "'Cairo',sans-serif", fontSize: 14 }}>لا توجد قروض مسجلة</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {loans.map(loan => (
            <div key={loan.id} style={{
              border: `1px solid ${loan.status === 'paid' ? '#e8e8e8' : '#d8d8d8'}`,
              borderRadius: 12, padding: '14px 18px',
              background: loan.status === 'paid' ? '#f9f9f9' : '#fff',
              opacity: loan.status === 'paid' ? 0.7 : 1,
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    {loan.status === 'paid'
                      ? <CheckCircle style={{ width: 15, height: 15, color: '#6a6a6a' }} />
                      : <Clock style={{ width: 15, height: 15, color: '#6a6a6a' }} />
                    }
                    <span style={{ fontSize: 14, fontWeight: 700, color: '#000', fontFamily: "'Cairo',sans-serif" }}>{loan.creditor}</span>
                    <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 20, background: loan.status === 'paid' ? '#f0f0f0' : '#ececec', color: loan.status === 'paid' ? '#6a6a6a' : '#1f1f1f', fontFamily: "'Cairo',sans-serif", fontWeight: 700 }}>
                      {loan.status === 'paid' ? 'مسدد' : 'نشط'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
                    <div><p style={{ margin: 0, fontSize: 10, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>المبلغ الأصلي</p><p style={{ margin: 0, fontSize: 15, fontWeight: 800, color: '#000', fontFamily: "'Nunito',sans-serif" }}>{loan.amount.toLocaleString('en-US')} ر.س</p></div>
                    {loan.remaining !== loan.amount && <div><p style={{ margin: 0, fontSize: 10, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>المتبقي</p><p style={{ margin: 0, fontSize: 15, fontWeight: 800, color: '#000', fontFamily: "'Nunito',sans-serif" }}>{loan.remaining.toLocaleString('en-US')} ر.س</p></div>}
                    {loan.interestRate > 0 && <div><p style={{ margin: 0, fontSize: 10, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>الفائدة</p><p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: '#000', fontFamily: "'Nunito',sans-serif" }}>{loan.interestRate}%</p></div>}
                    {loan.startDate && <div><p style={{ margin: 0, fontSize: 10, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>البداية</p><p style={{ margin: 0, fontSize: 12, color: '#000' }}>{loan.startDate}</p></div>}
                    {loan.dueDate && <div><p style={{ margin: 0, fontSize: 10, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>الاستحقاق</p><p style={{ margin: 0, fontSize: 12, color: '#000' }}>{loan.dueDate}</p></div>}
                  </div>
                  {loan.notes && <p style={{ margin: '6px 0 0', fontSize: 11, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>{loan.notes}</p>}
                </div>
                <div style={{ display: 'flex', gap: 6, marginRight: 12 }}>
                  <button onClick={() => toggleStatus(loan.id)} title={loan.status === 'active' ? 'تحديد كمسدد' : 'إعادة تفعيل'} style={{ padding: 7, borderRadius: 8, border: '1px solid #d8d8d8', background: '#fff', cursor: 'pointer', display: 'flex' }}>
                    <CheckCircle style={{ width: 14, height: 14, color: '#6a6a6a' }} />
                  </button>
                  <button onClick={() => remove(loan.id)} title="حذف" style={{ padding: 7, borderRadius: 8, border: '1px solid #d8d8d8', background: '#fff', cursor: 'pointer', display: 'flex' }}>
                    <Trash2 style={{ width: 14, height: 14, color: '#6a6a6a' }} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
