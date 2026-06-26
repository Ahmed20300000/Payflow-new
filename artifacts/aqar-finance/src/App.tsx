import { useState, useEffect, useRef } from 'react';
import { Switch, Route, Router as WouterRouter, Link, useLocation } from 'wouter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster, toast } from 'sonner';
import Dashboard from '@/pages/Dashboard';
import HomePage from '@/pages/Home';
import Tenants from '@/pages/Tenants';
import Payments from '@/pages/Payments';
import Properties from '@/pages/Properties';
import Chat from '@/pages/Chat';
import CostCenters from '@/pages/CostCenters';
import Documents from '@/pages/Documents';
import SmartImport from '@/pages/SmartImport';
import PayflowAI from '@/pages/PayflowAI';
import LandingPage from '@/pages/LandingPage';
import AhmedBusinessRevenues from '@/pages/AhmedBusinessRevenues';
import LoanObligations from '@/pages/LoanObligations';
import SmartDocs from '@/pages/SmartDocs';
import SmartDocsFinancials from '@/pages/SmartDocsFinancials';
import Beneficiaries from '@/pages/Beneficiaries';
import BackupMigration from '@/pages/BackupMigration';
import PropertyManagementHub from '@/pages/PropertyManagementHub';
import FinanceHub from '@/pages/FinanceHub';
import PropertyDevelopment from '@/pages/PropertyDevelopment';
import StageView from '@/pages/property-dev/StageView';
import SectionView from '@/pages/property-dev/SectionView';
import ElementDetail from '@/pages/property-dev/ElementDetail';
import PhotoInbox from '@/pages/property-dev/PhotoInbox';
import AuditLog from '@/pages/property-dev/AuditLog';
import DriveSettings from '@/pages/DriveSettings';
import Notifications from '@/pages/Notifications';
import DuplicateReceipts from '@/pages/DuplicateReceipts';
import { AppLockGate, AppLockMenu } from '@/components/AppLockGate';
import { useAiAvatar } from '@/lib/aiAvatar';
import {
  Building2, Wallet, HardHat,
  LayoutDashboard, FileStack, UsersRound, MessageSquare,
  Sparkles, BrainCircuit, DatabaseBackup, HardDrive,
  ChevronLeft, ChevronRight, Sun, Moon,
  LogOut, X, Home, MoreHorizontal, Bell, Loader2,
} from 'lucide-react';
import { useInboxAutoSort, useAutoSortStatus } from '@/lib/useAutoSort';
import { useReceiptAutoSort, useReceiptSortStatus } from '@/lib/useReceiptSort';
import {
  hasExistingData, migrationDismissed, dismissMigration,
  migrationIncomplete, markMigrationIncomplete, clearMigrationIncomplete,
  readBackupFile, migrateFromBundle, rollbackTo, purgeDiscardedKeys,
  CATEGORY_LABELS_AR,
  type BackupBundle, type CategoryCounts, type MigrationReport, MigrationError,
} from '@/lib/dataBackup';
import { computeRentDueNotifications, getNotifyWindow } from '@/lib/notifications';

// Pages that belong to the "Document Management System" section. Layout uses
// this to show the docs-specific footer and to expand the content area to
// fill the screen on tablets/laptops (no 1120px clamp).
const DOC_SECTION_PATHS = ['/smart-docs', '/smart-docs-financials', '/beneficiaries'];
function isDocSectionPath(p: string): boolean {
  return DOC_SECTION_PATHS.some((d) => p === d || p.startsWith(d + '/'));
}

const queryClient = new QueryClient();

// ── Breakpoint hook ──────────────────────────────────────────────────────────
function useBreakpoint() {
  const [width, setWidth] = useState(typeof window !== 'undefined' ? window.innerWidth : 1280);
  useEffect(() => {
    const handler = () => setWidth(window.innerWidth);
    window.addEventListener('resize', handler);
    return () => window.removeEventListener('resize', handler);
  }, []);
  return {
    isMobile: width < 768,
    isTablet: width >= 768 && width < 1024,
    isDesktop: width >= 1024,
    width,
  };
}

// ── Nav structure (bilingual) ────────────────────────────────────────────────
// The app is organized into exactly THREE primary sections. Each primary item
// owns a set of legacy/deep-link paths so it highlights correctly no matter
// which underlying route is showing.
interface NavLeaf {
  path: string;
  label: string;
  labelEn: string;
  icon: any;
}
interface PrimaryNav extends NavLeaf {
  key: string;
  paths: string[]; // all routes that belong to this section (for active state)
}

const PRIMARY_NAV: PrimaryNav[] = [
  {
    key: 'realestate',
    path: '/property-management',
    label: 'إدارة العقارات',
    labelEn: 'Property Management',
    icon: Building2,
    paths: ['/property-management', '/properties', '/tenants', '/documents', '/units', '/contracts'],
  },
  {
    key: 'finance',
    path: '/finance',
    label: 'الإيرادات والمصروفات',
    labelEn: 'Income & Expenses',
    icon: Wallet,
    paths: ['/finance', '/payments', '/business-revenues', '/loan-obligations', '/bank-statements', '/cost-centers', '/duplicate-receipts'],
  },
  {
    key: 'development',
    path: '/property-development',
    label: 'تطوير العقار',
    labelEn: 'Property Development',
    icon: HardHat,
    paths: ['/property-development'],
  },
];

// Secondary destinations live behind a "More" surface (sidebar group on desktop,
// bottom-sheet on mobile). They stay as standalone routes for compatibility.
const MORE_NAV: NavLeaf[] = [
  { path: '/',                      label: 'الرئيسية',           labelEn: 'Home',                   icon: Home },
  { path: '/dashboard',             label: 'لوحة التحكم',        labelEn: 'Dashboard',              icon: LayoutDashboard },
  { path: '/notifications',         label: 'إشعارات النظام',     labelEn: 'Notifications',          icon: Bell },
  { path: '/smart-docs',            label: 'المستندات الشاملة',  labelEn: 'Smart Docs',             icon: FileStack },
  { path: '/smart-docs-financials', label: 'المعاملات المالية',  labelEn: 'Financial Transactions', icon: Wallet },
  { path: '/beneficiaries',         label: 'المستفيدين',          labelEn: 'Beneficiaries',          icon: UsersRound },
  { path: '/chat',                  label: 'الرسائل',             labelEn: 'Messages',               icon: MessageSquare },
  { path: '/smart-import',          label: 'الاستيراد الذكي',     labelEn: 'Smart Import',           icon: Sparkles },
  { path: '/payflow-ai',            label: 'PayFlow AI',          labelEn: 'PayFlow AI',             icon: BrainCircuit },
  { path: '/backup',                label: 'النسخ الاحتياطي',     labelEn: 'Backup & Migration',     icon: DatabaseBackup },
  { path: '/drive-settings',        label: 'ربط Google Drive',    labelEn: 'Google Drive',           icon: HardDrive },
];

// Which primary section (if any) owns the current location.
function activePrimaryKey(location: string): string | null {
  for (const p of PRIMARY_NAV) {
    if (p.paths.some((pp) => location === pp || location.startsWith(pp + '/'))) return p.key;
  }
  return null;
}

