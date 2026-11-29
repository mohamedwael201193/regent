import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { SealMark } from './Nav';

/** One consistent icon set for the app chrome: 18px stroke icons, all
 *  drawn here (ui-ux-pro-max: icon-style-consistent, no-emoji-icons).
 *  The tab bar used to show unicode glyphs (▦ ◈ ≡ § ✓ ⚗) — mixed
 *  symbols, no shared stroke language. */
function TabIcon({ name }: { name: string }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  switch (name) {
    case 'Overview':
      return (
        <svg {...common}>
          <rect x="3" y="3" width="8" height="8" rx="1.5" />
          <rect x="13" y="3" width="8" height="8" rx="1.5" />
          <rect x="3" y="13" width="8" height="8" rx="1.5" />
          <rect x="13" y="13" width="8" height="8" rx="1.5" />
        </svg>
      );
    case 'Owner':
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="4.5" />
          <path d="M11.5 11.5 20 20" />
          <path d="M16.5 16.5 18.5 14.5" />
          <path d="M13.5 19.5 15.5 17.5" />
        </svg>
      );
    case 'Agent':
      return (
        <svg {...common}>
          <path d="M4 6h16" />
          <path d="M4 12h16" />
          <path d="M4 18h10" />
        </svg>
      );
    case 'Policy':
      return (
        <svg {...common}>
          <path d="M6 3h9l4 4v14H6z" />
          <path d="M14.5 3v4.5H19" />
          <path d="M9 12h6" />
          <path d="M9 16h6" />
        </svg>
      );
    case 'Judges':
      return (
        <svg {...common}>
          <path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z" />
          <path d="M9 12l2 2 4-4.5" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <path d="M9 3h6" />
          <path d="M10 3v5l-5.5 9.5A2.5 2.5 0 0 0 6.6 21h10.8a2.5 2.5 0 0 0 2.1-3.5L14 8V3" />
          <path d="M7.5 15h9" />
        </svg>
      );
  }
}

const TABS = [
  { to: '/app', label: 'Overview' },
  { to: '/owner', label: 'Owner' },
  { to: '/agent', label: 'Agent' },
  { to: '/policy', label: 'Policy' },
  { to: '/judges', label: 'Judges' },
  { to: '/lab', label: 'Lab' },
];

function useBreakpoint(): 'mobile' | 'desktop' {
  const [bp, setBp] = useState<'mobile' | 'desktop'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 1024 ? 'mobile' : 'desktop',
  );
  useEffect(() => {
    const mq = matchMedia('(min-width: 1024px)');
    const onChange = () => setBp(mq.matches ? 'desktop' : 'mobile');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return bp;
}

/** One active chrome per breakpoint — sidebar on desktop, bottom tab bar on
 *  phones — so no data-testid ever appears twice in the DOM. */
export function AppShell() {
  const bp = useBreakpoint();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('rg-sidebar') === 'collapsed');

  useEffect(() => {
    localStorage.setItem('rg-sidebar', collapsed ? 'collapsed' : 'open');
  }, [collapsed]);

  // Start-here progress is real: visiting a section marks its step done.
  useEffect(() => {
    const step = { '/owner': 'rg-visited-owner', '/agent': 'rg-visited-agent', '/lab': 'rg-visited-lab' }[location.pathname];
    if (step) localStorage.setItem(step, '1');
  }, [location.pathname]);

  if (bp === 'mobile') {
    return (
      <div style={{ minHeight: '100vh', paddingBottom: 72 }}>
        <header
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 40,
            background: 'rgba(246,244,239,.95)',
            backdropFilter: 'blur(12px)',
            borderBottom: '1px solid rgba(11,15,20,.1)',
            padding: '12px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 8, textDecoration: 'none', color: 'inherit' }}>
            <SealMark size={24} />
            <strong style={{ fontSize: 17 }}>Regent</strong>
          </Link>
          <span className="rg-mono" style={{ fontSize: 11, color: '#6b7280' }}>
            Diana testnet
          </span>
        </header>
        <main id="main" tabIndex={-1} style={{ padding: '20px 16px 24px' }}>
          <Outlet />
        </main>
        <nav className="rg-tabbar" aria-label="App sections" data-testid="mobile-tabbar">
          {TABS.map((t) => (
            <NavLink key={t.to} to={t.to} aria-current={location.pathname === t.to ? 'page' : undefined}>
              <span aria-hidden style={{ display: 'flex', lineHeight: 0 }}>
                <TabIcon name={t.label} />
              </span>
              {t.label}
            </NavLink>
          ))}
        </nav>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      <aside
        data-testid="desktop-sidebar"
        style={{
          width: collapsed ? 76 : 256,
          flexShrink: 0,
          borderRight: '1px solid rgba(11,15,20,.1)',
          background: '#fff',
          position: 'sticky',
          top: 0,
          height: '100vh',
          display: 'flex',
          flexDirection: 'column',
          padding: '20px 12px',
          transition: 'width .3s cubic-bezier(.16,1,.3,1)',
        }}
      >
        <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', color: 'inherit', padding: '0 8px' }}>
          <SealMark />
          {!collapsed && <strong style={{ fontSize: 19 }}>Regent</strong>}
        </Link>
        <nav aria-label="App sections" style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 28, flex: 1 }}>
          {TABS.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              style={({ isActive }) => ({
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '11px 12px',
                borderRadius: 12,
                textDecoration: 'none',
                color: isActive ? '#0B0F14' : '#3d434c',
                background: isActive ? '#F6F4EF' : 'transparent',
                fontWeight: isActive ? 700 : 500,
                fontSize: 15,
                minHeight: 44,
              })}
            >
              <span aria-hidden style={{ display: 'flex', lineHeight: 0 }}>
                <TabIcon name={t.label} />
              </span>
              {!collapsed && t.label}
            </NavLink>
          ))}
        </nav>
        <div style={{ borderTop: '1px solid rgba(11,15,20,.1)', paddingTop: 14 }}>
          <button
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            style={{ background: 'none', border: '1px solid rgba(11,15,20,.2)', borderRadius: 10, minHeight: 44, width: '100%', cursor: 'pointer', fontSize: 14 }}
          >
            {collapsed ? '»' : '« Collapse'}
          </button>
          {!collapsed && (
            <p className="rg-mono" style={{ fontSize: 11, color: '#6b7280', margin: '12px 8px 0', lineHeight: 1.6 }}>
              Diana testnet
              <br />
              chain qorechain-diana
            </p>
          )}
        </div>
      </aside>
      <main id="main" tabIndex={-1} style={{ flex: 1, minWidth: 0, padding: '28px clamp(20px, 4vw, 48px)' }}>
        <Outlet />
      </main>
    </div>
  );
}
