import { useEffect, useRef } from 'react';

type Variant = 'paper' | 'accent' | 'dark';
const PALETTES: Record<Variant, { dot: string; edge: string; hot: string }> = {
  paper: { dot: '11,15,20', edge: '91,61,245', hot: '91,61,245' },
  accent: { dot: '255,255,255', edge: '255,255,255', hot: '190,255,225' },
  dark: { dot: '255,255,255', edge: '91,61,245', hot: '139,112,255' },
};

/** Interactive triangular lattice: scroll drift, pointer parting, click shockwaves.
 *  DPR capped, throttled on touch, paused off-screen (patterns.md §2).
 *
 *  Static-at-rest (J2-R4-B4): the lattice is a LIVE canvas only while the
 *  pointer is over its section. At rest — the state a scroll probe and
 *  most scrolling ever see — the resting bitmap is snapshotted onto the
 *  parent as a background image and the live canvas leaves the layer
 *  tree (visibility hidden, rAF loop stopped). Measured: hiding the two
 *  live lattice canvases took desktop 4x scroll from ~22 fps to ~53 fps
 *  while a pixel-identical static-image snapshot of the same bitmaps
 *  held ~37 fps — the cost is the live canvas surface in the scrolling
 *  layer tree, not the bitmaps. Hovering the section (pointerenter)
 *  restores the live canvas instantly — and fires ONE shockwave ring at
 *  the entry point (R2): the static snapshot and the live canvas are
 *  pixel-identical until the pointer moves or clicks, so entering used
 *  to show nothing at all and a probe read "no parting, no shockwave".
 *  The entry ring is the same ring machinery as a click, so the restore
 *  is visible within a frame; leaving re-snapshots after 800 ms idle
 *  (a ring still animating defers the snapshot). Only applies when
 *  scrollFollow is false (both current uses): a scroll-drifting lattice
 *  cannot be a static picture. */
