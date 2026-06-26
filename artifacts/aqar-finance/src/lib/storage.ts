// ── LocalStorage-backed data store for Aqar Finance ─────────────────────────

export interface Property {
  id: string;
  name: string;
  address: string;
  type: 'residential' | 'commercial';
  totalUnits: number;
  createdAt: string;
}

export interface Tenant {
  id: string;
  propertyId: string;
  name: string;
  phone: string;
  nationalId: string;
  nationality?: string;
  unitNumber: string;
  floorNumber: string;
  contractType?: string;
  contractNumber?: string;
  monthlyRent: number;
  contractStart: string;
  contractEnd: string;
  paymentSystem?: string;
  paymentDates?: string;
  electricityMeter?: string;
  documentationStatus?: string;
  status: 'active' | 'expired' | 'terminated';
  notes: string;
  createdAt: string;
}

export interface Payment {
  id: string;
  tenantId: string;
  propertyId: string;
  amount: number;
  paidAt: string;
  month: string;
  method: 'transfer' | 'cash' | 'check';
  notes: string;
  createdAt: string;
}

function uid() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function load<T>(key: string, def: T[]): T[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : def;
  } catch { return def; }
}

function save<T>(key: string, data: T[]) {
  localStorage.setItem(key, JSON.stringify(data));
}

// ── Default seed data ────────────────────────────────────────────────────────
const PROPERTY_SEED_VERSION = 'v2-samer-2025';

const DEFAULT_PROPERTY: Property = {
  id: 'prop-1',
  name: 'عمارة السامر',
  address: 'حي السامر، جدة',
  type: 'residential',
  totalUnits: 6,
  createdAt: '2024-01-01T00:00:00Z',
};

const TENANTS_SEED_VERSION = 'v10-ticker-update-2026';

