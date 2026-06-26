import { useState, useEffect, useRef } from 'react';
import { Lock, Eye, EyeOff, ShieldCheck, Loader2, KeyRound, X } from 'lucide-react';
import {
  isLockConfigured, isUnlocked, setAppPassword, verifyAppPassword,
  changeAppPassword, lockApp, APP_LOCK_EVENT, MIN_PASSWORD_LENGTH,
} from '@/lib/appLock';

const FONT = "'Cairo',sans-serif";

// ── Shared field ─────────────────────────────────────────────────────────────
function PasswordField({
  value, onChange, placeholder, autoFocus, onEnter,
}: {
  value: string; onChange: (v: string) => void; placeholder: string;
  autoFocus?: boolean; onEnter?: () => void;
}) {
  const [show, setShow] = useState(false);
  return (
    <div style={{ position: 'relative' }}>
      <input
        type={show ? 'text' : 'password'}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) onEnter(); }}
        placeholder={placeholder}
        dir="rtl"
        style={{
          width: '100%', boxSizing: 'border-box',
          padding: '12px 14px', paddingInlineEnd: 42,
          borderRadius: 12, border: '1px solid #2e2e33', background: '#0f0f12',
          color: '#f4f4f5', fontSize: 15, fontFamily: FONT, outline: 'none',
        }}
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        tabIndex={-1}
        aria-label={show ? 'إخفاء' : 'إظهار'}
        style={{
          position: 'absolute', insetInlineEnd: 8, top: '50%', transform: 'translateY(-50%)',
          padding: 6, borderRadius: 8, border: 'none', background: 'transparent',
          color: '#71717a', cursor: 'pointer', display: 'flex',
        }}
      >
        {show ? <EyeOff style={{ width: 16, height: 16 }} /> : <Eye style={{ width: 16, height: 16 }} />}
      </button>
    </div>
  );
}

const PRIMARY_BTN: React.CSSProperties = {
  width: '100%', padding: '13px 14px', borderRadius: 12, border: 'none',
  background: '#f4f4f5', color: '#0a0a0a', fontSize: 15, fontWeight: 800,
  fontFamily: FONT, cursor: 'pointer', display: 'flex', alignItems: 'center',
  justifyContent: 'center', gap: 8,
};