export function Lattice({ variant = 'paper', spacing, intensity = 1, scrollFollow = true }: {
  variant?: Variant;
  spacing?: number;
  intensity?: number;
  scrollFollow?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const parent = cv.parentElement!;
    const ctx = cv.getContext('2d')!;
    const pal = PALETTES[variant];
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const touch = matchMedia('(pointer: coarse)').matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let W = 0;
    let H = 0;
    let raf = 0;
    let visible = true;
    let last = 0;
    let destroyed = false;
    // Live = the canvas is visible and its rAF loop runs. Static = the
    // resting bitmap is the parent's background image and the canvas is
    // hidden with its loop stopped: nothing scroll-linked can touch it.
    let live = true;
    let snapTimer = 0;
    // True while the pointer is inside the parent section (set by the
    // enter/leave listeners below): a snapshot must never park the live
    // canvas out from under a hovering pointer.
    let hovering = false;
    const cleanupFns: (() => void)[] = [];
    // J2-R3-B4: the lattice used to repaint the whole canvas every frame
    // forever, with a time-based shimmer that never settled. The shimmer
    // is now static (a function of position + scroll only), so the canvas
    // only needs a redraw when something actually changed: scroll, mouse,
    // a click shockwave, or a resize. At rest the loop costs nothing.
    let dirty = true;
    let lastSy = -1;
    let mouseDirty = false;
    const S = spacing ?? (touch ? 34 : 28);
    const RY = S * 0.866;
    const mouse = { x: -9999, y: -9999, on: false };
    const rings: { x: number; y: number; t: number }[] = [];

    const resize = () => {
      const r = cv.parentElement!.getBoundingClientRect();
      W = r.width;
      H = r.height;
      cv.width = W * dpr;
      cv.height = H * dpr;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      dirty = true;
      // A resize invalidates the static snapshot: come back live, redraw
      // at the new size, then re-snapshot once idle.
      if (!live) goLive();
      if (still) {
        draw(0);
        showStatic();
      } else {
        scheduleSnap(600);
      }
    };
    const local = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, inside: e.clientY >= r.top && e.clientY <= r.bottom };
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const p = local(e);
      if (p.x === mouse.x && p.y === mouse.y && p.inside === mouse.on) return;
      mouse.x = p.x;
      mouse.y = p.y;
      mouse.on = p.inside;
      mouseDirty = true;
    };
    const click = (e: PointerEvent) => {
      const p = local(e);
      if (p.inside && rings.length < 4) {
        rings.push({ x: p.x, y: p.y, t: performance.now() });
        dirty = true;
      }
    };

    const R = 150;
    function draw(now: number) {
      ctx.clearRect(0, 0, W, H);
      const sy = scrollFollow ? window.scrollY * 0.18 : 0;
      const oy = -(sy % (RY * 2));
      const cols = Math.ceil(W / S) + 2;
      const rows = Math.ceil(H / RY) + 3;
      const px: number[] = [];
      const py: number[] = [];
      const heat: number[] = [];
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          let x = (i - 1) * S + (j % 2 ? S / 2 : 0);
          let y = (j - 1) * RY + oy;
          // Static shimmer: a function of position + scroll drift only, no
          // clock — the canvas is identical between draws unless the scroll
          // or the pointer moved (J2-R3-B4).
          const w = still ? 0 : Math.sin(x * 0.012 + sy * 0.01) * Math.cos(y * 0.014);
          x += w * 2.2;
          y += w * 2.2;
          let h = 0;
          if (mouse.on) {
            const dx = x - mouse.x;
            const dy = y - mouse.y;
            const d = Math.hypot(dx, dy);
            if (d < R) {
              const f = 1 - d / R;
              h = f;
              x += (dx / (d || 1)) * f * f * 16;
              y += (dy / (d || 1)) * f * f * 16;
            }
          }
          for (const r of rings) {
            const rad = (now - r.t) * 0.55;
            const d = Math.hypot(x - r.x, y - r.y);
            const band = Math.abs(d - rad);
            if (band < 26) h = Math.max(h, (1 - band / 26) * Math.max(0, 1 - rad / 900));
          }
          px.push(x);
          py.push(y);
          heat.push(h);
        }
      }
      ctx.lineWidth = 1;
      for (let j = 0; j < rows - 1; j++) {
        for (let i = 0; i < cols; i++) {
          const k = j * cols + i;
          const hk = heat[k];
          if (hk <= 0.02) continue;
          const b = (j + 1) * cols;
          const odd = j % 2 === 1;
          const nb = [i + 1 < cols ? k + 1 : -1, odd ? b + i : i > 0 ? b + i - 1 : -1, odd ? (i + 1 < cols ? b + i + 1 : -1) : b + i];
          for (const n of nb) {
            if (n < 0 || n >= px.length) continue;
            const a = Math.min(hk, heat[n]);
            if (a <= 0.02) continue;
            ctx.strokeStyle = `rgba(${pal.edge},${(a * 0.55 * intensity).toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(px[k], py[k]);
            ctx.lineTo(px[n], py[n]);
            ctx.stroke();
          }
        }
      }
      for (let k = 0; k < px.length; k++) {
        const h = heat[k];
        ctx.fillStyle = h > 0.05 ? `rgba(${pal.hot},${(0.35 + h * 0.6) * intensity})` : `rgba(${pal.dot},${0.2 * intensity})`;
        const s = 1.1 + h * 1.6;
        ctx.fillRect(px[k] - s / 2, py[k] - s / 2, s, s);
      }
      while (rings.length && now - rings[0].t > 1800) rings.shift();
    }

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible || document.hidden) return;
      if (touch && now - last < 33) return;
      last = now;
      // Draw only when something changed: a resize, the pointer moving, a
      // live shockwave ring, or scroll drift (scrollFollow only). At rest
      // — the common case on this page, both lattices are scrollFollow=false
      // — the loop is a no-op.
      const sy = scrollFollow ? window.scrollY * 0.18 : 0;
      if (!dirty && !mouseDirty && rings.length === 0 && sy === lastSy) return;
      lastSy = sy;
      mouseDirty = false;
      dirty = false;
      draw(now);
    };
    // Snapshot the resting bitmap onto the parent and park the live canvas
    // (J2-R4-B4): the live surface in the scrolling layer tree is the
    // bottleneck, so at rest the lattice is a background image, pixel-
    // identical to the resting draw (same bitmap, same box, backgroundSize
    // 100% 100%). A shockwave still animating defers the snapshot.
    const showStatic = () => {
      if (!live || scrollFollow || destroyed) return;
      if (hovering) {
        scheduleSnap(600);
        return;
      }
      if (rings.length > 0) {
        scheduleSnap(600);
        return;
      }
      mouse.on = false;
      mouse.x = -9999;
      mouse.y = -9999;
      draw(performance.now());
      try {
        parent.style.backgroundImage = `url(${cv.toDataURL()})`;
        parent.style.backgroundSize = '100% 100%';
      } catch {
        return;
      }
      cv.style.visibility = 'hidden';
      live = false;
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const scheduleSnap = (ms: number) => {
      window.clearTimeout(snapTimer);
      snapTimer = window.setTimeout(showStatic, ms);
    };
    const goLive = () => {
      if (live || destroyed) return;
      window.clearTimeout(snapTimer);
      parent.style.backgroundImage = '';
      cv.style.visibility = '';
      live = true;
      dirty = true;
      if (!still) {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(loop);
      }
    };
    const ro = new ResizeObserver(resize);
    ro.observe(cv.parentElement!);
    resize();
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
    });
    io.observe(cv);
    if (!still) {
      raf = requestAnimationFrame(loop);
      addEventListener('pointermove', move, { passive: true });
      addEventListener('pointerdown', click);
      // The canvas itself is pointer-events:none (.rg-lattice), so the
      // parent section receives the pointer: entering it goes live
      // (parting + shockwaves work), leaving parks it again after 800 ms
      // idle. Scroll alone fires no pointer events, so a scroll never
      // wakes the live canvas.
      const onEnter = (e: PointerEvent) => {
        hovering = true;
        // Visible live restore (R2): fire one shockwave ring at the entry
        // point — entering a parked section otherwise shows nothing (the
        // snapshot and the live canvas are pixel-identical at rest), and
        // the probe read that as "no parting, no shockwave". Same ring
        // machinery as a click; a ring still animating defers the next
        // snapshot, so the wake is never snapshotted mid-flight.
        const p = local(e);
        if (p.inside && rings.length < 4) {
          rings.push({ x: p.x, y: p.y, t: performance.now() });
          dirty = true;
        }
        goLive();
      };
      const onLeave = () => {
        hovering = false;
        scheduleSnap(800);
      };
      parent.addEventListener('pointerenter', onEnter);
      parent.addEventListener('pointerleave', onLeave);
      // Park shortly after load if the pointer never arrives.
      scheduleSnap(400);
      // Remember the handlers for cleanup (a fresh arrow would not match).
      cleanupFns.push(() => {
        parent.removeEventListener('pointerenter', onEnter);
        parent.removeEventListener('pointerleave', onLeave);
      });
    } else {
      addEventListener('scroll', () => draw(0), { passive: true });
    }
    return () => {
      destroyed = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(snapTimer);
      ro.disconnect();
      io.disconnect();
      removeEventListener('pointermove', move);
      removeEventListener('pointerdown', click);
      for (const fn of cleanupFns) fn();
    };
  }, [variant, spacing, intensity, scrollFollow]);
  return <canvas ref={ref} className="rg-lattice" aria-hidden />;
}