const DEFAULT_TENANTS: Tenant[] = [
  {
    id: 'ten-1', propertyId: 'prop-1', name: 'جواهر الجهني', phone: '0557066820',
    nationalId: '1028946174', unitNumber: '101', floorNumber: 'الأرضي',
    monthlyRent: 35000, contractStart: '2025-10-30', contractEnd: '2026-10-30',
    paymentSystem: 'نصف سنوي', paymentDates: '10-04',
    status: 'active', notes: 'دورة سداد: نصف سنوي | دفعتين × 17,500', createdAt: '2025-10-18T00:00:00Z',
  },
  {
    id: 'ten-2', propertyId: 'prop-1', name: 'علي العبدلي', phone: '0506516601',
    nationalId: '1053021448', unitNumber: '201', floorNumber: 'الأرضي',
    monthlyRent: 40000, contractStart: '2025-10-01', contractEnd: '2026-09-30',
    paymentSystem: 'ربع سنوي', paymentDates: '10 و 01 و 04',
    status: 'active', notes: 'دورة سداد: ربع سنوي | 4 دفعات × 10,000', createdAt: '2025-10-01T00:00:00Z',
  },
  {
    id: 'ten-3', propertyId: 'prop-1', name: 'فهد العمري', phone: '0544484683',
    nationalId: '1031280157', unitNumber: '301', floorNumber: 'الثاني',
    monthlyRent: 48000, contractStart: '2025-11-06', contractEnd: '2026-11-05',
    paymentSystem: 'شهري', paymentDates: '12 دفعة شهرية',
    status: 'active', notes: 'دورة سداد: شهري | 12 دفعة × 4,000', createdAt: '2025-11-06T00:00:00Z',
  },
  {
    id: 'ten-4', propertyId: 'prop-1', name: 'معتز الجبل', phone: '0544824451',
    nationalId: '1070607690', unitNumber: '401', floorNumber: 'الأول',
    monthlyRent: 35000, contractStart: '2026-02-12', contractEnd: '2027-02-11',
    paymentSystem: 'ربع سنوي', paymentDates: '02-05-08-11',
    status: 'active', notes: 'دورة سداد: ربع سنوي | 4 دفعات × 8,750', createdAt: '2026-02-12T00:00:00Z',
  },
  // ── Tenant with multiple contracts (renewal history) ─────────────────────
  // رائد الشهري renewed his lease three times. The first two contracts ran
  // their full term and were paid in full; the third is currently active.
  // The Revenues table groups these by name so the user sees them stacked.
  {
    id: 'ten-5a', propertyId: 'prop-1', name: 'رائد الشهري', phone: '0566696027',
    nationalId: '1013863467', unitNumber: '501', floorNumber: 'الثاني',
    contractType: 'سكني', contractNumber: 'C-2024-501',
    monthlyRent: 30000, contractStart: '2024-01-27', contractEnd: '2025-01-26',
    paymentSystem: 'سنوي', paymentDates: 'دفعة واحدة 27/1',
    status: 'expired', notes: 'تم السداد بالكامل — دفعة سنوية واحدة 30,000', createdAt: '2024-01-27T00:00:00Z',
  },
  {
    id: 'ten-5b', propertyId: 'prop-1', name: 'رائد الشهري', phone: '0566696027',
    nationalId: '1013863467', unitNumber: '501', floorNumber: 'الثاني',
    contractType: 'سكني', contractNumber: 'C-2025-501',
    monthlyRent: 32000, contractStart: '2025-01-27', contractEnd: '2026-01-26',
    paymentSystem: 'نصف سنوي', paymentDates: '27/1 و 27/7',
    status: 'expired', notes: 'تم السداد بالكامل — دفعتين × 16,000', createdAt: '2025-01-27T00:00:00Z',
  },
  {
    id: 'ten-5', propertyId: 'prop-1', name: 'رائد الشهري', phone: '0566696027',
    nationalId: '1013863467', unitNumber: '501', floorNumber: 'الثاني',
    contractType: 'سكني', contractNumber: 'C-2026-501',
    monthlyRent: 34000, contractStart: '2026-01-27', contractEnd: '2027-01-26',
    paymentSystem: 'نصف سنوي', paymentDates: '01-07',
    status: 'active', notes: 'دورة سداد: نصف سنوي | دفعتين × 17,000', createdAt: '2026-01-27T00:00:00Z',
  },
  {
    id: 'ten-6', propertyId: 'prop-1', name: 'أمل العمري', phone: '',
    nationalId: '', unitNumber: '601', floorNumber: 'الثالث',
    contractType: 'سكني', contractNumber: 'C-2026-601',
    monthlyRent: 40000, contractStart: '2026-05-16', contractEnd: '2027-05-16',
    paymentSystem: 'شهري', paymentDates: '12 دفعة شهرية',
    status: 'active', notes: 'دورة سداد: شهري | 12 دفعة × 3,333', createdAt: '2026-01-01T00:00:00Z',
  },
];

const DEFAULT_PAYMENTS: Payment[] = [
  { id: 'pay-1', tenantId: 'ten-1', propertyId: 'prop-1', amount: 2500, paidAt: '2025-01-05', month: '2025-01', method: 'transfer', notes: '', createdAt: '2025-01-05T00:00:00Z' },
  { id: 'pay-2', tenantId: 'ten-1', propertyId: 'prop-1', amount: 2500, paidAt: '2025-02-03', month: '2025-02', method: 'transfer', notes: '', createdAt: '2025-02-03T00:00:00Z' },
  { id: 'pay-3', tenantId: 'ten-2', propertyId: 'prop-1', amount: 2800, paidAt: '2025-01-10', month: '2025-01', method: 'cash', notes: '', createdAt: '2025-01-10T00:00:00Z' },
  { id: 'pay-4', tenantId: 'ten-2', propertyId: 'prop-1', amount: 2800, paidAt: '2025-02-08', month: '2025-02', method: 'transfer', notes: '', createdAt: '2025-02-08T00:00:00Z' },
];

