import { useState, useEffect, useCallback } from 'react';
import { Bell, CalendarClock, Wallet, BellRing, Home } from 'lucide-react';
import { formatSAR, formatDate } from '@/lib/utils';
import {
  computeRentDueNotifications,
  getNotifyWindow,
  setNotifyWindow,
  NOTIFY_WINDOW_OPTIONS,
  type RentDueNotification,
} from '@/lib/notifications';

// Monochrome + pastel tokens — identical family to Dashboard / CostCenters so
// the dark-mode override layer (index.css) covers them automatically.
const TC = '#000';
const LC = '#6a6a6a';
const LN = '#d8d8d8';
const CARD: React.CSSProperties = { background: '#fff', border: `1px solid ${LN}`, borderRadius: 16, padding: '18px 20px' };

const PASTELS = [
  { bg: '#ede9fe', fg: '#6d28d9' }, // lavender
  { bg: '#fce7f3', fg: '#be185d' }, // pink
  { bg: '#ffedd5', fg: '#c2410c' }, // peach
  { bg: '#fef3c7', fg: '#a16207' }, // yellow
];

// Status tint by urgency — pastel accents are intentionally NOT in the dark
// override map, so they stay legible (light chip + dark text) on dark cards.
// Approved design (2026-06-17) uses a calm green as the default; only genuinely
// urgent dues (≤7 days) escalate to red so the owner spots them at a glance.
function tone(days: number): { bg: string; fg: string } {
  if (days <= 7) return { bg: '#fee2e2', fg: '#b91c1c' }; // عاجل — أحمر
  return { bg: '#dcfce7', fg: '#15803d' };                // قادم — أخضر هادئ (التصميم المعتمد)
}

function remainingLabel(days: number): string {
  if (days <= 0) return 'مستحق اليوم';
  if (days === 1) return 'متبقي يوم واحد';
  if (days === 2) return 'متبقي يومان';
  if (days <= 10) return `متبقي ${days} أيام`;
  return `متبقي ${days} يوم`;
}

