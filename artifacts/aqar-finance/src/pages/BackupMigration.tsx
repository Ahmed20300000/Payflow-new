import { useEffect, useRef, useState } from 'react';
import {
  DatabaseBackup, Download, Upload, ShieldCheck, AlertTriangle,
  RefreshCw, CheckCircle2, FileJson, Undo2,
  ArrowLeftRight, Receipt, Landmark, TrendingUp, FileText, Users, Database,
} from 'lucide-react';
import {
  downloadBackup, getStats, readBackupFile,
  liveCategoryCounts, migrateFromBundle, rollbackTo,
  CATEGORY_LABELS_AR,
  type BackupBundle, type CategoryCounts, type MigrationReport, MigrationError,
} from '@/lib/dataBackup';

const FONT = "'Cairo',sans-serif";
const CATEGORY_ORDER: (keyof CategoryCounts)[] = [
  'transfers', 'receipts', 'bankStatements', 'revenues', 'documents', 'tenants',
];

// Pastel icon chip per category — mirrors the owner-approved KPI card look
// (مراكز التكلفة / الإيرادات): a colored 30×30 chip + bold number instead of
// flat outlined tiles.
const STAT_META: Record<keyof CategoryCounts, { icon: React.ReactNode; bg: string }> = {
  transfers:      { icon: <ArrowLeftRight size={15} color="#5b21b6" />, bg: '#ddd6fe' },
  receipts:       { icon: <Receipt size={15} color="#15803d" />,        bg: '#dcfce7' },
  bankStatements: { icon: <Landmark size={15} color="#0e7490" />,       bg: '#cffafe' },
  revenues:       { icon: <TrendingUp size={15} color="#a16207" />,     bg: '#fef3c7' },
  documents:      { icon: <FileText size={15} color="#be185d" />,       bg: '#fce7f3' },
  tenants:        { icon: <Users size={15} color="#c2410c" />,          bg: '#ffedd5' },
};

