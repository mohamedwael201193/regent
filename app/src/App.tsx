import { MotionConfig } from 'framer-motion';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import Lenis from 'lenis';
import { AppShell } from './components/AppShell';
import { Landing } from './routes/Landing';

const Overview = lazy(() => import('./routes/Overview').then((m) => ({ default: m.Overview })));
const Owner = lazy(() => import('./routes/Owner').then((m) => ({ default: m.Owner })));
const Agent = lazy(() => import('./routes/Agent').then((m) => ({ default: m.Agent })));
const Policy = lazy(() => import('./routes/Policy').then((m) => ({ default: m.Policy })));
const Judges = lazy(() => import('./routes/Judges').then((m) => ({ default: m.Judges })));
const Lab = lazy(() => import('./routes/Lab').then((m) => ({ default: m.Lab })));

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
    const lenis = new Lenis({ lerp: 0.1, anchors: { offset: -80 } });
    let r = 0;
    const raf = (t: number) => {
      lenis.raf(t);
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
          <Suspense fallback={<div style={{ padding: 40, fontSize: 16 }}>Loading…</div>}>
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
          </Suspense>
        </BrowserRouter>
      </QueryClientProvider>
    </MotionConfig>
  );
}