// ── Sidebar ─────────────────────────────────────────────────────────────────
function Sidebar({
  dark, setDark, collapsed, setCollapsed, onClose, onGoHome,
}: {
  dark: boolean; setDark: (v: boolean) => void;
  collapsed: boolean; setCollapsed: (v: boolean) => void;
  onClose?: () => void; onGoHome?: () => void;
}) {
  const [location] = useLocation();
  const bg       = dark ? '#18181b' : '#ffffff';
  const border   = dark ? '#27272a' : '#e8e8ec';
  const tc       = dark ? '#f4f4f5' : '#2a2a2e';
  const lc       = dark ? '#a1a1aa' : '#8a8a8a';
  const activeBg = dark ? '#27272a' : '#f4f4f5';
  const hoverBg  = dark ? '#1f1f22' : '#f9f9fb';
  const inputBg  = dark ? '#27272a' : '#f4f4f5';
  const W = collapsed ? 68 : 264;

  const activeKey = activePrimaryKey(location);

  return (
    <aside style={{
      width: W, minWidth: W, maxWidth: W,
      height: '100vh', position: 'sticky', top: 0,
      background: bg, borderLeft: `1px solid ${border}`,
      display: 'flex', flexDirection: 'column',
      transition: 'width 0.22s cubic-bezier(.4,0,.2,1)',
      overflow: 'hidden', flexShrink: 0, zIndex: 30,
      fontFamily: "'Cairo','Plus Jakarta Sans',sans-serif",
    }} dir="rtl">

      {/* Logo + collapse */}
      <div style={{ padding: '18px 14px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderBottom: `1px solid ${border}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: collapsed ? 0 : 10, overflow: 'hidden', flex: 1, justifyContent: collapsed ? 'center' : 'flex-start' }}>
          <div style={{ width: 36, height: 36, borderRadius: 10, background: dark ? '#3b2e63' : '#ede9fe', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Building2 style={{ width: 18, height: 18, color: dark ? '#c4b5fd' : '#6d28d9' }} />
          </div>
          {!collapsed && (
            <div style={{ overflow: 'hidden', fontFamily: "'Plus Jakarta Sans','Cairo',sans-serif" }}>
              <p style={{ fontSize: 16, fontWeight: 800, lineHeight: 1.2, whiteSpace: 'nowrap', letterSpacing: '-0.3px', margin: 0 }}>
                <span style={{ color: dark ? '#a1a1aa' : '#6b6b6b' }}>Pay</span><span style={{ color: tc }}>Flow</span>
              </p>
              <p style={{ fontSize: 9.5, color: lc, whiteSpace: 'nowrap', margin: 0, letterSpacing: '0.3px' }}>Property Manager</p>
            </div>
          )}
        </div>
        {!collapsed && (
          <button onClick={() => setCollapsed(true)} style={{ padding: 6, borderRadius: 8, border: 'none', background: inputBg, cursor: 'pointer', display: 'flex', flexShrink: 0 }}>
            <ChevronRight style={{ width: 14, height: 14, color: lc }} />
          </button>
        )}
        {/* Close button for mobile overlay */}
        {onClose && !collapsed && (
          <button onClick={onClose} style={{ padding: 6, borderRadius: 8, border: 'none', background: inputBg, cursor: 'pointer', display: 'flex', flexShrink: 0, marginRight: 4 }}>
            <X style={{ width: 14, height: 14, color: lc }} />
          </button>
        )}
      </div>

      {/* Expand button (collapsed) */}
      {collapsed && (
        <button onClick={() => setCollapsed(false)} style={{ margin: '10px auto', padding: 8, borderRadius: 8, border: 'none', background: inputBg, cursor: 'pointer', display: 'flex' }}>
          <ChevronLeft style={{ width: 14, height: 14, color: lc }} />
        </button>
      )}

      {/* Nav */}
      <nav style={{ flex: 1, overflowY: 'auto', padding: '8px 8px' }}>
        <>
            {/* Primary sections */}
            <div style={{ marginBottom: 18 }}>
              {!collapsed && (
                <div style={{ padding: '0 8px 6px', display: 'flex', alignItems: 'baseline', gap: 6 }}>
                  <p style={{ fontSize: 10, fontWeight: 700, color: lc, letterSpacing: 0.3, fontFamily: "'Cairo',sans-serif" }}>الأقسام الرئيسية</p>
                  <p style={{ fontSize: 9, color: lc, opacity: 0.6, fontFamily: "'Plus Jakarta Sans',sans-serif" }}>Main</p>
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {PRIMARY_NAV.map(item => (
                  <NavItem key={item.key} item={item} active={activeKey === item.key} collapsed={collapsed} tc={tc} lc={lc} activeBg={activeBg} hoverBg={hoverBg} onClose={onClose} />
                ))}
              </div>
            </div>

            {/* More */}
            <div style={{ marginBottom: 18 }}>
              {!collapsed && (
                <div style={{ padding: '0 8px 6px', display: 'flex', alignItems: 'baseline', gap: 6 }}>
                  <p style={{ fontSize: 10, fontWeight: 700, color: lc, letterSpacing: 0.3, fontFamily: "'Cairo',sans-serif" }}>المزيد</p>
                  <p style={{ fontSize: 9, color: lc, opacity: 0.6, fontFamily: "'Plus Jakarta Sans',sans-serif" }}>More</p>
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {MORE_NAV.map(item => (
                  <NavItem key={item.path} item={item} active={location === item.path} collapsed={collapsed} tc={tc} lc={lc} activeBg={activeBg} hoverBg={hoverBg} onClose={onClose} />
                ))}
              </div>
            </div>
        </>
      </nav>

      {/* Go Home button */}
      {onGoHome && (
        <div style={{ padding: '0 8px 6px' }}>
          <button onClick={onGoHome} title="الواجهة الرئيسية" style={{
            width: '100%', display: 'flex', alignItems: 'center',
            gap: collapsed ? 0 : 10, justifyContent: collapsed ? 'center' : 'flex-start',
            padding: collapsed ? '10px 0' : '9px 10px',
            borderRadius: 10, border: 'none', background: hoverBg,
            cursor: 'pointer', color: lc, fontFamily: "'Cairo',sans-serif",
            transition: 'background 0.12s',
          }}
          onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.background = activeBg}
          onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.background = hoverBg}
          >
            <Home style={{ width: 16, height: 16, flexShrink: 0 }} />
            {!collapsed && (
              <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2, textAlign: 'right' }}>
                <span style={{ fontSize: 13, whiteSpace: 'nowrap', fontFamily: "'Cairo',sans-serif" }}>الواجهة</span>
                <span style={{ fontSize: 9, opacity: 0.5, fontFamily: "'Plus Jakarta Sans',sans-serif" }}>Home</span>
              </div>
            )}
          </button>
        </div>
      )}

      {/* Bottom */}
      <div style={{ borderTop: `1px solid ${border}`, padding: '12px 8px' }}>
        {/* Mode toggle */}
        <div style={{ display: 'flex', gap: 6, marginBottom: 10, justifyContent: collapsed ? 'center' : 'flex-start' }}>
          {collapsed ? (
            <button onClick={() => setDark(!dark)} title={dark ? 'Light mode' : 'Dark mode'} style={{ padding: 8, borderRadius: 8, border: `1px solid ${border}`, background: inputBg, cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
              {dark ? <Sun style={{ width: 14, height: 14, color: '#facc15' }} /> : <Moon style={{ width: 14, height: 14, color: lc }} />}
            </button>
          ) : (
            <div style={{ display: 'flex', background: inputBg, borderRadius: 10, padding: 3, gap: 2, flex: 1 }}>
              <button onClick={() => setDark(false)} style={{ flex: 1, padding: '6px 6px', borderRadius: 8, border: 'none', background: !dark ? bg : 'transparent', color: !dark ? tc : lc, cursor: 'pointer', fontSize: 11, fontWeight: !dark ? 700 : 400, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, boxShadow: !dark ? '0 1px 3px rgba(0,0,0,0.1)' : 'none', transition: 'all 0.15s', fontFamily: "'Cairo',sans-serif" }}>
                <Sun style={{ width: 11, height: 11 }} /> صباحي
              </button>
              <button onClick={() => setDark(true)} style={{ flex: 1, padding: '6px 6px', borderRadius: 8, border: 'none', background: dark ? '#3f3f46' : 'transparent', color: dark ? '#f4f4f5' : lc, cursor: 'pointer', fontSize: 11, fontWeight: dark ? 700 : 400, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, transition: 'all 0.15s', fontFamily: "'Cairo',sans-serif" }}>
                <Moon style={{ width: 11, height: 11 }} /> ليلي
              </button>
            </div>
          )}
        </div>

        {/* App security (lock / change password) */}
        <div style={{ display: 'flex', justifyContent: collapsed ? 'center' : 'stretch', marginBottom: 10 }}>
          <AppLockMenu collapsed={collapsed} />
        </div>

        {/* User card */}
        {!collapsed ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 10, background: inputBg }}>
            <div style={{ width: 32, height: 32, borderRadius: 16, background: '#ede9fe', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontSize: 13, fontWeight: 700, color: '#6d28d9', fontFamily: "'Cairo',sans-serif" }}>أ</div>
            <div style={{ flex: 1, overflow: 'hidden' }}>
              <p style={{ fontSize: 12, fontWeight: 700, color: tc, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontFamily: "'Cairo',sans-serif" }}>أحمد — المالك</p>
              <p style={{ fontSize: 10, color: lc, whiteSpace: 'nowrap', fontFamily: "'Plus Jakarta Sans',sans-serif" }}>Property Manager</p>
            </div>
            <LogOut style={{ width: 13, height: 13, color: lc, flexShrink: 0 }} />
          </div>
        ) : (
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <div title="أحمد — المالك" style={{ width: 32, height: 32, borderRadius: 16, background: '#ede9fe', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700, color: '#6d28d9', fontFamily: "'Cairo',sans-serif" }}>أ</div>
          </div>
        )}
      </div>
    </aside>
  );
}

// ── NavItem ──────────────────────────────────────────────────────────────────
function NavItem({ item, active, collapsed, tc, lc, activeBg, hoverBg, onClose }: any) {
  return (
    <Link href={item.path} onClick={onClose}>
      <div
        title={collapsed ? `${item.label} · ${item.labelEn}` : undefined}
        style={{
          display: 'flex', alignItems: 'center',
          gap: collapsed ? 0 : 10,
          padding: collapsed ? '10px 0' : '9px 10px',
          justifyContent: collapsed ? 'center' : 'flex-start',
          borderRadius: 10, cursor: 'pointer',
          background: active ? activeBg : 'transparent',
          color: active ? tc : lc,
          fontWeight: active ? 700 : 500,
          borderRight: active ? `3px solid ${tc}` : '3px solid transparent',
          transition: 'background 0.12s, color 0.12s',
          userSelect: 'none',
        }}
        onMouseEnter={e => { if (!active) (e.currentTarget as HTMLDivElement).style.background = hoverBg; }}
        onMouseLeave={e => { if (!active) (e.currentTarget as HTMLDivElement).style.background = 'transparent'; }}
      >
        <item.icon style={{ width: 16, height: 16, flexShrink: 0, color: '#9a9a9a' }} />
        {!collapsed && (
          <div style={{ overflow: 'hidden', display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
            <span style={{ fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontFamily: "'Cairo',sans-serif" }}>{item.label}</span>
            <span style={{ fontSize: 9, opacity: 0.5, fontFamily: "'Plus Jakarta Sans',sans-serif", fontWeight: 400 }}>{item.labelEn}</span>
          </div>
        )}
      </div>
    </Link>
  );
}

// ── Floating Chat Button ─────────────────────────────────────────────────────
function FloatingChatButton({ dark, isMobile }: { dark: boolean; isMobile: boolean }) {
  const [location, navigate] = useLocation();
  const isOnAI = location === '/payflow-ai';
  const border = dark ? '#3f3f46' : '#d8d8d8';
  const bg = dark ? '#18181b' : '#ffffff';
  const tc = dark ? '#f4f4f5' : '#1f1f1f';
  const { src: aiSrc } = useAiAvatar();

  if (isOnAI) return null;

  // On mobile the fixed bottom nav occupies the bottom strip, so lift the FAB
  // above it (and the safe-area inset). On desktop keep it in the corner.
  const bottom = isMobile
    ? 'calc(var(--bottom-nav-h) + var(--safe-bottom) + 14px)'
    : 28;
  const right = isMobile ? 16 : 28;

  return (
    <button
      dir="ltr"
      onClick={() => navigate('/payflow-ai')}
      title="PayFlow AI"
      style={{
        position: 'fixed', bottom, right, zIndex: 100,
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '4px 15px 4px 4px', borderRadius: 999,
        border: `2px solid ${border}`,
        cursor: 'pointer',
        boxShadow: '0 4px 20px rgba(0,0,0,0.22)',
        background: bg,
        transition: 'transform 0.18s, box-shadow 0.18s',
        fontFamily: "'Plus Jakarta Sans','Cairo',sans-serif",
      }}
      onMouseEnter={e => {
        (e.currentTarget as HTMLButtonElement).style.transform = 'scale(1.06)';
        (e.currentTarget as HTMLButtonElement).style.boxShadow = '0 6px 28px rgba(0,0,0,0.30)';
      }}
      onMouseLeave={e => {
        (e.currentTarget as HTMLButtonElement).style.transform = 'scale(1)';
        (e.currentTarget as HTMLButtonElement).style.boxShadow = '0 4px 20px rgba(0,0,0,0.22)';
      }}
    >
      <img src={aiSrc} alt="PayFlow AI" style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover', display: 'block', flexShrink: 0 }} />
      <span style={{ fontSize: 14, fontWeight: 700, color: tc, letterSpacing: '-0.2px' }}>Chat</span>
    </button>
  );
}

// ── Bottom navigation (mobile) ───────────────────────────────────────────────
// Lives OUTSIDE the inverted content shell, so it manages dark mode natively via
// the `dark` boolean (mirroring the Sidebar tokens). Fixed to the bottom and
// safe-area aware. Five slots: Home + the three primary sections + "More".
function BottomNav({ dark, onMore, moreOpen }: { dark: boolean; onMore: () => void; moreOpen: boolean }) {
  const [location] = useLocation();
  const activeKey = activePrimaryKey(location);

  const bg = dark ? '#18181b' : '#ffffff';
  const border = dark ? '#27272a' : '#e8e8ec';
  const lc = dark ? '#8a8a8a' : '#9a9a9a';
  const ac = dark ? '#f4f4f5' : '#1f1f1f';

  const items = [
    { key: 'home',        label: 'الرئيسية', icon: Home,      href: '/',                     active: location === '/' && !moreOpen },
    { key: 'realestate',  label: 'العقارات', icon: Building2, href: '/property-management',   active: activeKey === 'realestate' && !moreOpen },
    { key: 'finance',     label: 'المالية',  icon: Wallet,    href: '/finance',              active: activeKey === 'finance' && !moreOpen },
    { key: 'development', label: 'التطوير',  icon: HardHat,   href: '/property-development',  active: activeKey === 'development' && !moreOpen },
  ];

  return (
    <nav
      dir="rtl"
      style={{
        position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 60,
        height: 'calc(var(--bottom-nav-h) + var(--safe-bottom))',
        paddingBottom: 'var(--safe-bottom)',
        background: bg, borderTop: `1px solid ${border}`,
        display: 'flex', alignItems: 'stretch',
        boxShadow: '0 -2px 14px rgba(0,0,0,0.07)',
        fontFamily: "'Cairo',sans-serif",
      }}
    >
      {items.map((it) => (
        <Link key={it.key} href={it.href} style={{ flex: 1, display: 'flex', textDecoration: 'none' }}>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, height: '100%', color: it.active ? ac : lc, cursor: 'pointer' }}>
            <it.icon style={{ width: 21, height: 21 }} />
            <span style={{ fontSize: 10, fontWeight: it.active ? 800 : 600 }}>{it.label}</span>
          </div>
        </Link>
      ))}
      <button
        onClick={onMore}
        style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, height: '100%', background: 'transparent', border: 'none', cursor: 'pointer', color: moreOpen ? ac : lc, fontFamily: 'inherit' }}
      >
        <MoreHorizontal style={{ width: 21, height: 21 }} />
        <span style={{ fontSize: 10, fontWeight: moreOpen ? 800 : 600 }}>المزيد</span>
      </button>
    </nav>
  );
}

// ── More sheet (mobile) ──────────────────────────────────────────────────────
// Bottom-sheet listing the secondary destinations + theme toggle. Also lives
// outside the content shell → native dark tokens.
function MoreSheet({ dark, setDark, onClose }: { dark: boolean; setDark: (v: boolean) => void; onClose: () => void }) {
  const [location] = useLocation();
  const bg = dark ? '#18181b' : '#ffffff';
  const border = dark ? '#27272a' : '#e8e8ec';
  const tc = dark ? '#f4f4f5' : '#1f1f1f';
  const lc = dark ? '#a1a1aa' : '#8a8a8a';
  const tileBg = dark ? '#27272a' : '#f5f5f7';
  const activeBg = dark ? '#3f3f46' : '#ececec';

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 80, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(2px)' }} />
      <div
        dir="rtl"
        style={{
          position: 'relative', background: bg,
          borderTopLeftRadius: 22, borderTopRightRadius: 22,
          padding: '12px 14px calc(18px + var(--safe-bottom))',
          maxHeight: '82vh', overflowY: 'auto',
          boxShadow: '0 -8px 30px rgba(0,0,0,0.28)',
          fontFamily: "'Cairo',sans-serif",
        }}
      >
        {/* Grab handle */}
        <div style={{ width: 40, height: 4, borderRadius: 3, background: border, margin: '2px auto 14px' }} />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: tc }}>المزيد</h3>
          <button onClick={onClose} style={{ padding: 6, borderRadius: 8, border: 'none', background: tileBg, cursor: 'pointer', display: 'flex' }}>
            <X style={{ width: 16, height: 16, color: lc }} />
          </button>
        </div>

        {/* Theme toggle */}
        <div style={{ display: 'flex', background: tileBg, borderRadius: 12, padding: 3, gap: 2, marginBottom: 14 }}>
          <button onClick={() => setDark(false)} style={{ flex: 1, padding: '9px 6px', borderRadius: 9, border: 'none', background: !dark ? bg : 'transparent', color: !dark ? tc : lc, cursor: 'pointer', fontSize: 12.5, fontWeight: !dark ? 700 : 500, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, fontFamily: 'inherit', boxShadow: !dark ? '0 1px 3px rgba(0,0,0,0.12)' : 'none' }}>
            <Sun style={{ width: 13, height: 13 }} /> صباحي
          </button>
          <button onClick={() => setDark(true)} style={{ flex: 1, padding: '9px 6px', borderRadius: 9, border: 'none', background: dark ? '#3f3f46' : 'transparent', color: dark ? '#f4f4f5' : lc, cursor: 'pointer', fontSize: 12.5, fontWeight: dark ? 700 : 500, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, fontFamily: 'inherit' }}>
            <Moon style={{ width: 13, height: 13 }} /> ليلي
          </button>
        </div>

        {/* App security (lock / change password) */}
        <div style={{ marginBottom: 14 }}>
          <AppLockMenu onAction={onClose} />
        </div>

        {/* Secondary destinations */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          {MORE_NAV.map((item) => {
            const active = location === item.path;
            return (
              <Link key={item.path} href={item.path} onClick={onClose} style={{ textDecoration: 'none' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 12px', borderRadius: 12, background: active ? activeBg : tileBg, cursor: 'pointer' }}>
                  <item.icon style={{ width: 18, height: 18, color: active ? tc : lc, flexShrink: 0 }} />
                  <div style={{ overflow: 'hidden', lineHeight: 1.25 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: tc, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</div>
                    <div style={{ fontSize: 8.5, color: lc, fontFamily: "'Plus Jakarta Sans',sans-serif", whiteSpace: 'nowrap' }}>{item.labelEn}</div>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── Notifications bell (mobile top bar) ──────────────────────────────────────
// Links to /notifications with a live badge = rent dues within the "نبّهني قبل"
// window. Lavender chip (pastel accent → preserved by the dark override layer).
function NotifBell() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const recompute = () => {
      try {
        const w = getNotifyWindow();
        setCount(computeRentDueNotifications().filter((n) => n.daysRemaining <= w).length);
      } catch {
        setCount(0);
      }
    };
    recompute();
    window.addEventListener('focus', recompute);
    window.addEventListener('aqar:notif-changed', recompute);
    return () => {
      window.removeEventListener('focus', recompute);
      window.removeEventListener('aqar:notif-changed', recompute);
    };
  }, []);
  return (
    <Link href="/notifications" style={{ textDecoration: 'none' }} aria-label="إشعارات النظام">
      <div style={{ position: 'relative', width: 36, height: 36, borderRadius: 10, background: '#ede9fe', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Bell style={{ width: 17, height: 17, color: '#6d28d9' }} />
        {count > 0 && (
          <span style={{ position: 'absolute', top: -3, insetInlineEnd: -3, minWidth: 16, height: 16, padding: '0 4px', borderRadius: 999, background: '#ef4444', color: '#fff', fontSize: 9.5, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: "'Plus Jakarta Sans',sans-serif" }}>{count}</span>
        )}
      </div>
    </Link>
  );
}

// ── Background auto-sort ──────────────────────────────────────────────────────
// Mounted once inside Layout (every internal/authenticated route, never the
// public landing — running AI over property data pre-login would leak PII). It
// keeps the property-development photo sort running in the background as the
// owner moves between pages, and shows a small floating chip so they can see
// progress even when they're not on the development screen.
// A single floating progress pill. Rendered OUTSIDE .app-content-shell so the
// dark-override CSS never touches it — colors come from the dark flag directly.
function ProgressChip({ dark, label, title, done, total }: { dark: boolean; label: string; title: string; done: number; total: number }) {
  const bg     = dark ? '#18181b' : '#ffffff';
  const tc     = dark ? '#f4f4f5' : '#27272a';
  const sub    = dark ? '#a1a1aa' : '#71717a';
  const border = dark ? '#3f3f46' : '#e8e8ec';
  return (
    <div
      dir="rtl"
      title={title}
      style={{
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '8px 14px', borderRadius: 999,
        background: bg, border: `1px solid ${border}`,
        boxShadow: '0 6px 20px rgba(0,0,0,0.18)',
        fontFamily: "'Cairo',sans-serif", maxWidth: 'calc(100vw - 32px)',
      }}
    >
      <Loader2 style={{ width: 15, height: 15, color: '#6366f1', animation: 'spin 1s linear infinite', flexShrink: 0 }} />
      <span style={{ fontSize: 12.5, fontWeight: 800, color: tc, whiteSpace: 'nowrap' }}>{label}</span>
      <span style={{ fontSize: 12.5, fontWeight: 700, color: sub, direction: 'ltr' }}>{done}/{total}</span>
    </div>
  );
}

function BackgroundAutoSort({ dark, isMobile, hidden }: { dark: boolean; isMobile: boolean; hidden?: boolean }) {
  // Hooks run unconditionally (scheduling must never stop) — only the chips are
  // conditionally rendered below. Two independent background engines:
  //   1. property-development inbox photo sort
  //   2. transfer-receipt AI processing (bulk upload → background fill)
  useInboxAutoSort();
  useReceiptAutoSort();
  const sortStatus    = useAutoSortStatus();
  const receiptStatus = useReceiptSortStatus();

  const chips: { key: string; label: string; title: string; done: number; total: number }[] = [];
  if (sortStatus.running && sortStatus.total > 0) {
    chips.push({ key: 'sort', label: 'جارٍ الفرز التلقائي…', title: 'يتم فرز صور التطوير تلقائياً في الخلفية', done: sortStatus.done, total: sortStatus.total });
  }
  if (receiptStatus.running && receiptStatus.total > 0) {
    chips.push({ key: 'receipt', label: 'جارٍ معالجة الإيصالات…', title: 'يتم تحليل إيصالات التحويل بالذكاء الاصطناعي في الخلفية', done: receiptStatus.done, total: receiptStatus.total });
  }
  if (hidden || chips.length === 0) return null;

  return (
    <div
      style={{
        position: 'fixed', left: '50%', transform: 'translateX(-50%)',
        // Lifted above the corner FABs (Chat / music) on mobile so the centered
        // chips never overlap them; centered at the bottom on desktop.
        bottom: isMobile ? 'calc(var(--bottom-nav-h) + var(--safe-bottom) + 76px)' : 24,
        zIndex: 90,
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
      }}
    >
      {chips.map((c) => (
        <ProgressChip key={c.key} dark={dark} label={c.label} title={c.title} done={c.done} total={c.total} />
      ))}
    </div>
  );
}

// ── Layout ──────────────────────────────────────────────────────────────────
function Layout({ children, dark, setDark, onGoHome }: { children: React.ReactNode; dark: boolean; setDark: (v: boolean) => void; onGoHome?: () => void }) {
  const { isMobile, isTablet } = useBreakpoint();
  const [location] = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  // The Document Management section (المستندات الشاملة + المستفيدين) needs to
  // span the full screen width and rebrand the footer.
  const isDocsSection = isDocSectionPath(location);
  // The finance section (إيصالات التحويل، كشوف الحسابات، الإيرادات …) has wide
  // data tables that should use the full available width instead of being
  // capped at 1120px and centered (which left empty side margins). Keeps the
  // normal .page-content padding — only the width cap is lifted. Derived from
  // the canonical PRIMARY_NAV finance path list so it also covers the legacy
  // deep-link routes (/payments, /cost-centers, /loan-obligations, …), not just
  // /finance/:tab — otherwise width would jump between FinanceHub tabs and their
  // standalone-route equivalents.
  const isFinanceSection = activePrimaryKey(location) === 'finance';

  // Auto-collapse on tablet, auto-expand on desktop
  useEffect(() => {
    if (isTablet) setCollapsed(true);
    if (!isTablet && !isMobile) setCollapsed(false);
  }, [isTablet, isMobile]);

  // Close the mobile "More" sheet whenever we leave mobile or navigate.
  useEffect(() => { setMoreOpen(false); }, [location, isMobile]);

  // Bootstrap server-backed data (beneficiaries) once on app load. Migrates
  // any pre-existing localStorage entries into the database, then refreshes
  // the local cache from the server so SmartDocs autocomplete + findByName
  // see persisted data even after Safari ITP wipes localStorage.
  useEffect(() => {
    import('@/lib/beneficiaries').then(({ bootstrapBeneficiaries }) => {
      bootstrapBeneficiaries().catch((e) => {
        console.warn('[app] beneficiaries bootstrap failed', e);
      });
    });
  }, []);

  // Outer shell color — sits OUTSIDE the content shell, so it must use the real
  // dark color when dark=true (the strip behind/around the sidebar the user sees
  // as the "dark page background").
  const outerBg  = dark ? '#0a0a0a' : '#ffffff';

  // Inner layout colors — these elements (mobile top bar, <main>, footer) live
  // INSIDE `.app-content-shell`, whose dark-mode attribute selectors flip the
  // React-serialized inline rgb() values. So always write LIGHT-theme literals
  // here; the override layer turns them dark at render time.
  const tc       = '#2a2a2e';
  const headerBg = '#ffffff';
  const border   = '#e8e8ec';

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: outerBg }}>

      {/* Desktop / Tablet sidebar */}
      {!isMobile && (
        <div style={{ flexShrink: 0 }}>
          <Sidebar dark={dark} setDark={setDark} collapsed={collapsed} setCollapsed={setCollapsed} onGoHome={onGoHome} />
        </div>
      )}

      {/* Main area — dark mode flips colors via .app-content-shell[data-theme="dark"] */}
      <div data-theme={dark ? 'dark' : 'light'} className="app-content-shell" style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, overflow: 'hidden', background: '#ffffff', color: tc }}>

        {/* Mobile top bar */}
        {isMobile && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 16px', paddingTop: 'var(--safe-top)', height: 'calc(54px + var(--safe-top))', background: headerBg, borderBottom: `1px solid ${border}`, position: 'sticky', top: 0, zIndex: 20, flexShrink: 0 }} dir="rtl">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {/* Mobile top bar lives inside the shell — write light literals. */}
              <div style={{ width: 28, height: 28, borderRadius: 8, background: '#ede9fe', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Building2 style={{ width: 14, height: 14, color: '#6d28d9' }} />
              </div>
              <div style={{ fontFamily: "'Plus Jakarta Sans','Cairo',sans-serif" }}>
                <p style={{ fontSize: 14, fontWeight: 800, lineHeight: 1.2, letterSpacing: '-0.3px', margin: 0 }}>
                  <span style={{ color: '#6b6b6b' }}>Pay</span><span style={{ color: tc }}>Flow</span>
                </p>
                <p style={{ fontSize: 9, color: '#8a8a90', margin: 0 }}>Property Manager</p>
              </div>
            </div>
            <NotifBell />
          </div>
        )}

        {/* Page content — docs + finance sections span full width on every
            device; other pages keep the 1120px reading-width clamp. */}
        <main className={isDocsSection ? 'page-content page-content-docs' : 'page-content'} style={{ flex: 1, maxWidth: (isDocsSection || isFinanceSection) ? '100%' : 1120, width: '100%', margin: '0 auto', boxSizing: 'border-box', color: tc, background: '#ffffff' }}>
          {children}
        </main>

        {/* Footer — hidden on mobile (the bottom nav owns that strip). */}
        {!isMobile && (
          <div style={{ padding: '12px 24px', borderTop: `1px solid ${border}`, textAlign: 'center', flexShrink: 0 }} dir="rtl">
            {isDocsSection ? (
              <span style={{ fontSize: 11, color: '#52525b', fontFamily: "'Cairo',sans-serif", fontWeight: 700, letterSpacing: '-0.2px' }}>
                نظام إدارة المستندات
              </span>
            ) : (
              <>
                <span style={{ fontSize: 11, fontFamily: "'Plus Jakarta Sans','Cairo',sans-serif", letterSpacing: '-0.2px' }}>
                  <span style={{ color: '#a1a1a6' }}>Pay</span><span style={{ color: '#52525b', fontWeight: 700 }}>Flow</span>
                </span>
                <span style={{ fontSize: 11, color: '#8a8a90', fontFamily: "'Cairo',sans-serif" }}> — نظام إدارة العقارات السكنية</span>
              </>
            )}
          </div>
        )}
      </div>

      {/* Mobile bottom nav + More sheet */}
      {isMobile && <BottomNav dark={dark} onMore={() => setMoreOpen((v) => !v)} moreOpen={moreOpen} />}
      {isMobile && moreOpen && <MoreSheet dark={dark} setDark={setDark} onClose={() => setMoreOpen(false)} />}

      {/* Background photo auto-sort — runs app-wide (every internal route) so the
          property-dev sort keeps going when the owner navigates away, with a
          floating progress chip. Kept mounted while the mobile More sheet is open
          (so scheduling never stops) but the chip itself hides behind it. */}
      <BackgroundAutoSort dark={dark} isMobile={isMobile} hidden={isMobile && moreOpen} />

      {/* Floating PayFlow AI button — hidden while the mobile More sheet is open
          so it doesn't float above the sheet overlay. */}
      {!(isMobile && moreOpen) && <FloatingChatButton dark={dark} isMobile={isMobile} />}
    </div>
  );
}

// ── Home shell ────────────────────────────────────────────────────────────────
// The PayFlow landing IS the permanent home ("/"). It renders with its own
// self-contained chrome (header / ticker / footer), so instead of wrapping it in
// the standard content-shell Layout (which would duplicate the header and apply
// the dark-override layer to it), we wrap it with just the app navigation: the
// sidebar on desktop/tablet and the bottom nav + More sheet on mobile.
function HomeShell({ dark, setDark, onGoHome }: { dark: boolean; setDark: (v: boolean) => void; onGoHome?: () => void }) {
  const { isMobile, isTablet } = useBreakpoint();
  const [collapsed, setCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    if (isTablet) setCollapsed(true);
    if (!isTablet && !isMobile) setCollapsed(false);
  }, [isTablet, isMobile]);

  const outerBg = dark ? '#0a0a0a' : '#ffffff';

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: outerBg }}>
      {!isMobile && (
        <div style={{ flexShrink: 0 }}>
          <Sidebar dark={dark} setDark={setDark} collapsed={collapsed} setCollapsed={setCollapsed} onGoHome={onGoHome} />
        </div>
      )}

      <div style={{ flex: 1, minWidth: 0, paddingBottom: isMobile ? 'calc(var(--bottom-nav-h) + var(--safe-bottom))' : 0 }}>
        <LandingPage />
      </div>

      {isMobile && <BottomNav dark={dark} onMore={() => setMoreOpen((v) => !v)} moreOpen={moreOpen} />}
      {isMobile && moreOpen && <MoreSheet dark={dark} setDark={setDark} onClose={() => setMoreOpen(false)} />}
      {!(isMobile && moreOpen) && <FloatingChatButton dark={dark} isMobile={isMobile} />}
    </div>
  );
}

