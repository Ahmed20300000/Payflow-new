// ── Google Drive settings ─────────────────────────────────────────────────────
// Self-contained connection + folder-selection panel for the custom Google OAuth
// integration. Lets the user connect/disconnect their Drive account and pick which
// Drive folders feed each import category (receipts / statements / photos). The
// folder map is persisted server-side via /drive/folder-config and drives the
// server-side sync walk.

import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import {
  HardDrive, Loader2, Link2, Unlink, FolderOpen, ChevronLeft,
  CheckCircle2, RefreshCw, Save, X, Receipt, FileSpreadsheet, Image as ImageIcon,
  Lock, LogOut, FileText,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  getDriveStatus, disconnectDrive, connectDriveUrl,
  listDriveFolders, getFolderConfig, saveFolderConfig,
  DriveError,
  type DriveConnectionStatus, type DriveFolderRef,
  type DriveFolderConfigEntry, type DriveCategory,
} from '@/lib/drive';
import {
  getAdminSession, adminLogin, adminLogout, AdminAuthError, type AdminSession,
} from '@/lib/adminAuth';

const FONT = "'Cairo', sans-serif";

const CATS: { key: DriveCategory; label: string; hint: string; icon: typeof Receipt }[] = [
  { key: 'receipts',   label: 'إيصالات التحويل', hint: 'صور إيصالات الحوالات (استخراج OCR)', icon: Receipt },
  { key: 'statements', label: 'كشوف الحسابات',   hint: 'ملفات PDF / Excel / صور للكشوف البنكية', icon: FileSpreadsheet },
  { key: 'photos',     label: 'صور المباني',      hint: 'صور أعمال تطوير العقار', icon: ImageIcon },
  { key: 'documents',  label: 'المستندات الشاملة', hint: 'ملفات Word / Excel / PDF / صور وثائق → المستندات الذكية', icon: FileText },
];

