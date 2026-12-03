import { useEffect, useRef } from 'react';
import { MandateRings } from './MandateRings';
import { SealField } from './SealField';

/** Three short story beats told against the mandate rings. GSAP sequences
 *  them (transform + opacity only), pauses off-screen, and is a no-op when
 *  the user prefers reduced motion. gsap itself is loaded only here. */
const BEATS = [
  { n: '01', title: 'You signed a mandate.', body: 'Your agent holds only the powers you granted.' },
  { n: '02', title: 'A classical key is stolen.', body: 'A quantum-era attacker tries to act as you.' },
  { n: '03', title: 'The chain refuses.', body: 'Only your ML-DSA-87 signature can change the mandate.' },
];

export function HeroScene() {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      root.dataset.beat = '2';
      root.classList.add('is-still');
      return;
    }

    let dead = false;
    let tl: { pause: () => void; play: () => void; kill: () => void } | null = null;
    let io: IntersectionObserver | null = null;
    const off: Array<() => void> = [];

    void import('gsap').then(({ default: gsap }) => {
      if (dead || !rootRef.current) return;
      const el = rootRef.current;
      const tilt = el.querySelector('.rg-hs__tilt') as HTMLElement;
      const shake = el.querySelector('.rg-hs__shake') as HTMLElement;
      const key = el.querySelector('.rg-hs__key') as HTMLElement;
      const stamp = el.querySelector('.rg-hs__stamp') as HTMLElement;
      const flare = el.querySelector('.rg-hs__flare') as HTMLElement;
      const beats = el.querySelectorAll('.rg-hs__beat');
      if (!tilt || !shake || !key || !stamp || !flare) return;

      gsap.set(key, { x: 160, y: -48, scale: 0.88, autoAlpha: 0 });
      gsap.set(stamp, { scale: 1.18, autoAlpha: 0 });
      gsap.set(flare, { scale: 0.85, autoAlpha: 0 });
      gsap.set(beats, { autoAlpha: 0.38 });
      gsap.set(beats[0], { autoAlpha: 1 });

      const timeline = gsap.timeline({
        repeat: -1,
        repeatDelay: 0.6,
        defaults: { ease: 'power3.out' },
      });
      tl = timeline;

      const beat = (i: number) => () => {
        el.dataset.beat = String(i);
      };

      timeline.addLabel('mandate')
        .call(beat(0))
        .to(beats, { autoAlpha: 0.38, duration: 0.28 }, 'mandate')
        .to(beats[0], { autoAlpha: 1, duration: 0.4 }, 'mandate')
        .fromTo(shake, { scale: 0.97, autoAlpha: 0.88 }, { scale: 1, autoAlpha: 1, duration: 0.85, ease: 'power3.out' }, 'mandate')
        .to({}, { duration: 1.45 })
        .addLabel('steal')
        .call(beat(1))
        .to(beats, { autoAlpha: 0.38, duration: 0.28 }, 'steal')
        .to(beats[1], { autoAlpha: 1, duration: 0.4 }, 'steal')
        .to(key, { x: 10, y: 6, scale: 1, autoAlpha: 1, duration: 0.7, ease: 'power2.in' }, 'steal+=0.05')
        .to(shake, { x: 7, duration: 0.06, repeat: 5, yoyo: true, ease: 'power1.inOut' }, 'steal+=0.62')
        .set(shake, { x: 0 })
        .to({}, { duration: 0.28 })
        .addLabel('refuse')
        .call(beat(2))
        .to(beats, { autoAlpha: 0.38, duration: 0.28 }, 'refuse')
        .to(beats[2], { autoAlpha: 1, duration: 0.4 }, 'refuse')
        .to(flare, { autoAlpha: 1, scale: 1, duration: 0.35, ease: 'power2.out' }, 'refuse')
        .to(key, { autoAlpha: 0, scale: 0.72, y: 28, duration: 0.35, ease: 'power2.in' }, 'refuse')
        .fromTo(stamp, { scale: 1.18, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.45, ease: 'power3.out', immediateRender: false }, 'refuse+=0.12')
        .to({}, { duration: 1.7 })
        .to(stamp, { autoAlpha: 0, scale: 0.96, duration: 0.35 }, '+=0.15')
        .to(flare, { autoAlpha: 0, duration: 0.3 }, '<')
        .set(key, { x: 160, y: -48, scale: 0.88 });

      const vis = el.querySelector('.rg-hs__tilt') ?? el;
      io = new IntersectionObserver(
        ([e]) => {
          if (e.isIntersecting) tl?.play();
          else tl?.pause();
        },
        { threshold: 0.15 },
      );
      io.observe(vis);

      if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
        const xTo = gsap.quickTo(tilt, 'x', { duration: 0.5, ease: 'power3' });
        const yTo = gsap.quickTo(tilt, 'y', { duration: 0.5, ease: 'power3' });
        const onMove = (ev: PointerEvent) => {
          const r = tilt.getBoundingClientRect();
          xTo(((ev.clientX - r.left) / r.width - 0.5) * 14);
          yTo(((ev.clientY - r.top) / r.height - 0.5) * 10);
        };
        const onLeave = () => {
          xTo(0);
          yTo(0);
        };
        tilt.addEventListener('pointermove', onMove);
        tilt.addEventListener('pointerleave', onLeave);
        off.push(() => {
          tilt.removeEventListener('pointermove', onMove);
          tilt.removeEventListener('pointerleave', onLeave);
        });
      }
    });

    return () => {
      dead = true;
      tl?.kill();
      io?.disconnect();
      off.forEach((fn) => fn());
    };
  }, []);

  return (
    <div className="rg-hs" ref={rootRef} data-beat="0">
      <ol className="rg-hs__beats">
        {BEATS.map((b) => (
          <li key={b.n} className="rg-hs__beat">
            <span className="rg-hs__num" aria-hidden>
              {b.n}
            </span>
            <div>
              <p className="rg-hs__title">{b.title}</p>
              <p className="rg-hs__body">{b.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="rg-hs__tilt">
        <div className="rg-hs__shake">
          <MandateRings>
            <SealField className="" />
          </MandateRings>
          <div className="rg-hs__key" aria-hidden>
            <svg viewBox="0 0 64 64" width="56" height="56">
              <circle cx="22" cy="22" r="10" fill="none" stroke="currentColor" strokeWidth="3" />
              <path d="M30 28l22 22M44 42h8M38 48h8" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            </svg>
          </div>
          <div className="rg-hs__flare" aria-hidden />
          <div className="rg-hs__stamp" aria-hidden>
            <span className="rg-hs__stamp-word">Refused</span>
            <span className="rg-hs__stamp-why">ML-DSA-87</span>
          </div>
        </div>
      </div>
    </div>
  );
}
