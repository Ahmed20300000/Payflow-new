import { useState, useEffect } from 'react';
import {
  getCostCenters, getCostEntries, saveCostEntry, deleteCostEntry, saveCostCenter,
  type CostCenter, type CostEntry,
} from '@/lib/storage';
import { formatSAR, formatDate } from '@/lib/utils';
import {
  loadSnapshot, syncFromDrive, filesForCC, fileUrl, DriveError,
  type DriveSnapshot, type DriveFile,
} from '@/lib/drive';
import {
  Folder, FolderOpen, Plus, Trash2, X, ChevronRight, ArrowRight, Search,
  RefreshCw, FileText, ExternalLink, Loader2, Receipt, Camera,
} from 'lucide-react';
import { toast } from 'sonner';

const TC = '#000';
const LC = '#6a6a6a';
const LN = '#d8d8d8';

// Soft pastel palette — same family as VAT report cards.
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

const CARD: React.CSSProperties = {
  background: '#fff',
  border: `1px solid ${LN}`,
  borderRadius: 14,
};

const INP: React.CSSProperties = {
  width: '100%',
  padding: '9px 12px',
  borderRadius: 10,
  border: `1.5px solid ${LN}`,
  fontSize: 14,
  color: TC,
  outline: 'none',
  background: '#fff',
  boxSizing: 'border-box',
};

const ENTRY_EMPTY: Omit<CostEntry, 'id' | 'createdAt'> = {
  costCenterId: '', description: '', amount: 0,
  entryDate: new Date().toISOString().slice(0, 10),
  payee: '', method: 'transfer', notes: '',
};