// ── Full-screen lock / setup screen ──────────────────────────────────────────
function LockScreen({ mode, onSuccess }: { mode: 'unlock' | 'setup'; onSuccess: () => void }) {
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (mode === 'setup') {
      if (pw.length < MIN_PASSWORD_LENGTH) {
        setError(`كلمة المرور قصيرة — ${MIN_PASSWORD_LENGTH} أحرف على الأقل`);
        return;
      }
      if (pw !== confirm) {
        setError('كلمتا المرور غير متطابقتين');
        return;
      }
      setBusy(true);
      try {
        await setAppPassword(pw);
        onSuccess();
      } catch {
        setBusy(false);
        setError('تعذّر حفظ كلمة المرور، حاول مرة أخرى');
      }
      return;
    }
    // unlock
    if (!pw) return;
    setBusy(true);
    const ok = await verifyAppPassword(pw);
    if (ok) { onSuccess(); return; }
    setBusy(false);
    setPw('');
    setError('كلمة المرور غير صحيحة');
  };

  return (
    <div
      dir="rtl"
      style={{
        position: 'fixed', inset: 0, zIndex: 9999, background: '#0a0a0a',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: '24px', fontFamily: FONT,
        paddingTop: 'calc(24px + var(--safe-top, 0px))',
        paddingBottom: 'calc(24px + var(--safe-bottom, 0px))',
      }}
    >
      <div
        style={{
          width: '100%', maxWidth: 360, background: '#18181b',
          border: '1px solid #27272a', borderRadius: 22, padding: '30px 24px 26px',
          boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
        }}
      >
        {/* Brand mark */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, marginBottom: 22 }}>
          <div
            style={{
              width: 58, height: 58, borderRadius: 18, background: '#0f0f12',
              border: '1px solid #2e2e33', display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}
          >
            {mode === 'setup'
              ? <ShieldCheck style={{ width: 26, height: 26, color: '#f4f4f5' }} />
              : <Lock style={{ width: 26, height: 26, color: '#f4f4f5' }} />}
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 21, fontWeight: 800, color: '#f4f4f5', letterSpacing: '-0.01em' }}>
              {mode === 'setup' ? 'تأمين التطبيق' : 'PayFlow'}
            </div>
            <div style={{ fontSize: 13, color: '#a1a1aa', marginTop: 5, lineHeight: 1.6 }}>
              {mode === 'setup'
                ? 'اختر كلمة مرور للدخول إلى التطبيق'
                : 'أدخل كلمة المرور للمتابعة'}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <PasswordField
            value={pw}
            onChange={(v) => { setPw(v); setError(null); }}
            placeholder={mode === 'setup' ? 'كلمة المرور الجديدة' : 'كلمة المرور'}
            autoFocus
            onEnter={mode === 'setup' ? undefined : submit}
          />
          {mode === 'setup' && (
            <PasswordField
              value={confirm}
              onChange={(v) => { setConfirm(v); setError(null); }}
              placeholder="تأكيد كلمة المرور"
              onEnter={submit}
            />
          )}

          {error && (
            <div style={{ fontSize: 12.5, color: '#f87171', textAlign: 'center', marginTop: 2 }}>{error}</div>
          )}

          <button type="button" onClick={submit} disabled={busy} style={{ ...PRIMARY_BTN, marginTop: 6, opacity: busy ? 0.7 : 1 }}>
            {busy && <Loader2 style={{ width: 16, height: 16, animation: 'spin 1s linear infinite' }} />}
            {mode === 'setup' ? 'تعيين كلمة المرور' : 'دخول'}
          </button>
        </div>

        {mode === 'setup' && (
          <div style={{ fontSize: 11, color: '#71717a', textAlign: 'center', marginTop: 16, lineHeight: 1.7 }}>
            احفظ كلمة المرور في مكان آمن — لا يمكن استرجاعها تلقائياً
          </div>
        )}
      </div>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );
}

// ── Gate wrapper ─────────────────────────────────────────────────────────────
// `active` is false while the data-migration prompt is showing; we defer the
// first-time setup screen until migration resolves (a restore may bring the
// owner's existing password along). An already-configured lock still takes
// priority so nothing leaks behind the migration overlay.
export function AppLockGate({ children, active }: { children: React.ReactNode; active: boolean }) {
  const [configured, setConfigured] = useState(() => isLockConfigured());
  const [unlocked, setUnlocked] = useState(() => isUnlocked());

  // Re-read lock state when migration finishes (restore may have added a password)
  // and whenever something locks the app via the shared event.
  useEffect(() => {
    if (active) setConfigured(isLockConfigured());
  }, [active]);

  useEffect(() => {
    const onChange = () => {
      setConfigured(isLockConfigured());
      setUnlocked(isUnlocked());
    };
    window.addEventListener(APP_LOCK_EVENT, onChange);
    return () => window.removeEventListener(APP_LOCK_EVENT, onChange);
  }, []);

  // While the first-launch data-migration prompt is showing, let it FULLY own the
  // screen — never paint a lock screen over it (both use a high z-index, so a
  // configured lock could otherwise strand recovery/rollback behind a password
  // prompt). The lock is enforced the moment migration resolves: the effect above
  // re-reads isLockConfigured() when `active` flips true.
  if (!active) return null;
  if (configured && !unlocked) {
    return <LockScreen mode="unlock" onSuccess={() => setUnlocked(true)} />;
  }
  if (!configured) {
    return (
      <LockScreen mode="setup" onSuccess={() => { setConfigured(true); setUnlocked(true); }} />
    );
  }
  return <>{children}</>;
}

