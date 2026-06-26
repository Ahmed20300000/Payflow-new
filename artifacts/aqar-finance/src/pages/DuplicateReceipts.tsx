import { useState, useEffect, useMemo, useCallback } from 'react';
import { Copy, RotateCcw, Trash2, X, Loader2, ShieldAlert, Paperclip, FileText, Search } from 'lucide-react';
import {
  getDuplicateReceipts, restoreDuplicateAsValid, deleteDuplicateReceipt,
  DUPLICATES_CHANGED_EVENT, type DuplicateReceiptRow,
} from '@/lib/receiptsStore';
import { getFileData } from '@/lib/fileDb';
import { maskReference } from '@/lib/financialDisplay';
import { verifyAppPassword, isLockConfigured } from '@/lib/appLock';
import { toast } from 'sonner';

const fmt = (n: number) => (n || 0).toLocaleString('en', { minimumFractionDigits: 2 });

// Arabic label for each match tier (mirrors receiptDedup match types).
const MATCH_LABELS: Record<string, string> = {
  file: 'بصمة الملف',
  drive: 'ملف درايف',
  reference: 'رقم المرجع',
  account: 'الحسابات',
  party: 'أسماء الأطراف',
  review: 'مراجعة',
};

function fmtDate(iso?: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('ar-SA-u-nu-latn', { year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch { return iso.slice(0, 10); }
}

// ── Thumbnail ────────────────────────────────────────────────────────────────
// The duplicate's image blob stays in the files store under the SAME id, so the
// log can still render it. Lazy-fetches the dataURL on mount.
function DupThumb({ id, name, onOpen }: { id: string; name: string; onOpen: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const isPdf = /\.pdf$/i.test(name) || url?.startsWith('data:application/pdf');
  useEffect(() => {
    let cancelled = false;
    getFileData(id).then(d => {
      if (cancelled) return;
      if (d) setUrl(d); else setMissing(true);
    }).catch(() => { if (!cancelled) setMissing(true); });
    return () => { cancelled = true; };
  }, [id]);
  const box: React.CSSProperties = {
    width: 44, height: 44, borderRadius: 7, border: '1px solid #e0e0e0', background: '#fafafa',
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0, overflow: 'hidden',
  };
  if (missing) return <span style={{ ...box, cursor: 'default', color: '#ccc' }} title="لا توجد صورة"><Paperclip style={{ width: 14, height: 14 }} /></span>;
  if (!url) return <span style={{ ...box, cursor: 'default' }}><Loader2 style={{ width: 14, height: 14, color: '#bbb', animation: 'spin 1s linear infinite' }} /></span>;
  if (isPdf) return (
    <button onClick={onOpen} style={{ ...box, flexDirection: 'column', gap: 1 }} title="فتح PDF">
      <FileText style={{ width: 16, height: 16, color: '#b91c1c' }} />
      <span style={{ fontSize: 8, fontWeight: 800, color: '#b91c1c', fontFamily: "'Nunito',sans-serif" }}>PDF</span>
    </button>
  );
  return (
    <button onClick={onOpen} style={box} title="تكبير الصورة">
      <img src={url} alt="صورة الإيصال" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
    </button>
  );
}

export default function DuplicateReceipts() {
  const [rows, setRows] = useState<DuplicateReceiptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewName, setPreviewName] = useState('');
  // Admin override modal state for restoring a quarantined duplicate as valid.
  const [restoreTarget, setRestoreTarget] = useState<DuplicateReceiptRow | null>(null);
  const [pwd, setPwd] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setRows(await getDuplicateReceipts()); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    load();
    const onChanged = () => load();
    window.addEventListener(DUPLICATES_CHANGED_EVENT, onChanged);
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener(DUPLICATES_CHANGED_EVENT, onChanged);
      window.removeEventListener('focus', onFocus);
    };
  }, [load]);

  const filtered = useMemo(() => {
    if (!search.trim()) return rows;
    const q = search.toLowerCase();
    return rows.filter(r =>
      (r.senderName || '').toLowerCase().includes(q) ||
      (r.recipientName || '').toLowerCase().includes(q) ||
      (r.referenceNumber || '').toLowerCase().includes(q) ||
      (r.dedupReason || '').toLowerCase().includes(q) ||
      (r.uploadedBy || '').toLowerCase().includes(q),
    );
  }, [rows, search]);

  const totalAmount = useMemo(() => rows.reduce((s, r) => s + (r.amount || 0), 0), [rows]);

  const openPreview = async (r: DuplicateReceiptRow) => {
    try {
      const url = r.documentUrl || await getFileData(r.id);
      if (!url) { toast.info('لا توجد صورة محفوظة لهذا الإيصال'); return; }
      setPreviewUrl(url); setPreviewName(r.documentName || 'إيصال');
    } catch { toast.error('تعذّر فتح الصورة'); }
  };

  const askRestore = (r: DuplicateReceiptRow) => {
    setRestoreTarget(r); setPwd(''); setReason('');
  };

  const confirmRestore = async () => {
    if (!restoreTarget) return;
    if (!reason.trim()) { toast.error('يجب كتابة سبب الاسترجاع'); return; }
    // إجراء بصلاحية المالك: لا يُسمح بإضافة إيصال مكرر للإجماليات إلا بكلمة مرور
    // التطبيق. إن لم تكن مُعيَّنة بعد، نمنع الاسترجاع ونطلب تعيينها أولاً (لا يوجد
    // مصدر تحقق آخر في التطبيق أحادي المستخدم).
    if (!isLockConfigured()) {
      toast.error('يجب تعيين كلمة مرور التطبيق أولاً للسماح بهذا الإجراء (الإعدادات ← قفل التطبيق)');
      return;
    }
    setBusy(true);
    try {
      const ok = await verifyAppPassword(pwd);
      if (!ok) { toast.error('كلمة المرور غير صحيحة'); setBusy(false); return; }
      await restoreDuplicateAsValid(restoreTarget.id, reason.trim());
      toast.success('تم استرجاع الإيصال كصحيح وإضافته للإجمالي');
      setRestoreTarget(null);
    } catch {
      toast.error('تعذّر الاسترجاع');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (r: DuplicateReceiptRow) => {
    if (!window.confirm('حذف هذا الإيصال المكرر نهائيًا مع صورته؟ لا يمكن التراجع.')) return;
    try {
      await deleteDuplicateReceipt(r.id);
      toast.success('تم حذف الإيصال المكرر');
    } catch { toast.error('تعذّر الحذف'); }
  };

  const th: React.CSSProperties = { padding: '10px 12px', fontSize: 11, fontWeight: 700, color: '#6a6a6a', textAlign: 'right', whiteSpace: 'nowrap', borderBottom: '1px solid #ececec' };
  const td: React.CSSProperties = { padding: '10px 12px', fontSize: 12, color: '#1f1f1f', verticalAlign: 'middle', borderBottom: '1px solid #f0f0f0' };
  const actBtn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '6px 10px', borderRadius: 8, border: '1px solid #d8d8d8', background: '#fff', fontSize: 11, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" };

  return (
    <div dir="rtl" style={{ padding: '24px 20px', fontFamily: "'Cairo',sans-serif" }}>
      {/* Header */}
      <div style={{ marginBottom: 18, textAlign: 'right' }}>
        <h1 style={{ fontSize: 22, fontWeight: 800, color: '#000', margin: 0, display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'flex-start' }}>
          <Copy style={{ width: 20, height: 20, color: '#b45309' }} /> سجل الإيصالات المكررة
        </h1>
        <p style={{ fontSize: 12, color: '#6a6a6a', margin: '4px 0 0' }}>
          الإيصالات التي مُنعت من التكرار محفوظة هنا — لا تُحتسب في أي إجمالي مالي. يمكنك استرجاع إيصال كصحيح (بصلاحية المالك) أو حذفه نهائيًا.
        </p>
      </div>

      {/* KPI */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10, marginBottom: 20 }}>
        {[
          { label: 'عدد المكررات', value: String(rows.length), suffix: '' },
          { label: 'إجمالي المبالغ (غير محتسب)', value: fmt(totalAmount), suffix: 'ر.س' },
          { label: 'مستثناة من الإجماليات', value: 'نعم', suffix: '' },
        ].map((c, i) => (
          <div key={i} style={{ background: '#fafafa', border: '1px solid #e8e8e8', borderRadius: 12, padding: '14px 16px' }}>
            <span style={{ fontSize: 11, color: '#6a6a6a', display: 'block', marginBottom: 6 }}>{c.label}</span>
            <p style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#000', fontFamily: "'Nunito',sans-serif" }}>{c.value}</p>
            {c.suffix && <p style={{ margin: '2px 0 0', fontSize: 10, color: '#9a9a9a' }}>{c.suffix}</p>}
          </div>
        ))}
      </div>

      {/* Search */}
      <div style={{ position: 'relative', maxWidth: 320, marginBottom: 16 }}>
        <Search style={{ position: 'absolute', right: 9, top: '50%', transform: 'translateY(-50%)', width: 13, height: 13, color: '#9a9a9a' }} />
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث بالاسم أو المرجع أو السبب..."
          style={{ width: '100%', padding: '8px 30px 8px 11px', borderRadius: 8, border: '1px solid #d8d8d8', fontSize: 12, color: '#000', fontFamily: "'Cairo',sans-serif", outline: 'none', boxSizing: 'border-box', background: '#fff' }} />
      </div>

      {/* Table */}
      <div style={{ background: '#fff', border: '1px solid #ececec', borderRadius: 14, overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: 40, textAlign: 'center', color: '#9a9a9a', fontSize: 13 }}>
            <Loader2 style={{ width: 20, height: 20, animation: 'spin 1s linear infinite', display: 'inline-block' }} />
          </div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: 48, textAlign: 'center', color: '#9a9a9a', fontSize: 13 }}>
            <Copy style={{ width: 28, height: 28, color: '#d4d4d8', display: 'block', margin: '0 auto 10px' }} />
            لا توجد إيصالات مكررة — كل ما رُفع فريد.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', minWidth: 980, borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={th}>الصورة</th>
                  <th style={th}>سبب التكرار</th>
                  <th style={th}>الإيصال الأصلي المرتبط</th>
                  <th style={th}>المبلغ</th>
                  <th style={th}>رقم المرجع</th>
                  <th style={th}>مصدر الرفع</th>
                  <th style={th}>تاريخ الحجز</th>
                  <th style={th}>الإجراء</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(r => (
                  <tr key={r.id}>
                    <td style={td}><DupThumb id={r.id} name={r.documentName || ''} onOpen={() => openPreview(r)} /></td>
                    <td style={{ ...td, maxWidth: 280 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 700, color: '#92400e', background: '#fef3c7', borderRadius: 6, padding: '2px 7px' }}>
                          {MATCH_LABELS[r.dedupMatchType || ''] || 'تكرار'}
                        </span>
                      </div>
                      <p style={{ margin: '4px 0 0', fontSize: 11, color: '#6a6a6a', lineHeight: 1.5 }}>{r.dedupReason || '—'}</p>
                    </td>
                    <td style={{ ...td, maxWidth: 240 }}>
                      <p style={{ margin: 0, fontSize: 11.5, color: '#1f1f1f' }}>{r.matchedSummary || '—'}</p>
                      {r.matchedUploadedAt && (
                        <p style={{ margin: '3px 0 0', fontSize: 10, color: '#9a9a9a' }}>رُفع الأصل: {fmtDate(r.matchedUploadedAt)}</p>
                      )}
                    </td>
                    <td style={{ ...td, fontFamily: "'Nunito',sans-serif", fontWeight: 700, whiteSpace: 'nowrap' }}>{r.amount > 0 ? fmt(r.amount) : '—'}</td>
                    <td style={{ ...td, fontFamily: 'monospace', fontSize: 11, color: '#555', whiteSpace: 'nowrap' }}>{r.referenceNumber ? maskReference(r.referenceNumber) : '—'}</td>
                    <td style={{ ...td, fontSize: 11, color: '#6a6a6a', whiteSpace: 'nowrap' }}>{r.uploadedBy || '—'}</td>
                    <td style={{ ...td, fontSize: 11, color: '#6a6a6a', whiteSpace: 'nowrap' }}>{fmtDate(r.quarantinedAt)}</td>
                    <td style={td}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button onClick={() => askRestore(r)} style={{ ...actBtn, color: '#15803d', borderColor: '#bbf7d0' }} title="استرجاع كإيصال صحيح (يتطلب صلاحية المالك)">
                          <RotateCcw style={{ width: 12, height: 12 }} /> استرجاع
                        </button>
                        <button onClick={() => handleDelete(r)} style={{ ...actBtn, color: '#b91c1c', borderColor: '#fecaca' }} title="حذف نهائي">
                          <Trash2 style={{ width: 12, height: 12 }} /> حذف
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── Restore override modal ── */}
      {restoreTarget && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999, padding: 16 }}
          onClick={e => { if (e.target === e.currentTarget && !busy) setRestoreTarget(null); }}>
          <div dir="rtl" style={{ background: '#fff', borderRadius: 16, padding: 22, width: '100%', maxWidth: 440, boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <ShieldAlert style={{ width: 18, height: 18, color: '#b45309' }} />
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#000' }}>استرجاع إيصال مكرر كصحيح</h3>
            </div>
            <p style={{ margin: '0 0 14px', fontSize: 12, color: '#6a6a6a', lineHeight: 1.6 }}>
              سيُضاف هذا الإيصال إلى السجل الرئيسي ويُحتسب في الإجماليات المالية. هذا إجراء بصلاحية المالك — أكّد أنه تحويل حقيقي منفصل وليس نسخة مكررة.
            </p>
            <div style={{ background: '#fafafa', border: '1px solid #ececec', borderRadius: 10, padding: '10px 12px', marginBottom: 14, fontSize: 12, color: '#1f1f1f' }}>
              {restoreTarget.matchedSummary || restoreTarget.documentName || 'إيصال'}
              {restoreTarget.amount > 0 && <span style={{ fontFamily: "'Nunito',sans-serif", fontWeight: 700 }}> — {fmt(restoreTarget.amount)} ر.س</span>}
            </div>
            <label style={{ fontSize: 11, color: '#6a6a6a', display: 'block', marginBottom: 4 }}>سبب الاسترجاع (إلزامي)</label>
            <input value={reason} onChange={e => setReason(e.target.value)} placeholder="مثال: تحويل حقيقي منفصل بنفس المبلغ في نفس اليوم"
              style={{ width: '100%', padding: '9px 11px', borderRadius: 8, border: '1px solid #d8d8d8', fontSize: 12, color: '#000', fontFamily: "'Cairo',sans-serif", outline: 'none', boxSizing: 'border-box', marginBottom: 12, background: '#fff' }} />
            {isLockConfigured() ? (
              <>
                <label style={{ fontSize: 11, color: '#6a6a6a', display: 'block', marginBottom: 4 }}>كلمة مرور التطبيق</label>
                <input type="password" value={pwd} onChange={e => setPwd(e.target.value)} placeholder="كلمة المرور"
                  onKeyDown={e => { if (e.key === 'Enter') confirmRestore(); }}
                  style={{ width: '100%', padding: '9px 11px', borderRadius: 8, border: '1px solid #d8d8d8', fontSize: 12, color: '#000', fontFamily: "'Cairo',sans-serif", outline: 'none', boxSizing: 'border-box', marginBottom: 16, background: '#fff' }} />
              </>
            ) : (
              <div style={{ background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 10, padding: '10px 12px', marginBottom: 16, fontSize: 12, color: '#92400e', lineHeight: 1.6 }}>
                لا يمكن استرجاع إيصال مكرر إلا بكلمة مرور التطبيق. لم يتم تعيين كلمة مرور بعد — فعّل «قفل التطبيق» من الإعدادات أولاً ثم عُد لهذا الإجراء.
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-start' }}>
              <button onClick={confirmRestore} disabled={busy}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '9px 18px', borderRadius: 9, border: 'none', background: busy ? '#bdbdbd' : '#15803d', color: '#fff', fontSize: 12, fontWeight: 700, cursor: busy ? 'wait' : 'pointer', fontFamily: "'Cairo',sans-serif" }}>
                {busy ? <Loader2 style={{ width: 14, height: 14, animation: 'spin 1s linear infinite' }} /> : <RotateCcw style={{ width: 14, height: 14 }} />}
                تأكيد الاسترجاع
              </button>
              <button onClick={() => setRestoreTarget(null)} disabled={busy}
                style={{ padding: '9px 18px', borderRadius: 9, border: '1px solid #d8d8d8', background: '#fff', color: '#444', fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Image preview modal ── */}
      {previewUrl && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999, padding: 16 }}
          onClick={e => { if (e.target === e.currentTarget) setPreviewUrl(null); }}>
          <div dir="rtl" style={{ background: '#fff', borderRadius: 14, padding: 14, maxWidth: 700, width: '100%', maxHeight: '90vh', overflow: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <p style={{ margin: 0, fontSize: 12, color: '#888', fontFamily: "'Cairo',sans-serif" }}>{previewName}</p>
              <button onClick={() => setPreviewUrl(null)} style={{ border: 'none', background: 'none', cursor: 'pointer', display: 'flex', padding: 4 }}><X style={{ width: 18, height: 18, color: '#888' }} /></button>
            </div>
            {previewUrl.startsWith('data:image') || previewUrl.includes('image')
              ? <img src={previewUrl} alt="صورة الإيصال" style={{ maxWidth: '100%', borderRadius: 8 }} />
              : <iframe src={previewUrl} style={{ width: '100%', height: 500, border: 'none', borderRadius: 8 }} title="مستند الإيصال" />}
          </div>
        </div>
      )}
    </div>
  );
}
