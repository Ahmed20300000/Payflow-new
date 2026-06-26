import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  Eye, Download, Search, Wallet, Coins, ArrowDownToLine,
} from 'lucide-react';
import {
  getAllItemsAcrossFolders, type SmartDocWithFolder,
} from '@/lib/smartDocs';
import { getFileData } from '@/lib/fileDb';
import { formatMoney } from '@/lib/docExtract';

// Monochrome palette tokens (mirror SmartDocs.tsx for visual continuity).
const TC = '#2a2a2e';
const LC = '#8a8a8a';
const LN = '#e8e8ec';
const CARD: React.CSSProperties = {
  background: '#fff',
  border: `1px solid ${LN}`,
  borderRadius: 12,
};

// Heuristic: a "financial" SmartDoc is anything where the AI extracted an
// operationType OR a positive amount. This keeps the financials page in sync
// with whatever the extractor decides — no need to maintain a parallel list.
function isFinancial(d: SmartDocWithFolder): boolean {
  if (d.operationType && d.operationType.trim()) return true;
  if (typeof d.amount === 'number' && d.amount > 0) return true;
  return false;
}

// One party from a SmartDoc (sender/recipient or first agreement party) —
// rendered as a single line in the "الأطراف" column. We deduplicate so an
// agreement that lists the sender as a party doesn't render the same name
// twice.
function partyLines(d: SmartDocWithFolder): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (label: string, name?: string) => {
    const v = (name || '').trim();
    if (!v) return;
    const key = v.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(`${label}: ${v}`);
  };
  push('من', d.sender);
  push('إلى', d.recipient);
  for (const p of d.parties || []) {
    push(p.role || 'طرف', p.name);
  }
  return out;
}

