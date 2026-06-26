import type { CSSProperties } from 'react';
import { HubTabs, type HubTabDef } from '@/components/HubTabs';
import Properties from '@/pages/Properties';
import Tenants from '@/pages/Tenants';
import Documents from '@/pages/Documents';
import { getProperties, getTenants } from '@/lib/storage';

const TC = '#1f1f1f';
const LC = '#6a6a6a';
const MUTED = '#888';

const TABS: HubTabDef[] = [
  { key: 'properties', label: 'العقارات', labelEn: 'Properties' },
  { key: 'units', label: 'الوحدات', labelEn: 'Units' },
  { key: 'tenants', label: 'المستأجرون', labelEn: 'Tenants' },
  { key: 'contracts', label: 'العقود', labelEn: 'Contracts' },
  { key: 'documents', label: 'المستندات', labelEn: 'Documents' },
];

const CARD: CSSProperties = {
  background: '#fff',
  border: '1px solid #e8e8ec',
  borderRadius: 16,
  padding: '18px 20px',
};

function fmtSAR(n: number): string {
  return `${(n || 0).toLocaleString('en-US')} ر.س`;
}

function fmtDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB');
}

// ── Units view (derived from properties + tenants) ──────────────────────────
function UnitsView() {
  const properties = getProperties();
  const tenants = getTenants();

  if (properties.length === 0) {
    return (
      <p style={{ color: MUTED, textAlign: 'center', padding: '48px 0', fontFamily: "'Cairo',sans-serif" }}>
        لا توجد عقارات بعد · No properties yet
      </p>
    );
  }

  return (
    <div dir="rtl" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 16 }}>
      {properties.map((p) => {
        const occupants = tenants.filter((t) => t.propertyId === p.id && t.status === 'active');
        const occupied = occupants.length;
        const total = p.totalUnits || occupied;
        const vacant = Math.max(0, total - occupied);
        const pct = total > 0 ? Math.round((occupied / total) * 100) : 0;
        return (
          <div key={p.id} style={CARD}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: TC, fontFamily: "'Cairo',sans-serif" }}>{p.name}</h3>
                <p style={{ margin: '3px 0 0', fontSize: 12, color: MUTED, fontFamily: "'Cairo',sans-serif" }}>{p.address}</p>
              </div>
              <span style={{ fontSize: 11, fontWeight: 700, color: LC, background: '#fafafa', padding: '4px 9px', borderRadius: 8, fontFamily: "'Cairo',sans-serif" }}>
                {p.type === 'commercial' ? 'تجاري' : 'سكني'}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
              <Stat label="الوحدات" value={String(total)} />
              <Stat label="مؤجرة" value={String(occupied)} />
              <Stat label="شاغرة" value={String(vacant)} />
            </div>

            {/* Occupancy bar */}
            <div style={{ height: 8, borderRadius: 6, background: '#ececec', overflow: 'hidden', marginBottom: 4 }}>
              <div style={{ width: `${pct}%`, height: '100%', background: '#C1DBE8', borderRadius: 6 }} />
            </div>
            <p style={{ margin: '0 0 10px', fontSize: 11, color: MUTED, fontFamily: "'Cairo',sans-serif" }}>نسبة الإشغال {pct}%</p>

            {occupants.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
                {occupants.slice(0, 6).map((t) => (
                  <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: TC, padding: '6px 8px', background: '#fafafa', borderRadius: 8, fontFamily: "'Cairo',sans-serif" }}>
                    <span style={{ fontWeight: 700 }}>وحدة {t.unitNumber || '—'}</span>
                    <span style={{ color: LC }}>{t.name}</span>
                  </div>
                ))}
                {occupants.length > 6 && (
                  <p style={{ margin: '2px 0 0', fontSize: 11, color: MUTED, textAlign: 'center', fontFamily: "'Cairo',sans-serif" }}>
                    +{occupants.length - 6} وحدة أخرى
                  </p>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ flex: 1, textAlign: 'center', background: '#fafafa', borderRadius: 10, padding: '8px 4px' }}>
      <div style={{ fontSize: 18, fontWeight: 800, color: TC, fontFamily: "'Cairo',sans-serif" }}>{value}</div>
      <div style={{ fontSize: 10.5, color: MUTED, fontFamily: "'Cairo',sans-serif" }}>{label}</div>
    </div>
  );
}

