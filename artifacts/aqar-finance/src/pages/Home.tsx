// ── Home / overview interface ───────────────────────────────────────────────
// The first screen after entering the app (before the per-property dashboard).
// Redesigned to match the owner-provided property-app reference: a centered
// portfolio title, an occupancy RING card with a yellow accent action, property
// type filter chips, and image-style property cards. Authored LIGHT-only; the
// dark-mode attribute layer in index.css flips the neutral literals at runtime.
// Accent colors + gradients use solid/rgba values that intentionally ESCAPE the
// override selectors, so they look identical in both themes. ZERO-FABRICATION:
// every number is derived from real stored data; occupancy counts DISTINCT
// active units (never contract rows) so multi-contract tenants don't inflate it.
import { useState, useEffect, useMemo } from 'react';
import { Link, useLocation } from 'wouter';
import {
  Building2, Users, TrendingUp, FileSignature, FileStack,
  Landmark, ArrowLeftRight, BrainCircuit, DoorOpen, AlertTriangle,
  ArrowLeft, Plus, MapPin, ArrowUpLeft,
} from 'lucide-react';
import {
  getProperties, getTenants, getPayments,
  type Property, type Tenant, type Payment,
} from '@/lib/storage';
import { getReceipts, type ReceiptRow } from '@/lib/receiptsStore';
import { getBankStatements, type BankStatementRow } from '@/lib/bankStatementsStore';
import { formatSAR, daysUntil } from '@/lib/utils';

const TC = '#1f1f1f';
const LC = '#6a6a6a';
const MUTED = '#888';
const BORDER = '#e8e8ec';
const FONT = "'Cairo','Plus Jakarta Sans',sans-serif";
const CARD: React.CSSProperties = { background: '#fff', border: `1px solid ${BORDER}`, borderRadius: 18 };
const ACCENT = '#FACC15';                 // reference yellow — stays yellow in dark
const INK = 'rgba(24,24,27,0.92)';        // dark ink that escapes the dark-override (for use ON accents/light pills)
const WHITE = 'rgba(255,255,255,0.95)';   // escapes override → stays light on dark gradients

// Soft pastel palette — same family used by the Dashboard KPI cards.
const PASTELS = [
  { bg: '#ede9fe', fg: '#6d28d9' }, // lavender
  { bg: '#fce7f3', fg: '#be185d' }, // pink
  { bg: '#ffedd5', fg: '#c2410c' }, // peach
  { bg: '#fef3c7', fg: '#a16207' }, // yellow
  { bg: '#ddd6fe', fg: '#5b21b6' }, // violet
  { bg: '#cffafe', fg: '#0e7490' }, // sky
  { bg: '#dcfce7', fg: '#15803d' }, // green
  { bg: '#e0e7ff', fg: '#4338ca' }, // indigo
  { bg: '#fee2e2', fg: '#b91c1c' }, // red
];

// Charcoal monochrome gradients for the hero "image" panels. Gradients (and the
// rgba text on them) are NOT matched by the dark-mode override selectors, so they
// stay dark in both themes — exactly what a hero banner wants. No fake property
// photos: the Property model has no image, so we render an honest gradient panel.
const SLIDE_GRADIENTS = [
  'linear-gradient(135deg, #3f3f46 0%, #18181b 100%)',
  'linear-gradient(135deg, #475569 0%, #1e293b 100%)',
  'linear-gradient(135deg, #57534e 0%, #292524 100%)',
  'linear-gradient(135deg, #52525b 0%, #27272a 100%)',
  'linear-gradient(135deg, #44403c 0%, #1c1917 100%)',
];

// Approximate match: a bank movement is "matched" when some transfer receipt has
// the same rounded amount within a 10-day window. Anything left over is surfaced
// as an insight (the user verifies on the Bank Statements page).
function countUnmatchedBank(rows: BankStatementRow[], receipts: ReceiptRow[]): number {
  const recs = receipts.map((r) => ({ amt: Math.round(r.amount || 0), t: Date.parse(r.date) }));
  let unmatched = 0;
  for (const row of rows) {
    const amt = Math.round((row.credit || 0) + (row.debit || 0));
    if (amt <= 0) continue;
    const rt = Date.parse(row.date);
    const hit = recs.some(
      (r) => r.amt === amt && (Number.isNaN(rt) || Number.isNaN(r.t) || Math.abs(rt - r.t) <= 10 * 864e5),
    );
    if (!hit) unmatched++;
  }
  return unmatched;
}