export default function SmartDocsFinancials() {
  const [items, setItems] = useState<SmartDocWithFolder[]>([]);
  const [search, setSearch] = useState('');

  // Refresh from storage on mount + whenever the page regains focus, so
  // newly-uploaded financial docs from the SmartDocs page appear without a
  // hard reload.
  useEffect(() => {
    const load = () => setItems(getAllItemsAcrossFolders().filter(isFinancial));
    load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, []);

  // Sort newest-first by date (fall back to createdAt if date missing).
  const sorted = useMemo(() => {
    const cp = [...items];
    cp.sort((a, b) => {
      const da = a.date || a.createdAt || '';
      const db = b.date || b.createdAt || '';
      return db.localeCompare(da);
    });
    return cp;
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter((it) => {
      const hay = [
        it.title, it.entity, it.sender, it.recipient,
        it.operationType, it.summaryAr, it.summaryEn,
        it.companyName, it.folderName,
        ...(it.parties || []).map((p) => `${p.name} ${p.role}`),
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [sorted, search]);

  // KPI tiles — scoped to the *currently filtered* list so the user always
  // sees totals that match what's on screen. The transaction count covers
  // every visible row (an entry can be a financial doc with operationType
  // only, no amount), while currency totals are computed only from rows
  // that actually carry a positive amount.
  const stats = useMemo(() => {
    const count = filtered.length;
    const totals = new Map<string, number>(); // currency → sum
    for (const it of filtered) {
      if (typeof it.amount === 'number' && it.amount > 0) {
        const cur = (it.currency || 'SAR').toUpperCase();
        totals.set(cur, (totals.get(cur) || 0) + it.amount);
      }
    }
    return { count, totals };
  }, [filtered]);

  async function handleDownload(it: SmartDocWithFolder) {
    const data = await getFileData(it.id);
    if (!data) { toast.error('الملف غير موجود في المخزن المحلي'); return; }
    const a = document.createElement('a');
    a.href = data;
    a.download = it.smartName || it.originalName;
    a.click();
  }

  async function handlePreview(it: SmartDocWithFolder) {
    const data = await getFileData(it.id);
    if (!data) { toast.error('الملف غير موجود في المخزن المحلي'); return; }
    // Open in a fresh tab so we don't fight the SmartDocs preview modal.
    const w = window.open(data, '_blank', 'noopener');
    if (!w) toast.error('السماح بالنوافذ المنبثقة مطلوب للعرض');
  }

  return (
    <div style={{ padding: '20px 24px', fontFamily: "'Cairo','Plus Jakarta Sans',sans-serif" }} dir="rtl">
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 800, color: TC, margin: 0, letterSpacing: '-0.3px' }}>
            تفاصيل المعاملات المالية
          </h1>
          <p style={{ fontSize: 12, color: LC, margin: '4px 0 0' }}>
            كل المستندات التي تتضمن نوع عملية أو مبلغ — مسحوبة من جميع المجلدات.
          </p>
        </div>
        <div style={{ position: 'relative', minWidth: 240 }}>
          <Search style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', width: 14, height: 14, color: LC, pointerEvents: 'none' }} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث في المعاملات..."
            style={{ width: 280, padding: '8px 32px 8px 10px', borderRadius: 10, border: `1px solid ${LN}`, background: '#f4f4f5', fontSize: 12, color: TC, outline: 'none', fontFamily: 'inherit' }}
          />
        </div>
      </div>

      {/* KPI tiles */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 18 }}>
        <KpiTile
          icon={<Wallet style={{ width: 16, height: 16, color: '#9a9a9a' }} />}
          label="عدد المعاملات"
          value={String(stats.count)}
          tint="#ececec"
        />
        {Array.from(stats.totals.entries()).map(([cur, total]) => (
          <KpiTile
            key={cur}
            icon={<Coins style={{ width: 16, height: 16, color: '#9a9a9a' }} />}
            label={`الإجمالي (${cur})`}
            value={formatMoney(total, cur)}
            tint={cur === 'SAR' ? '#e2e4f5' : '#fde2e4'}
          />
        ))}
        {stats.count === 0 && (
          <KpiTile
            icon={<ArrowDownToLine style={{ width: 16, height: 16, color: '#9a9a9a' }} />}
            label="لا توجد معاملات"
            value="—"
            tint="#fde2cf"
          />
        )}
      </div>

      {/* Table */}
      <div style={{ ...CARD, overflow: 'hidden' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ background: '#f9fafb', textAlign: 'right' }}>
                <Th style={{ width: 110 }}>التاريخ</Th>
                <Th>عنوان المستند</Th>
                <Th style={{ width: 140 }}>نوع العملية</Th>
                <Th style={{ width: 140, textAlign: 'left' }}>المبلغ</Th>
                <Th>الأطراف</Th>
                <Th>المجلد</Th>
                <Th style={{ textAlign: 'center', width: 100 }}>الإجراء</Th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((it) => (
                <tr key={it.id} style={{ borderTop: `1px solid ${LN}` }}>
                  <Td style={{ whiteSpace: 'nowrap', color: LC }}>{it.date || '—'}</Td>
                  <Td>
                    <div style={{ fontWeight: 600, color: TC }}>{it.title || it.originalName}</div>
                    {it.entity && (
                      <div style={{ fontSize: 10, color: LC, marginTop: 2 }}>{it.entity}</div>
                    )}
                  </Td>
                  <Td>
                    {it.operationType ? (
                      <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 12, background: '#ecfdf5', color: '#15803d', fontSize: 10, fontWeight: 700, whiteSpace: 'nowrap' }}>
                        {it.operationType}
                      </span>
                    ) : <span style={{ color: LC }}>—</span>}
                  </Td>
                  <Td style={{ textAlign: 'left', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: TC }}>
                    {typeof it.amount === 'number' && it.amount > 0
                      ? formatMoney(it.amount, it.currency)
                      : <span style={{ color: LC, fontWeight: 400 }}>—</span>}
                  </Td>
                  <Td>
                    {(() => {
                      const lines = partyLines(it);
                      if (lines.length === 0) return <span style={{ color: LC }}>—</span>;
                      return (
                        <div style={{ fontSize: 11, color: TC, lineHeight: 1.6 }}>
                          {lines.slice(0, 3).map((l, i) => (<div key={i}>{l}</div>))}
                          {lines.length > 3 && (
                            <div style={{ color: LC, fontSize: 10 }}>+ {lines.length - 3} طرف آخر</div>
                          )}
                        </div>
                      );
                    })()}
                  </Td>
                  <Td style={{ color: LC, fontSize: 11 }}>{it.folderName}</Td>
                  <Td style={{ textAlign: 'center' }}>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      <button onClick={() => handlePreview(it)} title="عرض"
                        style={{ padding: 5, borderRadius: 6, border: `1px solid ${LN}`, background: '#fff', cursor: 'pointer', display: 'flex' }}>
                        <Eye style={{ width: 12, height: 12, color: TC }} />
                      </button>
                      <button onClick={() => handleDownload(it)} title="تحميل"
                        style={{ padding: 5, borderRadius: 6, border: `1px solid ${LN}`, background: '#fff', cursor: 'pointer', display: 'flex' }}>
                        <Download style={{ width: 12, height: 12, color: TC }} />
                      </button>
                    </div>
                  </Td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={7} style={{ padding: 40, textAlign: 'center', color: LC }}>
                  {items.length === 0
                    ? 'لا توجد معاملات مالية بعد. ارفع مستنداتك المالية من صفحة "المستندات الشاملة" وستظهر هنا تلقائياً.'
                    : 'لا توجد نتائج للبحث'}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Th({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <th style={{ padding: '11px 12px', fontSize: 11, fontWeight: 700, color: LC, textAlign: 'right', ...style }}>
      {children}
    </th>
  );
}
function Td({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <td style={{ padding: '10px 12px', verticalAlign: 'middle', ...style }}>
      {children}
    </td>
  );
}
function KpiTile({ icon, label, value, tint }: { icon: React.ReactNode; label: string; value: string; tint: string }) {
  return (
    <div style={{ ...CARD, padding: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
      <div>
        <div style={{ fontSize: 11, color: LC, marginBottom: 4 }}>{label}</div>
        <div style={{ fontSize: 18, fontWeight: 800, color: TC, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
      </div>
      <div style={{ background: tint, padding: 9, borderRadius: 11, display: 'flex', flexShrink: 0 }}>
        {icon}
      </div>
    </div>
  );
}