// ── Contracts view (derived from tenants) ───────────────────────────────────
function ContractsView() {
  const tenants = getTenants();
  const propMap = new Map(getProperties().map((p) => [p.id, p.name]));

  if (tenants.length === 0) {
    return (
      <p style={{ color: MUTED, textAlign: 'center', padding: '48px 0', fontFamily: "'Cairo',sans-serif" }}>
        لا توجد عقود بعد · No contracts yet
      </p>
    );
  }

  const statusRank: Record<string, number> = { active: 0, expired: 1, terminated: 2 };
  const rows = [...tenants].sort((a, b) => {
    const r = (statusRank[a.status] ?? 9) - (statusRank[b.status] ?? 9);
    if (r !== 0) return r;
    return (b.contractEnd || '').localeCompare(a.contractEnd || '');
  });

  const th: CSSProperties = { padding: '11px 12px', fontSize: 12, fontWeight: 800, color: LC, textAlign: 'right', whiteSpace: 'nowrap', fontFamily: "'Cairo',sans-serif" };
  const td: CSSProperties = { padding: '11px 12px', fontSize: 12.5, color: TC, textAlign: 'right', whiteSpace: 'nowrap', fontFamily: "'Cairo',sans-serif" };

  return (
    <div dir="rtl" style={{ ...CARD, padding: 0, overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
        <thead>
          <tr style={{ background: '#fafafa', borderBottom: '1px solid #e8e8ec' }}>
            <th style={th}>المستأجر</th>
            <th style={th}>العقار</th>
            <th style={th}>الوحدة</th>
            <th style={th}>الإيجار الشهري</th>
            <th style={th}>بداية العقد</th>
            <th style={th}>نهاية العقد</th>
            <th style={th}>الحالة</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} style={{ borderBottom: '1px solid #f0f0f0' }}>
              <td style={{ ...td, fontWeight: 700 }}>{t.name}</td>
              <td style={td}>{propMap.get(t.propertyId) || '—'}</td>
              <td style={td}>{t.unitNumber || '—'}</td>
              <td style={td}>{fmtSAR(t.monthlyRent)}</td>
              <td style={td}>{fmtDate(t.contractStart)}</td>
              <td style={td}>{fmtDate(t.contractEnd)}</td>
              <td style={td}><StatusPill status={t.status} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const map: Record<string, { bg: string; fg: string; label: string }> = {
    active: { bg: '#dcfce7', fg: '#15803d', label: 'ساري' },
    expired: { bg: '#fef3c7', fg: '#b45309', label: 'منتهٍ' },
    terminated: { bg: '#fee2e2', fg: '#b91c1c', label: 'ملغى' },
  };
  const s = map[status] || { bg: '#f4f4f5', fg: '#6a6a6a', label: status };
  return (
    <span style={{ background: s.bg, color: s.fg, fontSize: 11, fontWeight: 800, padding: '4px 10px', borderRadius: 8, fontFamily: "'Cairo',sans-serif" }}>
      {s.label}
    </span>
  );
}

// ── Hub ─────────────────────────────────────────────────────────────────────
export default function PropertyManagementHub({ active = 'properties' }: { active?: string }) {
  const validKeys = TABS.map((t) => t.key);
  const tab = validKeys.includes(active) ? active : 'properties';

  return (
    <div dir="rtl" style={{ color: TC }}>
      <div style={{ marginBottom: 6 }}>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: TC, fontFamily: "'Cairo',sans-serif" }}>إدارة العقارات</h1>
        <p style={{ margin: '4px 0 0', fontSize: 13, color: MUTED, fontFamily: "'Cairo',sans-serif" }}>
          العقارات والوحدات والمستأجرون والعقود والمستندات في مكان واحد
        </p>
      </div>

      <HubTabs basePath="/property-management" tabs={TABS} active={tab} />

      {tab === 'properties' && <Properties />}
      {tab === 'units' && <UnitsView />}
      {tab === 'tenants' && <Tenants />}
      {tab === 'contracts' && <ContractsView />}
      {tab === 'documents' && <Documents />}
    </div>
  );
}