// Distinct OCCUPIED units for a property = unique unitNumbers among active
// tenants (deduped so a renewal/multi-contract tenant counts once).
function occupiedUnitsOf(propertyId: string, tenants: Tenant[]): number {
  return new Set(
    tenants.filter((t) => t.propertyId === propertyId && t.status === 'active')
           .map((t) => t.unitNumber).filter(Boolean),
  ).size;
}

// ── Occupancy ring (SVG track/progress; the % label is HTML so the dark-mode
//    override can flip its color — SVG <text> fill is not matched by the layer).
function OccupancyRing({ pct, size = 92, stroke = 10 }: { pct: number; size?: number; stroke?: number }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = (c * Math.max(0, Math.min(100, pct))) / 100;
  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(120,120,130,0.20)" strokeWidth={stroke} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={ACCENT} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${dash} ${c - dash}`} transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dasharray 0.6s ease' }}
        />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
        <span style={{ fontSize: size * 0.26, fontWeight: 800, color: TC, lineHeight: 1 }}>{pct}%</span>
        <span style={{ fontSize: 9.5, color: MUTED, fontWeight: 700, marginTop: 1 }}>إشغال</span>
      </div>
    </div>
  );
}

function Chip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      style={{
        flexShrink: 0, padding: '8px 16px', borderRadius: 22, cursor: 'pointer',
        fontFamily: FONT, fontSize: 13, fontWeight: active ? 800 : 700,
        // Active uses the #ececec neutral (mapped to a lighter grey in dark mode by
        // the override layer) so the selected state is clearly elevated in BOTH themes.
        border: active ? '1px solid #d8d8d8' : `1px solid ${BORDER}`,
        background: active ? '#ececec' : '#fff',
        color: active ? TC : LC,
      }}
    >
      {label}
    </button>
  );
}