// ── Router ──────────────────────────────────────────────────────────────────
function Router({ dark, setDark, lockActive }: { dark: boolean; setDark: (v: boolean) => void; lockActive: boolean }) {
  const [location, navigate] = useLocation();
  const goHome = () => navigate('/');

  // "/" → the PayFlow landing as the permanent home screen. PUBLIC by design:
  // the app-lock password gate is intentionally NOT applied here so the owner
  // sees the landing first (no black password screen on launch). The password is
  // only required when they tap "Log in" (→ /overview) or open any internal route
  // directly — the AppLockGate below wraps every non-landing route.
  if (location === '/') {
    return <HomeShell dark={dark} setDark={setDark} onGoHome={goHome} />;
  }

  return (
    <AppLockGate active={lockActive}>
      <Layout dark={dark} setDark={setDark} onGoHome={goHome}>
        <Switch>
        <Route path="/overview" component={HomePage} />
        <Route path="/dashboard" component={Dashboard} />
        <Route path="/notifications" component={Notifications} />

        {/* Primary section hubs */}
        <Route path="/property-management">{() => <PropertyManagementHub active="properties" />}</Route>
        <Route path="/property-management/:tab">{(p) => <PropertyManagementHub active={p.tab} />}</Route>
        <Route path="/finance">{() => <FinanceHub active="revenues" />}</Route>
        <Route path="/finance/:tab">{(p) => <FinanceHub active={p.tab} />}</Route>
        <Route path="/property-development/inbox" component={PhotoInbox} />
        <Route path="/property-development/audit" component={AuditLog} />
        <Route path="/property-development/element/:elementId">{(p) => <ElementDetail elementId={p.elementId} />}</Route>
        <Route path="/property-development/:stage/:section">{(p) => <SectionView stage={p.stage} section={p.section} />}</Route>
        <Route path="/property-development/:stage">{(p) => <StageView stage={p.stage} />}</Route>
        <Route path="/property-development" component={PropertyDevelopment} />

        {/* Legacy / deep-link routes (kept for compatibility + internal links) */}
        <Route path="/properties" component={Properties} />
        <Route path="/tenants" component={Tenants} />
        <Route path="/payments" component={Payments} />
        <Route path="/business-revenues" component={AhmedBusinessRevenues} />
        <Route path="/loan-obligations" component={LoanObligations} />
        <Route path="/cost-centers" component={CostCenters} />
        <Route path="/duplicate-receipts" component={DuplicateReceipts} />
        <Route path="/documents" component={Documents} />
        <Route path="/smart-docs" component={SmartDocs} />
        <Route path="/smart-docs-financials" component={SmartDocsFinancials} />
        <Route path="/beneficiaries" component={Beneficiaries} />
        <Route path="/chat" component={Chat} />
        <Route path="/smart-import">{() => <SmartImport />}</Route>
        <Route path="/backup" component={BackupMigration} />
        <Route path="/drive-settings" component={DriveSettings} />
        <Route path="/payflow-ai">
          {/* PayFlow AI ships a complete self-contained dark theme, so pass the
              REAL dark state. Its zinc dark palette is absent from the index.css
              override source list, so the override layer leaves it untouched
              (passing dark={false} previously broke it: suggestion buttons got
              darkened to #18181b while their #1a1a1a text stayed dark → black bars). */}
          <PayflowAI dark={dark} />
        </Route>
        <Route>
          <div style={{ textAlign: 'center', padding: 60, opacity: 0.4, fontFamily: "'Cairo',sans-serif" }}>الصفحة غير موجودة · Page Not Found</div>
        </Route>
        </Switch>
      </Layout>
    </AppLockGate>
  );
}