export default function CostCenters() {
  const [centers, setCenters] = useState<CostCenter[]>([]);
  const [allEntries, setAllEntries] = useState<CostEntry[]>([]);
  const [selected, setSelected] = useState<CostCenter | null>(null);
  const [entries, setEntries] = useState<CostEntry[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<Omit<CostEntry, 'id' | 'createdAt'>>(ENTRY_EMPTY);
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState('الكل');
  const [showAddCenter, setShowAddCenter] = useState(false);
  const [newCenter, setNewCenter] = useState({ code: '', name: '', category: 'صيانة' });

  // ── Google Drive state ──────────────────────────────────────────────────
  const [drive, setDrive] = useState<DriveSnapshot | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveModal, setDriveModal] = useState<null | { kind: 'receipts' | 'photos'; files: DriveFile[]; title: string }>(null);
  // Drive folders are read-only — this toggle just hides duplicate names+sizes in the modal.
  const [hideModalDupes, setHideModalDupes] = useState(false);

  useEffect(() => { refresh(); setDrive(loadSnapshot()); }, []);

  async function handleDriveRefresh() {
    if (driveBusy) return;
    setDriveBusy(true);
    try {
      // Full walk (no category) covers the large receipts+photos trees, so it can
      // legitimately run longer than the per-category default — allow 90s here.
      const snap = await syncFromDrive(undefined, 90_000);
      setDrive(snap);
      toast.success(`تم التحديث — ${snap.files.length} ملف من Google Drive`);
    } catch (e: unknown) {
      const code = e instanceof DriveError ? e.code : 'UNKNOWN';
      const message = e instanceof Error ? e.message : 'حاول مرة أخرى';
      toast.error(
        code === 'DRIVE_NOT_CONNECTED'
          ? 'يجب ربط حساب Google Drive أولاً'
          : `فشل التحديث: ${message}`
      );
    } finally {
      setDriveBusy(false);
    }
  }

  function refresh() {
    const c = getCostCenters();
    const e = getCostEntries();
    setCenters(c);
    setAllEntries(e);
  }

  function openCenter(cc: CostCenter) {
    setSelected(cc);
    setEntries(getCostEntries(cc.id).sort((a, b) => b.entryDate.localeCompare(a.entryDate)));
  }

  function handleAddEntry(e: React.FormEvent) {
    e.preventDefault();
    if (!form.amount || !form.entryDate) { toast.error('أدخل المبلغ والتاريخ'); return; }
    saveCostEntry({ ...form, costCenterId: selected!.id });
    toast.success('تم تسجيل الصرفية');
    setShowForm(false);
    setEntries(getCostEntries(selected!.id).sort((a, b) => b.entryDate.localeCompare(a.entryDate)));
    setAllEntries(getCostEntries());
  }

  function handleDeleteEntry(id: string) {
    if (!confirm('حذف هذه الصرفية؟')) return;
    deleteCostEntry(id);
    setEntries(getCostEntries(selected!.id).sort((a, b) => b.entryDate.localeCompare(a.entryDate)));
    setAllEntries(getCostEntries());
    toast.success('تم الحذف');
  }

  function handleAddCenter(e: React.FormEvent) {
    e.preventDefault();
    if (!newCenter.name) { toast.error('أدخل اسم المركز'); return; }
    saveCostCenter(newCenter);
    refresh();
    setShowAddCenter(false);
    setNewCenter({ code: '', name: '', category: 'صيانة' });
    toast.success('تم إضافة مركز التكلفة');
  }

  const totalForCenter = (id: string) => allEntries.filter(e => e.costCenterId === id).reduce((s, e) => s + e.amount, 0);
  const grandTotal = allEntries.reduce((s, e) => s + e.amount, 0);

  const allCats = Array.from(new Set(centers.map(c => c.category)));
  const cats = ['الكل', ...allCats];
  const filtered = centers.filter(c =>
    (filterCat === 'الكل' || c.category === filterCat) &&
    (!search || c.name.includes(search) || c.code.includes(search))
  );

  const groups = allCats.map(cat => ({
    cat,
    items: filtered.filter(c => c.category === cat),
  })).filter(g => g.items.length > 0);

  const entriesTotal = entries.reduce((s, e) => s + e.amount, 0);

  const methodLabel: Record<string, string> = {
    transfer: 'تحويل',
    cash: 'نقد',
    check: 'شيك',
  };

  return (
    <div dir="rtl" style={{ color: TC }}>

      {/* ── Detail view ── */}
      {selected ? (
        <div>
          <button onClick={() => setSelected(null)}
            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 14px', borderRadius: 10, border: `1px solid ${LN}`, background: '#fff', cursor: 'pointer', fontSize: 13, color: LC, marginBottom: 20 }}>
            <ArrowRight style={{ width: 14, height: 14 }} /> العودة لمراكز التكلفة
          </button>

          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 20, flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              {(() => { const t = tintFor(selected.code); return (
                <div style={{ width: 48, height: 48, borderRadius: 12, background: t.bg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <FolderOpen style={{ width: 22, height: 22, color: t.fg }} />
                </div>
              ); })()}
              <div>
                <p style={{ fontSize: 11, color: LC, fontWeight: 600, margin: 0 }}>مركز التكلفة #{selected.code}</p>
                <h1 style={{ fontSize: 19, fontWeight: 800, color: TC, margin: '2px 0' }}>{selected.name}</h1>
                <span style={{ padding: '2px 10px', borderRadius: 20, fontSize: 11, fontWeight: 600, color: LC, background: '#f0f0f0', border: `1px solid ${LN}` }}>
                  {selected.category}
                </span>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                onClick={handleDriveRefresh}
                disabled={driveBusy}
                title="تحديث من Google Drive"
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  padding: '9px 14px', borderRadius: 10, background: '#fff',
                  border: `1px solid ${LN}`, color: TC, fontSize: 12.5, fontWeight: 600,
                  cursor: driveBusy ? 'wait' : 'pointer', opacity: driveBusy ? 0.7 : 1,
                }}>
                {driveBusy
                  ? <Loader2 style={{ width: 14, height: 14, animation: 'spin 1s linear infinite' }} />
                  : <RefreshCw style={{ width: 14, height: 14 }} />}
                {driveBusy ? 'جاري التحديث…' : 'تحديث'}
              </button>
              <button onClick={() => { setForm({ ...ENTRY_EMPTY, costCenterId: selected.id }); setShowForm(true); }}
                className="aq-pri" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '9px 18px', borderRadius: 10, background: '#ececec', color: '#1f1f1f', fontSize: 13, fontWeight: 600, border: 'none', cursor: 'pointer' }}>
                <Plus style={{ width: 14, height: 14 }} /> إضافة صرفية
              </button>
            </div>
          </div>

          {/* ── Drive folders (transfer receipts & work photos) ── */}
          {(() => {
            const allCCs = centers.map((c) => ({ code: c.code, name: c.name }));
            const cc = drive ? filesForCC(drive, { code: selected.code, name: selected.name }, allCCs) : null;
            const receipts = cc?.receipts ?? [];
            const photos = cc?.photos ?? [];
            const lastSync = drive?.lastSync
              ? new Date(drive.lastSync).toLocaleString('ar-SA-u-nu-latn-ca-gregory', {
                  dateStyle: 'short', timeStyle: 'short',
                })
              : null;
            const folderCard = (
              opts: { title: string; count: number; tint: { bg: string; fg: string }; icon: any; onClick: () => void; disabled: boolean }
            ) => (
              <button
                onClick={opts.onClick}
                disabled={opts.disabled}
                style={{
                  ...CARD, padding: '16px 18px', display: 'flex', alignItems: 'center', gap: 14,
                  cursor: opts.disabled ? 'not-allowed' : 'pointer', textAlign: 'right',
                  border: `1px solid ${LN}`, transition: 'all 0.15s', opacity: opts.disabled ? 0.6 : 1,
                }}
                onMouseEnter={e => { if (!opts.disabled) { (e.currentTarget as HTMLButtonElement).style.borderColor = TC; (e.currentTarget as HTMLButtonElement).style.boxShadow = '0 2px 8px rgba(0,0,0,0.07)'; } }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = LN; (e.currentTarget as HTMLButtonElement).style.boxShadow = 'none'; }}>
                <div style={{ width: 48, height: 48, borderRadius: 12, background: opts.tint.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <opts.icon style={{ width: 22, height: 22, color: opts.tint.fg }} />
                </div>
                <div style={{ flex: 1 }}>
                  <p style={{ fontSize: 14, fontWeight: 700, color: TC, margin: 0 }}>{opts.title}</p>
                  <p style={{ fontSize: 12, color: LC, margin: '3px 0 0' }}>
                    {drive ? `${opts.count} ملف` : 'اضغط "تحديث" لجلب الملفات'}
                  </p>
                </div>
                <ChevronRight style={{ width: 16, height: 16, color: LN, flexShrink: 0, transform: 'rotate(180deg)' }} />
              </button>
            );
            return (
              <div style={{ marginBottom: 22 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <p style={{ fontSize: 12, color: LC, fontWeight: 600, margin: 0 }}>المرفقات (Google Drive)</p>
                  {lastSync && <p style={{ fontSize: 11, color: LC, margin: 0 }}>آخر تحديث: {lastSync}</p>}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
                  {folderCard({
                    title: 'ايصالات التحويل', count: receipts.length,
                    tint: { bg: '#cffafe', fg: '#0e7490' }, icon: Receipt,
                    disabled: !drive,
                    onClick: () => setDriveModal({ kind: 'receipts', files: receipts, title: `ايصالات التحويل — ${selected.name}` }),
                  })}
                  {folderCard({
                    title: 'صور الاعمال', count: photos.length,
                    tint: { bg: '#fce7f3', fg: '#be185d' }, icon: Camera,
                    disabled: !drive,
                    onClick: () => setDriveModal({ kind: 'photos', files: photos, title: `صور الاعمال — ${selected.name}` }),
                  })}
                </div>
              </div>
            );
          })()}

          {/* Stats */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 22 }}>
            {[
              { label: 'إجمالي الصرف', value: formatSAR(entriesTotal) },
              { label: 'عدد الصرفيات', value: `${entries.length}` },
              { label: 'آخر صرفية', value: entries[0] ? formatDate(entries[0].entryDate) : '—' },
            ].map(s => (
              <div key={s.label} style={{ ...CARD, padding: '16px 18px' }}>
                <p style={{ fontSize: 11, color: LC, fontWeight: 600, margin: '0 0 5px' }}>{s.label}</p>
                <p style={{ fontSize: 20, fontWeight: 800, color: TC, margin: 0 }}>{s.value}</p>
              </div>
            ))}
          </div>

          {/* Entries */}
          <div style={{ ...CARD, overflow: 'hidden' }}>
            {entries.length === 0 ? (
              <div style={{ padding: 40, textAlign: 'center' }}>
                <Folder style={{ width: 40, height: 40, color: LN, margin: '0 auto 10px' }} />
                <p style={{ color: LC, margin: 0 }}>لا توجد صرفيات — أضف أول صرفية</p>
              </div>
            ) : entries.map((en, idx) => (
              <div key={en.id} style={{
                padding: '14px 18px',
                display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                borderBottom: idx < entries.length - 1 ? `1px solid #f0f0f0` : 'none',
                background: idx % 2 === 0 ? '#fff' : '#fafafa',
              }}>
                <div style={{ flex: 1, minWidth: 160 }}>
                  <p style={{ fontSize: 14, fontWeight: 700, color: TC, margin: '0 0 3px' }}>{en.description || '—'}</p>
                  <div style={{ fontSize: 12, color: LC, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    {en.payee && <span>المستفيد: {en.payee}</span>}
                    <span>{formatDate(en.entryDate)}</span>
                    {en.notes && <span>• {en.notes}</span>}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ padding: '3px 10px', borderRadius: 20, fontSize: 11, fontWeight: 600, color: LC, background: '#f0f0f0', border: `1px solid ${LN}` }}>
                    {methodLabel[en.method] || en.method}
                  </span>
                  <span style={{ fontSize: 17, fontWeight: 800, color: TC }}>{formatSAR(en.amount)}</span>
                  <button onClick={() => handleDeleteEntry(en.id)}
                    style={{ padding: 8, borderRadius: 8, background: '#fff', border: `1px solid ${LN}`, cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
                    <Trash2 style={{ width: 13, height: 13, color: TC }} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

      ) : (
      /* ── List view ── */
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20, flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h1 style={{ fontSize: 22, fontWeight: 800, color: TC, margin: 0 }}>مراكز التكلفة</h1>
            <p style={{ fontSize: 12, color: LC, margin: '4px 0 0' }}>
              إجمالي الصرف: <strong style={{ color: TC }}>{formatSAR(grandTotal)}</strong>
              <span style={{ marginRight: 10 }}>• {centers.length} مركز</span>
            </p>
          </div>
          <button onClick={() => setShowAddCenter(true)}
            className="aq-pri" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 10, background: '#ececec', color: '#1f1f1f', fontSize: 13, fontWeight: 600, border: 'none', cursor: 'pointer' }}>
            <Plus style={{ width: 14, height: 14 }} /> مركز جديد
          </button>
        </div>

        {/* Search + filter */}
        <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 200, position: 'relative' }}>
            <Search style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', width: 14, height: 14, color: LC, pointerEvents: 'none' }} />
            <input value={search} onChange={e => setSearch(e.target.value)}
              placeholder="بحث في مراكز التكلفة..."
              style={{ width: '100%', padding: '9px 36px 9px 12px', borderRadius: 10, border: `1.5px solid ${LN}`, fontSize: 13, color: TC, outline: 'none', background: '#fff', boxSizing: 'border-box' }} />
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {cats.map(c => (
              <button key={c} onClick={() => setFilterCat(c)}
                style={{ padding: '6px 14px', borderRadius: 20, fontSize: 12, fontWeight: 600, border: `1px solid ${filterCat === c ? '#bdbdbd' : LN}`, background: filterCat === c ? '#ececec' : '#fff', color: filterCat === c ? '#1f1f1f' : LC, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                {c}
              </button>
            ))}
          </div>
        </div>

        {/* Grouped grid */}
        {groups.map(({ cat, items }) => {
          const catTotal = items.reduce((s, cc) => s + totalForCenter(cc.id), 0);
          return (
            <div key={cat} style={{ marginBottom: 24 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <span style={{ padding: '4px 12px', borderRadius: 20, fontSize: 12, fontWeight: 700, color: LC, background: '#f0f0f0', border: `1px solid ${LN}` }}>{cat}</span>
                <span style={{ fontSize: 12, color: LC }}>({items.length} مراكز)</span>
                {catTotal > 0 && (
                  <span style={{ fontSize: 12, fontWeight: 700, color: TC, marginRight: 'auto' }}>{formatSAR(catTotal)}</span>
                )}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}>
                {items.map(cc => {
                  const total = totalForCenter(cc.id);
                  const count = allEntries.filter(e => e.costCenterId === cc.id).length;
                  const t = tintFor(cc.code);
                  return (
                    <div key={cc.id} onClick={() => openCenter(cc)}
                      style={{ ...CARD, padding: '16px 18px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12, transition: 'all 0.15s' }}
                      onMouseEnter={e => { const el = e.currentTarget as HTMLDivElement; el.style.borderColor = TC; el.style.boxShadow = '0 2px 8px rgba(0,0,0,0.07)'; }}
                      onMouseLeave={e => { const el = e.currentTarget as HTMLDivElement; el.style.borderColor = LN; el.style.boxShadow = 'none'; }}>
                      <div style={{ width: 44, height: 44, borderRadius: 10, background: t.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        <Folder style={{ width: 20, height: 20, color: t.fg }} />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                          <span style={{ fontSize: 10, fontWeight: 700, color: LC }}>#{cc.code}</span>
                          <span style={{ fontSize: 13, fontWeight: 700, color: TC, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cc.name}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontSize: 11, color: LC }}>{count} صرفية</span>
                          <span style={{ fontSize: 14, fontWeight: 800, color: TC }}>{total > 0 ? formatSAR(total) : '—'}</span>
                        </div>
                      </div>
                      <ChevronRight style={{ width: 14, height: 14, color: LN, flexShrink: 0, transform: 'rotate(180deg)' }} />
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      )}

      {/* ── Add Entry Modal ── */}
      {showForm && selected && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 20, padding: 28, width: '100%', maxWidth: 480 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
              <div>
                <h2 style={{ fontSize: 17, fontWeight: 700, color: TC, margin: 0 }}>إضافة صرفية</h2>
                <p style={{ fontSize: 12, color: LC, margin: '3px 0 0' }}>{selected.name}</p>
              </div>
              <button onClick={() => setShowForm(false)} style={{ padding: 6, borderRadius: 8, border: 'none', background: '#f0f0f0', cursor: 'pointer' }}>
                <X style={{ width: 16, height: 16 }} />
              </button>
            </div>
            <form onSubmit={handleAddEntry} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {[
                { label: 'الوصف / البيان', key: 'description', type: 'text' },
                { label: 'المبلغ (ريال) *', key: 'amount', type: 'number' },
                { label: 'التاريخ *', key: 'entryDate', type: 'date' },
                { label: 'المستفيد / الجهة', key: 'payee', type: 'text' },
                { label: 'ملاحظات', key: 'notes', type: 'text' },
              ].map(f => (
                <div key={f.key}>
                  <label style={{ fontSize: 12, color: LC, fontWeight: 600, display: 'block', marginBottom: 4 }}>{f.label}</label>
                  <input type={f.type} value={(form as any)[f.key] || ''} min={f.type === 'number' ? 0 : undefined}
                    onChange={e => setForm(v => ({ ...v, [f.key]: f.type === 'number' ? +e.target.value : e.target.value }))}
                    style={INP} />
                </div>
              ))}
              <div>
                <label style={{ fontSize: 12, color: LC, fontWeight: 600, display: 'block', marginBottom: 4 }}>طريقة الدفع</label>
                <select value={form.method} onChange={e => setForm(v => ({ ...v, method: e.target.value as any }))} style={INP}>
                  <option value="transfer">تحويل بنكي</option>
                  <option value="cash">نقداً</option>
                  <option value="check">شيك</option>
                </select>
              </div>
              <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
                <button type="submit" className="aq-pri" style={{ flex: 1, padding: '12px', borderRadius: 12, background: '#ececec', color: '#1f1f1f', fontSize: 14, fontWeight: 700, border: 'none', cursor: 'pointer' }}>
                  تسجيل الصرفية
                </button>
                <button type="button" onClick={() => setShowForm(false)}
                  style={{ flex: 1, padding: '12px', borderRadius: 12, background: '#f0f0f0', color: TC, fontSize: 14, fontWeight: 600, border: `1px solid ${LN}`, cursor: 'pointer' }}>
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Add Cost Center Modal ── */}
      {showAddCenter && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 20, padding: 28, width: '100%', maxWidth: 420 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
              <h2 style={{ fontSize: 17, fontWeight: 700, color: TC, margin: 0 }}>إضافة مركز تكلفة</h2>
              <button onClick={() => setShowAddCenter(false)} style={{ padding: 6, borderRadius: 8, border: 'none', background: '#f0f0f0', cursor: 'pointer' }}>
                <X style={{ width: 16, height: 16 }} />
              </button>
            </div>
            <form onSubmit={handleAddCenter} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label style={{ fontSize: 12, color: LC, fontWeight: 600, display: 'block', marginBottom: 4 }}>الرقم (مثل: 25)</label>
                <input type="text" value={newCenter.code} onChange={e => setNewCenter(v => ({ ...v, code: e.target.value }))} style={INP} />
              </div>
              <div>
                <label style={{ fontSize: 12, color: LC, fontWeight: 600, display: 'block', marginBottom: 4 }}>اسم مركز التكلفة *</label>
                <input type="text" value={newCenter.name} onChange={e => setNewCenter(v => ({ ...v, name: e.target.value }))} style={INP} />
              </div>
              <div>
                <label style={{ fontSize: 12, color: LC, fontWeight: 600, display: 'block', marginBottom: 4 }}>التصنيف</label>
                <select value={newCenter.category} onChange={e => setNewCenter(v => ({ ...v, category: e.target.value }))} style={INP}>
                  {['إدارة','صيانة','رواتب','مشاريع','حكومي','خدمات','تشغيل','تسويق'].map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
                <button type="submit" className="aq-pri" style={{ flex: 1, padding: '12px', borderRadius: 12, background: '#ececec', color: '#1f1f1f', fontSize: 14, fontWeight: 700, border: 'none', cursor: 'pointer' }}>
                  إضافة
                </button>
                <button type="button" onClick={() => setShowAddCenter(false)}
                  style={{ flex: 1, padding: '12px', borderRadius: 12, background: '#f0f0f0', color: TC, fontSize: 14, fontWeight: 600, border: `1px solid ${LN}`, cursor: 'pointer' }}>
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Drive file modal (receipts/photos viewer) ── */}
      {driveModal && (() => {
        // Compute the (possibly de-duplicated) file list. Duplicates are
        // detected by lowercased name + size, keeping the first occurrence.
        const allFiles = driveModal.files;
        const seen = new Set<string>();
        const deduped: DriveFile[] = [];
        let dupCount = 0;
        for (const f of allFiles) {
          const key = `${(f.name || '').toLowerCase()}|${f.size ?? ''}`;
          if (seen.has(key)) { dupCount++; continue; }
          seen.add(key);
          deduped.push(f);
        }
        const filteredFiles = hideModalDupes ? deduped : allFiles;
        return (
        <div onClick={() => setDriveModal(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200, padding: 16 }}>
          <div onClick={e => e.stopPropagation()}
            style={{ background: '#fff', borderRadius: 16, padding: 22, width: '100%', maxWidth: 920, maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 12px 48px rgba(0,0,0,0.18)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16, gap: 12 }}>
              <div>
                <h3 style={{ fontSize: 17, fontWeight: 800, margin: 0, color: TC }}>{driveModal.title}</h3>
                <p style={{ fontSize: 12, color: LC, margin: '4px 0 0' }}>
                  {filteredFiles.length} ملف{hideModalDupes && dupCount > 0 ? ` (تم إخفاء ${dupCount} مكرر)` : ''}
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {dupCount > 0 && (
                  <button onClick={() => setHideModalDupes(v => !v)}
                    title="مجلدات Google Drive للقراءة فقط — هذا الزر يخفي المكرر فقط من هذه النافذة"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '7px 12px', borderRadius: 8, border: `1px solid ${hideModalDupes ? '#000' : '#d8d8d8'}`, background: hideModalDupes ? '#f0f0f0' : '#fff', color: '#444', fontSize: 11, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
                    <Trash2 style={{ width: 12, height: 12 }} />
                    {hideModalDupes ? `إظهار الكل (${dupCount} مكرر)` : `إخفاء المكرر (${dupCount})`}
                  </button>
                )}
                <button onClick={() => setDriveModal(null)}
                  style={{ padding: 6, borderRadius: 8, border: 'none', background: '#f0f0f0', cursor: 'pointer', display: 'flex' }}>
                  <X style={{ width: 16, height: 16, color: TC }} />
                </button>
              </div>
            </div>
            {filteredFiles.length === 0 ? (
              <div style={{ padding: 50, textAlign: 'center', color: LC }}>
                <Folder style={{ width: 44, height: 44, color: LN, margin: '0 auto 10px' }} />
                <p style={{ margin: 0, fontSize: 13 }}>لا توجد ملفات في هذا المجلد على Google Drive</p>
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: driveModal.kind === 'photos' ? 'repeat(auto-fill, minmax(160px, 1fr))' : 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
                {filteredFiles.map(f => {
                  const isImage = f.mimeType.startsWith('image/');
                  return (
                    <a key={f.id} href={f.webViewLink || fileUrl(f.id)} target="_blank" rel="noopener noreferrer"
                      style={{ ...CARD, padding: 0, overflow: 'hidden', textDecoration: 'none', color: TC, display: 'flex', flexDirection: 'column' }}>
                      <div style={{ height: driveModal.kind === 'photos' ? 130 : 90, background: '#f5f5f7', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                        {isImage ? (
                          <img src={fileUrl(f.id)} alt={f.name} loading="lazy"
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : f.mimeType === 'application/pdf' ? (
                          <FileText style={{ width: 32, height: 32, color: '#be185d' }} />
                        ) : (
                          <FileText style={{ width: 32, height: 32, color: LC }} />
                        )}
                      </div>
                      <div style={{ padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <p style={{ flex: 1, fontSize: 12, fontWeight: 600, color: TC, margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={f.name}>{f.name}</p>
                        <ExternalLink style={{ width: 12, height: 12, color: LC, flexShrink: 0 }} />
                      </div>
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        );
      })()}
    </div>
  );
}
