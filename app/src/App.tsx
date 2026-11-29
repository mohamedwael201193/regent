import { MotionConfig } from 'framer-motion';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import Lenis from 'lenis';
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
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || location.search.includes('nolenis')) return;
    // Lenis smooths wheel/touch scrolling only. It must NOT own anchor
    // jumps: the anchors option smooth-scrolls them with lerp 0.1, so a
    // nav click took ~4 s to settle (J2-R3-B8) and Playwright's
    // actionability wait never saw a stable target. Without it, an
    // anchor click is a native jump — instant while Lenis runs
    // (scroll-behavior: auto under .lenis-smooth), short native smooth
    // scroll when Lenis is off.
    const lenis = new Lenis({ lerp: 0.1 });
    let r = 0;
    const raf = (t: number) => {
      // Idle skip (J2-R3-B4): the loop used to run a full smooth-scroll
      // step every frame forever, even at rest — pure main-thread cost
      // under throttle. When nothing is scrolling and the animation has
      // settled, skip the work; the next wheel/touch event moves the
      // target and the loop resumes on the very next frame.
      if (lenis.isScrolling || Math.abs(lenis.animatedScroll - lenis.targetScroll) > 0.5) {
        lenis.raf(t);
      }
      r = requestAnimationFrame(raf);
    };
    r = requestAnimationFrame(raf);
    return () => {
      cancelAnimationFrame(r);
      lenis.destroy();
    };
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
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
