import { Link } from 'wouter';

export interface HubTabDef {
  key: string;
  label: string;
  labelEn?: string;
}

/**
 * Horizontal, scrollable tab strip for the section hubs (Property Management,
 * Finance). Lives INSIDE `.app-content-shell`, so all colors are written as
 * light literals that the dark-mode attribute-selector layer flips at runtime
 * (#ececec + #1f1f1f → the dark "active pill" combo; #888 → muted; #e8e8ec
 * border → dark border).
 */
export function HubTabs({
  basePath,
  tabs,
  active,
}: {
  basePath: string;
  tabs: HubTabDef[];
  active: string;
}) {
  return (
    <div
      dir="rtl"
      className="hub-tabs-strip"
      style={{
        display: 'flex',
        gap: 6,
        overflowX: 'auto',
        WebkitOverflowScrolling: 'touch',
        paddingBottom: 8,
        marginBottom: 22,
        borderBottom: '1px solid #e8e8ec',
      }}
    >
      {tabs.map((t) => {
        const isActive = t.key === active;
        return (
          <Link key={t.key} href={`${basePath}/${t.key}`} style={{ flexShrink: 0 }}>
            <button
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 1,
                whiteSpace: 'nowrap',
                padding: '8px 15px',
                borderRadius: 10,
                border: 'none',
                background: isActive ? '#ececec' : 'transparent',
                color: isActive ? '#1f1f1f' : '#888',
                fontWeight: isActive ? 800 : 600,
                fontSize: 13.5,
                cursor: 'pointer',
                fontFamily: "'Cairo',sans-serif",
                transition: 'background .12s, color .12s',
              }}
            >
              {t.label}
              {t.labelEn && (
                <span
                  style={{
                    fontSize: 8.5,
                    opacity: 0.55,
                    fontFamily: "'Plus Jakarta Sans',sans-serif",
                    fontWeight: 500,
                  }}
                >
                  {t.labelEn}
                </span>
              )}
            </button>
          </Link>
        );
      })}
    </div>
  );
}
