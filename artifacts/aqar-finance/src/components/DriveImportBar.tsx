// ── Google Drive import bar ───────────────────────────────────────────────────
// A self-contained RTL bar shown on the TransferReceipts, BankStatements and
// PropertyDevelopment pages. On mount it auto-syncs Drive and counts how many NEW images are waiting
// (it does NOT auto-import — that could be hundreds of AI calls). The user then
// taps "استيراد الآن" to pull them in, with live progress. A manual "مزامنة"
// button forces a fresh Drive sync.

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useLocation } from 'wouter';
import { CloudDownload, Loader2, RefreshCw, CheckCircle2, CloudOff, Link2, Lock } from 'lucide-react';
import { toast } from 'sonner';
import {
  getSnapshot, countNew, importReceiptsFromDrive, importBuildingPhotosFromDrive,
  importBankStatementsFromDrive, importDocumentsFromDrive,
  type DriveCategory, type ImportProgress,
} from '@/lib/driveImport';
import { DriveError, connectDriveUrl, loadSnapshot, type DriveSnapshot } from '@/lib/drive';

const FONT = "'Cairo', sans-serif";

const UNIT: Record<DriveCategory, { one: string; many: string; short: string }> = {
  receipts: { one: 'إيصال جديد', many: 'إيصال جديد', short: 'إيصال' },
  statements: { one: 'كشف جديد', many: 'كشف جديد', short: 'كشف' },
  photos: { one: 'صورة جديدة', many: 'صورة جديدة', short: 'صورة' },
  documents: { one: 'مستند جديد', many: 'مستند جديد', short: 'مستند' },
};

// Documents need a target SmartDocs folder, so they're handled separately in
// runImport. The map covers the folder-less importers only.
const IMPORTERS: Record<Exclude<DriveCategory, 'documents'>, typeof importReceiptsFromDrive> = {
  receipts: importReceiptsFromDrive,
  statements: importBankStatementsFromDrive,
  photos: importBuildingPhotosFromDrive,
};