function PropertyCard({ p, gradient, occ, tot, vac, pct, onOpen }: {
  p: Property; gradient: string; occ: number; tot: number; vac: number; pct: number; onOpen: () => void;
}) {
  const full = vac === 0 && tot > 0;
  return (
    <div style={{ ...CARD, overflow: 'hidden', padding: 0 }}>
      {/* Image-style gradient hero */}
      <div style={{ position: 'relative', minHeight: 168, background: gradient, padding: 16, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
        <div style={{ position: 'absolute', insetInlineEnd: -24, top: -24, opacity: 0.12 }}>
          <Building2 style={{ width: 150, height: 150, color: 'rgba(255,255,255,0.95)' }} />
        </div>
        {/* Status pill (top, end side like the reference's "Vacant") */}
        <div style={{ position: 'relative', display: 'flex', justifyContent: 'flex-end' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(255,255,255,0.94)', color: INK, fontSize: 11.5, fontWeight: 800, padding: '6px 12px', borderRadius: 20 }}>
            <span style={{ width: 7, height: 7, borderRadius: 4, background: full ? '#16a34a' : '#7c3aed' }} />
            {full ? 'مكتمل الإشغال' : `${vac} شاغرة`}
          </span>
        </div>
        {/* Bottom: location label + open arrow */}
        <div style={{ position: 'relative', display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ background: 'linear-gradient(90deg, rgba(0,0,0,0.45), rgba(0,0,0,0.18))', borderRadius: 14, padding: '9px 14px', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <MapPin style={{ width: 14, height: 14, color: WHITE, flexShrink: 0 }} />
              <span style={{ fontSize: 15, fontWeight: 800, color: WHITE, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</span>
            </div>
            {p.address && <p style={{ margin: '3px 0 0', fontSize: 11.5, color: 'rgba(255,255,255,0.78)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.address}</p>}
          </div>
          <button onClick={onOpen} aria-label="عرض لوحة التحكم" style={{ flexShrink: 0, width: 42, height: 42, borderRadius: 21, border: 'none', background: 'rgba(255,255,255,0.94)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
            <ArrowUpLeft style={{ width: 19, height: 19, color: INK }} />
          </button>
        </div>
      </div>
      {/* Mini stats row */}
      <div style={{ padding: '13px 16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 9 }}>
          <span style={{ fontSize: 12, color: LC, fontWeight: 700 }}>{occ} مؤجرة · {vac} شاغرة · {tot} وحدة</span>
          <span style={{ fontSize: 12.5, color: TC, fontWeight: 800 }}>{pct}%</span>
        </div>
        <div style={{ height: 7, borderRadius: 5, background: '#ececec', overflow: 'hidden' }}>
          <div style={{ width: `${pct}%`, height: '100%', background: ACCENT, borderRadius: 5 }} />
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value, sub, icon: Icon, tint }: {
  label: string; value: string; sub?: string; icon: any; tint: { bg: string; fg: string };
}) {
  return (
    <div style={{ ...CARD, padding: '18px 20px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <span style={{ fontSize: 12, color: LC, fontWeight: 600 }}>{label}</span>
        <div style={{ width: 34, height: 34, borderRadius: 10, background: tint.bg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon style={{ width: 17, height: 17, color: tint.fg }} />
        </div>
      </div>
      <p style={{ fontSize: 22, fontWeight: 800, color: TC, margin: '0 0 2px' }}>{value}</p>
      {sub && <p style={{ fontSize: 12, color: LC, margin: 0 }}>{sub}</p>}
    </div>
  );
}

function InsightTile({ href, label, count, helper, icon: Icon, loading }: {
  href: string; label: string; count: number | null; helper: string; icon: any; loading?: boolean;
}) {
  const active = (count ?? 0) > 0;
  const fg = active ? '#b45309' : '#15803d';
  const bg = active ? '#fff7ed' : '#f0fdf4';
  return (
    <Link href={href} style={{ textDecoration: 'none' }}>
      <div style={{ ...CARD, padding: '16px 18px', display: 'flex', alignItems: 'center', gap: 14, cursor: 'pointer' }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Icon style={{ width: 20, height: 20, color: fg }} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ fontSize: 24, fontWeight: 800, color: active ? '#b45309' : TC, lineHeight: 1 }}>
              {loading ? '…' : (count ?? 0)}
            </span>
            <span style={{ fontSize: 13.5, fontWeight: 700, color: TC }}>{label}</span>
          </div>
          <p style={{ fontSize: 11.5, color: MUTED, margin: '4px 0 0' }}>{helper}</p>
        </div>
        <ArrowLeft style={{ width: 16, height: 16, color: MUTED, flexShrink: 0 }} />
      </div>
    </Link>
  );
}

function QuickCard({ href, label, en, icon: Icon, tint }: {
  href: string; label: string; en: string; icon: any; tint: { bg: string; fg: string };
}) {
  return (
    <Link href={href} style={{ textDecoration: 'none' }}>
      <div style={{ ...CARD, padding: '18px 16px', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12, cursor: 'pointer', height: '100%' }}>
        <div style={{ width: 44, height: 44, borderRadius: 13, background: tint.bg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon style={{ width: 22, height: 22, color: tint.fg }} />
        </div>
        <div>
          <div style={{ fontSize: 14.5, fontWeight: 800, color: TC }}>{label}</div>
          <div style={{ fontSize: 11, color: MUTED, fontFamily: "'Plus Jakarta Sans',sans-serif", marginTop: 1 }}>{en}</div>
        </div>
      </div>
    </Link>
  );
}

const QUICK_LINKS = [
  { href: '/property-management',          label: 'العقارات',        en: 'Properties',      icon: Building2 },
  { href: '/tenants',                      label: 'المستأجرون',      en: 'Tenants',         icon: Users },
  { href: '/payments',                     label: 'الإيرادات',       en: 'Income',          icon: TrendingUp },
  { href: '/property-management/contracts', label: 'العقود',         en: 'Contracts',       icon: FileSignature },
  { href: '/documents',                    label: 'المستندات',       en: 'Documents',       icon: FileStack },
  { href: '/finance/bank-statements',      label: 'كشوف الحسابات',   en: 'Bank Statements', icon: Landmark },
  { href: '/transfer-receipts',            label: 'التحويلات',       en: 'Transfers',       icon: ArrowLeftRight },
  { href: '/payflow-ai',                   label: 'التحليل الذكي',   en: 'AI Analysis',     icon: BrainCircuit },
];

const TYPE_FILTERS: { key: 'all' | 'residential' | 'commercial'; label: string }[] = [
  { key: 'all',         label: 'الكل' },
  { key: 'residential', label: 'سكني' },
  { key: 'commercial',  label: 'تجاري' },
];

export default function HomePage() {
  const [, navigate] = useLocation();
  const [properties, setProperties] = useState<Property[]>([]);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [unmatched, setUnmatched] = useState<number | null>(null);
  const [filter, setFilter] = useState<'all' | 'residential' | 'commercial'>('all');

  useEffect(() => {
    setProperties(getProperties());
    setTenants(getTenants());
    setPayments(getPayments());
    let alive = true;
    (async () => {
      try {
        const [bank, receipts] = await Promise.all([getBankStatements(), getReceipts()]);
        if (alive) setUnmatched(countUnmatchedBank(bank.rows, receipts));
      } catch {
        if (alive) setUnmatched(0);
      }
    })();
    return () => { alive = false; };
  }, []);

  const totalIncome = useMemo(() => payments.reduce((s, p) => s + (p.amount || 0), 0), [payments]);
  const totalUnits = useMemo(() => properties.reduce((s, p) => s + (p.totalUnits || 0), 0), [properties]);
  const occupiedUnits = useMemo(
    () => properties.reduce((s, p) => s + occupiedUnitsOf(p.id, tenants), 0),
    [properties, tenants],
  );
  const vacant = Math.max(0, totalUnits - occupiedUnits);
  const occupancyPct = totalUnits > 0 ? Math.round((occupiedUnits / totalUnits) * 100) : 0;

  const expiringSoon = useMemo(
    () => tenants.filter((t) => t.status === 'active' && daysUntil(t.contractEnd) <= 60).length,
    [tenants],
  );

  const visibleProps = useMemo(
    () => (filter === 'all' ? properties : properties.filter((p) => p.type === filter)),
    [properties, filter],
  );

  // Only offer "الكل" + the property types that actually exist — never show a
  // "تجاري" chip when no commercial property is present.
  const availableFilters = useMemo(() => {
    const present = new Set(properties.map((p) => p.type));
    return TYPE_FILTERS.filter((f) => f.key === 'all' || present.has(f.key as Property['type']));
  }, [properties]);

  const title = properties.length === 1 ? properties[0].name : 'محفظتي العقارية';
  const subtitle = properties.length === 1
    ? (properties[0].address || 'نظرة عامة على عقارك')
    : `${properties.length} عقارات · ${totalUnits} وحدة`;

  return (
    <div dir="rtl" style={{ fontFamily: FONT, color: TC }}>
      {/* Centered portfolio title (mirrors the reference's centered property name) */}
      <div style={{ textAlign: 'center', marginBottom: 18 }}>
        <p style={{ margin: 0, fontSize: 12, color: MUTED, fontWeight: 700 }}>إدارة العقارات</p>
        <h1 style={{ margin: '4px 0 0', fontSize: 24, fontWeight: 800, color: TC }}>{title}</h1>
        {subtitle && <p style={{ margin: '4px 0 0', fontSize: 13, color: LC }}>{subtitle}</p>}
      </div>

      {properties.length === 0 ? (
        <div style={{ ...CARD, padding: '44px 24px', textAlign: 'center', marginBottom: 24 }}>
          <div style={{ width: 56, height: 56, borderRadius: 16, background: PASTELS[0].bg, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 14 }}>
            <Building2 style={{ width: 28, height: 28, color: PASTELS[0].fg }} />
          </div>
          <p style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 800, color: TC }}>لا توجد عقارات بعد</p>
          <p style={{ margin: '0 0 16px', fontSize: 13, color: MUTED }}>أضف أول عقار لبدء متابعة الإيرادات والإشغال</p>
          <button
            onClick={() => navigate('/property-management')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 7, background: TC, color: '#fff', border: 'none', padding: '10px 18px', borderRadius: 11, fontWeight: 700, fontSize: 13.5, fontFamily: FONT, cursor: 'pointer' }}
          >
            <Plus style={{ width: 16, height: 16 }} /> إضافة عقار
          </button>
        </div>
      ) : (
        <>
          {/* Occupancy ring card + yellow accent action (the reference centerpiece) */}
          <div style={{ ...CARD, padding: '18px 20px', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 16 }}>
            <OccupancyRing pct={occupancyPct} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                <span style={{ fontSize: 30, fontWeight: 800, color: TC, lineHeight: 1 }}>{occupiedUnits}</span>
                <span style={{ fontSize: 17, fontWeight: 700, color: MUTED }}>/ {totalUnits}</span>
              </div>
              <p style={{ margin: '5px 0 0', fontSize: 13, color: LC, fontWeight: 600 }}>الوحدات المؤجرة من الإجمالي</p>
              <p style={{ margin: '2px 0 0', fontSize: 12, color: MUTED }}>{vacant} وحدة شاغرة</p>
            </div>
            <button
              onClick={() => navigate('/property-management')}
              aria-label="إضافة عقار"
              style={{ flexShrink: 0, width: 50, height: 50, borderRadius: 25, border: 'none', background: ACCENT, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', boxShadow: '0 6px 16px rgba(250,204,21,0.45)' }}
            >
              <Plus style={{ width: 24, height: 24, color: INK }} />
            </button>
          </div>

          {/* Income highlight (echoes the reference's "Revenue Overview" side card) */}
          <div style={{ ...CARD, padding: '16px 20px', marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: 12, color: LC, fontWeight: 700 }}>إجمالي الإيرادات المحصّلة</p>
              <p style={{ margin: '4px 0 0', fontSize: 24, fontWeight: 800, color: TC }}>{formatSAR(totalIncome)}</p>
            </div>
            <div style={{ width: 44, height: 44, borderRadius: 13, background: PASTELS[6].bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <TrendingUp style={{ width: 22, height: 22, color: PASTELS[6].fg }} />
            </div>
          </div>

          {/* Type filter chips */}
          <div style={{ display: 'flex', gap: 9, overflowX: 'auto', paddingBottom: 4, marginBottom: 16 }}>
            {availableFilters.map((f) => (
              <Chip key={f.key} label={f.label} active={filter === f.key} onClick={() => setFilter(f.key)} />
            ))}
          </div>

          {/* Property cards */}
          {visibleProps.length === 0 ? (
            <div style={{ ...CARD, padding: '28px 20px', textAlign: 'center', marginBottom: 26 }}>
              <p style={{ margin: 0, fontSize: 13.5, color: MUTED }}>لا توجد عقارات بهذا التصنيف</p>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16, marginBottom: 26 }}>
              {visibleProps.map((p, i) => {
                const occ = occupiedUnitsOf(p.id, tenants);
                // Keep the real stored unit count — never substitute `occ` for a
                // genuine 0 (that would fabricate totals and a false 100%).
                const tot = p.totalUnits ?? 0;
                const vac = Math.max(0, tot - occ);
                const pct = tot > 0 ? Math.round((occ / tot) * 100) : 0;
                return (
                  <PropertyCard
                    key={p.id}
                    p={p}
                    gradient={SLIDE_GRADIENTS[i % SLIDE_GRADIENTS.length]}
                    occ={occ} tot={tot} vac={vac} pct={pct}
                    onOpen={() => navigate(`/dashboard?prop=${p.id}`)}
                  />
                );
              })}
            </div>
          )}
        </>
      )}

      {/* AI / data insights */}
      <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 800, color: TC }}>رؤى ذكية</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 14, marginBottom: 26 }}>
        <InsightTile href="/finance/bank-statements" label="حركات بنكية غير مطابقة" count={unmatched} loading={unmatched === null} helper="لم نجد لها سند تحويل مطابق" icon={Landmark} />
        <InsightTile href="/property-management/contracts" label="عقود تنتهي قريباً" count={expiringSoon} helper="خلال ٦٠ يوماً أو منتهية" icon={AlertTriangle} />
        <InsightTile href="/property-management/units" label="وحدات شاغرة" count={vacant} helper="وحدات غير مؤجرة حالياً" icon={DoorOpen} />
      </div>

      {/* Quick access */}
      <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 800, color: TC }}>وصول سريع</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 14 }}>
        {QUICK_LINKS.map((q, i) => (
          <QuickCard key={q.href} href={q.href} label={q.label} en={q.en} icon={q.icon} tint={PASTELS[i % PASTELS.length]} />
        ))}
      </div>
    </div>
  );
}