export default function DriveSettings() {
  const [session, setSession] = useState<AdminSession | null>(null);
  const [pw, setPw] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [status, setStatus] = useState<DriveConnectionStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [config, setConfig] = useState<DriveFolderConfigEntry[]>([]);
  const [stack, setStack] = useState<DriveFolderRef[]>([]); // breadcrumb (excludes root)
  const [folders, setFolders] = useState<DriveFolderRef[]>([]);
  const [browsing, setBrowsing] = useState(false);
  const [browseErr, setBrowseErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [configError, setConfigError] = useState(false);

  const loadFolders = useCallback(async (parentId?: string) => {
    setBrowsing(true);
    setBrowseErr(null);
    try {
      const r = await listDriveFolders(parentId);
      setFolders(r.folders);
    } catch (e) {
      setBrowseErr(e instanceof DriveError ? e.message : 'تعذّر تحميل المجلدات');
      setFolders([]);
    } finally {
      setBrowsing(false);
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const s = await getDriveStatus();
      setStatus(s);
      if (s.connected) {
        try {
          const cfg = await getFolderConfig();
          setConfig(cfg);
          setConfigError(false);
        } catch {
          // Don't fall back to [] silently — that would let a save wipe the real
          // server config. Flag the error and block saving until a clean reload.
          setConfig([]);
          setConfigError(true);
        }
        setDirty(false);
        setStack([]);
        await loadFolders();
      } else {
        setConfig([]);
        setConfigError(false);
        setFolders([]);
        setStack([]);
      }
    } finally {
      setLoadingStatus(false);
    }
  }, [loadFolders]);

  const checkSession = useCallback(async () => {
    const s = await getAdminSession();
    setSession(s);
    return s;
  }, []);

  useEffect(() => {
    void (async () => {
      const s = await checkSession();
      if (s.authed) await refreshStatus();
      else setLoadingStatus(false);
    })();
  }, [checkSession, refreshStatus]);

  const doLogin = async () => {
    if (!pw) return;
    setLoggingIn(true);
    setLoginErr(null);
    try {
      await adminLogin(pw);
      setPw('');
      const s = await checkSession();
      if (s.authed) await refreshStatus();
    } catch (e) {
      const code = e instanceof AdminAuthError ? e.code : '';
      setLoginErr(
        code === 'TOO_MANY_ATTEMPTS'
          ? 'محاولات كثيرة. انتظر قليلاً ثم أعد المحاولة.'
          : code === 'ADMIN_NOT_CONFIGURED'
            ? 'لم يتم ضبط كلمة المرور على الخادم بعد.'
            : 'كلمة المرور غير صحيحة.',
      );
    } finally {
      setLoggingIn(false);
    }
  };

  const doLogout = async () => {
    await adminLogout();
    setStatus(null);
    setConfig([]);
    setSession({ authed: false, configured: session?.configured ?? true });
  };

  const enterFolder = async (f: DriveFolderRef) => {
    setStack((s) => [...s, f]);
    await loadFolders(f.id);
  };

  const goTo = async (index: number) => {
    // index -1 = root; otherwise the breadcrumb entry at `index`.
    const next = index < 0 ? [] : stack.slice(0, index + 1);
    setStack(next);
    await loadFolders(next.length ? next[next.length - 1].id : undefined);
  };

  const categoryOf = (folderId: string): DriveCategory | null =>
    config.find((c) => c.folderId === folderId)?.category ?? null;

  const assign = (folder: DriveFolderRef, cat: DriveCategory) => {
    setConfig((prev) => {
      const existing = prev.find((c) => c.folderId === folder.id);
      // Toggle off if the same category is tapped again.
      if (existing && existing.category === cat) {
        return prev.filter((c) => c.folderId !== folder.id);
      }
      const rest = prev.filter((c) => c.folderId !== folder.id);
      return [
        ...rest,
        {
          category: cat,
          folderId: folder.id,
          folderName: folder.name,
          path: [...stack.map((s) => s.name), folder.name],
          enabled: true,
        },
      ];
    });
    setDirty(true);
  };

  const removeEntry = (folderId: string) => {
    setConfig((prev) => prev.filter((c) => c.folderId !== folderId));
    setDirty(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await saveFolderConfig(config);
      setDirty(false);
      toast.success(`تم حفظ ${res.count} مجلد للمزامنة`);
    } catch (e) {
      toast.error(e instanceof DriveError ? e.message : 'تعذّر حفظ الإعدادات');
    } finally {
      setSaving(false);
    }
  };

  const disconnect = async () => {
    try {
      await disconnectDrive();
      toast.success('تم قطع الاتصال بحساب Google Drive');
    } catch {
      toast.error('تعذّر قطع الاتصال');
    } finally {
      await refreshStatus();
    }
  };

  // ── styles (light surfaces → auto-overridden in dark mode) ────────────────
  const card: CSSProperties = {
    background: '#fff', border: '1px solid #ececec', borderRadius: 14,
    padding: 18, marginBottom: 16, fontFamily: FONT,
  };
  const primaryBtn: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 7, padding: '10px 18px',
    borderRadius: 10, border: 'none', background: '#1f1f1f', color: '#fff',
    fontSize: 13, fontWeight: 800, cursor: 'pointer', fontFamily: FONT, whiteSpace: 'nowrap',
  };
  const ghostBtn: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px',
    borderRadius: 9, border: '1px solid #d8d8d8', background: '#fff', color: '#555',
    fontSize: 12.5, cursor: 'pointer', fontFamily: FONT, whiteSpace: 'nowrap',
  };

  const connected = !!status?.connected;

  // ── Auth gate ──────────────────────────────────────────────────────────────
  // Drive proxies the owner's private Drive, so this whole page sits behind a
  // single owner password. Until the user logs in we render only the login form.
  if (session === null) {
    return (
      <div dir="rtl" style={{ color: '#1f1f1f', fontFamily: FONT, maxWidth: 520 }}>
        <div style={{ ...card, display: 'flex', alignItems: 'center', gap: 9, color: '#888', fontSize: 13 }}>
          <Loader2 className="animate-spin" style={{ width: 16, height: 16 }} /> جارٍ التحقق…
        </div>
      </div>
    );
  }

  if (!session.authed) {
    const inputStyle: CSSProperties = {
      flex: 1, minWidth: 180, padding: '10px 12px', borderRadius: 10,
      border: '1px solid #d8d8d8', background: '#fff', color: '#1f1f1f',
      fontSize: 13, fontFamily: FONT, direction: 'ltr', textAlign: 'left',
    };
    return (
      <div dir="rtl" style={{ color: '#1f1f1f', fontFamily: FONT, maxWidth: 520 }}>
        <div style={{ marginBottom: 16 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 9 }}>
            <Lock style={{ width: 19, height: 19 }} /> ربط Google Drive
          </h2>
          <p style={{ margin: '5px 0 0', fontSize: 12.5, color: '#888' }}>
            هذه الصفحة محمية. أدخل كلمة مرور الإدارة للوصول إلى إعدادات Google Drive.
          </p>
        </div>
        <div style={card}>
          {!session.configured ? (
            <div style={{ fontSize: 12.5, color: '#b42318', lineHeight: 1.7 }}>
              لم يتم ضبط كلمة مرور الإدارة على الخادم بعد. اضبط المتغيّر السرّي
              <code style={{ margin: '0 5px', padding: '1px 5px', borderRadius: 5, background: '#f0f0f0', fontFamily: 'monospace', direction: 'ltr', display: 'inline-block' }}>PAYFLOW_ADMIN_PASSWORD</code>
              ثم أعد المحاولة.
            </div>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); void doLogin(); }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="password"
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                  placeholder="كلمة مرور الإدارة"
                  autoFocus
                  style={inputStyle}
                />
                <button type="submit" disabled={loggingIn || !pw} style={{ ...primaryBtn, opacity: loggingIn || !pw ? 0.5 : 1 }}>
                  {loggingIn ? <Loader2 className="animate-spin" style={{ width: 15, height: 15 }} /> : <Lock style={{ width: 15, height: 15 }} />}
                  دخول
                </button>
              </div>
              {loginErr && (
                <div style={{ marginTop: 10, fontSize: 12, color: '#b42318' }}>{loginErr}</div>
              )}
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div dir="rtl" style={{ color: '#1f1f1f', fontFamily: FONT, maxWidth: 820 }}>
      <div style={{ marginBottom: 16, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 9 }}>
            <HardDrive style={{ width: 20, height: 20 }} /> ربط Google Drive
          </h2>
          <p style={{ margin: '5px 0 0', fontSize: 12.5, color: '#888' }}>
            اربط حساب Google Drive واختر المجلدات التي تُستورَد منها الإيصالات وكشوف الحسابات وصور المباني تلقائياً.
          </p>
        </div>
        <button onClick={() => void doLogout()} style={ghostBtn} title="تسجيل الخروج">
          <LogOut style={{ width: 13, height: 13 }} /> خروج
        </button>
      </div>

      {/* Connection card */}
      <div style={card}>
        {loadingStatus ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, color: '#888', fontSize: 13 }}>
            <Loader2 className="animate-spin" style={{ width: 16, height: 16 }} /> جارٍ التحقق من حالة الاتصال…
          </div>
        ) : connected ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
              <div style={{ width: 40, height: 40, borderRadius: 11, background: '#eaf7ee', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <CheckCircle2 style={{ width: 20, height: 20, color: '#1f9d55' }} />
              </div>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 800 }}>
                  متصل{status?.email ? ` — ${status.email}` : ''}
                </div>
                <div style={{ fontSize: 11.5, color: '#9a9a9a', marginTop: 2 }}>
                  {status?.connectedAt
                    ? `تم الربط: ${new Date(status.connectedAt).toLocaleString('ar')}`
                    : 'حساب Google Drive مرتبط'}
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => void refreshStatus()} style={ghostBtn} title="تحديث الحالة">
                <RefreshCw style={{ width: 13, height: 13 }} /> تحديث
              </button>
              <button onClick={() => void disconnect()} style={{ ...ghostBtn, color: '#b42318', borderColor: '#f0c4bf' }}>
                <Unlink style={{ width: 13, height: 13 }} /> قطع الاتصال
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
              <div style={{ width: 40, height: 40, borderRadius: 11, background: '#f0f0f0', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <HardDrive style={{ width: 20, height: 20, color: '#888' }} />
              </div>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 800 }}>غير متصل</div>
                <div style={{ fontSize: 11.5, color: '#9a9a9a', marginTop: 2 }}>
                  اربط حسابك للبدء بالمزامنة والاستيراد التلقائي.
                </div>
              </div>
            </div>
            <button onClick={() => { window.location.href = connectDriveUrl(); }} style={primaryBtn}>
              <Link2 style={{ width: 15, height: 15 }} /> ربط حساب Google Drive
            </button>
          </div>
        )}
      </div>

      {/* Folder selection — only when connected */}
      {connected && (
        <div style={card}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 7 }}>
                <FolderOpen style={{ width: 17, height: 17 }} /> مجلدات المزامنة
              </div>
              <div style={{ fontSize: 11.5, color: '#9a9a9a', marginTop: 3 }}>
                تصفّح مجلدات درايف وعيّن كل مجلد لفئة. اضغط الفئة مرة أخرى لإلغائها.
              </div>
            </div>
            <button
              onClick={() => void save()}
              disabled={saving || !dirty || configError}
              style={{ ...primaryBtn, opacity: saving || !dirty || configError ? 0.5 : 1, cursor: saving || !dirty || configError ? 'default' : 'pointer' }}
            >
              {saving ? <Loader2 className="animate-spin" style={{ width: 14, height: 14 }} /> : <Save style={{ width: 14, height: 14 }} />}
              حفظ الإعدادات
            </button>
          </div>

          {/* Config load error — block saving so we never wipe server config */}
          {configError && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', padding: '10px 12px', borderRadius: 10, background: '#fdecea', border: '1px solid #f5c6c0', marginBottom: 12 }}>
              <span style={{ fontSize: 12.5, color: '#b42318' }}>
                تعذّر تحميل الإعدادات المحفوظة. الحفظ معطّل لتفادي مسح الإعدادات على الخادم — أعد المحاولة.
              </span>
              <button onClick={() => void refreshStatus()} style={{ ...ghostBtn, color: '#b42318', borderColor: '#f0c4bf' }}>
                <RefreshCw style={{ width: 13, height: 13 }} /> إعادة المحاولة
              </button>
            </div>
          )}

          {/* Breadcrumb */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12, marginBottom: 10, color: '#555' }}>
            <button onClick={() => void goTo(-1)} style={{ ...ghostBtn, padding: '5px 10px' }}>الجذر</button>
            {stack.map((s, i) => (
              <span key={s.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <ChevronLeft style={{ width: 12, height: 12, color: '#bbb' }} />
                <button onClick={() => void goTo(i)} style={{ ...ghostBtn, padding: '5px 10px' }}>{s.name}</button>
              </span>
            ))}
          </div>

          {/* Folder list */}
          <div style={{ border: '1px solid #f0f0f0', borderRadius: 11, overflow: 'hidden' }}>
            {browsing ? (
              <div style={{ padding: 20, textAlign: 'center', color: '#999', fontSize: 12.5 }}>
                <Loader2 className="animate-spin" style={{ width: 16, height: 16, display: 'inline-block', verticalAlign: 'middle', marginInlineEnd: 6 }} />
                جارٍ تحميل المجلدات…
              </div>
            ) : browseErr ? (
              <div style={{ padding: 18, textAlign: 'center', color: '#b42318', fontSize: 12.5 }}>{browseErr}</div>
            ) : folders.length === 0 ? (
              <div style={{ padding: 18, textAlign: 'center', color: '#999', fontSize: 12.5 }}>لا توجد مجلدات فرعية هنا.</div>
            ) : (
              folders.map((f, idx) => {
                const cat = categoryOf(f.id);
                return (
                  <div
                    key={f.id}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
                      padding: '10px 12px', background: idx % 2 ? '#fafafa' : '#fff',
                      borderTop: idx ? '1px solid #f3f3f3' : 'none',
                    }}
                  >
                    <button
                      onClick={() => void enterFolder(f)}
                      title="فتح المجلد"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 7, border: 'none', background: 'transparent', cursor: 'pointer', flex: 1, minWidth: 150, textAlign: 'right', fontFamily: FONT }}
                    >
                      <FolderOpen style={{ width: 16, height: 16, color: '#6a6a6a', flexShrink: 0 }} />
                      <span style={{ fontSize: 13, color: '#1f1f1f', fontWeight: 600 }}>{f.name}</span>
                    </button>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {CATS.map((c) => {
                        const active = cat === c.key;
                        return (
                          <button
                            key={c.key}
                            onClick={() => assign(f, c.key)}
                            title={c.hint}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: 5,
                              padding: '5px 10px', borderRadius: 8, fontSize: 11.5, fontFamily: FONT,
                              fontWeight: active ? 800 : 600, cursor: 'pointer',
                              border: `1px solid ${active ? '#1f1f1f' : '#dcdcdc'}`,
                              background: active ? '#1f1f1f' : '#fff',
                              color: active ? '#fff' : '#777',
                            }}
                          >
                            <c.icon style={{ width: 12, height: 12 }} /> {c.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Current selections */}
          <div style={{ marginTop: 16 }}>
            <div style={{ fontSize: 12.5, fontWeight: 800, color: '#555', marginBottom: 8 }}>
              المجلدات المختارة ({config.length})
            </div>
            {config.length === 0 ? (
              <div style={{ fontSize: 12, color: '#9a9a9a' }}>
                لم تختر أي مجلد بعد — لن تتم مزامنة أو سحب أي ملفات حتى تختار مجلدات محددة. لن يقوم التطبيق بسحب كامل الدرايف أبداً.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {CATS.map((c) => {
                  const entries = config.filter((e) => e.category === c.key);
                  if (entries.length === 0) return null;
                  return (
                    <div key={c.key}>
                      <div style={{ fontSize: 11.5, color: '#888', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                        <c.icon style={{ width: 13, height: 13 }} /> {c.label}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
                        {entries.map((e) => (
                          <span
                            key={e.folderId}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: 6,
                              padding: '5px 8px 5px 10px', borderRadius: 999,
                              background: '#f0f0f0', fontSize: 11.5, color: '#444',
                            }}
                            title={(e.path && e.path.length ? e.path.join(' / ') : e.folderName)}
                          >
                            <FolderOpen style={{ width: 12, height: 12, color: '#888' }} />
                            {e.folderName}
                            <button
                              onClick={() => removeEntry(e.folderId)}
                              title="إزالة"
                              style={{ display: 'inline-flex', border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, color: '#999' }}
                            >
                              <X style={{ width: 13, height: 13 }} />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