export function DriveImportBar({
  category,
  onDone,
  accent = '#1f1f1f',
  targetFolderId,
}: {
  category: DriveCategory;
  onDone?: () => void;
  accent?: string;
  // Required when category === 'documents': the SmartDocs folder to import into.
  targetFolderId?: string;
}) {
  const [available, setAvailable] = useState(0);
  const [skipped, setSkipped] = useState(0);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [notConnected, setNotConnected] = useState(false);
  const [needsAuth, setNeedsAuth] = useState(false);
  const checkedRef = useRef(false);
  const [, navigate] = useLocation();

  // عند عزل مكررات أثناء الاستيراد من درايف، نُظهر إشعاراً منفصلاً مع زر يفتح
  // «سجل الإيصالات المكررة» — حتى لا يمر هذا السطح دون رسالة «تم رفعه من قبل».
  const notifyDuplicates = (n?: number) => {
    if (!n || n <= 0) return;
    toast.warning(`تم عزل ${n} إيصال مكرر — لم تُحتسب في الإجماليات`, {
      action: { label: 'سجل المكررات', onClick: () => navigate('/duplicate-receipts') },
    });
  };

  const refreshCount = async (forceFresh: boolean) => {
    const snap = await getSnapshot(category, forceFresh);
    const c = countNew(snap);
    setAvailable(c[category]);
    setSkipped(c.skipped);
    setNotConnected(false);
    setNeedsAuth(false);
    return snap;
  };

  // The owner-auth gate returns these codes when the user isn't logged in.
  const isAuthErr = (e: unknown) =>
    e instanceof DriveError && (e.code === 'ADMIN_AUTH_REQUIRED' || e.code === 'ADMIN_NOT_CONFIGURED');

  // A connectivity failure — the device is offline, or the server is unreachable
  // / waking from sleep (a temporary preview link returns 5xx). This is NOT a
  // real Drive/account problem, so we tell the owner to check the connection and
  // retry instead of implying their Drive is broken.
  const isConnErr = (e: unknown) => !(e instanceof DriveError) || e.code.startsWith('HTTP_');
  const CONN_MSG = 'تعذّر الاتصال بالخادم — تأكد من اتصال الإنترنت وأعد المحاولة';

  const goLogin = () => {
    window.location.href = `${import.meta.env.BASE_URL}drive-settings`;
  };

  // Auto-sync + count on mount. Never imports automatically.
  useEffect(() => {
    if (checkedRef.current) return;
    checkedRef.current = true;
    // Instant warm from the last persisted snapshot — so the bar shows a count
    // and the "سحب من درايف" button is usable IMMEDIATELY, even while the fresh
    // sync runs (or if it is slow / times out). Without this, a hung sync left
    // the button disabled behind an endless "جارٍ التحقق…" spinner.
    const cached = loadSnapshot(category);
    if (cached) {
      const c = countNew(cached);
      setAvailable(c[category]);
      setSkipped(c.skipped);
      setChecking(false);
    }
    (async () => {
      try {
        await refreshCount(false);
      } catch (e) {
        if (e instanceof DriveError && e.code === 'DRIVE_NOT_CONNECTED') setNotConnected(true);
        else if (isAuthErr(e)) setNeedsAuth(true);
        // other errors stay silent on mount; the manual button surfaces them
      } finally {
        setChecking(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category]);

  const runImport = async () => {
    if (category === 'documents' && !targetFolderId) {
      toast.error('لم يتم تحديد المجلد للاستيراد');
      return;
    }
    setBusy(true);
    setProgress({ done: 0, total: 0, errors: 0 });
    try {
      // Refresh the file list, but don't let a slow/timed-out fresh sync block
      // the import — fall back to the last persisted snapshot so the owner can
      // still pull the already-known files instead of getting a connection error.
      let snap: DriveSnapshot;
      try {
        snap = await getSnapshot(category, true);
      } catch (e) {
        const cached = loadSnapshot(category);
        if (cached && isConnErr(e)) {
          snap = cached;
          toast.info('تعذّر تحديث القائمة من درايف — سيتم سحب الملفات المعروفة مسبقاً');
        } else {
          throw e;
        }
      }
      const res = category === 'documents'
        ? await importDocumentsFromDrive(snap, targetFolderId!, { onProgress: setProgress })
        : await IMPORTERS[category](snap, { onProgress: setProgress });
      // Best-effort post-import refresh — the files are already imported and
      // marked, so a slow/timed-out re-sync here must NOT turn a successful pull
      // into an error. On failure, recompute the count from the snapshot we just
      // imported with so the bar still updates.
      try {
        await refreshCount(false);
      } catch {
        const c = countNew(snap);
        setAvailable(c[category]);
        setSkipped(c.skipped);
      }
      if (res.total === 0) {
        toast.info('لا توجد ملفات جديدة في درايف');
      } else if (category === 'receipts' && (res.photosRouted ?? 0) > 0) {
        // Mixed folder: real transfers stayed here, work photos went to
        // Property Development. Tell the user where each part landed.
        toast.success(
          `تم استيراد ${res.receiptsImported ?? 0} حوالة، ونقل ${res.photosRouted} صورة أعمال إلى تطوير العقار${res.errors ? ` — تعذّر ${res.errors}` : ''}`,
        );
        notifyDuplicates(res.duplicatesQuarantined);
      } else {
        toast.success(
          `تم استيراد ${res.imported} ${UNIT[category].short} من درايف${res.errors ? ` — تعذّر ${res.errors}` : ''}`,
        );
        if (category === 'receipts') notifyDuplicates(res.duplicatesQuarantined);
      }
      onDone?.();
    } catch (e) {
      if (e instanceof DriveError && e.code === 'DRIVE_NOT_CONNECTED') {
        setNotConnected(true);
        toast.error('حساب Google Drive غير متصل');
      } else if (isAuthErr(e)) {
        setNeedsAuth(true);
        toast.error('يجب تسجيل الدخول لإدارة درايف');
      } else if (isConnErr(e)) {
        toast.error(CONN_MSG);
      } else {
        toast.error('تعذّرت المزامنة مع درايف');
      }
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const manualSync = async () => {
    setChecking(true);
    try {
      await refreshCount(true);
    } catch (e) {
      if (e instanceof DriveError && e.code === 'DRIVE_NOT_CONNECTED') setNotConnected(true);
      else if (isAuthErr(e)) setNeedsAuth(true);
      else if (isConnErr(e)) toast.error(CONN_MSG);
      else toast.error('تعذّرت المزامنة مع درايف');
    } finally {
      setChecking(false);
    }
  };

  const highlight = available > 0;
  const bar: CSSProperties = {
    display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
    padding: '11px 14px', borderRadius: 12, marginBottom: 14,
    border: `1px solid ${highlight ? accent : '#e2e2e2'}`,
    background: highlight ? `${accent}0d` : '#fafafa',
    fontFamily: FONT,
  };
  const iconWrap: CSSProperties = {
    width: 34, height: 34, borderRadius: 9, flexShrink: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: highlight ? accent : '#ececec',
    color: highlight ? '#fff' : '#888',
  };
  const primaryBtn: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 6,
    padding: '8px 16px', borderRadius: 9, border: 'none',
    background: accent, color: '#fff', fontSize: 12.5, fontWeight: 800,
    cursor: busy ? 'wait' : 'pointer', fontFamily: FONT, opacity: busy ? 0.8 : 1,
    whiteSpace: 'nowrap',
  };
  const ghostBtn: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 5,
    padding: '8px 12px', borderRadius: 9, border: '1px solid #d8d8d8',
    background: '#fff', color: '#555', fontSize: 12, cursor: checking ? 'wait' : 'pointer',
    fontFamily: FONT, whiteSpace: 'nowrap',
  };

  const pct = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  let message: string;
  if (needsAuth) message = 'سجّل الدخول لإدارة درايف للسحب من Google Drive.';
  else if (notConnected) message = 'حساب Google Drive غير متصل — لا يمكن السحب حالياً.';
  else if (busy && progress) message = `جارٍ السحب من درايف… ${progress.done}/${progress.total}${progress.errors ? ` (تعذّر ${progress.errors})` : ''}`;
  else if (checking) message = 'جارٍ التحقق من درايف…';
  else if (highlight) message = `يوجد ${available} ${available === 1 ? UNIT[category].one : UNIT[category].many} في درايف بانتظار السحب`;
  else message = 'لا جديد في درايف — كل الملفات مستوردة.';

  return (
    <div style={bar} dir="rtl">
      <div style={iconWrap}>
        {busy || checking ? <Loader2 className="animate-spin" style={{ width: 18, height: 18 }} />
          : needsAuth ? <Lock style={{ width: 18, height: 18 }} />
          : notConnected ? <CloudOff style={{ width: 18, height: 18 }} />
          : highlight ? <CloudDownload style={{ width: 18, height: 18 }} />
          : <CheckCircle2 style={{ width: 18, height: 18 }} />}
      </div>

      <div style={{ flex: 1, minWidth: 160 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: '#1f1f1f' }}>{message}</div>
        {!busy && skipped > 0 && (
          <div style={{ fontSize: 11, color: '#9a9a9a', marginTop: 2 }}>
            تم تجاهل {skipped} ملف غير صورة (مثل الفيديو).
          </div>
        )}
        {category === 'receipts' && highlight && !busy && (
          <div style={{ fontSize: 11, color: '#9a9a9a', marginTop: 2 }}>
            تُستورد الحوالات فقط هنا؛ أي صور أعمال داخل المجلد تُنقل تلقائياً إلى تطوير العقار.
          </div>
        )}
        {busy && progress && (
          <div style={{ height: 4, borderRadius: 999, background: '#e5e5e5', marginTop: 7, overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${pct}%`, background: accent, transition: 'width .2s' }} />
          </div>
        )}
      </div>

      {needsAuth ? (
        <button
          onClick={goLogin}
          style={{ ...primaryBtn, cursor: 'pointer', opacity: 1 }}
          title="تسجيل الدخول لإدارة درايف"
        >
          <Lock style={{ width: 14, height: 14 }} /> تسجيل الدخول
        </button>
      ) : notConnected ? (
        <button
          onClick={() => { window.location.href = connectDriveUrl(); }}
          style={{ ...primaryBtn, cursor: 'pointer', opacity: 1 }}
          title="ربط حساب Google Drive"
        >
          <Link2 style={{ width: 14, height: 14 }} /> ربط درايف
        </button>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <button onClick={manualSync} disabled={busy || checking} style={ghostBtn} title="إعادة الفحص">
            <RefreshCw style={{ width: 13, height: 13 }} /> فحص
          </button>
          <button onClick={runImport} disabled={busy || checking || available === 0} style={{ ...primaryBtn, opacity: (busy || available === 0) ? 0.55 : 1 }}>
            {busy
              ? <><Loader2 className="animate-spin" style={{ width: 14, height: 14 }} /> جارٍ السحب…</>
              : <><CloudDownload style={{ width: 14, height: 14 }} /> سحب من درايف</>}
          </button>
        </div>
      )}
    </div>
  );
}
