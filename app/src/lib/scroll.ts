/** Programmatic scrolling under Lenis (J2-R5-N2).
 *
 * Lenis owns window scroll: after real wheel scrolling, a native
 * scrollIntoView is dragged back to Lenis's target (measured: a jump to
 * "Ask the chain" left scrollY at 3500). In-page anchor clicks already
 * go through lenis.scrollTo (App.tsx); Lab + Owner used native
 * scrollIntoView and fought it. Every programmatic scroll now goes
 * through scrollToElement: Lenis when it exists, native smooth scroll
 * when it doesn't (reduced-motion / ?nolenis, where App never creates
 * one). No-loading rule is unaffected — this only changes how the jump
 * is performed, not whether content waits on anything. */
import type Lenis from 'lenis';

let lenis: Lenis | null = null;

export function setLenis(instance: Lenis | null): void {
  lenis = instance;
}

export function getLenis(): Lenis | null {
  return lenis;
}

export type ScrollBlock = 'start' | 'center' | 'nearest';

export function scrollToElement(el: HTMLElement, block: ScrollBlock = 'nearest'): void {
  if (!lenis) {
    el.scrollIntoView({ behavior: 'smooth', block });
    return;
  }
  // Lenis scrollTo honours the element's scroll-margin-top (140px, so the
  // target lands under the pill nav) — the same behaviour the anchor
  // handler in App.tsx relies on.
  if (block === 'center') {
    const h = el.getBoundingClientRect().height;
    const vh = typeof window === 'undefined' ? 0 : window.innerHeight;
    lenis.scrollTo(el, { offset: -(vh - h) / 2 });
    return;
  }
  if (block === 'nearest') {
    const r = el.getBoundingClientRect();
    const vh = typeof window === 'undefined' ? 0 : window.innerHeight;
    if (r.top >= 0 && r.bottom <= vh) return; // already fully visible
    if (r.top < 0) {
      lenis.scrollTo(el);
      return;
    }
    // Below the fold: bring its bottom edge into view.
    const sy = typeof window === 'undefined' ? 0 : window.scrollY;
    lenis.scrollTo(sy + r.bottom - vh + 8);
    return;
  }
  lenis.scrollTo(el);
}
