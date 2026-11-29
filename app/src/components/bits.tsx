import { animate, motion, useInView, useReducedMotion } from 'framer-motion';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { TagKind } from '../lib/labels';

export function Tag({ kind, title }: { kind: TagKind; title?: string }) {
  return (
    <span className={`rg-tag rg-tag--${kind.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`} title={title}>
      {kind === 'LIVE' && <i className="rg-dot" aria-hidden />}
      {kind === 'SNAPSHOT' ? 'Recorded snapshot' : kind[0] + kind.slice(1).toLowerCase()}
    </span>
  );
}

export function Count({
  to,
  className,
  format = (n: number) => Math.round(n).toLocaleString('en-US'),
}: {
  to: number;
  className?: string;
  format?: (n: number) => string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.6 });
  const still = useReducedMotion();
  // NEVER lead with zeroes (harsh review R1): the final value is painted
  // first. The count-up used to start at 0 and read 0,0,0,0 in the DOM on
  // first paint. Now the value starts at `to`; the animation, if any, runs
  // from 90% of `to` after paint, never from 0.
  const [val, setVal] = useState(to);
  useEffect(() => {
    if (!seen || still) return;
    const controls = animate(to * 0.9, to, { duration: 0.9, ease: [0.16, 1, 0.3, 1], onUpdate: setVal });
    return () => controls.stop();
  }, [seen, still, to]);
  return (
    <span ref={ref} className={className}>
      {format(val)}
    </span>
  );
}

export function Rise({
  text,
  as = 'h2',
  className,
}: {
  text: string;
  as?: 'h1' | 'h2' | 'h3' | 'p';
  className?: string;
}) {
  // STATIC by design (R2-D5): the old version hid every word at y:105%
  // inside an overflow-hidden mask and rose it in on whileInView (0.8s +
  // 0.045s/word stagger). On a loaded machine the hero H1 sat clipped
  // mid-glyph and the closing CTA read as a row of tiny white blocks for
  // ~6s — legibility waited on framer-motion's rAF loop running the
  // animation to the end. A headline's job is to be legible on first
  // paint, so there is no entrance animation here at all: the text is in
  // the DOM at full opacity with no transform, and nothing can stall it.
  // (The `delay` prop is gone with the animation — no call site passed it.)
  const TagEl = as;
  return (
    <TagEl className={`rg-rise rg-rise--${as}${className ? ` ${className}` : ''}`}>
      {text}
    </TagEl>
  );
}

export function Magnetic({ children, strength = 0.28 }: { children: ReactNode; strength?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const still = useReducedMotion();
  const [pos, setPos] = useState({ x: 0, y: 0 });
  return (
    <motion.span
      ref={ref}
      style={{ display: 'inline-block' }}
      animate={pos}
      transition={{ type: 'spring', stiffness: 220, damping: 16, mass: 0.4 }}
      onPointerMove={(e) => {
        if (still || e.pointerType !== 'mouse' || !ref.current) return;
        const r = ref.current.getBoundingClientRect();
        setPos({ x: (e.clientX - r.left - r.width / 2) * strength, y: (e.clientY - r.top - r.height / 2) * strength });
      }}
      onPointerLeave={() => setPos({ x: 0, y: 0 })}
    >
      {children}
    </motion.span>
  );
}

const DRAW = { off: { strokeDashoffset: 1 }, on: { strokeDashoffset: 0 } };

export function SvgCheck({ on, refused = false }: { on: boolean; refused?: boolean }) {
  const still = useReducedMotion();
  const v = on || still;
  return (
    <svg viewBox="0 0 40 40" className={`rg-check ${refused ? 'rg-check--refused' : ''}`} width="40" height="40" aria-hidden>
      <circle cx="20" cy="20" r="17" className="rg-check__track" />
      <motion.circle
        cx="20"
        cy="20"
        r="17"
        className="rg-check__ring"
        pathLength={1}
        strokeDasharray="1 1"
        variants={DRAW}
        initial={still ? 'on' : 'off'}
        animate={v ? 'on' : 'off'}
        transition={{ duration: 0.7, ease: [0.65, 0, 0.35, 1] }}
        style={{ rotate: -90, transformOrigin: '50% 50%' }}
      />
      {refused ? (
        <motion.path
          d="M14 14l12 12M26 14L14 26"
          className="rg-check__tick"
          pathLength={1}
          strokeDasharray="1 1"
          variants={DRAW}
          initial={still ? 'on' : 'off'}
          animate={v ? 'on' : 'off'}
          transition={{ duration: 0.4, delay: v && !still ? 0.55 : 0 }}
        />
      ) : (
        <motion.path
          d="M12.5 20.5 18 26l10-11"
          className="rg-check__tick"
          pathLength={1}
          strokeDasharray="1 1"
          variants={DRAW}
          initial={still ? 'on' : 'off'}
          animate={v ? 'on' : 'off'}
          transition={{ duration: 0.4, delay: v && !still ? 0.55 : 0 }}
        />
      )}
    </svg>
  );
}
