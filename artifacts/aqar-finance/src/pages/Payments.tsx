/**
 * Property Monthly Revenues — صفحة الإيرادات الشهرية من العقار
 * ────────────────────────────────────────────────────────────────────────────
 * Redesigned per user mockup (May 2026):
 *  - Month selector (top-left) + bilingual title block (top-right).
 *  - 5 KPI cards: monthly / annual / active contracts / expired contracts /
 *    total contracts.
 *  - Two card grids:
 *      • Residential units  (driven by tenants in storage)
 *      • Hotel rooms        (driven by STUDENT_ROOMS — the sub-divided 301)
 *  - Each card shows the unit number, status pill, monthly rent value, and
 *    (for hotel rooms) a quick "+ إضافة" action that links to the contracts
 *    page where CRUD already lives (Tenants page handles add/edit/delete).
 *
 * Strict monochrome theme. Real tenant data only — never invented amounts.
 */
import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import {
  getTenants, getProperties, type Tenant,
} from '@/lib/storage';
import { STUDENT_ROOMS } from '@/lib/roomContracts';
import {
  Calendar, ChevronDown, Plus, Hash, X as XIcon, Check,
  TrendingUp, Building2, BedDouble, MoonStar,
} from 'lucide-react';

const TC = '#000';
const LC = '#6a6a6a';
const SC = '#9a9a9a';
const LN = '#d8d8d8';

const FONT = "'Cairo','Plus Jakarta Sans',sans-serif";

// Soft pastel palette — identical family to the Cost Centers page (مراكز
// التكلفة), the design the owner approved. tintFor() picks a deterministic
// color per unit/room number so each card keeps a stable color.
const PASTELS = [
  { bg: '#ede9fe', fg: '#6d28d9' }, // lavender
  { bg: '#fce7f3', fg: '#be185d' }, // pink
  { bg: '#ffedd5', fg: '#c2410c' }, // peach
  { bg: '#fef3c7', fg: '#a16207' }, // yellow
  { bg: '#ddd6fe', fg: '#5b21b6' }, // violet
  { bg: '#cffafe', fg: '#0e7490' }, // sky
];
function tintFor(code: string | number): { bg: string; fg: string } {
  const n = typeof code === 'number' ? code : parseInt(String(code).replace(/\D/g, ''), 10) || 0;
  return PASTELS[Math.abs(n) % PASTELS.length];
}

const MONTHS_AR = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
];

// Canonical residential unit list for "عمارة السامر". Cards are rendered
// for ALL of these (in mockup order ROOF→101) even when no tenant record
// exists yet, so the page never silently drops a unit. "ROOF" is a special
// sentinel for the rooftop villa (فيلا روف) that is rendered separately
// since it does not carry a numeric unit number.
const RESIDENTIAL_UNITS = ['ROOF', '601', '501', '401', '301', '201', '101'];
const ROOF_LABEL = 'فيلا روف';

function fmt(n: number): string {
  if (!n) return '0.00';
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// تنسيق التاريخ بصيغة يوم-شهر-سنة (مطابق لتصميم البطاقة الجديد)
function fmtDMY(iso?: string): string {
  if (!iso) return 'غير محدد';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
}
// تنسيق المبلغ بدون كسور (القيمة الإيجارية)
function fmtMoney(n: number): string {
  return (n || 0).toLocaleString('en-US');
}

// صف تفصيلي داخل بطاقة الوحدة: عنوان (يمين) + قيمة (يسار)
function DetailRow({ label, value, ltr, valueColor }: {
  label: string; value: string; ltr?: boolean; valueColor?: string;
}) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
      <span style={{ fontSize: 11, color: SC, fontFamily: FONT, fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0 }}>
        {label}
      </span>
      <span
        title={value}
        style={{
          fontSize: 12, color: valueColor || TC, fontWeight: 700, fontFamily: FONT,
          textAlign: 'left', direction: ltr ? 'ltr' : 'rtl',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0,
        }}
      >
        {value}
      </span>
    </div>
  );
}

