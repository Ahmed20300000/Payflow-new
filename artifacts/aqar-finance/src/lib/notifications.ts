// ── إشعارات النظام — استحقاق دفعات الإيجار ──────────────────────────────────
// Pure compute layer for the rent-due notifications feature ("إشعارات النظام").
// For every ACTIVE tenant we derive the NEXT upcoming rent installment from the
// contract anchor (contractStart) + the payment frequency (paymentSystem), then
// expose the unit, due amount, due date and days-remaining countdown the owner
// asked for ("متبقي على موعد الاستحقاق: X يوم").
//
// IMPORTANT: `Tenant.monthlyRent` actually stores the ANNUAL rent across this
// app (see storage.ts / Payments.tsx), so the per-installment amount is
// annualRent / installmentsPerYear — never annualRent itself.

import { getTenants, getProperties } from './storage';
import { daysUntil } from './utils';

export interface RentDueNotification {
  tenantId: string;
  tenantName: string;
  unitNumber: string;
  propertyId: string;
  propertyName: string;
  dueDate: string;        // YYYY-MM-DD — the next installment due on/after today
  amount: number;         // SAR — a single installment (annualRent / installments)
  daysRemaining: number;  // 0 = due today, never negative (next due is >= today)
  installmentsPerYear: number;
  paymentSystem: string;
}

// Map the 4 allowed Saudi payment systems → installments per year.
const INSTALLMENTS_PER_YEAR: Record<string, number> = {
  'شهري': 12,
  'ربع سنوي': 4,
  'نصف سنوي': 2,
  'سنوي': 1,
};

const pad = (n: number) => String(n).padStart(2, '0');

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Add whole months to a YYYY-MM-DD date, clamping the day to the last valid day
// of the target month (so 2026-01-31 + 1mo → 2026-02-28, not an overflow).
function addMonthsISO(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const lastDay = new Date(ny, nm, 0).getDate(); // day 0 of next month = last day
  return `${ny}-${pad(nm)}-${pad(Math.min(d, lastDay))}`;
}

// First scheduled installment date that is >= today AND strictly before the
// contract ends (the date == contractEnd is the RENEWAL point, not a due date
// inside this contract). Returns null when every installment of the current
// contract is already in the past.
function nextDueDate(contractStart: string, contractEnd: string, periodMonths: number): string | null {
  const today = todayISO();
  // Each candidate is computed from the ORIGINAL anchor (contractStart + k*period)
  // and clamped against its own target month — NOT by iterating on the previous
  // clamped value — so an end-of-month anchor (e.g. Jan 31) is preserved:
  // Jan 31 → Feb 28 → Mar 31, never the drifting Feb 28 → Mar 28.
  // Guard caps the loop well above any realistic monthly multi-decade contract.
  for (let k = 0; k < 1200; k++) {
    const cur = addMonthsISO(contractStart, k * periodMonths);
    if (cur >= contractEnd) return null;
    if (cur >= today) return cur;
  }
  return null;
}

// All upcoming rent-due notifications across every property, soonest first.
export function computeRentDueNotifications(): RentDueNotification[] {
  const tenants = getTenants().filter((t) => t.status === 'active');
  const props = getProperties();
  const propName = (id: string) => props.find((p) => p.id === id)?.name ?? '';

  const out: RentDueNotification[] = [];
  for (const t of tenants) {
    if (!t.contractStart || !t.contractEnd) continue;
    const per = INSTALLMENTS_PER_YEAR[t.paymentSystem ?? ''] ?? 1;
    const due = nextDueDate(t.contractStart, t.contractEnd, 12 / per);
    if (!due) continue;
    out.push({
      tenantId: t.id,
      tenantName: t.name,
      unitNumber: t.unitNumber,
      propertyId: t.propertyId,
      propertyName: propName(t.propertyId),
      dueDate: due,
      amount: Math.round((t.monthlyRent || 0) / per),
      daysRemaining: daysUntil(due),
      installmentsPerYear: per,
      paymentSystem: t.paymentSystem ?? 'سنوي',
    });
  }
  out.sort((a, b) => a.daysRemaining - b.daysRemaining);
  return out;
}

// ── "نبّهني قبل" window (days) — persisted per device ───────────────────────
const WINDOW_KEY = 'aqar_notif_window_v1';
export const NOTIFY_WINDOW_OPTIONS = [7, 15, 30, 60] as const;
const DEFAULT_WINDOW = 30;

export function getNotifyWindow(): number {
  try {
    const v = parseInt(localStorage.getItem(WINDOW_KEY) || '', 10);
    return Number.isFinite(v) && v > 0 ? v : DEFAULT_WINDOW;
  } catch {
    return DEFAULT_WINDOW;
  }
}

export function setNotifyWindow(days: number): void {
  try {
    localStorage.setItem(WINDOW_KEY, String(days));
    window.dispatchEvent(new Event('aqar:notif-changed'));
  } catch {
    /* quota-limited Safari — non-fatal */
  }
}

// Count of dues falling within the "notify before" window — drives the bell badge.
export function dueSoonCount(window = getNotifyWindow()): number {
  return computeRentDueNotifications().filter((n) => n.daysRemaining <= window).length;
}
