import { Link } from 'wouter';
import {
  ChevronRight, Check, Pencil, Trash2, FolderPlus, Upload, Sparkles, ScrollText,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { usePropertyDev } from '@/lib/usePropertyDev';
import type { AuditAction } from '@/lib/propertyDev';
import {
  TC, MUTED, BORDER, FONT, SOFT, ACCENT, relativeTimeAr,
} from '@/components/property-dev/devStyles';

const ACTION_META: Record<AuditAction, { Icon: LucideIcon; tint: string; fg: string }> = {
  upload: { Icon: Upload, tint: '#e0f2fe', fg: '#0369a1' },
  ai_suggest: { Icon: Sparkles, tint: '#f2f2f3', fg: '#71717a' },
  confirm: { Icon: Check, tint: '#dcfce7', fg: '#15803d' },
  edit: { Icon: Pencil, tint: '#fef9c3', fg: '#a16207' },
  delete: { Icon: Trash2, tint: '#fee2e2', fg: '#b91c1c' },
  create_element: { Icon: FolderPlus, tint: '#f3e8ff', fg: '#7e22ce' },
};

export default function AuditLog() {
  const { state } = usePropertyDev();
  const entries = state.audit;

  return (
    <div dir="rtl" style={{ fontFamily: FONT, color: TC }}>
      <Link href="/property-development" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: MUTED, textDecoration: 'none', fontSize: 13, marginBottom: 14 }}>
        <ChevronRight style={{ width: 17, height: 17 }} /> تطوير العقار
      </Link>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div style={{ width: 46, height: 46, borderRadius: 13, background: SOFT, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <ScrollText style={{ width: 23, height: 23, color: ACCENT }} />
        </div>
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: TC }}>سجل العمليات</h1>
          <p style={{ margin: '2px 0 0', fontSize: 12.5, color: MUTED }}>{entries.length} عملية مسجّلة</p>
        </div>
      </div>

      {entries.length === 0 ? (
        <div style={{ background: SOFT, border: `1px dashed ${BORDER}`, borderRadius: 14, padding: '34px 20px', textAlign: 'center', color: MUTED, fontSize: 13 }}>
          لا توجد عمليات مسجّلة بعد.
        </div>
      ) : (
        <div style={{ position: 'relative' }}>
          {entries.map((e, i) => {
            const meta = ACTION_META[e.action] ?? ACTION_META.edit;
            const { Icon } = meta;
            return (
              <div key={e.id} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', paddingBottom: i === entries.length - 1 ? 0 : 16 }}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0 }}>
                  <div style={{ width: 36, height: 36, borderRadius: 10, background: meta.tint, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon style={{ width: 18, height: 18, color: meta.fg }} />
                  </div>
                  {i !== entries.length - 1 && (
                    <div style={{ width: 2, flex: 1, minHeight: 14, background: BORDER, marginTop: 4 }} />
                  )}
                </div>
                <div style={{ flex: 1, minWidth: 0, paddingTop: 2 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: TC, lineHeight: 1.6, wordBreak: 'break-word' }}>{e.detailAr}</div>
                  <div style={{ fontSize: 11.5, color: MUTED, marginTop: 2 }}>{relativeTimeAr(e.at)}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
