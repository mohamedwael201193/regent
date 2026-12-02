import { useEffect, useRef, useState } from 'react';

/**
 * The Mandate Seal. A square seal whose cells are bytes rooted in two real
 * recorded transactions: the owner grant tx and the stranger-refusal tx.
 * Bytes are derived by hashing the two hashes (deterministic, real-rooted).
 * The centre is cut as a key silhouette — the permissioned key.
 * Hover inspects a byte's exact hex. The seal NEVER moves on scroll: an
 * earlier scroll-scatter transform sheared the mosaic diagonally as the
 * page scrolled (cells staggered, gaps widened, a diagonal tail below the
 * fold) and the tooltip tracked the unscattered cell, so it sat ~250 px
 * from the cursor. The scatter lives in the Shatter section now; the hero
 * seal is pinned and stable.
 *
 * Hover-flicker fix (2026-11-29, user-reported): hover used to be React
 * state in this canvas effect's dependency list, so EVERY cell crossing
 * tore the effect down, cleared the canvas (setting cv.width) and replayed
 * the 1.1 s fly-in from alpha 0 — the whole grid vanished on fast sweeps
 * (probe: nonZero 0 mid-sweep) while the DOM tooltip stayed. Now the hover
 * lives in a ref the draw loop reads each frame; the effect depends only on
 * [bytes], so the canvas, the rAF loop and the settled cache survive hover
 * untouched. The tooltip is separate state that re-renders the div only.
 *
 * Balance fix (same day): `cell` used to be captured once at effect time,
 * so after the initial 300 → 400 resize the grid still drew at 15 px pitch
 * inside a 400 px canvas — a 100 px empty band right + bottom, figure
 * off-centre. The cell size is now derived from the live canvas size on
 * every draw, so the grid always fills its frame.
 */
const GRANT_HASH = '77652EC112CD861D11139C6D3E1F89D11DC27D712FC5021941304C05E5317B8B';
const REFUSAL_HASH = 'DF91D0E7F1C373C7F18192C2150A0A78572EA1CF906DF4C258C83278D9EB9423';
const COLS = 20;
const ROWS = 20;

async function deriveBytes(count: number): Promise<Uint8Array> {
  const out = new Uint8Array(count);
  let filled = 0;
  let counter = 0;
  const seed = new TextEncoder().encode(GRANT_HASH + REFUSAL_HASH);
  while (filled < count) {
    const input = new Uint8Array(seed.length + 4);
    input.set(seed, 0);
    new DataView(input.buffer).setUint32(seed.length, counter, false);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input as BufferSource));
    const take = Math.min(digest.length, count - filled);
    out.set(digest.subarray(0, take), filled);
    filled += take;
    counter++;
  }
  return out;
}

/** The seal is ROUND (a seal, not a block): cells outside the disc are left
 * empty, so the figure reads as one deliberate disc with a key cut from it. */
function isSeal(col: number, row: number): boolean {
  const dx = col - 9.5;
  const dy = row - 9.5;
  return dx * dx + dy * dy <= 9.5 * 9.5;
}

/** Key silhouette, bold enough to read at a glance: round bow + wide shaft
 * + two teeth. True = cell is part of the key (left empty). */
function isKey(col: number, row: number): boolean {
  const dx = col - 9.5;
  const dy = row - 4.5;
  if (dx * dx + dy * dy <= 3.8 * 3.8) return true; // bow
  if (col >= 8 && col <= 11 && row >= 8 && row <= 17) return true; // shaft
  if (row === 13 && col >= 12 && col <= 14) return true; // tooth 1
  if (row === 16 && col >= 12 && col <= 13) return true; // tooth 2
  return false;
}