// ── Properties ───────────────────────────────────────────────────────────────
export function getProperties(): Property[] {
  const storedVersion = localStorage.getItem('aqar_property_version');
  if (storedVersion !== PROPERTY_SEED_VERSION) {
    save('aqar_properties', [DEFAULT_PROPERTY]);
    localStorage.setItem('aqar_property_version', PROPERTY_SEED_VERSION);
    return [DEFAULT_PROPERTY];
  }
  const data = load<Property>('aqar_properties', []);
  if (data.length === 0) { save('aqar_properties', [DEFAULT_PROPERTY]); return [DEFAULT_PROPERTY]; }
  return data;
}
export function saveProperty(p: Omit<Property, 'id' | 'createdAt'>): Property {
  const props = getProperties();
  const newP: Property = { ...p, id: uid(), createdAt: new Date().toISOString() };
  save('aqar_properties', [...props, newP]);
  return newP;
}
export function updateProperty(id: string, p: Partial<Property>) {
  const props = getProperties().map(x => x.id === id ? { ...x, ...p } : x);
  save('aqar_properties', props);
}
export function deleteProperty(id: string) {
  save('aqar_properties', getProperties().filter(x => x.id !== id));
}

// ── Tenants ──────────────────────────────────────────────────────────────────
// ترقية الـ seed بطريقة آمنة: لا نمسح المستأجرين الذين أدخلهم المستخدم.
// عند تغيّر الإصدار، ندمج DEFAULT_TENANTS مع الموجود فعليًا — أي إدخال
// افتراضي بنفس الـ id يُحدَّث (مثل ten-6 → أمل العمري)، والباقي يبقى كما هو،
// والإدخالات الجديدة التي أضافها المستخدم لا تُمَس.
export function getTenants(propertyId?: string): Tenant[] {
  const storedVersion = localStorage.getItem('aqar_tenants_version');
  if (storedVersion !== TENANTS_SEED_VERSION) {
    const existing = load<Tenant>('aqar_tenants', []);
    if (existing.length === 0) {
      save('aqar_tenants', DEFAULT_TENANTS);
    } else {
      const defaultIds = new Set(DEFAULT_TENANTS.map(d => d.id));
      const userOnly   = existing.filter(t => !defaultIds.has(t.id));
      const merged     = [...DEFAULT_TENANTS, ...userOnly];
      save('aqar_tenants', merged);
    }
    localStorage.setItem('aqar_tenants_version', TENANTS_SEED_VERSION);
  }
  const data = load<Tenant>('aqar_tenants', []);
  if (data.length === 0) { save('aqar_tenants', DEFAULT_TENANTS); return propertyId ? DEFAULT_TENANTS.filter(t => t.propertyId === propertyId) : DEFAULT_TENANTS; }
  return propertyId ? data.filter(t => t.propertyId === propertyId) : data;
}
export function saveTenant(t: Omit<Tenant, 'id' | 'createdAt'>): Tenant {
  const tenants = getTenants();
  const newT: Tenant = { ...t, id: uid(), createdAt: new Date().toISOString() };
  save('aqar_tenants', [...tenants, newT]);
  return newT;
}
export function updateTenant(id: string, t: Partial<Tenant>) {
  save('aqar_tenants', getTenants().map(x => x.id === id ? { ...x, ...t } : x));
}
export function deleteTenant(id: string) {
  save('aqar_tenants', getTenants().filter(x => x.id !== id));
}

// ── Payments ─────────────────────────────────────────────────────────────────
export function getPayments(propertyId?: string): Payment[] {
  const data = load<Payment>('aqar_payments', []);
  if (data.length === 0) { save('aqar_payments', DEFAULT_PAYMENTS); return propertyId ? DEFAULT_PAYMENTS.filter(p => p.propertyId === propertyId) : DEFAULT_PAYMENTS; }
  return propertyId ? data.filter(p => p.propertyId === propertyId) : data;
}
export function savePayment(p: Omit<Payment, 'id' | 'createdAt'>): Payment {
  const payments = getPayments();
  const newP: Payment = { ...p, id: uid(), createdAt: new Date().toISOString() };
  save('aqar_payments', [...payments, newP]);
  return newP;
}
export function updatePayment(id: string, p: Partial<Payment>) {
  save('aqar_payments', getPayments().map(x => x.id === id ? { ...x, ...p } : x));
}
export function deletePayment(id: string) {
  save('aqar_payments', getPayments().filter(x => x.id !== id));
}