export default function BackupMigration() {
  const [cats, setCats] = useState<CategoryCounts | null>(null);
  const [rawKeys, setRawKeys] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState(false);

  const [bundle, setBundle] = useState<BackupBundle | null>(null);
  const [fileName, setFileName] = useState('');
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [restoring, setRestoring] = useState(false);
  const [report, setReport] = useState<MigrationReport | null>(null);
  const [rollbackPoint, setRollbackPoint] = useState<BackupBundle | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const [rolledBack, setRolledBack] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const loadCounts = () => {
    liveCategoryCounts().then(setCats).catch(() => {});
    getStats().then((s) => setRawKeys(s.localStorageKeys)).catch(() => {});
  };
  useEffect(loadCounts, []);

  const handleExport = async () => {
    setExporting(true); setExported(false);
    try { await downloadBackup(); setExported(true); }
    finally { setExporting(false); }
  };

  const handlePick = async (f: File | null) => {
    setError(null); setReport(null); setRollbackPoint(null); setRolledBack(false);
    setBundle(null); setFileName('');
    if (!f) return;
    setFileName(f.name);
    try { setBundle(await readBackupFile(f)); }
    catch (e) { setError(e instanceof Error ? e.message : 'تعذّر قراءة الملف.'); }
  };

  const handleRestore = async () => {
    if (!bundle) return;
    setRestoring(true); setError(null); setRolledBack(false);
    try {
      const { report: rep, rollbackPoint: rp } = await migrateFromBundle(bundle, mode);
      setReport(rep);
      setRollbackPoint(rp);
    } catch (e) {
      if (e instanceof MigrationError) {
        setError(e.message);
        setRolledBack(e.rolledBack);
      } else {
        setError(e instanceof Error ? e.message : 'فشلت الاستعادة.');
      }
    } finally {
      setRestoring(false);
    }
  };

  const handleRollback = async () => {
    if (!rollbackPoint) return;
    setRollingBack(true); setError(null);
    try {
      const res = await rollbackTo(rollbackPoint);
      setRolledBack(true);
      setReport(null);
      setRollbackPoint(null);
      loadCounts();
      // A rollback that couldn't rewrite every key is itself incomplete — surface
      // it instead of silently claiming the revert succeeded.
      if (res.lsFailed > 0) {
        setError(`تم التراجع لكن تعذّر استرجاع ${res.lsFailed} عنصرًا — قد تكون سعة التخزين ممتلئة.`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذّر التراجع.');
    } finally {
      setRollingBack(false);
    }
  };

  const card: React.CSSProperties = {
    background: '#ffffff', border: '0.5px solid #ececec', borderRadius: 16,
    padding: 24, marginBottom: 20,
  };
  const btnPrimary: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 22px',
    background: '#1f1f1f', color: '#ffffff', border: 'none', borderRadius: 12,
    fontFamily: FONT, fontWeight: 800, fontSize: 14, cursor: 'pointer',
  };
  const btnGhost: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 22px',
    background: '#f5f5f7', color: '#1f1f1f', border: '0.5px solid #ececec',
    borderRadius: 12, fontFamily: FONT, fontWeight: 800, fontSize: 14, cursor: 'pointer',
  };
  const statTile: React.CSSProperties = {
    background: '#fafafa', border: '0.5px solid #f0f0f0', borderRadius: 14,
    padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 8,
  };

  const statItems: Array<{ label: string; value: number | undefined; icon: React.ReactNode; bg: string }> = [
    ...CATEGORY_ORDER.map((k) => ({ label: CATEGORY_LABELS_AR[k], value: cats?.[k], icon: STAT_META[k].icon, bg: STAT_META[k].bg })),
    { label: 'إجمالي سجلات التخزين', value: rawKeys ?? undefined, icon: <Database size={15} color="#3f3f46" />, bg: '#e4e4e7' },
  ];

  return (
    <div dir="rtl" style={{ maxWidth: 880, margin: '0 auto', fontFamily: FONT }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 8 }}>
        <div style={{
          width: 46, height: 46, borderRadius: 12, background: '#1f1f1f',
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>
          <DatabaseBackup size={24} color="#ffffff" />
        </div>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: '#1f1f1f' }}>
            النسخ الاحتياطي والترحيل
          </h1>
          <p style={{ margin: '2px 0 0', fontSize: 13, color: '#6a6a6a' }}>
            احفظ جميع بياناتك وانقلها بأمان إلى النطاق الجديد دون أي فقدان
          </p>
        </div>
      </div>

      {/* Why card */}
      <div style={{
        background: '#fafafa', border: '0.5px solid #f0f0f0', borderRadius: 14,
        padding: '14px 18px', marginBottom: 20, display: 'flex', gap: 12,
      }}>
        <ShieldCheck size={20} color="#1f1f1f" style={{ flexShrink: 0, marginTop: 2 }} />
        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.7, color: '#444' }}>
          تُحفظ معظم بيانات PayFlow داخل متصفحك (وليس على الخادم)، وهي مرتبطة بعنوان الموقع الحالي.
          قبل الانتقال إلى <b>payflow.art</b>، نزّل نسخة احتياطية كاملة من هنا، ثم استوردها على النطاق
          الجديد لاستعادة كل شيء كما هو.
        </p>
      </div>

      {/* Export */}
      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <Download size={18} color="#1f1f1f" />
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#1f1f1f' }}>
            ١. تصدير نسخة احتياطية
          </h2>
        </div>
        <p style={{ margin: '0 0 16px', fontSize: 13, color: '#6a6a6a', lineHeight: 1.7 }}>
          ينشئ ملفًا واحدًا يحتوي على كل بياناتك: التحويلات، الإيصالات، كشوف الحسابات، النفقات،
          الإيرادات، المستندات، المستأجرين، والإعدادات.
        </p>

        <div style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))',
          gap: 10, marginBottom: 18,
        }}>
          {statItems.map((s) => (
            <div key={s.label} style={statTile}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 11.5, color: '#6a6a6a', fontWeight: 600 }}>{s.label}</span>
                <div style={{ width: 30, height: 30, borderRadius: 9, background: s.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{s.icon}</div>
              </div>
              <div style={{ fontSize: 22, fontWeight: 800, color: '#1f1f1f', textAlign: 'right' }}>
                {s.value ?? '…'}
              </div>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <button style={btnPrimary} onClick={handleExport} disabled={exporting}>
            {exporting
              ? <><RefreshCw size={16} className="spin" /> جارٍ التحضير…</>
              : <><Download size={16} /> تنزيل نسخة احتياطية كاملة</>}
          </button>
          {exported && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#16a34a', fontSize: 13, fontWeight: 700 }}>
              <CheckCircle2 size={16} /> تم تنزيل النسخة الاحتياطية
            </span>
          )}
        </div>
      </div>

      {/* Import */}
      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <Upload size={18} color="#1f1f1f" />
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#1f1f1f' }}>
            ٢. استيراد / استعادة
          </h2>
        </div>
        <p style={{ margin: '0 0 16px', fontSize: 13, color: '#6a6a6a', lineHeight: 1.7 }}>
          على النطاق الجديد، اختر ملف النسخة الاحتياطية لاستعادة بياناتك. سنتحقق من عدد السجلات بعد
          الاستيراد، ويمكنك التراجع إذا حدث أي خطأ.
        </p>

        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          style={{ display: 'none' }}
          onChange={(e) => handlePick(e.target.files?.[0] ?? null)}
        />
        <button style={btnGhost} onClick={() => fileRef.current?.click()}>
          <FileJson size={16} /> اختيار ملف النسخة الاحتياطية
        </button>

        {fileName && !error && (
          <div style={{ marginTop: 14, fontSize: 13, color: '#444' }}>
            الملف المحدد: <b>{fileName}</b>
          </div>
        )}

        {error && (
          <div style={{
            marginTop: 14, display: 'flex', gap: 10, alignItems: 'flex-start',
            background: '#fef2f2', border: '0.5px solid #fecaca', borderRadius: 10,
            padding: '12px 14px', color: '#b91c1c', fontSize: 13,
          }}>
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              {error}
              {rolledBack && <> تمت إعادة بياناتك إلى ما كانت عليه قبل الاستيراد.</>}
            </span>
          </div>
        )}

        {rolledBack && !error && (
          <div style={{
            marginTop: 14, display: 'flex', gap: 10, alignItems: 'center',
            background: '#f0fdf4', border: '0.5px solid #bbf7d0', borderRadius: 10,
            padding: '12px 14px', color: '#15803d', fontSize: 13, fontWeight: 700,
          }}>
            <Undo2 size={18} style={{ flexShrink: 0 }} />
            تم التراجع — أُعيدت البيانات إلى حالتها قبل الاستيراد.
          </div>
        )}

        {bundle && !error && !report && (
          <div style={{ marginTop: 18 }}>
            <div style={{
              background: '#fafafa', border: '0.5px solid #f0f0f0', borderRadius: 12,
              padding: '14px 16px', fontSize: 13, color: '#444', lineHeight: 1.9,
            }}>
              <div>تاريخ النسخة: <b>{new Date(bundle.exportedAt).toLocaleString('ar')}</b></div>
              <div>المصدر: <b dir="ltr">{bundle.origin}</b></div>
              <div>
                المحتوى: <b>{bundle.counts.localStorageKeys}</b> سجل تخزين،
                {' '}<b>{bundle.counts.files}</b> ملف مرفق،
                {' '}<b>{bundle.counts.meta}</b> مجموعة بيانات
              </div>
            </div>

            <div style={{ margin: '16px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#444', cursor: 'pointer' }}>
                <input type="radio" checked={mode === 'merge'} onChange={() => setMode('merge')} />
                <span><b>دمج</b> — يستعيد المفقود فقط دون حذف أي بيانات حالية (الموصى به)</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#444', cursor: 'pointer' }}>
                <input type="radio" checked={mode === 'replace'} onChange={() => setMode('replace')} />
                <span><b>استبدال</b> — يكتب فوق البيانات المتطابقة بمحتوى النسخة</span>
              </label>
            </div>

            <button style={btnPrimary} onClick={handleRestore} disabled={restoring}>
              {restoring
                ? <><RefreshCw size={16} className="spin" /> جارٍ الاستعادة والتحقق…</>
                : <><Upload size={16} /> استعادة البيانات الآن</>}
            </button>
          </div>
        )}

        {report && (
          <div style={{ marginTop: 18 }}>
            {/* Verification banner */}
            <div style={{
              background: report.ok ? '#f0fdf4' : '#fffbeb',
              border: `0.5px solid ${report.ok ? '#bbf7d0' : '#fde68a'}`,
              borderRadius: 12, padding: '14px 18px', marginBottom: 14,
            }}>
              <div style={{
                display: 'flex', alignItems: 'center', gap: 8,
                color: report.ok ? '#15803d' : '#b45309', fontWeight: 800, fontSize: 14,
              }}>
                {report.ok
                  ? <><CheckCircle2 size={18} /> تم التحقق: جميع السجلات مطابقة للنسخة الاحتياطية</>
                  : <><AlertTriangle size={18} /> اكتملت الاستعادة مع وجود فروقات — راجع الجدول أدناه</>}
              </div>
              {report.result.lsFailed > 0 && (
                <div style={{ marginTop: 8, color: '#b91c1c', fontSize: 13, fontWeight: 700 }}>
                  تعذّر حفظ {report.result.lsFailed} عنصرًا — قد تكون سعة التخزين ممتلئة. حرّر بعض
                  المساحة ثم أعد الاستيراد بوضع «دمج».
                </div>
              )}
              {report.rawDeficit && (
                <div style={{ marginTop: 8, color: '#b91c1c', fontSize: 13, fontWeight: 700 }}>
                  نقص في الإجمالي: وصل {report.rawActual.localStorageKeys}/{report.rawExpected.localStorageKeys} سجل تخزين،
                  {' '}{report.rawActual.files}/{report.rawExpected.files} ملف،
                  {' '}{report.rawActual.meta}/{report.rawExpected.meta} مجموعة بيانات.
                </div>
              )}
              {report.ok && !report.fullyVerified && (
                <div style={{ marginTop: 8, color: '#b45309', fontSize: 13, fontWeight: 600 }}>
                  وضع «الدمج» احتفظ بالقيم الموجودة مسبقًا، لذا قد لا تكون نسخة طبق الأصل من الملف.
                  استخدم «الاستبدال» على نطاق جديد لضمان مطابقة كاملة.
                </div>
              )}
            </div>

            {/* Per-category verification table */}
            <CategoryReport report={report} />

            {/* Authoritative store-level totals */}
            <div style={{
              marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8,
            }}>
              {([
                ['سجلات التخزين', report.rawActual.localStorageKeys, report.rawExpected.localStorageKeys],
                ['الملفات المرفقة', report.rawActual.files, report.rawExpected.files],
                ['مجموعات البيانات', report.rawActual.meta, report.rawExpected.meta],
              ] as Array<[string, number, number]>).map(([label, act, exp]) => {
                const lost = act < exp;
                return (
                  <div key={label} style={{
                    background: '#fafafa', border: `0.5px solid ${lost ? '#fecaca' : '#f0f0f0'}`,
                    borderRadius: 10, padding: '10px 12px', textAlign: 'center',
                  }}>
                    <div style={{ fontSize: 15, fontWeight: 800, color: lost ? '#b91c1c' : '#15803d' }}>
                      {act} / {exp}{lost ? ' ✗' : ' ✓'}
                    </div>
                    <div style={{ fontSize: 11, color: '#8a8a8a', marginTop: 2 }}>{label}</div>
                  </div>
                );
              })}
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 16 }}>
              <button style={btnPrimary} onClick={() => location.reload()}>
                <RefreshCw size={16} /> إعادة التحميل وعرض البيانات
              </button>
              {rollbackPoint && (
                <button
                  style={{
                    ...btnGhost,
                    ...(report.ok ? {} : { background: '#fef2f2', borderColor: '#fecaca', color: '#b91c1c' }),
                  }}
                  onClick={handleRollback}
                  disabled={rollingBack}
                >
                  {rollingBack
                    ? <><RefreshCw size={16} className="spin" /> جارٍ التراجع…</>
                    : <><Undo2 size={16} /> التراجع عن الاستيراد</>}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <style>{`.spin{animation:bm-spin 1s linear infinite}@keyframes bm-spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );
}

// ── Per-category before/after verification table ─────────────────────────────
function CategoryReport({ report }: { report: MigrationReport }) {
  const lost = new Set(report.mismatches.map((m) => m.key));
  const th: React.CSSProperties = {
    padding: '8px 12px', fontSize: 12, fontWeight: 800, color: '#6a6a6a', textAlign: 'center',
    borderBottom: '0.5px solid #ececec',
  };
  const td: React.CSSProperties = {
    padding: '10px 12px', fontSize: 13, color: '#1f1f1f', textAlign: 'center',
    borderBottom: '0.5px solid #f3f3f3',
  };
  return (
    <div style={{ border: '0.5px solid #ececec', borderRadius: 12, overflow: 'hidden' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ background: '#fafafa' }}>
            <th style={{ ...th, textAlign: 'right' }}>الفئة</th>
            <th style={th}>في النسخة</th>
            <th style={th}>بعد الاستيراد</th>
            <th style={th}>الحالة</th>
          </tr>
        </thead>
        <tbody>
          {CATEGORY_ORDER.map((k) => {
            const exp = report.expected[k];
            const act = report.actual[k];
            const isLost = lost.has(k);
            return (
              <tr key={k}>
                <td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{CATEGORY_LABELS_AR[k]}</td>
                <td style={td}>{exp}</td>
                <td style={{ ...td, fontWeight: 700, color: isLost ? '#b91c1c' : '#1f1f1f' }}>{act}</td>
                <td style={td}>
                  {isLost
                    ? <span style={{ color: '#b91c1c', fontWeight: 800 }}>✗ ناقص</span>
                    : <span style={{ color: '#15803d', fontWeight: 800 }}>✓</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