export function SealField({ className }: { className?: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Tooltip state only — re-renders the tooltip div, never the canvas.
  const [tip, setTip] = useState<{ i: number; hex: string; x: number; y: number } | null>(null);
  // Hover cell for the DRAW loop: a ref, so moving across cells never
  // re-runs the canvas effect, never clears the canvas, never restarts
  // the entry animation.
  const hoverRef = useRef<number | null>(null);
  const tipRef = useRef<number | null>(null);
  // Last pointer type seen: touch taps fire pointerleave on touch-end,
  // which must NOT clear the tap readout (onLeave checks this).
  const lastPointerTypeRef = useRef<string | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  // Unpark hook for the JSX pointer handlers (J2-R4-B4): the canvas effect
  // owns park/unpark, the wrap div owns the events. Unpark reports
  // whether the canvas was actually parked (R2 wake pulse): the snapshot
  // and the live canvas are pixel-identical at rest, so entering a parked
  // seal used to show nothing until the pointer moved onto a cell — the
  // probe read that as "no visible live restore". A real unpark fires one
  // expanding ring at the entry point, so the restore is visible.
  const unparkRef = useRef<() => boolean>(() => false);
  // Wake-pulse state (R2): one expanding ring at the pointerenter point,
  // cleared after its 450 ms animation. DOM, not canvas — the live canvas
  // must not be touched for decoration (see the hover-flicker fix above).
  const [wake, setWake] = useState<{ x: number; y: number; key: number } | null>(null);
  const wakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (wakeTimerRef.current) clearTimeout(wakeTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    let alive = true;
    deriveBytes(COLS * ROWS).then((b) => {
      if (alive) setBytes(b);
    });
    return () => {
      alive = false;
    };
  }, []);

  // The canvas effect depends ONLY on [bytes]. Hover is read through a ref
  // inside the loop — nothing about it can tear the canvas down. There is
  // NO scroll transform here: the seal is pinned (see the header comment).
  useEffect(() => {
    if (!bytes) return;
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d')!;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const touch = matchMedia('(pointer: coarse)').matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let raf = 0;
    let visible = true;
    let settled: HTMLCanvasElement | null = null;
    let entered = false;
    // Last hover the loop drew: when a hover ends, one restore draw runs
    // (the cached bitmap), then the loop skips drawing entirely.
    let lastHover: number | null = null;
    let destroyed = false;
    // Parked = the settled bitmap is the wrap's background image and the
    // live canvas is out of the layer tree (J2-R4-B4, same as the
    // lattices): a live canvas surface costs fps on every scroll frame,
    // even when its loop draws nothing. Parked only once the entry
    // animation finished (entered) and the bitmap is cached (settled),
    // with no hover active; any pointer over the seal unparks it first,
    // so the hover highlight + tooltip work exactly as before — and the
    // unpark fires the wake pulse (R2), so the restore itself is visible.
    let parked = false;
    let parkTimer = 0;
    const park = () => {
      parkTimer = 0;
      if (destroyed || parked) return;
      if (!settled || !entered || hoverRef.current !== null) {
        parkTimer = window.setTimeout(park, 400);
        return;
      }
      const wrap = wrapRef.current;
      if (!wrap) return;
      try {
        wrap.style.backgroundImage = `url(${cv.toDataURL()})`;
        wrap.style.backgroundSize = '100% 100%';
      } catch {
        return;
      }
      cv.style.visibility = 'hidden';
      parked = true;
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const unpark = (): boolean => {
      if (!parked || destroyed) return false;
      const wrap = wrapRef.current;
      if (wrap) wrap.style.backgroundImage = '';
      cv.style.visibility = '';
      parked = false;
      if (!still) {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(loop);
      }
      return true;
    };
    unparkRef.current = unpark;
    const t0 = performance.now();
    // Live canvas size (a ref, not a captured const): the grid must fill
    // the frame after ANY resize, not just the size at mount.
    const sizeRef = { s: 0 };
    const size = () => {
      const r = cv.parentElement!.getBoundingClientRect();
      const s = Math.min(r.width, r.height);
      cv.width = s * dpr;
      cv.height = s * dpr;
      cv.style.width = `${s}px`;
      cv.style.height = `${s}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sizeRef.s = s;
      return s;
    };
    size();

    const draw = (now: number) => {
      const S = sizeRef.s;
      if (S < 20) return;
      const cell = S / COLS;
      const cx = S / 2;
      const cy = S / 2;
      const t = entered ? 1 : Math.min(1, (now - t0) / 1100);
      const ease = 1 - Math.pow(1 - t, 4);
      if (t >= 1) entered = true;
      const hover = hoverRef.current;
      if (settled && t >= 1 && hover === null) {
        ctx.clearRect(0, 0, S, S);
        ctx.drawImage(settled, 0, 0, S, S);
        return;
      }
      ctx.clearRect(0, 0, S, S);
      for (let row = 0; row < ROWS; row++) {
        for (let col = 0; col < COLS; col++) {
          const i = row * COLS + col;
          if (!isSeal(col, row) || isKey(col, row)) continue;
          const b = bytes[i];
          const x0 = col * cell;
          const y0 = row * cell;
          const dx = x0 + cell / 2 - cx;
          const dy = y0 + cell / 2 - cy;
          const fly = (1 - ease) * 90;
          const ang = Math.atan2(dy, dx);
          const sx = dx + Math.cos(ang) * fly;
          const sy = dy + Math.sin(ang) * fly;
          const alpha = ease;
          const pad = cell * 0.14;
          const s = cell - pad * 2;
          ctx.globalAlpha = Math.max(0, alpha);
          if (b >= 224) ctx.fillStyle = '#5B3DF5';
          else if (b >= 160) ctx.fillStyle = '#3a3f47';
          else if (b >= 96) ctx.fillStyle = '#14181d';
          else ctx.fillStyle = '#6b7280';
          if (hover === i) {
            ctx.fillStyle = '#B5352D';
            ctx.fillRect(cx + sx - s / 2 - 2, cy + sy - s / 2 - 2, s + 4, s + 4);
          } else {
            ctx.fillRect(cx + sx - s / 2, cy + sy - s / 2, s, s);
          }
        }
      }
      ctx.globalAlpha = 1;
      if (t >= 1 && hover === null && !settled) {
        settled = document.createElement('canvas');
        settled.width = cv.width;
        settled.height = cv.height;
        settled.getContext('2d')!.drawImage(cv, 0, 0);
      }
    };

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible || document.hidden) return;
      if (touch && now - (loop as unknown as { last?: number }).last! < 33) return;
      (loop as unknown as { last?: number }).last = now;
      // Settled + no hover: the cached bitmap is already on screen, so
      // repainting it (clearRect + drawImage) every frame is pure
      // main-thread cost under throttle (J2-R3-B4). Skip the draw; one
      // restore draw runs when a hover ends, then skipping resumes.
      // Park (J2-R4-B4): after 400 ms idle with no hover, snapshot the
      // settled bitmap onto the wrap and stop the loop entirely — the
      // live canvas surface itself is the scroll cost.
      if (settled && entered && hoverRef.current === null) {
        if (lastHover !== null) {
          lastHover = null;
          draw(now);
        }
        if (!parkTimer) parkTimer = window.setTimeout(park, 400);
        return;
      }
      if (parkTimer) {
        window.clearTimeout(parkTimer);
        parkTimer = 0;
      }
      lastHover = hoverRef.current;
      draw(now);
    };
    const ro = new ResizeObserver(() => {
      // A resize invalidates the snapshot: come back live, redraw at the
      // new size, then re-park once idle.
      if (parked) unpark();
      size();
      settled = null;
      if (still) draw(performance.now());
    });
    ro.observe(cv.parentElement!);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      // Seal scrolled out of view: drop the tooltip, never show a stale
      // byte when it comes back (J2-R3-B2).
      if (!e.isIntersecting) {
        hoverRef.current = null;
        tipRef.current = null;
        setTip(null);
      }
    });
    io.observe(cv);
    if (still) {
      draw(performance.now());
    } else {
      raf = requestAnimationFrame(loop);
    }
    return () => {
      destroyed = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(parkTimer);
      ro.disconnect();
      io.disconnect();
    };
  }, [bytes]);

  const onEnter = (e: React.PointerEvent) => {
    // A real unpark (canvas was parked) fires the wake pulse at the entry
    // point; entering an already-live seal shows nothing extra — the red
    // cell highlight on the next move is the live feedback there.
    if (!unparkRef.current()) return;
    const r = wrapRef.current?.getBoundingClientRect();
    if (!r) return;
    if (wakeTimerRef.current) clearTimeout(wakeTimerRef.current);
    setWake({ x: e.clientX - r.left, y: e.clientY - r.top, key: Date.now() });
    wakeTimerRef.current = setTimeout(() => setWake(null), 500);
  };

  const onMove = (e: React.PointerEvent) => {
    // The canvas may be parked (hidden): a move over the seal wakes it
    // first, then the hover highlight draws on the live canvas.
    unparkRef.current();
    updateFromPoint(e.clientX, e.clientY, e.pointerType);
  };

  // Touch has no hover: a tap inspects the tapped cell (same readout), then
  // the tooltip clears itself after 2.5 s so it never looks stuck.
  const touchClearRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    unparkRef.current();
    updateFromPoint(e.clientX, e.clientY, e.pointerType);
    if (touchClearRef.current) clearTimeout(touchClearRef.current);
    touchClearRef.current = setTimeout(() => {
      hoverRef.current = null;
      tipRef.current = null;
      setTip(null);
    }, 2500);
  };

  const updateFromPoint = (clientX: number, clientY: number, pointerType: string) => {
    lastPointerTypeRef.current = pointerType;
    if (!bytes || !canvasRef.current) return;
    const r = canvasRef.current.getBoundingClientRect();
    const s = Math.min(r.width, r.height);
    const col = Math.floor(((clientX - r.left) / s) * COLS);
    const row = Math.floor(((clientY - r.top) / s) * ROWS);
    if (col < 0 || col >= COLS || row < 0 || row >= ROWS) {
      hoverRef.current = null;
      if (tipRef.current !== null) {
        tipRef.current = null;
        setTip(null);
      }
      return;
    }
    const i = row * COLS + col;
    // Hovering blank space — the key cutout or outside the round seal —
    // inspects nothing: clear the highlight AND the tooltip. A stale
    // readout over the void (the reported byte #190 over empty space) is
    // worse than no readout.
    if (!isSeal(col, row) || isKey(col, row)) {
      hoverRef.current = null;
      if (tipRef.current !== null) {
        tipRef.current = null;
        setTip(null);
      }
      return;
    }
    hoverRef.current = i;
    // Only the tooltip re-renders, and only when the cell actually changes.
    if (tipRef.current !== i) {
      tipRef.current = i;
      setTip({ i, hex: bytes[i].toString(16).toUpperCase().padStart(2, '0'), x: clientX - r.left, y: clientY - r.top });
    } else if (pointerType !== 'touch') {
      // Same cell, mouse still moving: keep the tooltip glued to the cursor
      // without a re-render storm — update position via state only when the
      // cell changes; the tooltip is small and pointer-events-none.
      setTip((prev) =>
        prev && Math.abs(prev.x - (clientX - r.left)) > 24
          ? { ...prev, x: clientX - r.left, y: clientY - r.top }
          : prev,
      );
    }
  };

  // J2-R3-B2: a tooltip that survives scrolling shows a stale byte — the
  // cell under the cursor moved, but the readout still names the old one
  // (byte #325 persisted after a 200 px scroll). Any scroll clears the
  // hover readout immediately, and so does the seal leaving the viewport.
  useEffect(() => {
    const clear = () => {
      hoverRef.current = null;
      tipRef.current = null;
      setTip(null);
    };
    window.addEventListener('scroll', clear, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', clear, { capture: true });
  }, []);

  const onLeave = () => {
    // After a touch tap Chromium fires pointerleave when the touch ends —
    // clearing here would erase the tap readout before anyone reads it.
    // Touch tooltips are cleared by the 2.5 s timeout in onDown instead.
    if (lastPointerTypeRef.current === 'touch') return;
    hoverRef.current = null;
    tipRef.current = null;
    setTip(null);
  };

  return (
    // Pointer handlers live on the WRAP, not the canvas (J2-R4-B4): the
    // canvas parks (visibility hidden) at rest, and a hidden canvas
    // receives no pointer events — the wrap does, and it shares the
    // canvas's box, so hover coordinates are unchanged. Entering wakes
    // the live canvas before the first move is processed.
    <div ref={wrapRef} className={className} style={{ position: 'relative', aspectRatio: '1 / 1' }} onPointerMove={onMove} onPointerDown={onDown} onPointerLeave={onLeave} onPointerEnter={onEnter}>
      <canvas ref={canvasRef} style={{ display: 'block', margin: '0 auto', width: '100%', height: '100%' }} aria-hidden />
      {wake && <span key={wake.key} className="rg-seal-wake" style={{ left: wake.x, top: wake.y }} aria-hidden />}
      {tip && (
        <div
          data-seal-tip
          className="rg-mono"
          style={{
            position: 'absolute',
            left: Math.min(tip.x + 12, 220),
            top: Math.max(tip.y - 12, 8),
            background: '#0B0F14',
            color: '#F6F4EF',
            fontSize: 14,
            padding: '4px 8px',
            borderRadius: 6,
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          byte #{tip.i} · 0x{tip.hex}
        </div>
      )}
    </div>
  );
}
