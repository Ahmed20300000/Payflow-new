// ── Guardianship payments (مدفوعات الولاية) storage layer ──────────────────
// Tracks a guardian (الولي / الوصي) making payments on behalf of a minor
// ward (القاصر) under a Saudi guardianship deed (صك ولاية). Single case
// model for now — one guardian + one ward per browser. Stored in
// localStorage. Designed to coexist with — but NOT overlap — SmartDocs.

const CASE_KEY = 'aqar_guardianship_case_v1';
const PAYMENTS_KEY = 'aqar_guardianship_payments_v1';

// Canonical Arabic categories — also drive the stat cards on the page.
// Order here defines the display order of the cards.
export const PAYMENT_CATEGORIES = [
  { id: 'home',     label: 'مصاريف المنزل' },
  { id: 'medical',  label: 'مدفوعات العلاج' },
  { id: 'bills',    label: 'مدفوعات الفواتير' },
  { id: 'housing',  label: 'مصاريف السكن' },
  { id: 'other',    label: 'أخرى' },
] as const;

export type PaymentCategoryId = typeof PAYMENT_CATEGORIES[number]['id'];

export interface GuardianshipCase {
  guardianName: string;       // اسم الولي / الوصي
  guardianRelation: string;   // وكيل الولي / ولي القاصر
  wardName: string;           // اسم القاصر
  deedNumber: string;         // رقم صك الولاية
  deedDateHijri: string;      // التاريخ الهجري كنص (e.g. 1445-04-24)
}

export interface GuardianshipPayment {
  id: string;
  date: string;               // ISO YYYY-MM-DD (Gregorian)
  operationType: string;      // نوع العملية (e.g. سداد قيمة عقد ايجار)
  description: string;        // وصف العملية (free text, can mention contract details)
  category: PaymentCategoryId;
  amount: number;             // المبلغ (always SAR for now)
  // Sender side (المحول) — typically the guardian or their proxy.
  senderName: string;
  senderRelation: string;     // الصفة (وكيل الولي / ولي القاصر)
  senderAccount: string;      // حساب المحول منه (IBAN or last digits)
  // Recipient side (المحول إليه) — the beneficiary of the payment.
  recipientName: string;
  recipientAccount: string;   // حساب المحول إليه
  // Cross-reference to the supporting document in SmartDocs (optional).
  // Stores the SmartDoc id so the page can deep-link "عرض" → preview/summary.
  smartDocId?: string;
  status: 'completed' | 'pending';
  createdAt: string;
}

// ── Helpers ────────────────────────────────────────────────────────────────
function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

const DEFAULT_CASE: GuardianshipCase = {
  guardianName: 'عبد الله سمير الاحمدي',
  guardianRelation: 'ولي القاصر',
  wardName: 'تركي يوسف عبد الحفيظ سمير الأحمدي',
  deedNumber: '4530412261',
  deedDateHijri: '1445-04-24',
};

// ── Case (single-record) ──────────────────────────────────────────────────
export function getCase(): GuardianshipCase {
  try {
    const raw = localStorage.getItem(CASE_KEY);
    if (!raw) return DEFAULT_CASE;
    const parsed = JSON.parse(raw) as Partial<GuardianshipCase>;
    return { ...DEFAULT_CASE, ...parsed };
  } catch (e) {
    console.error('[guardianship] failed to read case', e);
    return DEFAULT_CASE;
  }
}

export function saveCase(c: GuardianshipCase): void {
  localStorage.setItem(CASE_KEY, JSON.stringify(c));
}

// ── Payments ──────────────────────────────────────────────────────────────
export function getPayments(): GuardianshipPayment[] {
  try {
    const raw = localStorage.getItem(PAYMENTS_KEY);
    if (!raw) return seedPayments();
    return JSON.parse(raw) as GuardianshipPayment[];
  } catch (e) {
    console.error('[guardianship] failed to read payments', e);
    return [];
  }
}

export function savePayments(list: GuardianshipPayment[]): void {
  localStorage.setItem(PAYMENTS_KEY, JSON.stringify(list));
}

export function addPayment(p: Omit<GuardianshipPayment, 'id' | 'createdAt'>): GuardianshipPayment {
  const full: GuardianshipPayment = {
    ...p,
    id: uid(),
    createdAt: new Date().toISOString(),
  };
  const list = getPayments();
  list.unshift(full);
  savePayments(list);
  return full;
}

export function updatePayment(id: string, patch: Partial<GuardianshipPayment>): void {
  const list = getPayments();
  const idx = list.findIndex((p) => p.id === id);
  if (idx === -1) return;
  list[idx] = { ...list[idx], ...patch, id: list[idx].id };
  savePayments(list);
}

