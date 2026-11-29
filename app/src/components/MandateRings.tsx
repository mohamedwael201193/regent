import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * MandateRings — the hero's one visual world ("The Four Rings", design/
 * IDENTITY_BRIEF.md §Visual world, 2026-11-29).
 *
 * Four concentric stipple rings radiate from the Mandate Seal at the centre,
 * one ring per owner-granted permission: PAY · STAKE · CLAIM · VOTE.
 * Every dot is placed by a real byte: a deterministic SHA-256 stream seeded
 * with the recorded grant hash 77652EC1…17B8B and the refusal hash
 * DF91D0E7…EB9423 (the same bytes the chain verified). Dot presence, size
 * and shade all come from that stream — nothing decorative is invented.
 * One thin FLAT regent line marks each ring's outer boundary (purple only
 * as a flat accent, never a gradient, glow or wash). The canvas is static
 * (redrawn on resize only) and aria-hidden; the ring names are real DOM
 * text for screen readers and the probe.
 */
const GRANT_HASH = '77652EC112CD861D11139C6D3E1F89D11DC27D712FC5021941304C05E5317B8B';
const REFUSAL_HASH = 'DF91D0E7F1C373C7F18192C2150A0A78572EA1CF906DF4C258C83278D9EB9423';
const RINGS: { name: string; detail: string; angleDeg: number }[] = [
  // One label per ring, each at its own clock position so the four names
  // never stack on each other: PAY top, STAKE upper-right, CLAIM
  // upper-left, VOTE bottom.
  { name: 'PAY', detail: 'pay listed payees · 5 QOR total', angleDeg: 0 },
  { name: 'STAKE', detail: 'stake listed validators · 20 QOR total', angleDeg: 55 },
  { name: 'CLAIM', detail: 'rewards to your own withdraw address', angleDeg: -55 },
  { name: 'VOTE', detail: 'governance · YES / NO / ABSTAIN', angleDeg: 180 },
];
const RING_GAP = [1.32, 1.72, 2.16, 2.64];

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