// ── Change-password modal ────────────────────────────────────────────────────
function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (next.length < MIN_PASSWORD_LENGTH) {
      setError(`كلمة المرور قصيرة — ${MIN_PASSWORD_LENGTH} أحرف على الأقل`);
      return;
    }
    if (next !== confirm) { setError('كلمتا المرور غير متطابقتين'); return; }
    setBusy(true);
    const ok = await changeAppPassword(cur, next);
    if (!ok) { setBusy(false); setError('كلمة المرور الحالية غير صحيحة'); return; }
    setDone(true);
    setTimeout(onClose, 1100);
  };

  return (
    <div
      dir="rtl"
      style={{
        position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,0.6)',
        backdropFilter: 'blur(2px)', display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 20, fontFamily: FONT,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%', maxWidth: 360, background: '#18181b', border: '1px solid #27272a',
          borderRadius: 20, padding: '22px 22px 24px', boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <KeyRound style={{ width: 18, height: 18, color: '#f4f4f5' }} />
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#f4f4f5' }}>تغيير كلمة المرور</h3>
          </div>
          <button onClick={onClose} style={{ padding: 6, borderRadius: 8, border: 'none', background: '#27272a', cursor: 'pointer', display: 'flex' }}>
            <X style={{ width: 15, height: 15, color: '#a1a1aa' }} />
          </button>
        </div>

        {done ? (
          <div style={{ textAlign: 'center', padding: '18px 0' }}>
            <ShieldCheck style={{ width: 34, height: 34, color: '#4ade80', margin: '0 auto 10px' }} />
            <div style={{ fontSize: 14.5, fontWeight: 700, color: '#f4f4f5' }}>تم تغيير كلمة المرور</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <PasswordField value={cur} onChange={(v) => { setCur(v); setError(null); }} placeholder="كلمة المرور الحالية" autoFocus />
            <PasswordField value={next} onChange={(v) => { setNext(v); setError(null); }} placeholder="كلمة المرور الجديدة" />
            <PasswordField value={confirm} onChange={(v) => { setConfirm(v); setError(null); }} placeholder="تأكيد كلمة المرور الجديدة" onEnter={submit} />
            {error && <div style={{ fontSize: 12.5, color: '#f87171', textAlign: 'center' }}>{error}</div>}
            <button type="button" onClick={submit} disabled={busy} style={{ ...PRIMARY_BTN, marginTop: 4, opacity: busy ? 0.7 : 1 }}>
              {busy && <Loader2 style={{ width: 16, height: 16, animation: 'spin 1s linear infinite' }} />}
              حفظ
            </button>
          </div>
        )}
      </div>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );
}

// ── Reusable security controls (lock + change password) ──────────────────────
// Dropped into the mobile More sheet and the desktop sidebar. Renders nothing
// when no password has been set yet.
export function AppLockMenu({ collapsed, onAction }: { collapsed?: boolean; onAction?: () => void }) {
  const [showChange, setShowChange] = useState(false);
  if (!isLockConfigured()) return null;

  const rowBtn: React.CSSProperties = {
    display: 'flex', alignItems: 'center', gap: 9, padding: '11px 12px', borderRadius: 11,
    border: '1px solid #2e2e33', background: '#1f1f22', color: '#f4f4f5', cursor: 'pointer',
    fontSize: 13, fontWeight: 700, fontFamily: FONT, width: '100%', textAlign: 'right',
  };

  if (collapsed) {
    return (
      <button
        title="قفل التطبيق"
        onClick={() => { lockApp(); onAction?.(); }}
        style={{ padding: 8, borderRadius: 8, border: '1px solid #2e2e33', background: '#1f1f22', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      >
        <Lock style={{ width: 14, height: 14, color: '#a1a1aa' }} />
      </button>
    );
  }

  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <button onClick={() => { lockApp(); onAction?.(); }} style={rowBtn}>
          <Lock style={{ width: 15, height: 15, color: '#a1a1aa', flexShrink: 0 }} />
          قفل التطبيق
        </button>
        <button onClick={() => setShowChange(true)} style={{ ...rowBtn, background: 'transparent', color: '#a1a1aa' }}>
          <KeyRound style={{ width: 15, height: 15, color: '#71717a', flexShrink: 0 }} />
          تغيير كلمة المرور
        </button>
      </div>
      {showChange && <ChangePasswordModal onClose={() => setShowChange(false)} />}
    </>
  );
}
