import { ArrowRight, Bell, HardHat, Sun, Moon, Building2, ChevronDown, Edit3, Sparkles } from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import { useLocation } from 'wouter';
import { getTenants, getProperties } from '../lib/storage';
import { isUnlocked, APP_LOCK_EVENT } from '../lib/appLock';

// Owner's portfolio of properties — used by the "العقارات" multi-property
// selector in the top bar. Edit this list to add/remove properties.
// Each entry's `key` is short (used by code), `name` is the display label.
const PORTFOLIO_PROPERTIES = [
  { key: 'samer',    name: 'عقار السامر',   unit: 101 },
  { key: 'rughama',  name: 'عقار الرغامة',  unit: 201 },
  { key: 'naseem',   name: 'عقار النسيم',   unit: 301 },
  { key: 'manar',    name: 'عقار المنار',   unit: 401 },
  { key: 'fayha',    name: 'عقار الفيحاء',  unit: 501 },
];

// كل خانة من الـ 4 صور في الواجهة تأخذ مصفوفة صور خاصة فيها (مجلدها).
// لإضافة صور لخانة: ضع الملفات في `public/photos/slotN/` وأضف مساراتها هنا.
// كل خانة تدور تلقائيًا بشكل مستقل عن البقية.
const PHOTO_SLOTS: string[][] = [
  [`${import.meta.env.BASE_URL}photos/slot1/prop1.jpg`],
  [`${import.meta.env.BASE_URL}photos/slot2/prop2.jpg`],
  [`${import.meta.env.BASE_URL}photos/slot3/prop3.jpg`],
  [`${import.meta.env.BASE_URL}photos/slot4/prop4.jpg`],
];

// Pastel palette inspired by VAT report cards (Prime Tech)
const PASTELS = [
  { bg: '#ede9fe', fg: '#6d28d9' }, // lavender
  { bg: '#fce7f3', fg: '#be185d' }, // pink
  { bg: '#ffedd5', fg: '#c2410c' }, // peach
  { bg: '#fef3c7', fg: '#a16207' }, // yellow
  { bg: '#ddd6fe', fg: '#5b21b6' }, // violet
  { bg: '#cffafe', fg: '#0e7490' }, // sky
];

const STEPS = [
  { icon: Building2, label: 'إدارة العقارات', tint: PASTELS[0] },
  { icon: Bell, label: 'إشعارات النظام', tint: PASTELS[1] },
  { icon: HardHat, label: 'تطوير العقار', tint: PASTELS[2] },
];

const FLOAT_DELAYS = ['0s', '0.7s', '1.4s', '2.1s'];

// INTERVAL in ms — change to 60000 for 1 minute in production
const SLIDE_INTERVAL = 60_000;

