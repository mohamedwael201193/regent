import { useEffect, useRef, useState } from 'react';
import { useScroll } from 'framer-motion';

/**
 * The Mandate Seal. A square seal whose cells are bytes rooted in two real
 * recorded transactions: the owner grant tx and the stranger-refusal tx.
 * Bytes are derived by hashing the two hashes (deterministic, real-rooted).
 * The centre is cut as a key silhouette — the permissioned key.
 * Hover inspects a byte's exact hex; scrolling scatters the cells.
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

/** Key silhouette: bow circle + shaft + two teeth. True = cell is part of the key (left empty). */
function isKey(col: number, row: number): boolean {
  const dx = col - 9.5;
  const dy = row - 4.5;
  if (dx * dx + dy * dy <= 3.4 * 3.4) return true; // bow
  if (col >= 9 && col <= 10 && row >= 8 && row <= 17) return true; // shaft
  if (row === 13 && col >= 11 && col <= 13) return true; // tooth 1
  if (row === 16 && col >= 11 && col <= 12) return true; // tooth 2
  return false;
}

export function SealField({ className }: { className?: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ i: number; hex: string; x: number; y: number } | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const { scrollYProgress } = useScroll({ target: wrapRef, offset: ['start start', 'end start'] });
  const progressRef = useRef(0);

  useEffect(() => {
    let alive = true;
    deriveBytes(COLS * ROWS).then((b) => {
      if (alive) setBytes(b);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const unsub = scrollYProgress.on('change', (v) => {
      progressRef.current = v;
    });
    return unsub;
  }, [scrollYProgress]);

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
    const t0 = performance.now();
    const size = () => {
      const r = cv.parentElement!.getBoundingClientRect();
      const s = Math.min(r.width, r.height);
      cv.width = s * dpr;
      cv.height = s * dpr;
      cv.style.width = `${s}px`;
      cv.style.height = `${s}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return s;
    };
    let S = size();
    const cell = S / COLS;
    const cx = S / 2;
    const cy = S / 2;

    const draw = (now: number) => {
      const t = Math.min(1, (now - t0) / 1100);
      const ease = 1 - Math.pow(1 - t, 4);
      const scatter = progressRef.current;
      if (settled && t >= 1 && scatter === 0 && !hover) {
        ctx.clearRect(0, 0, S, S);
        ctx.drawImage(settled, 0, 0, S, S);
        return;
      }
      ctx.clearRect(0, 0, S, S);
      for (let row = 0; row < ROWS; row++) {
        for (let col = 0; col < COLS; col++) {
          const i = row * COLS + col;
          if (isKey(col, row)) continue;
          const b = bytes[i];
          const x0 = col * cell;
          const y0 = row * cell;
          const dx = x0 + cell / 2 - cx;
          const dy = y0 + cell / 2 - cy;
          const dist = Math.hypot(dx, dy) || 1;
          const fly = (1 - ease) * 90;
          const ang = Math.atan2(dy, dx);
          const sx = dx + Math.cos(ang) * fly + (dx / dist) * scatter * 220;
          const sy = dy + Math.sin(ang) * fly + (dy / dist) * scatter * 220;
          const alpha = ease * (1 - scatter * 0.55);
          const pad = cell * 0.14;
          const s = cell - pad * 2;
          ctx.globalAlpha = Math.max(0, alpha);
          if (b >= 224) ctx.fillStyle = '#5B3DF5';
          else if (b >= 160) ctx.fillStyle = '#3a3f47';
          else if (b >= 96) ctx.fillStyle = '#14181d';
          else ctx.fillStyle = '#6b7280';
          if (hover && hover.i === i) {
            ctx.fillStyle = '#D6453D';
            ctx.fillRect(cx + sx - s / 2 - 2, cy + sy - s / 2 - 2, s + 4, s + 4);
          } else {
            ctx.fillRect(cx + sx - s / 2, cy + sy - s / 2, s, s);
          }
        }
      }
      ctx.globalAlpha = 1;
      if (t >= 1 && scatter === 0 && !hover && !settled) {
        settled = document.createElement('canvas');
        settled.width = cv.width;
        settled.height = cv.height;
        settled.getContext('2d')!.drawImage(cv, 0, 0);
      }
    };

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible || document.hidden) return;
      if (touch && now - (loop as unknown as { last?: number }).last! < 33 && progressRef.current === 0) return;
      (loop as unknown as { last?: number }).last = now;
      draw(now);
    };
    const ro = new ResizeObserver(() => {
      S = size();
      settled = null;
      if (still) draw(performance.now());
    });
    ro.observe(cv.parentElement!);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
    });
    io.observe(cv);
    if (still) {
      draw(performance.now());
    } else {
      raf = requestAnimationFrame(loop);
    }
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
    };
  }, [bytes, hover]);

  const onMove = (e: React.PointerEvent) => {
    if (!bytes || !canvasRef.current) return;
    const r = canvasRef.current.getBoundingClientRect();
    const s = Math.min(r.width, r.height);
    const col = Math.floor(((e.clientX - r.left) / s) * COLS);
    const row = Math.floor(((e.clientY - r.top) / s) * ROWS);
    if (col < 0 || col >= COLS || row < 0 || row >= ROWS) {
      setHover(null);
      return;
    }
    const i = row * COLS + col;
    setHover({ i, hex: bytes[i].toString(16).toUpperCase().padStart(2, '0'), x: e.clientX - r.left, y: e.clientY - r.top });
  };

  return (
    <div ref={wrapRef} className={className} style={{ position: 'relative', aspectRatio: '1 / 1' }}>
      <canvas ref={canvasRef} onPointerMove={onMove} onPointerLeave={() => setHover(null)} style={{ display: 'block', margin: '0 auto', width: '100%', height: '100%' }} aria-hidden />
      {hover && (
        <div
          className="rg-mono"
          style={{
            position: 'absolute',
            left: Math.min(hover.x + 12, 220),
            top: Math.max(hover.y - 12, 8),
            background: '#0B0F14',
            color: '#F6F4EF',
            fontSize: 12,
            padding: '4px 8px',
            borderRadius: 6,
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          byte #{hover.i} · 0x{hover.hex}
        </div>
      )}
    </div>
  );
}