// Resolve a tenant's status as-of a chosen month. We compare the chosen
// month-window to the contract dates so the page reflects "what was the
// situation in that month" rather than "today".
type UnitStatus = 'active' | 'expired' | 'vacant';
function statusForMonth(t: Tenant, monthStart: Date, monthEnd: Date): UnitStatus {
  if (!t.contractStart || !t.contractEnd || t.monthlyRent === 0) return 'vacant';
  if ((t as any).status === 'vacant') return 'vacant';
  const start = new Date(t.contractStart);
  const end = new Date(t.contractEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 'vacant';
  if (end < monthStart) return 'expired';
  if (start > monthEnd) return 'vacant';
  return 'active';
}

export default function Payments() {
  const properties = getProperties();
  const allTenants = getTenants();

  const [selectedProp, setSelectedProp] = useState<string>(properties[0]?.id || '');
  const tenants = useMemo(
    () => allTenants.filter(t => !selectedProp || t.propertyId === selectedProp),
    [allTenants, selectedProp],
  );

  // Month selector — defaults to the current month
  const [yearMonth, setYearMonth] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [yr, mo] = yearMonth.split('-').map(Number);
  const monthStart = new Date(yr, mo - 1, 1);
  const monthEnd = new Date(yr, mo, 0, 23, 59, 59);

  // Latest contract per unit number — covers tenants like "رائد الشهري"
  // who have several historical contracts on the same unit. We render a card
  // for every canonical residential unit so the page never silently drops one.
  // unitContracts: ALL عقود على نفس الشقة (نشط + منتهي) — لحساب إجمالي ما
  // دفعه المستأجر تاريخياً وعرض زر إضافة عقد سابق.
  const unitsWithStatus = useMemo(() => {
    const byUnit: Record<string, Tenant[]> = {};
    for (const t of tenants) {
      const u = t.unitNumber;
      if (!u) continue;
      (byUnit[u] = byUnit[u] || []).push(t);
    }
    return RESIDENTIAL_UNITS.map(unit => {
      const contracts = (byUnit[unit] || []).slice();
      if (contracts.length === 0) {
        return { unit, tenant: null as Tenant | null, status: 'vacant' as UnitStatus, rent: 0 };
      }
      // Pick the contract to display: prefer one whose period covers the
      // selected month (i.e. "active" for that month), otherwise the one with
      // the latest contractEnd (most recent historically). Using createdAt
      // alone is wrong because a backfilled past contract can have a newer
      // createdAt than the current active one.
      const active = contracts.find(c => statusForMonth(c, monthStart, monthEnd) === 'active');
      const t = active || contracts.slice().sort((a, b) =>
        (b.contractEnd || '').localeCompare(a.contractEnd || '')
      )[0];
      const status = statusForMonth(t, monthStart, monthEnd);
      // monthlyRent in storage is actually the ANNUAL rent (form labels it
      // "الإيجار السنوي"). Per the approved mockup, each card shows that
      // stored value directly.
      const rent = status === 'active' ? t.monthlyRent : 0;
      return { unit, tenant: t, status, rent };
    });
  }, [tenants, monthStart.getTime(), monthEnd.getTime()]);

  const activeUnits = unitsWithStatus.filter(u => u.status === 'active');
  const expiredUnits = unitsWithStatus.filter(u => u.status === 'expired');
  const totalContractsCount = unitsWithStatus.filter(u => u.tenant !== null).length;
  const annualTotal = activeUnits.reduce((s, u) => s + (u.tenant?.monthlyRent || 0), 0);
  const monthlyTotal = annualTotal / 12;
  const expiredDue = expiredUnits.reduce((s, u) => s + (u.tenant?.monthlyRent || 0), 0);

  // Last 24 months as picker options
  const monthOptions = useMemo(() => {
    const opts: { value: string; label: string }[] = [];
    const now = new Date();
    for (let i = 0; i < 24; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      opts.push({
        value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
        label: `${MONTHS_AR[d.getMonth()]} ${d.getFullYear()}`,
      });
    }
    return opts;
  }, []);

  return (
    <div dir="rtl" style={{ padding: '28px 24px', color: TC, fontFamily: FONT }}>

      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
        gap: 16, flexWrap: 'wrap', marginBottom: 22,
      }}>
        {/* Title (right in RTL — first child sits on the right edge) */}
        <div style={{ textAlign: 'right' }}>
          <h2 style={{ fontSize: 22, fontWeight: 800, color: TC, margin: 0 }}>
            الإيرادات الشهرية من العقار
          </h2>
          <p style={{ fontSize: 13, color: LC, margin: '4px 0 0' }}>
            متابعة إيرادات الشقق والغرف والأجنحة
          </p>
        </div>

        {/* Month picker (left in RTL — last child sits on the left edge) */}
        <div style={{ position: 'relative', minWidth: 170 }}>
          <Calendar style={{
            position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)',
            width: 14, height: 14, color: LC, pointerEvents: 'none',
          }} />
          <select
            value={yearMonth}
            onChange={e => setYearMonth(e.target.value)}
            style={{
              padding: '9px 32px 9px 36px', borderRadius: 10,
              border: `1px solid ${LN}`, background: '#fff',
              fontSize: 13, color: TC, outline: 'none', appearance: 'none',
              fontFamily: FONT, cursor: 'pointer', minWidth: 170,
              fontWeight: 600,
            }}
          >
            {monthOptions.map(o => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <ChevronDown style={{
            position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)',
            width: 14, height: 14, color: LC, pointerEvents: 'none',
          }} />
        </div>
      </div>

      {/* Property switcher (only when more than one) */}
      {properties.length > 1 && (
        <div style={{ marginBottom: 18 }}>
          <select
            value={selectedProp}
            onChange={e => setSelectedProp(e.target.value)}
            style={{
              padding: '7px 14px', borderRadius: 8, border: `1px solid ${LN}`,
              background: '#fff', fontSize: 12.5, color: TC, outline: 'none',
              fontFamily: FONT, cursor: 'pointer',
            }}
          >
            {properties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      )}

      {/* ── KPI cards ──────────────────────────────────────────────────── */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
        gap: 12, marginBottom: 28,
      }}>
        <KpiCard
          icon={<Calendar style={{ width: 15, height: 15, color: '#0e7490' }} />}
          tintBg="#cffafe"
          label="الإيراد الشهري" value={fmt(monthlyTotal)} sub="ر.س / شهر"
        />
        <KpiCard
          icon={<TrendingUp style={{ width: 15, height: 15, color: '#5b21b6' }} />}
          tintBg="#ddd6fe"
          label="الإيراد السنوي" value={fmt(annualTotal)} sub="ر.س / سنة"
        />
        <KpiCard
          icon={<Check style={{ width: 15, height: 15, color: '#15803d' }} />}
          tintBg="#dcfce7"
          label="عقود نشطة" value={String(activeUnits.length)}
        />
        <KpiCard
          icon={<XIcon style={{ width: 15, height: 15, color: '#b91c1c' }} />}
          tintBg="#fee2e2"
          label="عقود منتهية" value={String(expiredUnits.length)}
          sub={expiredUnits.length > 0 ? `من ${fmt(expiredDue)} مستحقة` : undefined}
        />
        <KpiCard
          icon={<Hash style={{ width: 15, height: 15, color: '#a16207' }} />}
          tintBg="#fef3c7"
          label="إجمالي العقود" value={String(totalContractsCount)}
        />
      </div>

      {/* ── Residential units section ──────────────────────────────────── */}
      <Section
        icon={<Building2 style={{ width: 17, height: 17, color: '#6d28d9' }} />}
        iconBg="#ede9fe"
        title="إيرادات الوحدات السكنية"
        subtitle="عرض إيراد جميع الوحدات السكنية"
        action={
          <Link
            href="/tenants"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '7px 14px', borderRadius: 8, border: `1px solid ${LN}`,
              background: '#fff', color: TC, fontSize: 12.5, fontWeight: 600,
              textDecoration: 'none', fontFamily: FONT, cursor: 'pointer',
            }}
          >
            <Plus style={{ width: 13, height: 13, color: SC }} />
            إضافة وحدة سكنية
          </Link>
        }
      >
        <div style={{
          display: 'grid', gap: 10,
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
        }}>
          {unitsWithStatus.map(u => (
            <UnitCard
              key={u.unit}
              unit={u.unit}
              status={u.status}
              rent={u.rent}
              paymentSystem={u.tenant?.paymentSystem}
              tenant={u.tenant}
            />
          ))}
        </div>
      </Section>

      {/* ── Hotel rooms section ────────────────────────────────────────── */}
      <Section
        icon={<BedDouble style={{ width: 17, height: 17, color: '#c2410c' }} />}
        iconBg="#ffedd5"
        title="إيرادات الغرف الفندقية"
        subtitle="عرض إيراد جميع الغرف الفندقية"
        action={
          <Link
            href="/business-revenues"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '7px 14px', borderRadius: 8, border: `1px solid ${LN}`,
              background: '#fff', color: TC, fontSize: 12.5, fontWeight: 600,
              textDecoration: 'none', fontFamily: FONT, cursor: 'pointer',
            }}
          >
            <Plus style={{ width: 13, height: 13, color: SC }} />
            إضافة غرفة فندقية
          </Link>
        }
      >
        <div style={{
          display: 'grid', gap: 10,
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
        }}>
          {STUDENT_ROOMS.map(r => (
            <HotelRoomCard key={r.roomNumber} room={r.roomNumber} />
          ))}
        </div>
      </Section>

    </div>
  );
}

