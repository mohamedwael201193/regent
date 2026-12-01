import { MotionConfig } from 'framer-motion';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import Lenis from 'lenis';
import { setLenis } from './lib/scroll';
import { AppShell } from './components/AppShell';
import { Landing } from './routes/Landing';
// Eager imports, NO lazy routes, NO Suspense "Loading…" fallback (harsh
// review R1 + standing no-loading rule): the first click on any route must
// render instantly. A lazy chunk under one Suspense hung the first visit
// to /judges on a blank white page for 20+ seconds — nothing rendered,
// not even the nav, until the chunk arrived. The routes are small; the
// extra first-load bytes are the price of instant navigation.
import { Overview } from './routes/Overview';
import { Owner } from './routes/Owner';
import { Agent } from './routes/Agent';
import { Policy } from './routes/Policy';
import { Judges } from './routes/Judges';
import { Lab } from './routes/Lab';

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchInterval: 30_000, staleTime: 10_000, retry: 1 } },
});

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
    // Screen-reader users land on the new page's main region, not the top
    // of a stale one (ui-ux-pro-max: focus-on-route-change).
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [pathname]);
  return null;
}

export function App() {
  useEffect(() => {
    const noLenis = matchMedia('(prefers-reduced-motion: reduce)').matches || location.search.includes('nolenis');
    let lenis: Lenis | null = null;
    let r = 0;
    if (!noLenis) {
      // Lenis smooths wheel/touch scrolling only.
      lenis = new Lenis({ lerp: 0.1 });
      // J2-R5-N2: Lab + Owner scroll through scrollToElement, which needs
      // this instance instead of calling native scrollIntoView (Lenis
      // drags a native jump back to its own target).
      setLenis(lenis);
      const raf = (t: number) => {
        // Idle skip (J2-R3-B4): the loop used to run a full smooth-scroll
        // step every frame forever, even at rest — pure main-thread cost
        // under throttle. When nothing is scrolling and the animation has
        // settled, skip the work; the next wheel/touch event moves the
        // target and the loop resumes on the very next frame.
        if (lenis!.isScrolling || Math.abs(lenis!.animatedScroll - lenis!.targetScroll) > 0.5) {
          lenis!.raf(t);
        }
        r = requestAnimationFrame(raf);
      };
      r = requestAnimationFrame(raf);
    }
    // Anchor jumps must be INSTANT (J2-R3-B8): Lenis lerps even a native
    // anchor jump toward the new position — measured 806 ms to #story and
    // 1304 ms to #proof — and CSS smooth scroll does the same when Lenis
    // is off. So intercept in-page anchor clicks and jump immediately
    // (offset -140 keeps the 140px scroll-margin under the pill nav).
    // The skip link keeps native behaviour (it moves keyboard focus).
    const onClick = (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      const a = (e.target as HTMLElement).closest?.('a[href^="#"]:not(.rg-skip-link), a[href^="/#"]') as HTMLAnchorElement | null;
      if (!a) return;
      const href = a.getAttribute('href')!;
      const hash = href.startsWith('/#') ? href.slice(1) : href;
      if (href.startsWith('/#') && location.pathname !== '/') return;
      const el = document.querySelector(hash);
      if (!el) return;
      e.preventDefault();
      // No offset: Lenis's scrollTo already subtracts the element's
      // scroll-margin-top (140px, index.css) and the scroll-padding, so
      // the section lands at top=140 under the pill nav. An explicit
      // offset:-140 double-counted it and landed at 280.
      if (lenis) lenis.scrollTo(el as HTMLElement, { immediate: true });
      else (el as HTMLElement).scrollIntoView({ behavior: 'instant' });
      history.pushState(null, '', href);
    };
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('click', onClick);
      cancelAnimationFrame(r);
      lenis?.destroy();
      setLenis(null);
    };
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <a href="#main" className="rg-skip-link">
            Skip to content
          </a>
          <ScrollToTop />
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/about" element={<Navigate to="/" replace />} />
            <Route element={<AppShell />}>
              <Route path="/app" element={<Overview />} />
              <Route path="/owner" element={<Owner />} />
              <Route path="/agent" element={<Agent />} />
              <Route path="/policy" element={<Policy />} />
              <Route path="/judges" element={<Judges />} />
              <Route path="/lab" element={<Lab />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </QueryClientProvider>
    </MotionConfig>
  );
}