// ── Cost Centers ──────────────────────────────────────────────────────────────
export interface CostCenter {
  id: string;
  code: string;
  name: string;
  category: string;
  createdAt: string;
}

export interface CostEntry {
  id: string;
  costCenterId: string;
  description: string;
  amount: number;
  entryDate: string;
  payee: string;
  method: 'transfer' | 'cash' | 'check';
  notes: string;
  createdAt: string;
}

const DEFAULT_COST_CENTERS: CostCenter[] = [
  { id: 'cc-01', code: '01', name: 'أتعاب الشركة', category: 'إدارة', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-02', code: '02', name: 'أعمال الأبواب', category: 'صيانة', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-03', code: '03', name: 'أعمال السباكة', category: 'صيانة', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-04', code: '04', name: 'أعمال الكهرباء', category: 'صيانة', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-05', code: '05', name: 'أعمال الكهرباء (رواتب)', category: 'رواتب', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-06', code: '06', name: 'رواتب الحراسات والنظافة', category: 'رواتب', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-07', code: '07', name: 'أعمال السباكة (توريد وتنفيذ)', category: 'مشاريع', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-08', code: '08', name: 'الأعمال الكهربائية (توريد وتنفيذ)', category: 'مشاريع', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-09', code: '09', name: 'أنظمة الهوم سمارت (توريد وتركيب)', category: 'مشاريع', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-10', code: '10', name: 'تأثيث الشقق (توريد وتركيب)', category: 'مشاريع', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-11', code: '11', name: 'التراخيص والمخالفات (مصاريف حكومية)', category: 'حكومي', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-12', code: '12', name: 'واجهة المبنى (ترميم وتركيب حجر)', category: 'مشاريع', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-13', code: '13', name: 'تطوير وتحديث العقار (عام)', category: 'مشاريع', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-14', code: '14', name: 'خدمات التعقيم ونظافة الخزانات', category: 'خدمات', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-15', code: '15', name: 'خدمات المياه وسحب الصرف الصحي', category: 'خدمات', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-16', code: '16', name: 'حدائق المبنى (تنسيق ولاندسكيب)', category: 'خدمات', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-17', code: '17', name: 'أعمال الدهانات (شقق ومبنى)', category: 'صيانة', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-18', code: '18', name: 'شبابيك الاستركشر (ألمنيوم وزجاج)', category: 'مشاريع', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-19', code: '19', name: 'صيانة المصعد (عقود وقطع غيار)', category: 'صيانة', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-20', code: '20', name: 'العروض والتخفيضات (تسويق)', category: 'تسويق', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-21', code: '21', name: 'الفواتير التشغيلية (كهرباء، مياه، إنترنت)', category: 'تشغيل', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-22', code: '22', name: 'أنظمة التكييف (توريد وتنفيذ)', category: 'مشاريع', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-23', code: '23', name: 'حوالات لمشرف الموقع', category: 'رواتب', createdAt: '2024-01-01T00:00:00Z' },
  { id: 'cc-24', code: '24', name: 'دعم إضافي (جاري المالك - أحمد)', category: 'إدارة', createdAt: '2024-01-01T00:00:00Z' },
];

export function getCostCenters(): CostCenter[] {
  const data = load<CostCenter>('aqar_cost_centers', []);
  if (data.length === 0) { save('aqar_cost_centers', DEFAULT_COST_CENTERS); return DEFAULT_COST_CENTERS; }
  return data;
}
export function saveCostCenter(c: Omit<CostCenter, 'id' | 'createdAt'>): CostCenter {
  const all = getCostCenters();
  const newC: CostCenter = { ...c, id: uid(), createdAt: new Date().toISOString() };
  save('aqar_cost_centers', [...all, newC]);
  return newC;
}
export function updateCostCenter(id: string, c: Partial<CostCenter>) {
  save('aqar_cost_centers', getCostCenters().map(x => x.id === id ? { ...x, ...c } : x));
}
export function deleteCostCenter(id: string) {
  save('aqar_cost_centers', getCostCenters().filter(x => x.id !== id));
}

