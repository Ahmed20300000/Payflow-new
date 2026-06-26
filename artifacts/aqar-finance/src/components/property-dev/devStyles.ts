import type { CSSProperties } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Droplets, Zap, Snowflake, Layers, AppWindow, DoorOpen, Building2, Home,
  Trees, ArrowUpDown, Building, ShowerHead, UtensilsCrossed, MoveHorizontal,
  BedDouble, Cpu, Sofa, Shield, Fence, Castle, FolderOpen,
} from 'lucide-react';
import type { Trade, ChangeKind, DevStage } from '@/lib/propertyDev';

// These pages render INSIDE `.app-content-shell`, so all colors are LIGHT
// literals that the dark-mode attribute-selector layer in index.css flips at
// runtime. Pastel accents are intentionally preserved (not flipped).
export const TC = '#1f1f1f';
export const LC = '#6a6a6a';
export const MUTED = '#888';
export const BORDER = '#e8e8ec';
export const SOFT = '#fafafa';
export const ACCENT = '#9a9a9a';
export const ACCENT_TINT = '#f2f2f3';
export const FONT = "'Cairo',sans-serif";
export const FONT_EN = "'Plus Jakarta Sans',sans-serif";

export const CARD: CSSProperties = {
  background: '#fff',
  border: `1px solid ${BORDER}`,
  borderRadius: 16,
  padding: '18px 16px',
};

export const stageTint: Record<DevStage, { tint: string; fg: string }> = {
  before: { tint: '#fde2e4', fg: '#be123c' },
  during: { tint: '#ffedd5', fg: '#c2410c' },
  after: { tint: '#dcfce7', fg: '#15803d' },
  changes: { tint: '#f2f2f3', fg: '#71717a' },
};

export const TRADE_ICON: Record<Trade, LucideIcon> = {
  plumbing: Droplets,
  electrical: Zap,
  ac: Snowflake,
  ceilings: Layers,
  windows: AppWindow,
  doors: DoorOpen,
  facade: Building2,
  roof: Home,
  yards: Trees,
  stairs: ArrowUpDown,
  apartments: Building,
  bathrooms: ShowerHead,
  kitchens: UtensilsCrossed,
  corridors: MoveHorizontal,
  rooms: BedDouble,
  smartHome: Cpu,
  insulation: Shield,
  fenceSidewalk: Fence,
  villaRoof: Castle,
};

export const CHANGE_ICON: Record<ChangeKind, LucideIcon> = {
  external: Building2,
  internal: Sofa,
};

/** Generic icon for user-added custom folders. */
export const FOLDER_ICON: LucideIcon = FolderOpen;

export function relativeTimeAr(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diff = Date.now() - then;
  const min = Math.round(diff / 60000);
  if (min < 1) return 'الآن';
  if (min < 60) return `قبل ${min} دقيقة`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `قبل ${hr} ساعة`;
  const day = Math.round(hr / 24);
  if (day < 30) return `قبل ${day} يوم`;
  return new Date(iso).toLocaleDateString('ar-SA-u-ca-gregory-nu-latn');
}