export function deletePayment(id: string): void {
  const list = getPayments().filter((p) => p.id !== id);
  savePayments(list);
}

export function dedupePayments(): number {
  const list = getPayments();
  const seen = new Set<string>();
  const out: GuardianshipPayment[] = [];
  for (const p of list) {
    // Same date + amount + recipient + operation type ⇒ duplicate.
    const key = [p.date, p.amount, p.recipientName, p.operationType].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  const removed = list.length - out.length;
  if (removed > 0) savePayments(out);
  return removed;
}

// ── Aggregations ──────────────────────────────────────────────────────────
export function categoryTotals(payments: GuardianshipPayment[]): Record<PaymentCategoryId, number> {
  const out = { home: 0, medical: 0, bills: 0, housing: 0, other: 0 } as Record<PaymentCategoryId, number>;
  for (const p of payments) {
    if (p.amount > 0 && (p.status === 'completed' || p.status === 'pending')) {
      out[p.category] = (out[p.category] || 0) + p.amount;
    }
  }
  return out;
}

export function grandTotal(payments: GuardianshipPayment[]): number {
  return payments.reduce((sum, p) => sum + (p.amount > 0 ? p.amount : 0), 0);
}

// ── Seed (matches the design mockup so the page never shows empty) ────────
function seedPayments(): GuardianshipPayment[] {
  const base: Omit<GuardianshipPayment, 'id' | 'createdAt'>[] = [
    {
      date: '2025-11-01', operationType: 'سداد قيمة عقد ايجار',
      description: 'سداد دفعة الإيجار', category: 'housing', amount: 10500,
      senderName: 'احمد عبد الحفيظ الجهني', senderRelation: 'وكيل الولي',
      senderAccount: '5386080161 87461',
      recipientName: 'رحمة عمر فلانه', recipientAccount: 'SA2780000443608012028192',
      status: 'completed',
    },
    {
      date: '2025-10-30', operationType: 'سداد قيمة عقد ايجار',
      description: 'إتعاب المكتب: 0532121094', category: 'housing', amount: 1500,
      senderName: 'احمد عبد الحفيظ الجهني', senderRelation: 'وكيل الولي',
      senderAccount: '5386080161 87461',
      recipientName: 'سلطان علي حسن واصلي', recipientAccount: '07701001000608 2516917',
      status: 'completed',
    },
    {
      date: '2026-02-02', operationType: 'سداد فاتورة كهرباء',
      description: 'سداد فاتورة', category: 'bills', amount: 266.60,
      senderName: 'عبد الله سمير الاحمدي', senderRelation: 'ولي القاصر',
      senderAccount: '1032534500 0103',
      recipientName: 'السعودية للطاقة', recipientAccount: '300967384 66',
      status: 'completed',
    },
    {
      date: '2024-01-08', operationType: 'سداد قيمة عقد ايجار',
      description: 'عقد إيجار مرفق', category: 'housing', amount: 24000,
      senderName: 'عبد الله سمير الاحمدي', senderRelation: 'ولي القاصر',
      senderAccount: '1032534500 0103',
      recipientName: 'تركي الاحمدي', recipientAccount: 'مطلوب حساب تركي',
      status: 'completed',
    },
    {
      date: '2026-01-03', operationType: 'سداد فاتورة كهرباء',
      description: 'سداد فاتورة', category: 'bills', amount: 298.82,
      senderName: 'عبد الله سمير الاحمدي', senderRelation: 'ولي القاصر',
      senderAccount: '1032534500 0103',
      recipientName: 'السعودية للطاقة', recipientAccount: '300967384 66',
      status: 'completed',
    },
    {
      date: '2026-04-04', operationType: 'سداد فاتورة كهرباء',
      description: 'سداد فاتورة', category: 'bills', amount: 313.01,
      senderName: 'عبد الله سمير الاحمدي', senderRelation: 'ولي القاصر',
      senderAccount: '1032534500 0103',
      recipientName: 'السعودية للطاقة', recipientAccount: '300967384 66',
      status: 'completed',
    },
    {
      date: '2026-03-07', operationType: 'سداد فاتورة كهرباء',
      description: 'سداد فاتورة', category: 'bills', amount: 319.32,
      senderName: 'عبد الله سمير الاحمدي', senderRelation: 'ولي القاصر',
      senderAccount: '1032534500 0103',
      recipientName: 'السعودية للطاقة', recipientAccount: '300967384 66',
      status: 'completed',
    },
  ];
  const seeded: GuardianshipPayment[] = base.map((b) => ({
    ...b,
    id: uid(),
    createdAt: new Date().toISOString(),
  }));
  savePayments(seeded);
  return seeded;
}