export function getCostEntries(costCenterId?: string): CostEntry[] {
  const data = load<CostEntry>('aqar_cost_entries', []);
  return costCenterId ? data.filter(e => e.costCenterId === costCenterId) : data;
}
export function saveCostEntry(e: Omit<CostEntry, 'id' | 'createdAt'>): CostEntry {
  const all = getCostEntries();
  const newE: CostEntry = { ...e, id: uid(), createdAt: new Date().toISOString() };
  save('aqar_cost_entries', [...all, newE]);
  return newE;
}
export function deleteCostEntry(id: string) {
  save('aqar_cost_entries', getCostEntries().filter(x => x.id !== id));
}

// ── Messages ─────────────────────────────────────────────────────────────────
export interface Message {
  id: string;
  conversationId: string;
  sender: 'me' | 'them';
  text: string;
  sentAt: string;
}

export interface Conversation {
  id: string;
  tenantId: string;
  propertyId: string;
  lastMessage: string;
  lastAt: string;
  unread: number;
  createdAt: string;
}

export function getConversations(): Conversation[] {
  return load<Conversation>('aqar_conversations', []);
}

export function getOrCreateConversation(tenantId: string, propertyId: string): Conversation {
  const all = getConversations();
  const existing = all.find(c => c.tenantId === tenantId);
  if (existing) return existing;
  const conv: Conversation = { id: uid(), tenantId, propertyId, lastMessage: '', lastAt: new Date().toISOString(), unread: 0, createdAt: new Date().toISOString() };
  save('aqar_conversations', [...all, conv]);
  return conv;
}

export function updateConversationMeta(convId: string, lastMessage: string) {
  const all = getConversations().map(c => c.id === convId ? { ...c, lastMessage, lastAt: new Date().toISOString() } : c);
  save('aqar_conversations', all);
}

export function markConversationRead(convId: string) {
  save('aqar_conversations', getConversations().map(c => c.id === convId ? { ...c, unread: 0 } : c));
}

export function getMessages(convId: string): Message[] {
  return load<Message>('aqar_messages_' + convId, []);
}

export function sendMessage(convId: string, text: string, sender: 'me' | 'them'): Message {
  const msgs = getMessages(convId);
  const msg: Message = { id: uid(), conversationId: convId, sender, text, sentAt: new Date().toISOString() };
  save('aqar_messages_' + convId, [...msgs, msg]);
  updateConversationMeta(convId, text);
  return msg;
}

export function deleteConversation(convId: string) {
  save('aqar_conversations', getConversations().filter(c => c.id !== convId));
  localStorage.removeItem('aqar_messages_' + convId);
}

// ── Summary helpers ──────────────────────────────────────────────────────────
export function getSummary(propertyId: string) {
  const tenants = getTenants(propertyId);
  const payments = getPayments(propertyId);
  const activeTenants = tenants.filter(t => t.status === 'active');
  // Distinct units that currently have an active contract. Counting active
  // *rows* would double-count multi-contract tenants (e.g. a renewal history
  // with several rows on the same unit), inflating occupancy above the unit
  // count. We dedupe by unitNumber so occupancy never exceeds totalUnits.
  const occupiedUnits = new Set(activeTenants.map(t => t.unitNumber).filter(Boolean)).size;
  // NOTE: `monthlyRent` is a historical misnomer — it stores the ANNUAL rent
  // across the whole app (see Payments.tsx / Documents.tsx). So this is the
  // expected ANNUAL rent roll, not a monthly figure.
  const totalRent = activeTenants.reduce((s, t) => s + t.monthlyRent, 0);
  const totalCollected = payments.reduce((s, p) => s + p.amount, 0);
  // Expense tracking was removed; net profit reflects collected revenue only.
  const totalExpenses = 0;
  const netProfit = totalCollected;

  // Contracts expiring within 60 days
  const now = new Date();
  const expiringSoon = tenants.filter(t => {
    if (t.status !== 'active') return false;
    const end = new Date(t.contractEnd);
    const diffDays = (end.getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
    return diffDays >= 0 && diffDays <= 60;
  });

  return { activeTenants: activeTenants.length, totalTenants: tenants.length, occupiedUnits, totalRent, totalCollected, totalExpenses, netProfit, expiringSoon };
}