export default function LandingPage() {
  const [, setLocation] = useLocation();
  // لكل خانة فهرس مستقل عن البقية — هذا يخلّيها تتغيّر "تلقائي" بتوقيتات
  // مختلفة وما تبيّن إنها مكرّرة. لو الخانة فيها صورة واحدة بس، الفهرس يفضل 0.
  const [slotOffsets, setSlotOffsets] = useState<number[]>(() => PHOTO_SLOTS.map(() => 0));
  const [fade, setFade]   = useState(true);
  const [now, setNow]     = useState(new Date());
  const [nightMode, setNightMode] = useState(false);
  // Multi-property selector — which portfolio property is currently active.
  // Defaults to the first one. Persisted in localStorage so the choice
  // survives page reloads. Null === "All properties".
  const [activePropKey, setActivePropKey] = useState<string | null>(() => {
    try { return localStorage.getItem('aqar.activeProperty'); } catch { return null; }
  });
  const [propMenuOpen, setPropMenuOpen] = useState(false);
  const propMenuRef = useRef<HTMLDivElement | null>(null);

  // The landing page is PUBLIC (no password screen on launch), but the ticker
  // exposes private tenant names / rent / contract dates — so its source data
  // is only read AFTER the owner has unlocked the app. Re-syncs on the app-lock
  // event so locking from the More sheet hides the ticker immediately.
  const [unlocked, setUnlocked] = useState(() => isUnlocked());
  useEffect(() => {
    const sync = () => setUnlocked(isUnlocked());
    window.addEventListener(APP_LOCK_EVENT, sync);
    return () => window.removeEventListener(APP_LOCK_EVENT, sync);
  }, []);

  // Persist active property selection
  useEffect(() => {
    try {
      if (activePropKey) localStorage.setItem('aqar.activeProperty', activePropKey);
      else localStorage.removeItem('aqar.activeProperty');
    } catch { /* ignore */ }
  }, [activePropKey]);

  // Close property menu when clicking outside OR pressing Escape (a11y).
  useEffect(() => {
    if (!propMenuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (propMenuRef.current && !propMenuRef.current.contains(e.target as Node)) {
        setPropMenuOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setPropMenuOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [propMenuOpen]);

  const activeProp = PORTFOLIO_PROPERTIES.find(p => p.key === activePropKey) || null;

  // Clock
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  // Slideshow — كل خانة تتغيّر باستقلال عن البقية بإزاحة عشوائية بسيطة
  // عشان ما يصير التغيير مزامن (يطلع غريب). الخانة ذات الصورة الوحيدة
  // تتجاهل الزيادة تلقائيًا (modulo 1 = 0).
  useEffect(() => {
    const id = setInterval(() => {
      setFade(false);
      setTimeout(() => {
        setSlotOffsets(prev => prev.map((o, i) => {
          // كل خانة تنتقل لصورة عشوائية مختلفة عن الحالية (لو فيها >1)
          const len = PHOTO_SLOTS[i].length;
          if (len <= 1) return 0;
          let next = (o + 1) % len;
          // قفزة عشوائية أحيانًا لكسر النمط التسلسلي
          if (Math.random() < 0.3) next = Math.floor(Math.random() * len);
          return next;
        }));
        setFade(true);
      }, 400);
    }, SLIDE_INTERVAL);
    return () => clearInterval(id);
  }, []);

  // Ticker items from storage — العقود السارية فقط
  // (العقود المنتهية محذوفة من الشريط حسب طلب المالك)
  // Gated behind `unlocked`: empty when locked → tickerText '' → the whole
  // ticker (incl. edit button) is hidden, so no private tenant data leaks on
  // the public landing before the owner logs in.
  const tenants    = unlocked ? getTenants() : [];
  const properties = unlocked ? getProperties() : [];
  const propMap    = Object.fromEntries(properties.map(p => [p.id, p]));
  const tickerItems = tenants
    .filter(t => t.status === 'active')
    .map(t => {
      const prop = propMap[t.propertyId];
      const propName = prop ? prop.name : '';
      const payCycle = (t as any).paymentSystem || 'شهري';
      const payDates = (t as any).paymentDates || '';
      // صياغة تاريخ الانتهاء DD-MM-YYYY (نتجنّب Intl لأنه قد يحوّل لهجري).
      const fmtEnd = (iso: string) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
        return m ? `${m[3]}-${m[2]}-${m[1]}` : (iso || '');
      };
      // نُدرج "استحقاق …" فقط لغير الشهري — السداد الشهري بلا تواريخ محددة.
      const dueClause = (payCycle !== 'شهري' && payDates) ? `: استحقاق ${payDates}` : '';
      const rent = t.monthlyRent.toLocaleString('en-US');
      const endStr = fmtEnd(t.contractEnd);
      return `شقة ${t.unitNumber}: ${t.name}: قيمة الإيجار ${rent} ريال: سداد ${payCycle}${dueClause}: انتهاء العقد ${endStr}${propName ? ' | ' + propName : ''}`;
    });
  const tickerText = tickerItems.join('     ◆     ');

  // فتح صفحة المستأجرين للتعديل. الواجهة الآن هي الصفحة الرئيسية داخل الـ
  // WouterRouter، فيكفي مسار نسبي و wouter يضيف الـ base (/aqar-finance) تلقائيًا.
  function openTickerEditor() {
    setLocation('/tenants');
  }

  const dateStr = now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  // Pick the current photo from each slot (one photo per slot)
  const visible = PHOTO_SLOTS.map((slot, i) => slot[slotOffsets[i] % slot.length]);

  return (
    <>
      <style>{`
        @keyframes floatUpDown {
          0%   { transform: translateY(0px)   scale(1);     box-shadow: 0 4px 18px rgba(0,0,0,0.10); }
          50%  { transform: translateY(-16px) scale(1.035); box-shadow: 0 18px 36px rgba(0,0,0,0.16); }
          100% { transform: translateY(0px)   scale(1);     box-shadow: 0 4px 18px rgba(0,0,0,0.10); }
        }
        @keyframes tickerScroll {
          0%   { transform: translateX(-50%); }
          100% { transform: translateX(0); }
        }
        @keyframes globeSpin {
          from { transform: rotate(0deg); }
          to   { transform: rotate(360deg); }
        }
        @keyframes globeGlow {
          0%, 100% { filter: drop-shadow(0 0 4px rgba(0,0,0,0.15)); }
          50%       { filter: drop-shadow(0 0 9px rgba(0,0,0,0.30)); }
        }
        .ticker-track {
          display: inline-flex;
          white-space: nowrap;
          animation: tickerScroll 60s linear infinite;
          will-change: transform;
        }
        .prop-card {
          border-radius: 14px;
          overflow: hidden;
          aspect-ratio: 4/3;
          background: #f2f2f2;
          cursor: pointer;
          animation: floatUpDown 9s ease-in-out infinite;
          position: relative;
        }
        .prop-card img {
          width: 100%; height: 100%;
          object-fit: cover; display: block;
        }
        .globe-spin {
          animation: globeSpin 8s linear infinite, globeGlow 3s ease-in-out infinite;
          transform-origin: center center;
        }
        /* Animated globe video — replaces the static SVG. The MP4 itself is
           the animation source, so no spin keyframes are applied; we keep
           the gentle glow for a sense of life and clip to a circle so it
           sits beside the P logo as a 28×28 round badge. */
        .globe-anim {
          width: 28px; height: 28px;
          border-radius: 50%;
          object-fit: cover;
          display: block;
          background: transparent;
          animation: globeGlow 3s ease-in-out infinite;
        }
        .night-toggle {
          cursor: pointer;
          border-radius: 8px;
          border: 1px solid #e0e0e0;
          background: #fff;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 28px; height: 28px;
          transition: background 0.2s, border-color 0.2s;
        }
        .night-toggle:hover { background: #f5f5f5; }
        .night-toggle.night { background: #111; border-color: #333; }
        .p-logo {
          width: 28px; height: 28px;
          border-radius: 7px;
          object-fit: cover;
          display: block;
          box-shadow: 0 1px 4px rgba(0,0,0,0.12);
        }
      `}</style>

      <div style={{
        minHeight: '100vh',
        background: nightMode ? '#0d0d0d' : '#fff',
        color: nightMode ? '#f0f0f0' : '#000',
        fontFamily: "'Cairo','Plus Jakarta Sans',sans-serif",
        display: 'flex',
        flexDirection: 'column',
        direction: 'ltr',
        overflow: 'hidden',
        transition: 'background 0.3s, color 0.3s',
      }}>

        {/* ── Top bar: icons (left) + clock (right) ── */}
        <div style={{ flexShrink: 0 }}>
          {/* Date & time row with left icons */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '5px 14px',
            borderBottom: `1px solid ${nightMode ? '#222' : '#f0f0f0'}`,
            background: nightMode ? '#111' : '#fff',
            transition: 'background 0.3s',
          }}>

            {/* LEFT — P logo + globe + night toggle */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {/* P logo */}
              <img
                src={`${import.meta.env.BASE_URL}p-logo.jpeg`}
                alt="P"
                className="p-logo"
              />

              {/* Animated globe video — replaces the previous static SVG. */}
              <video
                className="globe-anim"
                src={`${import.meta.env.BASE_URL}globe-anim-v2.mp4`}
                autoPlay
                loop
                muted
                playsInline
                preload="auto"
                aria-hidden="true"
              />
              {/* Hide the unused globeSpin keyframes warning by keeping
                  the .globe-spin class definition above for now (it is
                  no longer applied to any element). */}

              {/* Night / Day toggle */}
              <button
                className={`night-toggle${nightMode ? ' night' : ''}`}
                onClick={() => setNightMode(n => !n)}
                title={nightMode ? 'وضع النهار' : 'وضع الليل'}
              >
                {nightMode
                  ? <Moon style={{ width: 14, height: 14, color: '#e0e0ff' }} />
                  : <Sun  style={{ width: 14, height: 14, color: '#555' }} />
                }
              </button>

              {/* Multi-property selector — shows the count and lets the
                  owner switch between properties in their portfolio.
                  Note: this is currently the landing-page picker; wiring
                  the selection into per-page filters (Dashboard, Tenants,
                  Revenues, Expenses) is the natural follow-up. */}
              <div ref={propMenuRef} style={{ position: 'relative', direction: 'rtl' }}>
                <button
                  onClick={() => setPropMenuOpen(o => !o)}
                  title="اختر العقار"
                  aria-haspopup="menu"
                  aria-expanded={propMenuOpen}
                  aria-label={activeProp ? `العقار النشط: ${activeProp.name}` : `اختر من ${PORTFOLIO_PROPERTIES.length} عقارات`}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 5,
                    padding: '4px 9px', borderRadius: 8,
                    border: `1px solid ${nightMode ? '#333' : '#e0e0e0'}`,
                    background: nightMode ? '#1a1a1a' : '#fff',
                    color: nightMode ? '#e0e0e0' : '#222',
                    cursor: 'pointer',
                    fontSize: 11, fontWeight: 600,
                    fontFamily: "'Cairo',sans-serif",
                    transition: 'background 0.15s, border-color 0.15s',
                  }}>
                  <Building2 style={{ width: 12, height: 12, color: nightMode ? '#bbb' : '#6c70b3' }} />
                  <span>
                    {activeProp ? activeProp.name : `العقارات (${PORTFOLIO_PROPERTIES.length})`}
                  </span>
                  <ChevronDown style={{ width: 11, height: 11, opacity: 0.55 }} />
                </button>
                {propMenuOpen && (
                  <div role="menu" aria-label="قائمة العقارات" style={{
                    position: 'absolute',
                    top: 'calc(100% + 4px)',
                    right: 0,
                    minWidth: 200,
                    maxWidth: 'calc(100vw - 24px)',
                    background: nightMode ? '#181818' : '#fff',
                    border: `1px solid ${nightMode ? '#2a2a2a' : '#ececec'}`,
                    borderRadius: 10,
                    boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
                    padding: 4,
                    zIndex: 200,
                    fontFamily: "'Cairo',sans-serif",
                  }}>
                    {/* "All properties" option */}
                    <div
                      role="menuitem"
                      tabIndex={0}
                      aria-current={!activeProp || undefined}
                      onClick={() => { setActivePropKey(null); setPropMenuOpen(false); }}
                      onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setActivePropKey(null);
                          setPropMenuOpen(false);
                        }
                      }}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 7,
                        cursor: 'pointer',
                        fontSize: 11, fontWeight: 700,
                        color: nightMode ? '#e0e0e0' : '#222',
                        background: !activeProp ? (nightMode ? '#262626' : '#f4f4f7') : 'transparent',
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                        outline: 'none',
                      }}
                      onMouseEnter={e => { if (activeProp) e.currentTarget.style.background = nightMode ? '#222' : '#fafafa'; }}
                      onMouseLeave={e => { if (activeProp) e.currentTarget.style.background = 'transparent'; }}
                      onFocus={e => { e.currentTarget.style.boxShadow = `0 0 0 2px ${nightMode ? '#444' : '#cbd0e8'}`; }}
                      onBlur={e => { e.currentTarget.style.boxShadow = 'none'; }}
                    >
                      <span>كل العقارات</span>
                      <span style={{
                        fontSize: 10, fontWeight: 700,
                        padding: '2px 7px', borderRadius: 10,
                        background: '#e2e4f5', color: '#6c70b3',
                      }}>
                        {PORTFOLIO_PROPERTIES.length}
                      </span>
                    </div>
                    <div style={{ height: 1, background: nightMode ? '#2a2a2a' : '#f0f0f0', margin: '4px 6px' }} />
                    {PORTFOLIO_PROPERTIES.map(p => (
                      <div
                        key={p.key}
                        role="menuitem"
                        tabIndex={0}
                        aria-current={activeProp?.key === p.key || undefined}
                        onClick={() => { setActivePropKey(p.key); setPropMenuOpen(false); }}
                        onKeyDown={e => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setActivePropKey(p.key);
                            setPropMenuOpen(false);
                          }
                        }}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 7,
                          cursor: 'pointer',
                          fontSize: 11, fontWeight: 600,
                          color: nightMode ? '#d0d0d0' : '#333',
                          background: activeProp?.key === p.key ? (nightMode ? '#262626' : '#f4f4f7') : 'transparent',
                          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                          outline: 'none',
                        }}
                        onMouseEnter={e => { if (activeProp?.key !== p.key) e.currentTarget.style.background = nightMode ? '#222' : '#fafafa'; }}
                        onMouseLeave={e => { if (activeProp?.key !== p.key) e.currentTarget.style.background = 'transparent'; }}
                        onFocus={e => { e.currentTarget.style.boxShadow = `0 0 0 2px ${nightMode ? '#444' : '#cbd0e8'}`; }}
                        onBlur={e => { e.currentTarget.style.boxShadow = 'none'; }}
                      >
                        <span>{p.name}</span>
                        <span style={{ fontSize: 10, color: nightMode ? '#888' : '#999', fontWeight: 700 }}>
                          {p.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT — date & time */}
            <div style={{
              fontSize: 12,
              fontWeight: 600,
              color: nightMode ? '#bbb' : '#333',
              letterSpacing: '0.5px',
              fontFamily: '"Alpineo", "SF Mono", monospace',
            }}>
              {dateStr} | {timeStr}
            </div>
          </div>

          {/* Scrolling ticker — scrolls left + edit icon on the right */}
          {tickerText && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              background: nightMode ? '#151515' : '#fafafa',
              borderBottom: `1px solid ${nightMode ? '#2a2a2a' : '#ececec'}`,
              padding: '5px 0',
              direction: 'ltr',
              transition: 'background 0.3s',
            }}>
              <div style={{ flex: 1, overflow: 'hidden' }}>
                <div className="ticker-track">
                  <span style={{ fontSize: 11, color: nightMode ? '#999' : '#555', fontFamily: "'Cairo',sans-serif", padding: '0 60px', direction: 'rtl', unicodeBidi: 'embed' }}>
                    {tickerText}
                  </span>
                  <span style={{ fontSize: 11, color: nightMode ? '#999' : '#555', fontFamily: "'Cairo',sans-serif", padding: '0 60px', direction: 'rtl', unicodeBidi: 'embed' }}>
                    {tickerText}
                  </span>
                </div>
              </div>
              {/* أيقونة التعديل — تنقل لصفحة المستأجرين حيث الـ CRUD الكامل */}
              <button
                onClick={openTickerEditor}
                title="تعديل الشريط الإخباري (المستأجرون)"
                aria-label="تعديل الشريط الإخباري"
                style={{
                  flexShrink: 0,
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  width: 26, height: 22,
                  margin: '0 10px',
                  borderRadius: 6,
                  border: `1px solid ${nightMode ? '#2a2a2a' : '#e0e0e0'}`,
                  background: nightMode ? '#1a1a1a' : '#fff',
                  color: nightMode ? '#bbb' : '#666',
                  cursor: 'pointer',
                  transition: 'background 0.15s, color 0.15s',
                }}
                onMouseEnter={e => { e.currentTarget.style.background = nightMode ? '#222' : '#f0f0f0'; e.currentTarget.style.color = nightMode ? '#fff' : '#222'; }}
                onMouseLeave={e => { e.currentTarget.style.background = nightMode ? '#1a1a1a' : '#fff'; e.currentTarget.style.color = nightMode ? '#bbb' : '#666'; }}
              >
                <Edit3 style={{ width: 12, height: 12 }} />
              </button>
            </div>
          )}
        </div>


        {/* ── Hero ── */}
        <main style={{
          flex: 1,
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 20,
          padding: '28px 24px',
          alignItems: 'center',
          minHeight: 0,
        }}>

          {/* LEFT */}
          <div style={{ direction: 'ltr', textAlign: 'left', minWidth: 0 }}>

            {/* Steps */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 28 }}>
              {STEPS.map((s, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div style={{
                    width: 26, height: 26, borderRadius: 7, flexShrink: 0,
                    background: s.tint.bg,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <s.icon style={{ width: 13, height: 13, color: s.tint.fg }} />
                  </div>
                  <span style={{ fontSize: 11, color: i === 0 ? '#111' : '#888', fontWeight: i === 0 ? 700 : 500, fontFamily: "'Cairo',sans-serif" }}>
                    {s.label}
                  </span>
                </div>
              ))}
            </div>

            {/* Headline — PayFlow brand wordmark */}
            <h1 style={{
              fontSize: 'clamp(44px, 9vw, 96px)',
              fontWeight: 900,
              color: '#000',
              lineHeight: 1,
              margin: '0 0 16px',
              letterSpacing: '-2.5px',
              fontFamily: '"Alpineo", "Plus Jakarta Sans", "Tajawal", sans-serif',
              direction: 'ltr',
              textAlign: 'left',
            }}>
              <span style={{ color: '#6b6b6b' }}>Pay</span><span style={{ color: '#000' }}>Flow</span>
            </h1>

            <p style={{
              fontSize: 13,
              color: '#888',
              lineHeight: 1.7,
              margin: '0 0 24px',
              direction: 'ltr',
              textAlign: 'left',
              fontFamily: '"Alpineo", "Tajawal", sans-serif',
              fontWeight: 500,
            }}>
              Manage your properties, tenants,<br />
              payments and expenses — all in one place.
            </p>

            {/* Buttons — soft pastel palette to match the step icons above.
                PayFlow AI: lavender pill, Log in: peach pill (was black). */}
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', direction: 'ltr' }}>
              <button onClick={() => setLocation('/payflow-ai')} style={{
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                minWidth: 148, padding: '10px 20px', borderRadius: 50,
                border: 'none',
                background: '#e2e4f5', color: '#6c70b3',
                fontSize: 12, fontWeight: 800, cursor: 'pointer',
                fontFamily: '"Alpineo", "Tajawal", sans-serif',
                transition: 'transform 0.15s, box-shadow 0.15s',
                boxShadow: '0 1px 3px rgba(108,112,179,0.12)',
              }}
                onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = '0 4px 10px rgba(108,112,179,0.22)'; }}
                onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 1px 3px rgba(108,112,179,0.12)'; }}>
                <Sparkles style={{ width: 14, height: 14 }} /> PayFlow AI
              </button>
              <button onClick={() => setLocation('/overview')} style={{
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                minWidth: 148, padding: '10px 20px', borderRadius: 50,
                border: 'none',
                background: '#fbeed8', color: '#d68e3e',
                fontSize: 12, fontWeight: 800, cursor: 'pointer',
                fontFamily: '"Alpineo", "Tajawal", sans-serif',
                transition: 'transform 0.15s, box-shadow 0.15s',
                boxShadow: '0 1px 3px rgba(214,142,62,0.14)',
              }}
                onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = '0 4px 10px rgba(214,142,62,0.25)'; }}
                onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 1px 3px rgba(214,142,62,0.14)'; }}>
                Log in <ArrowRight style={{ width: 14, height: 14 }} />
              </button>
            </div>
          </div>

          {/* RIGHT — floating photos (auto-slideshow) */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, minWidth: 0 }}>
            {visible.map((src, i) => (
              <div key={i} className="prop-card" style={{ animationDelay: FLOAT_DELAYS[i] }}>
                <img src={src} alt={`عقار ${i + 1}`}
                  style={{ opacity: fade ? 1 : 0, transition: 'opacity 0.4s ease' }}
                  onError={e => { (e.currentTarget as HTMLImageElement).style.opacity = '0'; }} />
              </div>
            ))}
          </div>
        </main>

        {/* ── Footer ── */}
        <footer style={{
          padding: '12px 24px', borderTop: '1px solid #f4f4f4',
          textAlign: 'center', fontSize: 11, color: '#ccc', direction: 'rtl', flexShrink: 0,
        }}>
          PayFlow Ahmed — نظام إدارة العقارات السكنية
        </footer>
      </div>
    </>
  );
}