function Stat({ label, value, sub, icon: Icon, tint }: { label: string; value: string; sub?: string; icon: any; tint: { bg: string; fg: string } }) {
  return (
    <div style={{ ...CARD }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <span style={{ fontSize: 12, color: LC, fontWeight: 600 }}>{label}</span>
        <div style={{ width: 34, height: 34, borderRadius: 9, background: tint.bg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon style={{ width: 17, height: 17, color: tint.fg }} />
        </div>
      </div>
      <p style={{ fontSize: 22, fontWeight: 800, color: TC, margin: 0 }}>{value}</p>
      {sub && <p style={{ fontSize: 12, color: LC, margin: '2px 0 0' }}>{sub}</p>}
    </div>
  );
}

export default function Notifications() {
  const [items, setItems] = useState<RentDueNotification[]>([]);
  const [windowDays, setWindowDays] = useState<number>(() => getNotifyWindow());

  const recompute = useCallback(() => {
    try {
      setItems(computeRentDueNotifications());
    } catch {
      setItems([]);
    }
  }, []);

  // Recompute on mount, when the tab regains focus, and on data changes so
  // newly added tenants/contracts surface without a manual reload.
  useEffect(() => {
    recompute();
    const onFocus = () => recompute();
    window.addEventListener('focus', onFocus);
    window.addEventListener('aqar:notif-changed', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('aqar:notif-changed', onFocus);
    };
  }, [recompute]);

  const changeWindow = (d: number) => {
    setWindowDays(d);
    setNotifyWindow(d);
  };

  const dueSoon = items.filter((n) => n.daysRemaining <= windowDays);
  const totalUpcoming = items.reduce((s, n) => s + n.amount, 0);
  const soonTotal = dueSoon.reduce((s, n) => s + n.amount, 0);

  return (
    <div dir="rtl" style={{ color: TC }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: PASTELS[0].bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <BellRing style={{ width: 21, height: 21, color: PASTELS[0].fg }} />
        </div>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: TC, fontFamily: "'Cairo',sans-serif" }}>إشعارات النظام</h1>
          <p style={{ margin: '2px 0 0', fontSize: 13, color: LC }}>تنبيهات استحقاق دفعات الإيجار — الشقة، المبلغ، تاريخ الاستحقاق والمتبقي بالأيام</p>
        </div>
      </div>

      {/* "نبّهني قبل" window selector */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', margin: '18px 0 16px' }}>
        <span style={{ fontSize: 12.5, color: LC, fontWeight: 600 }}>نبّهني قبل الاستحقاق بـ:</span>
        {NOTIFY_WINDOW_OPTIONS.map((d) => {
          const active = windowDays === d;
          return (
            <button
              key={d}
              onClick={() => changeWindow(d)}
              style={{
                padding: '6px 14px', borderRadius: 999, cursor: 'pointer',
                border: `1px solid ${active ? TC : LN}`,
                background: active ? TC : '#fff',
                color: active ? '#fff' : LC,
                fontSize: 12.5, fontWeight: 700, fontFamily: "'Cairo',sans-serif",
              }}
            >
              {d} يوم
            </button>
          );
        })}
      </div>

      {/* KPI tiles */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 14, marginBottom: 22 }}>
        <Stat label={`مستحقات خلال ${windowDays} يوم`} value={String(dueSoon.length)} sub={dueSoon.length ? formatSAR(soonTotal) : 'لا يوجد قريب'} icon={BellRing} tint={PASTELS[1]} />
        <Stat label="إجمالي المستحقات القادمة" value={String(items.length)} sub="جميع العقود النشطة" icon={Bell} tint={PASTELS[0]} />
        <Stat label="إجمالي المبالغ القادمة" value={formatSAR(totalUpcoming)} sub="مجموع الدفعات القادمة" icon={Wallet} tint={PASTELS[2]} />
      </div>

      {/* Notification cards */}
      {items.length === 0 ? (
        <div style={{ ...CARD, textAlign: 'center', padding: '48px 20px' }}>
          <div style={{ width: 56, height: 56, borderRadius: 16, background: '#f5f5f7', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}>
            <Bell style={{ width: 26, height: 26, color: '#9a9a9a' }} />
          </div>
          <p style={{ fontSize: 15, fontWeight: 700, color: TC, margin: 0 }}>لا توجد مستحقات إيجار قادمة</p>
          <p style={{ fontSize: 13, color: LC, margin: '4px 0 0' }}>ستظهر هنا تلقائياً عند اقتراب موعد أي دفعة إيجار للعقود النشطة</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {items.map((n) => {
            const t = tone(n.daysRemaining);
            return (
              <div key={n.tenantId} style={{ ...CARD }}>
                {/* Top row — الوحدة + المستأجر (يمين) ↔ المبلغ (يسار) */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 14 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                    <div style={{ width: 46, height: 46, borderRadius: 13, background: t.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <Home style={{ width: 21, height: 21, color: t.fg }} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <p style={{ fontSize: 16, fontWeight: 800, color: TC, margin: 0, whiteSpace: 'nowrap' }}>شقة {n.unitNumber}</p>
                      <p style={{ fontSize: 12.5, color: LC, margin: '3px 0 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {n.tenantName}{n.propertyName ? ` — ${n.propertyName}` : ''}
                      </p>
                    </div>
                  </div>

                  <div style={{ flexShrink: 0, textAlign: 'start' }}>
                    <p style={{ fontSize: 11.5, color: LC, margin: 0 }}>مبلغ الاستحقاق</p>
                    <p style={{ fontSize: 18, fontWeight: 800, color: TC, margin: '3px 0 0', whiteSpace: 'nowrap' }}>{formatSAR(n.amount)}</p>
                    <p style={{ fontSize: 11.5, color: LC, margin: '2px 0 0' }}>{n.paymentSystem}</p>
                  </div>
                </div>

                {/* Bottom row — تاريخ الاستحقاق (يمين) ↔ المتبقي بالأيام (يسار) */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, marginTop: 16 }}>
                  <div>
                    <p style={{ fontSize: 11.5, color: LC, margin: 0, display: 'flex', alignItems: 'center', gap: 5 }}>
                      <CalendarClock style={{ width: 13, height: 13 }} /> تاريخ الاستحقاق
                    </p>
                    <p style={{ fontSize: 14.5, fontWeight: 700, color: TC, margin: '4px 0 0' }}>{formatDate(n.dueDate)}</p>
                  </div>
                  <span style={{ display: 'inline-block', padding: '7px 15px', borderRadius: 999, background: t.bg, color: t.fg, fontSize: 13, fontWeight: 800, fontFamily: "'Cairo',sans-serif", whiteSpace: 'nowrap' }}>
                    {remainingLabel(n.daysRemaining)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