export function MandateRings({ children }: { children: ReactNode }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const sealBoxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bytesRef = useRef<Uint8Array | null>(null);
  // Label positions ({x, y} px from the field's top-left) measured in
  // draw() from the same radii the canvas uses, so DOM labels always sit
  // on their rings. Null until the first draw: the old {0,0} initial put
  // all four labels on the seal's centre, then jumped them to the rings —
  // a load-phase layout shift (J2-R3-B3).
  const [labelPos, setLabelPos] = useState<{ x: number; y: number }[] | null>(null);

  useEffect(() => {
    let alive = true;
    deriveBytes(8192).then((b) => {
      if (alive) {
        bytesRef.current = b;
        draw();
      }
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const draw = () => {
    const cv = canvasRef.current;
    const wrap = wrapRef.current;
    const sealBox = sealBoxRef.current;
    const bytes = bytesRef.current;
    if (!cv || !wrap || !sealBox || !bytes) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    cv.width = w * dpr;
    cv.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const sealR = sealBox.clientWidth / 2;
    if (sealR < 20) return;
    // Scale so the outermost ring always fits inside the field (full-bleed
    // crop on wide screens, fully contained on phones). The 40px margin
    // leaves room for the outermost ring's label above its line.
    const fit = Math.min(1, (Math.min(w, h) / 2 - 40) / (sealR * RING_GAP[3]));
    const tops: { x: number; y: number }[] = [];
    let bi = 0;
    const nextByte = () => bytes[bi++ % bytes.length];
    // Sparse full-frame stipple from the same byte stream (Ref 1's dot
    // clouds): the artwork is genuinely full-bleed, not a medallion on
    // empty paper. Very faint — the rings stay the figure.
    ctx.fillStyle = '#14181d';
    for (let i = 0; i < 900; i++) {
      const bx = nextByte();
      const by = nextByte();
      const bs = nextByte();
      if (bs < 200) continue;
      ctx.globalAlpha = 0.08 + ((bs >> 4) % 3) * 0.03;
      ctx.beginPath();
      ctx.arc((bx / 255) * w, (by / 255) * h, 0.9 + ((bs >> 2) % 3) * 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    RINGS.forEach((ring, k) => {
      const r = sealR * RING_GAP[k] * fit;
      const a = (ring.angleDeg * Math.PI) / 180;
      const off = r + 16 + 12;
      // Half of the rendered pill: 11px mono caps + 0.22em tracking + 6px padding each side.
      const labelHalf = (ring.name.length * (11 * 0.6 + 11 * 0.22) + 12) / 2 + 4;
      // Keep the label fully inside the field: on a phone the STAKE label
      // used to land past the right edge and was cut to "ST".
      tops.push({ x: Math.min(w - labelHalf, Math.max(labelHalf, cx + off * Math.sin(a))), y: cy - off * Math.cos(a) });
      // Flat regent boundary line for this permission.
      ctx.beginPath();
      ctx.arc(cx, cy, r + 16, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(91,61,245,0.4)';
      ctx.lineWidth = 1;
      ctx.stroke();
      // Stipple band: dots on concentric sub-circles, presence/size/shade
      // all from the byte stream. Wide, dense bands — the rings must read
      // as rings, not hairlines.
      for (let sub = -18; sub <= 18; sub += 5) {
        const rr = r + sub;
        const step = 6;
        const n = Math.floor((Math.PI * 2 * rr) / step);
        for (let i = 0; i < n; i++) {
          const b = nextByte();
          if (b < 80) continue; // ~69% density — stipple, not solid
          const a = (i / n) * Math.PI * 2;
          const x = cx + Math.cos(a) * rr;
          const y = cy + Math.sin(a) * rr;
          const dot = 0.9 + (b % 4) * 0.45;
          if (k === 0 && b >= 240) ctx.fillStyle = '#5B3DF5';
          else if (b >= 210) ctx.fillStyle = '#14181d';
          else if (b >= 160) ctx.fillStyle = '#3a3f47';
          else ctx.fillStyle = '#8a929c';
          ctx.globalAlpha = 0.55 + ((b >> 3) % 4) * 0.12;
          ctx.beginPath();
          ctx.arc(x, y, dot, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    });
    ctx.globalAlpha = 1;
    setLabelPos((prev) =>
      prev && prev.every((v, i) => Math.abs(v.x - tops[i].x) < 1 && Math.abs(v.y - tops[i].y) < 1) ? prev : tops,
    );
    // Park the rings canvas (J2-R4-B4): the rings never change after a
    // draw (they redraw on resize only) and carry no interactivity — the
    // hover lives on the seal child, the labels are DOM. A live canvas
    // surface in the scrolling layer tree costs fps on every scroll frame
    // (the lattice fix proved it), so the drawn bitmap becomes the
    // wrap's background image and the canvas hides. A resize redraws and
    // re-snapshots; the picture is pixel-identical either way.
    try {
      wrap.style.backgroundImage = `url(${cv.toDataURL()})`;
      wrap.style.backgroundSize = '100% 100%';
      cv.style.visibility = 'hidden';
    } catch {
      // Snapshot failed (tainted canvas cannot happen here — all bytes
      // are drawn, nothing is loaded) — leave the live canvas up.
    }
  };

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => draw());
    ro.observe(wrap);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={wrapRef}
      className="rg-rings"
      style={{ position: 'relative', width: '100%', height: 'min(clamp(560px, 62vh, 680px), max(400px, 100vw))', overflow: 'hidden' }}
      role="img"
      aria-label="Four concentric rings around the mandate key, one per granted permission: pay, stake, claim, vote. Every dot is drawn from the bytes of the recorded grant and refusal transactions."
    >
      <canvas ref={canvasRef} className="rg-rings__canvas" aria-hidden style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      <div
        ref={sealBoxRef}
        style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: 'min(400px, 72vw)', aspectRatio: '1 / 1' }}
      >
        {children}
      </div>
      {/* Ring names: real DOM text, positioned on their rings by draw(). */}
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} aria-hidden>
        {labelPos &&
          RINGS.map((ring, k) => (
            <span
              key={ring.name}
              className="rg-mono rg-rings__label"
              data-ring={ring.name}
              title={ring.detail}
              style={{
                position: 'absolute',
                left: labelPos[k].x,
                top: labelPos[k].y,
              transform: 'translate(-50%, -50%)',
              fontSize: 11,
              letterSpacing: '0.22em',
              color: k === 0 ? '#5B3DF5' : '#6b7280',
              fontWeight: 700,
              whiteSpace: 'nowrap',
              background: '#F6F4EF',
              padding: '2px 6px',
              borderRadius: 4,
            }}
          >
            {ring.name}
          </span>
        ))}
      </div>
    </div>
  );
}
