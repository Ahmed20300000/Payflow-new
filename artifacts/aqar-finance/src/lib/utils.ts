import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Arabic text + Western numerals + Gregorian calendar
const AR_LATIN = 'ar-SA-u-nu-latn-ca-gregory';

export function formatSAR(n: number) {
  // Western numerals, SAR symbol, Gregorian
  const formatted = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  return n < 0 ? `-${formatted} ر.س.` : `${formatted} ر.س.`;
}

export function formatDate(d: string) {
  if (!d) return '';
  const date = new Date(d + 'T00:00:00');
  return date.toLocaleDateString(AR_LATIN, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    calendar: 'gregory',
  });
}

export function daysUntil(dateStr: string): number {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const target = new Date(dateStr + 'T00:00:00');
  return Math.ceil((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

export function monthLabel(m: string) {
  if (!m) return '';
  const [y, mon] = m.split('-');
  const d = new Date(+y, +mon - 1, 1);
  return d.toLocaleDateString(AR_LATIN, {
    year: 'numeric',
    month: 'long',
    calendar: 'gregory',
  });
}

export const EXPENSE_CATEGORIES = [
  'صيانة', 'كهرباء', 'ماء', 'نظافة', 'ترميم', 'تشطيب', 'حراسة', 'تأمين', 'ضريبة', 'رسوم', 'إدارة', 'أخرى'
];

export const PAYMENT_METHODS: Record<string, string> = {
  transfer: 'تحويل بنكي',
  cash: 'نقداً',
  check: 'شيك',
};