// ── First-launch data migration prompt ───────────────────────────────────────
// Shows only on an origin that holds no PayFlow data yet (e.g. the first visit
// to payflow.art). Lets the user restore the backup file exported from the old
// address so nothing is lost across the domain move.
function MigrationPrompt({ onDone }: { onDone: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rolledBack, setRolledBack] = useState(false);
  const [report, setReport] = useState<MigrationReport | null>(null);
  const [rollbackPoint, setRollbackPoint] = useState<BackupBundle | null>(null);
  const [rollingBack, setRollingBack] = useState(false);

  const skip = () => { dismissMigration(); onDone(); };

  const onPick = async (f: File | null) => {
    if (!f) return;
    setBusy(true); setError(null); setRolledBack(false);
    try {
      const bundle = await readBackupFile(f);
      // This origin was empty at startup (the prompt only shows then), so any
      // keys present now are startup-seeded defaults — replace overwrites them
      // with the real backup instead of merge skipping them. migrateFromBundle
      // also verifies record counts and auto-reverts a hard mid-restore failure.
      const { report: rep, rollbackPoint: rp } = await migrateFromBundle(bundle, 'replace');
      // Only retire the prompt once the import fully verified. On a deficit we
      // keep the prompt live so the user can roll back, AND persist an
      // "incomplete" flag so a reload re-offers the prompt (the in-memory
      // rollback point is lost on reload, but re-importing can still complete
      // the restore) instead of vanishing because hasExistingData() is now true.
      if (rep.ok) { dismissMigration(); clearMigrationIncomplete(); }
      else markMigrationIncomplete();
      setReport(rep);
      setRollbackPoint(rp);
    } catch (e) {
      if (e instanceof MigrationError) {
        setError(e.message);
        setRolledBack(e.rolledBack);
        // If the failure was auto-reverted, the origin is back to its pre-import
        // state and the in-session "try another file" UI handles retry. But if
        // the revert was NOT confirmed (snapshot/rollback itself failed), partial
        // data may now make hasExistingData() true — persist the incomplete flag
        // so a reload still re-offers the recovery prompt instead of stranding
        // the user with a half-restored origin and no way back in.
        if (!e.rolledBack) markMigrationIncomplete();
      } else {
        setError(e instanceof Error ? e.message : 'تعذّر استيراد الملف.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async () => {
    if (!rollbackPoint) return;
    setRollingBack(true); setError(null);
    try {
      const res = await rollbackTo(rollbackPoint);
      setReport(null);
      setRollbackPoint(null);
      setRolledBack(true);
      // A rollback that couldn't rewrite every key is itself incomplete — surface
      // it AND keep the recovery prompt reachable on reload (the in-memory
      // rollback point is gone, but re-importing can still complete the restore).
      // Only clear the incomplete flag when the revert fully succeeded.
      if (res.lsFailed > 0) {
        markMigrationIncomplete();
        setError(`تم التراجع لكن تعذّر استرجاع ${res.lsFailed} عنصرًا — قد تكون سعة التخزين ممتلئة.`);
      } else {
        clearMigrationIncomplete();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذّر التراجع.');
    } finally {
      setRollingBack(false);
    }
  };

  const primaryBtn: React.CSSProperties = {
    width: '100%', padding: '13px 20px', background: '#1f1f1f', color: '#fff',
    border: 'none', borderRadius: 12, fontFamily: "'Cairo',sans-serif",
    fontWeight: 800, fontSize: 14, cursor: 'pointer', marginBottom: 10,
  };
  const ghostBtn: React.CSSProperties = {
    width: '100%', padding: '13px 20px', background: 'transparent', color: '#8a8a8a',
    border: 'none', borderRadius: 12, fontFamily: "'Cairo',sans-serif",
    fontWeight: 700, fontSize: 13, cursor: 'pointer',
  };

  return (
    <div dir="rtl" style={{
      position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(10,10,12,0.72)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      fontFamily: "'Cairo',sans-serif", backdropFilter: 'blur(4px)',
    }}>
      <div style={{
        background: '#ffffff', borderRadius: 18, padding: 28, maxWidth: 480, width: '100%',
        boxShadow: '0 24px 60px rgba(0,0,0,0.4)', textAlign: 'center',
        maxHeight: '90vh', overflowY: 'auto',
      }}>
        <div style={{
          width: 56, height: 56, borderRadius: 14, background: '#1f1f1f', margin: '0 auto 16px',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <DatabaseBackup size={28} color="#ffffff" />
        </div>

        {report ? (
          <>
            <h2 style={{ margin: '0 0 8px', fontSize: 19, fontWeight: 800, color: '#1f1f1f' }}>
              {report.ok ? 'تمت استعادة بياناتك والتحقق منها' : 'اكتملت الاستعادة مع وجود فروقات'}
            </h2>
            <p style={{
              margin: '0 0 16px', fontSize: 13, lineHeight: 1.7,
              color: report.ok ? '#15803d' : '#b45309', fontWeight: 700,
            }}>
              {report.ok
                ? 'جميع السجلات مطابقة للنسخة الاحتياطية.'
                : 'بعض الفئات أقل من النسخة الاحتياطية — راجع الجدول، ويمكنك التراجع.'}
            </p>

            {report.result.lsFailed > 0 && (
              <p style={{ margin: '0 0 14px', fontSize: 13, color: '#b91c1c', lineHeight: 1.7, fontWeight: 700 }}>
                تعذّر حفظ {report.result.lsFailed} عنصرًا — قد تكون سعة التخزين ممتلئة.
              </p>
            )}

            <PromptCategoryReport report={report} />

            {report.ok ? (
              <>
                <button onClick={() => location.reload()} style={{ ...primaryBtn, marginTop: 16 }}>
                  إعادة التحميل وعرض البيانات
                </button>
                {rollbackPoint && (
                  <button onClick={handleRollback} disabled={rollingBack} style={ghostBtn}>
                    {rollingBack ? 'جارٍ التراجع…' : 'التراجع عن الاستيراد'}
                  </button>
                )}
              </>
            ) : (
              <>
                {/* Deficit path: rollback is the safe primary action. Keeping the
                    partial import is allowed but demoted, and only it dismisses
                    the prompt + reloads (rollback returns to the import screen). */}
                {rollbackPoint && (
                  <button
                    onClick={handleRollback}
                    disabled={rollingBack}
                    style={{
                      ...primaryBtn, marginTop: 16,
                      background: '#b91c1c',
                    }}
                  >
                    {rollingBack ? 'جارٍ التراجع…' : 'التراجع واستعادة الحالة السابقة'}
                  </button>
                )}
                <button
                  onClick={() => { dismissMigration(); clearMigrationIncomplete(); location.reload(); }}
                  disabled={rollingBack}
                  style={ghostBtn}
                >
                  المتابعة والاحتفاظ بالبيانات المستوردة
                </button>
              </>
            )}
          </>
        ) : rolledBack ? (
          <>
            <h2 style={{ margin: '0 0 8px', fontSize: 19, fontWeight: 800, color: '#1f1f1f' }}>
              تم التراجع
            </h2>
            <p style={{ margin: '0 0 20px', fontSize: 14, color: '#6a6a6a', lineHeight: 1.7 }}>
              {error || 'أُعيدت البيانات إلى حالتها قبل محاولة الاستيراد. يمكنك المحاولة بملف آخر.'}
            </p>
            <input ref={fileRef} type="file" accept="application/json,.json"
              style={{ display: 'none' }}
              onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
            <button onClick={() => fileRef.current?.click()} disabled={busy} style={primaryBtn}>
              {busy ? 'جارٍ الاستيراد…' : 'محاولة استيراد ملف آخر'}
            </button>
            <button onClick={skip} disabled={busy} style={ghostBtn}>
              البدء بدون بيانات
            </button>
          </>
        ) : (
          <>
            <h2 style={{ margin: '0 0 8px', fontSize: 19, fontWeight: 800, color: '#1f1f1f' }}>
              {migrationIncomplete() ? 'إكمال استيراد بياناتك' : 'مرحبًا بك في PayFlow'}
            </h2>
            <p style={{ margin: '0 0 20px', fontSize: 14, color: '#6a6a6a', lineHeight: 1.7 }}>
              {migrationIncomplete()
                ? 'لم يكتمل استيراد سابق بالكامل. اختر ملف النسخة الاحتياطية مرة أخرى لإكمال استعادة بياناتك دون فقدان.'
                : 'لا توجد بيانات على هذا العنوان بعد. إن كان لديك نسخة احتياطية من الموقع السابق، استوردها الآن لاستعادة كل بياناتك دون أي فقدان.'}
            </p>

            {error && (
              <div style={{
                background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10,
                padding: '10px 12px', color: '#b91c1c', fontSize: 13, marginBottom: 14,
              }}>{error}</div>
            )}

            <input ref={fileRef} type="file" accept="application/json,.json"
              style={{ display: 'none' }}
              onChange={(e) => onPick(e.target.files?.[0] ?? null)} />

            <button onClick={() => fileRef.current?.click()} disabled={busy} style={primaryBtn}>
              {busy ? 'جارٍ الاستيراد والتحقق…' : 'استيراد نسخة احتياطية'}
            </button>
            <button onClick={skip} disabled={busy} style={ghostBtn}>
              البدء بدون بيانات
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// Compact before/after verification table for the first-launch prompt.
function PromptCategoryReport({ report }: { report: MigrationReport }) {
  const order = Object.keys(CATEGORY_LABELS_AR) as (keyof CategoryCounts)[];
  const lost = new Set(report.mismatches.map((m) => m.key));
  const cell: React.CSSProperties = { padding: '7px 10px', fontSize: 12.5, textAlign: 'center' };
  return (
    <div style={{ border: '1px solid #ececec', borderRadius: 12, overflow: 'hidden', textAlign: 'right' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ background: '#fafafa', color: '#6a6a6a' }}>
            <th style={{ ...cell, textAlign: 'right', fontWeight: 800 }}>الفئة</th>
            <th style={{ ...cell, fontWeight: 800 }}>النسخة</th>
            <th style={{ ...cell, fontWeight: 800 }}>بعد الاستيراد</th>
          </tr>
        </thead>
        <tbody>
          {order.map((k) => {
            const isLost = lost.has(k);
            return (
              <tr key={k} style={{ borderTop: '1px solid #f3f3f3' }}>
                <td style={{ ...cell, textAlign: 'right', fontWeight: 700, color: '#1f1f1f' }}>
                  {CATEGORY_LABELS_AR[k]}
                </td>
                <td style={{ ...cell, color: '#6a6a6a' }}>{report.expected[k]}</td>
                <td style={{
                  ...cell, fontWeight: 800, color: isLost ? '#b91c1c' : '#15803d',
                }}>
                  {report.actual[k]}{isLost ? ' ✗' : ' ✓'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {/* Authoritative store-level totals — the real no-loss proof. Shown so an
          uncategorized raw deficit (e.g. a settings key that failed to write) is
          visible even when every friendly category looks green. */}
      <div style={{
        display: 'flex', borderTop: '1px solid #ececec',
        background: report.rawDeficit ? '#fef2f2' : '#fafafa',
      }}>
        {([
          ['السجلات', report.rawActual.localStorageKeys, report.rawExpected.localStorageKeys],
          ['الملفات', report.rawActual.files, report.rawExpected.files],
          ['البيانات', report.rawActual.meta, report.rawExpected.meta],
        ] as Array<[string, number, number]>).map(([label, act, exp]) => {
          const lostRaw = act < exp;
          return (
            <div key={label} style={{ flex: 1, padding: '7px 8px', textAlign: 'center' }}>
              <div style={{ fontSize: 12.5, fontWeight: 800, color: lostRaw ? '#b91c1c' : '#15803d' }}>
                {act}/{exp}{lostRaw ? ' ✗' : ' ✓'}
              </div>
              <div style={{ fontSize: 10.5, color: '#8a8a8a' }}>{label}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── App ──────────────────────────────────────────────────────────────────────
// Toast feedback after returning from the Google OAuth consent screen. The
// callback redirects to the app root with ?drive=connected|error&reason=…; we
// surface it once and strip the params so a reload doesn't re-toast.
const DRIVE_ERR_AR: Record<string, string> = {
  state: 'فشل التحقق الأمني، يرجى إعادة المحاولة',
  exchange: 'تعذّر إكمال الربط مع Google، يرجى إعادة المحاولة',
  access_denied: 'تم إلغاء الإذن من شاشة Google',
};
function useDriveOAuthToast() {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const drive = params.get('drive');
    if (!drive) return;
    if (drive === 'connected') {
      toast.success('تم ربط حساب Google Drive بنجاح');
    } else {
      const reason = params.get('reason') || '';
      toast.error(DRIVE_ERR_AR[reason] || 'تعذّر ربط حساب Google Drive');
    }
    params.delete('drive');
    params.delete('reason');
    const qs = params.toString();
    window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
  }, []);
}

function App() {
  const [dark, setDark] = useState(false);
  useDriveOAuthToast();
  // Purge data belonging to permanently removed features (e.g. the old Expenses
  // module) so it is discarded with no preservation. Runs on EVERY route — App
  // always mounts, unlike Layout which is skipped on the `/` HomeShell route.
  useEffect(() => { purgeDiscardedKeys(); }, []);
  const [showMigration, setShowMigration] = useState(
    // Show on a truly empty origin, OR re-offer it after a reload if a previous
    // first-launch import did not fully verify (recoverable by re-importing).
    () => (!hasExistingData() || migrationIncomplete()) && !migrationDismissed(),
  );

  const migrationOverlay = showMigration
    ? <MigrationPrompt onDone={() => setShowMigration(false)} />
    : null;

  return (
    <QueryClientProvider client={queryClient}>
      {migrationOverlay}
      <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
        <Router dark={dark} setDark={setDark} lockActive={!showMigration} />
      </WouterRouter>
      <Toaster position="top-center" richColors theme={dark ? 'dark' : 'light'} />
    </QueryClientProvider>
  );
}

export default App;
