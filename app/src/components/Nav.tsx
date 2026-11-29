import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

const LINKS: [string, string][] = [
  ['How it works', '/#story'],
  ['Proof', '/#proof'],
  ['For judges', '/judges'],
  ['Lab', '/lab'],
];

// Internal routes navigate client-side (no full reload); anchors stay plain <a>.
const MotionLink = motion(Link);

export function SealMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect x="1" y="1" width="30" height="30" rx="7" fill="#0B0F14" />
      <circle cx="16" cy="11" r="4.5" fill="none" stroke="#F6F4EF" strokeWidth="2" />
      <path d="M16 15.5v9M16 20h4M16 23h3" stroke="#F6F4EF" strokeWidth="2" strokeLinecap="round" />
      <rect x="6" y="6" width="3" height="3" fill="#5B3DF5" />
      <rect x="23" y="23" width="3" height="3" fill="#D6453D" />
    </svg>
  );
}

export function Nav() {
  // Plain scroll listener (J2-R4-B4): the old version subscribed to
  // framer-motion's useScroll, which runs its scroll-info measurement on
  // every scroll event. The pill only needs a 40px threshold flip — a
  // passive listener reading window.scrollY (no layout) is the whole job,
  // and it only calls setState when the side of the threshold changes.
  const [pill, setPill] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let cur = window.scrollY > 40;
    setPill(cur);
    const onScroll = () => {
      const next = window.scrollY > 40;
      if (next !== cur) {
        cur = next;
        setPill(next);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return (
    <>
      {/* Plain header, no framer-motion `layout` spring: the spring kept
          the whole header moving after every scroll (the pill morph), so
          nav clicks waited ~4 s for a stable target (J2-R3-B8) and the
          morph itself was the largest scroll-phase layout shift
          (J2-R3-B3, +0.027). The pill geometry is now constant — see
          .rg-nav — and only the background changes on scroll. */}
      <header className={`rg-nav ${pill ? 'is-pill' : ''}`}>
        <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', color: 'inherit' }}>
          <SealMark />
          <span style={{ fontWeight: 800, fontSize: 19, letterSpacing: '-0.01em' }}>Regent</span>
        </Link>
        <nav className="rg-nav__links" aria-label="Sections">
          {LINKS.map(([label, href]) =>
            href.startsWith('/#') ? (
              <a key={href} href={href}>
                {label}
              </a>
            ) : (
              <Link key={href} to={href}>
                {label}
              </Link>
            ),
          )}
        </nav>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Link className="rg-btn rg-btn--primary rg-btn--sm" to="/owner">
            <span>Open the owner console</span>
            <span className="rg-btn__arrow" aria-hidden>
              →
            </span>
          </Link>
          <button className="rg-nav__menu" aria-expanded={open} aria-label="Menu" onClick={() => setOpen(!open)}>
            <i />
            <i />
          </button>
        </div>
      </header>
      <AnimatePresence>
        {open && (
          <motion.div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 60,
              background: '#0B0F14',
              color: '#F6F4EF',
              display: 'flex',
              flexDirection: 'column',
              padding: '24px var(--rg-gut)',
            }}
            initial={{ clipPath: 'circle(0% at 92% 4%)' }}
            animate={{ clipPath: 'circle(150% at 92% 4%)' }}
            exit={{ clipPath: 'circle(0% at 92% 4%)' }}
            transition={{ duration: 0.55, ease: [0.65, 0, 0.35, 1] }}
          >
            <button
              onClick={() => setOpen(false)}
              style={{ alignSelf: 'flex-end', background: 'none', border: '1px solid rgba(246,244,239,.4)', color: '#F6F4EF', borderRadius: 999, padding: '10px 18px', minHeight: 44 }}
            >
              Close
            </button>
            {LINKS.map(([label, href], i) =>
              href.startsWith('/#') ? (
                <motion.a
                  key={href}
                  href={href}
                  onClick={() => setOpen(false)}
                  style={{ fontSize: 32, fontWeight: 700, color: '#F6F4EF', textDecoration: 'none', padding: '14px 0' }}
                  initial={{ y: 40, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ delay: 0.15 + i * 0.06 }}
                >
                  {label}
                </motion.a>
              ) : (
                <MotionLink
                  key={href}
                  to={href}
                  onClick={() => setOpen(false)}
                  style={{ fontSize: 32, fontWeight: 700, color: '#F6F4EF', textDecoration: 'none', padding: '14px 0' }}
                  initial={{ y: 40, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ delay: 0.15 + i * 0.06 }}
                >
                  {label}
                </MotionLink>
              ),
            )}
            <Link className="rg-btn rg-btn--light" to="/owner" onClick={() => setOpen(false)} style={{ marginTop: 24 }}>
              <span>Open the owner console</span>
            </Link>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
