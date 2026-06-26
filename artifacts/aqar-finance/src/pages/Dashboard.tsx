import { useState, useEffect } from 'react';
import { useSearch } from 'wouter';
import { getProperties, getSummary, getPayments, getTenants, type Property } from '@/lib/storage';
import { formatSAR, formatDate, daysUntil } from '@/lib/utils';
import { TrendingUp, Users, Home, AlertTriangle } from 'lucide-react';

const TC = '#000';
const LC = '#6a6a6a';
const LN = '#d8d8d8';
const CARD: React.CSSProperties = { background: '#fff', border: `1px solid #d8d8d8`, borderRadius: 16, padding: '20px 22px' };

// Soft pastel palette — same family as VAT report cards.
const PASTELS = [
  { bg: '#ede9fe', fg: '#6d28d9' }, // lavender
  { bg: '#fce7f3', fg: '#be185d' }, // pink
  { bg: '#ffedd5', fg: '#c2410c' }, // peach
  { bg: '#fef3c7', fg: '#a16207' }, // yellow
  { bg: '#ddd6fe', fg: '#5b21b6' }, // violet
  { bg: '#cffafe', fg: '#0e7490' }, // sky
];

function StatCard({ label, value, sub, icon: Icon, tint }: { label: string; value: string; sub?: string; icon: any; tint?: { bg: string; fg: string } }) {
  const t = tint || PASTELS[0];
  return (
    <div style={{ ...CARD, position: 'relative', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <span style={{ fontSize: 12, color: LC, fontWeight: 600 }}>{label}</span>
        <div style={{ width: 32, height: 32, borderRadius: 8, background: t.bg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon style={{ width: 16, height: 16, color: t.fg }} />
        </div>
      </div>
      <p style={{ fontSize: 22, fontWeight: 800, color: TC, marginBottom: 2 }}>{value}</p>
      {sub && <p style={{ fontSize: 12, color: LC }}>{sub}</p>}
    </div>
  );
}

export default function Dashboard() {
  const [properties, setProperties] = useState<Property[]>([]);
  const [selectedProp, setSelectedProp] = useState<string>('');
  const [summary, setSummary] = useState<ReturnType<typeof getSummary> | null>(null);
  const [recentPayments, setRecentPayments] = useState<any[]>([]);

  const search = useSearch();

  useEffect(() => {
    const props = getProperties();
    setProperties(props);
    const want = new URLSearchParams(search).get('prop');
    if (want && props.some((p) => p.id === want)) setSelectedProp(want);
    else if (props.length > 0) setSelectedProp(props[0].id);
  }, [search]);

  useEffect(() => {
    if (!selectedProp) return;
    setSummary(getSummary(selectedProp));
    setRecentPayments(getPayments(selectedProp).sort((a, b) => b.paidAt.localeCompare(a.paidAt)).slice(0, 5));
  }, [selectedProp]);

  const tenants = selectedProp ? getTenants(selectedProp) : [];
  const prop = properties.find(p => p.id === selectedProp);

  return (
    <div dir="rtl" style={{ color: TC }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24, flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 style={{ fontSize: 20, fontWeight: 800, color: TC }}>إيرادات ومصاريف العقار</h2>
            {prop && <p style={{ fontSize: 13, color: LC, marginTop: 2 }}>{prop.name} — {prop.address}</p>}
          </div>
          {properties.length > 1 && (
            <select
              value={selectedProp}
              onChange={e => setSelectedProp(e.target.value)}
              style={{ padding: '8px 14px', borderRadius: 10, border: `1px solid ${LN}`, background: '#fff', fontSize: 13, color: TC, outline: 'none' }}
            >
              {properties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
        </div>

      {summary && (
        <>
          {/* KPI cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 14, marginBottom: 24 }}>
            <StatCard label="الوحدات المؤجّرة" value={`${summary.occupiedUnits} / ${prop?.totalUnits ?? 0}`} sub={`${summary.activeTenants} عقد نشط`} icon={Users}        tint={PASTELS[0]} />
            <StatCard label="الإيجار السنوي المتوقع" value={formatSAR(summary.totalRent)}                                  sub="من المستأجرين النشطين"           icon={Home}         tint={PASTELS[1]} />
            <StatCard label="إجمالي الإيرادات المحصّلة" value={formatSAR(summary.totalCollected)}                            sub="جميع المدفوعات"                  icon={TrendingUp}   tint={PASTELS[2]} />
          </div>

          {/* Expiring contracts alert */}
          {summary.expiringSoon.length > 0 && (
            <div style={{ background: '#f0f0f0', border: `1px solid ${LN}`, borderRadius: 14, padding: '16px 20px', marginBottom: 24 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <AlertTriangle style={{ width: 16, height: 16, color: '#9a9a9a' }} />
                <span style={{ fontSize: 13, fontWeight: 700, color: TC }}>عقود تنتهي قريباً ({summary.expiringSoon.length})</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {summary.expiringSoon.map(t => (
                  <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, color: LC }}>
                    <span>{t.name} — شقة {t.unitNumber}</span>
                    <span style={{ fontWeight: 700, color: TC }}>
                      {daysUntil(t.contractEnd) <= 0 ? 'منتهي' : `${daysUntil(t.contractEnd)} يوم`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recent transactions */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 16 }}>
            {/* Recent payments */}
            <div style={{ ...CARD }}>
              <p style={{ fontSize: 13, fontWeight: 700, color: TC, marginBottom: 14 }}>آخر المدفوعات</p>
              {recentPayments.length === 0
                ? <p style={{ fontSize: 13, color: LC }}>لا توجد مدفوعات</p>
                : recentPayments.map(pay => {
                  const tenant = tenants.find(t => t.id === pay.tenantId);
                  return (
                    <div key={pay.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: `1px solid ${LN}` }}>
                      <div>
                        <p style={{ fontSize: 13, fontWeight: 600, color: TC }}>{tenant?.name || '—'}</p>
                        <p style={{ fontSize: 11, color: LC }}>{formatDate(pay.paidAt)}</p>
                      </div>
                      <span style={{ fontSize: 14, fontWeight: 700, color: TC }}>{formatSAR(pay.amount)}</span>
                    </div>
                  );
                })
              }
            </div>
          </div>
        </>
      )}
      </div>
    </div>
  );
}