// ─── Helpers ─────────────────────────────────────────────────────────────

function KpiCard({
  icon, label, value, sub, tintBg,
}: { icon: React.ReactNode; label: string; value: string; sub?: string; tintBg?: string }) {
  return (
    <div style={{
      background: '#fff', border: `1px solid ${LN}`, borderRadius: 14,
      padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 8,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 11.5, color: LC, fontFamily: FONT, fontWeight: 600 }}>{label}</span>
        <div style={{
          width: 30, height: 30, borderRadius: 9,
          background: tintBg || '#fafafa',
          border: tintBg ? 'none' : `1px solid ${LN}`,
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>{icon}</div>
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
        <span style={{
          fontSize: 19, fontWeight: 800, color: TC,
          fontFamily: "'Nunito','Cairo',sans-serif",
        }}>{value}</span>
      </div>
      {sub && (
        <span style={{ fontSize: 10.5, color: SC, fontFamily: FONT, textAlign: 'right' }}>{sub}</span>
      )}
    </div>
  );
}

function Section({
  icon, iconBg, title, subtitle, action, children,
}: {
  icon: React.ReactNode; iconBg?: string; title: string; subtitle: string;
  action: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <div style={{
      border: `1px solid ${LN}`, borderRadius: 14, overflow: 'hidden',
      marginBottom: 22, background: '#fff',
    }}>
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        padding: '14px 18px', borderBottom: `1px solid ${LN}`, background: '#fafafa',
        gap: 12, flexWrap: 'wrap',
      }}>
        {/* Right cluster (RTL: first child) — title + icon */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ textAlign: 'right' }}>
            <p style={{ margin: 0, fontSize: 13.5, fontWeight: 700, color: TC, fontFamily: FONT }}>{title}</p>
            <p style={{ margin: '3px 0 0', fontSize: 11, color: LC, fontFamily: FONT }}>{subtitle}</p>
          </div>
          <div style={{
            width: 34, height: 34, borderRadius: 9,
            background: iconBg || '#fff',
            border: iconBg ? 'none' : `1px solid ${LN}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
          }}>{icon}</div>
        </div>
        {/* Left cluster (RTL: last child) — action button */}
        {action}
      </div>
      <div style={{ padding: 16 }}>{children}</div>
    </div>
  );
}

function StatusPill({ status }: { status: UnitStatus }) {
  const cfg: Record<UnitStatus, { label: string; color: string; dot: string }> = {
    active:  { label: 'نشط',     color: '#3f8a3f', dot: '#3f8a3f' },
    expired: { label: 'منتهي',   color: '#b06464', dot: '#b06464' },
    vacant:  { label: 'شاغرة',   color: '#9a9a9a', dot: '#bdbdbd' },
  };
  const c = cfg[status];
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5,
      fontSize: 10.5, color: c.color, fontFamily: FONT, fontWeight: 600,
    }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: c.dot }} />
      {c.label}
    </span>
  );
}

function UnitCard({
  unit, status, rent, paymentSystem, tenant,
}: {
  unit: string; status: UnitStatus; rent: number; paymentSystem?: string;
  tenant: Tenant | null;
}) {
  const isRoof = unit === 'ROOF';
  const label = isRoof ? ROOF_LABEL : unit;
  const t = tintFor(unit);

  const docStatus = tenant?.documentationStatus?.trim();
  const isDocumented = !!docStatus && docStatus.startsWith('موثق');

  return (
    <div
      style={{
        border: `1px solid ${LN}`, borderRadius: 14, padding: '13px 12px 12px',
        background: '#fff', display: 'flex', flexDirection: 'column', gap: 9,
        minWidth: 0, transition: 'all 0.15s',
      }}
      onMouseEnter={e => { const el = e.currentTarget as HTMLDivElement; el.style.borderColor = TC; el.style.boxShadow = '0 2px 8px rgba(0,0,0,0.07)'; }}
      onMouseLeave={e => { const el = e.currentTarget as HTMLDivElement; el.style.borderColor = LN; el.style.boxShadow = 'none'; }}
    >
      {/* Header: icon (left) + unit number & tenant name (right) */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <div style={{
          width: 34, height: 34, borderRadius: 9, background: t.bg,
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>
          <Building2 style={{ width: 16, height: 16, color: t.fg }} />
        </div>
        <div style={{ textAlign: 'right', minWidth: 0, flex: 1 }}>
          <div style={{
            fontSize: isRoof ? 14 : 17, fontWeight: 800, color: TC,
            fontFamily: isRoof ? FONT : "'Nunito','Cairo',sans-serif", lineHeight: 1.1,
          }}>{label}</div>
          {tenant?.name ? (
            <div style={{
              fontSize: 12.5, fontWeight: 700, color: LC, fontFamily: FONT, marginTop: 3,
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>{tenant.name}</div>
          ) : null}
        </div>
      </div>

      {/* Status + payment system */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {status === 'active' && paymentSystem ? (
          <span style={{
            display: 'inline-flex', alignItems: 'center',
            padding: '3px 8px', borderRadius: 999,
            background: '#fafafa', border: `1px solid ${LN}`,
            fontSize: 10.5, color: LC, fontFamily: FONT, fontWeight: 600,
          }}>
            {paymentSystem}
          </span>
        ) : null}
        <StatusPill status={status} />
      </div>

      {/* Contract details (new card design) */}
      {tenant ? (
        <div style={{
          display: 'flex', flexDirection: 'column', gap: 7,
          marginTop: 2, paddingTop: 9, borderTop: `1px solid ${LN}`,
        }}>
          <DetailRow label="تاريخ بداية العقد" value={fmtDMY(tenant.contractStart)} ltr />
          <DetailRow label="تاريخ نهاية العقد" value={fmtDMY(tenant.contractEnd)} ltr />
          <DetailRow label="القيمة الإيجارية" value={`${fmtMoney(tenant.monthlyRent)} ريال`} />
          <DetailRow label="تاريخ السداد" value={tenant.paymentDates?.trim() || 'غير محدد'} />
          <DetailRow label="عداد الكهرباء" value={tenant.electricityMeter?.trim() || 'غير محدد'} ltr />
          <DetailRow
            label="حالة التوثيق"
            value={docStatus || 'غير محدد'}
            valueColor={isDocumented ? '#059669' : undefined}
          />
        </div>
      ) : (
        <div style={{
          marginTop: 2, paddingTop: 9, borderTop: `1px solid ${LN}`, textAlign: 'right',
        }}>
          <p style={{ margin: 0, fontSize: 12, color: SC, fontFamily: FONT, fontWeight: 600 }}>
            لا يوجد عقد حالي
          </p>
        </div>
      )}
    </div>
  );
}


function HotelRoomCard({ room }: { room: string }) {
  const t = tintFor(room);
  return (
    <div
      style={{
        border: `1px solid ${LN}`, borderRadius: 14, padding: '12px 11px 11px',
        background: '#fff', display: 'flex', flexDirection: 'column', gap: 8,
        minWidth: 0, transition: 'all 0.15s',
      }}
      onMouseEnter={e => { const el = e.currentTarget as HTMLDivElement; el.style.borderColor = TC; el.style.boxShadow = '0 2px 8px rgba(0,0,0,0.07)'; }}
      onMouseLeave={e => { const el = e.currentTarget as HTMLDivElement; el.style.borderColor = LN; el.style.boxShadow = 'none'; }}
    >
      {/* Top row: room number + icon */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{
          width: 34, height: 34, borderRadius: 9, background: t.bg,
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>
          <MoonStar style={{ width: 16, height: 16, color: t.fg }} />
        </div>
        <span style={{
          fontSize: 18, fontWeight: 800, color: TC,
          fontFamily: "'Nunito','Cairo',sans-serif",
        }}>{room}</span>
      </div>

      {/* Status */}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <span style={{
          display: 'inline-flex', alignItems: 'center', gap: 5,
          fontSize: 10.5, color: '#b06464', fontFamily: FONT, fontWeight: 600,
        }}>
          <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#b06464' }} />
          عقد سنوي منتهي
        </span>
      </div>

      {/* Rent label */}
      <p style={{ margin: '4px 0 0', fontSize: 10.5, color: SC, fontFamily: FONT, textAlign: 'right' }}>
        الإيجار الشهري
      </p>

      {/* + إضافة button — links to the contracts CRUD page */}
      <Link
        href="/business-revenues"
        style={{
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
          padding: '7px 10px', borderRadius: 8, border: `1px solid ${LN}`,
          background: '#fff', color: TC, fontSize: 11.5, fontWeight: 600,
          textDecoration: 'none', fontFamily: FONT, cursor: 'pointer',
        }}
      >
        <Plus style={{ width: 12, height: 12, color: SC }} />
        إضافة
      </Link>
    </div>
  );
}
