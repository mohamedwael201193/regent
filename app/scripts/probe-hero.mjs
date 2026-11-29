// Hero probe (tasteskill hero rules): the hero must never be bare.
// Usage: node scripts/probe-hero.mjs (vite preview on 4173 first).
// Checks at 1440x900 and 390x844:
//  - the seal canvas renders (non-zero, drawn pixels);
//  - the Four Rings canvas renders (stipple dots from real grant/refusal
//    bytes) with all 4 ring labels PAY/STAKE/CLAIM/VOTE on their rings;
//  - the mechanism flow renders all 4 real-value nodes + pulses move;
//  - no caption sits under the seal;
//  - the whole mosaic (rings field) is fully visible above the fold on
//    desktop (two-column hero, harsh review R1);
//  - hero grid / flow strip share the same left edge;
//  - the hero H1 is huge (>= 54px at both viewports);
//  - no horizontal overflow.
import { chromium } from 'playwright';

const browser = await chromium.launch();
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

for (const vp of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  await page.goto('http://127.0.0.1:4173/?nolenis', { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 3000));
  // The seal draws only when visible (IntersectionObserver-gated, by
  // design): scroll it into view, let it settle, then back to the top so
  // every layout measurement below is taken at scroll 0. The settled seal
  // keeps its bitmap after scrolling back.
  await page.evaluate(() => document.querySelector('header#top .rg-rings')?.scrollIntoView({ block: 'center' }));
  await new Promise((r) => setTimeout(r, 1800));
  await page.evaluate(() => window.scrollTo(0, 0));
  await new Promise((r) => setTimeout(r, 500));
  const h = await page.evaluate(async () => {
    const header = document.querySelector('header#top');
    // The seal canvas is the one WITHOUT the rings class (the rings canvas
    // comes first in the DOM — the old bare `canvas` selector read it).
    const seal = document.querySelector('header#top canvas:not(.rg-rings__canvas)');
    const sealRect = seal?.getBoundingClientRect();
    // Is the canvas actually drawn? Read its own bitmap directly. Sample
    // every 97th pixel: a stride that is a multiple of the 20px cell pitch
    // (e.g. every 100th pixel) lands only on the gaps between cells and
    // reads an undrawn seal as blank — that aliasing failed this check
    // twice on a drawn seal before the stride was fixed.
    let sealDrawn = false;
    if (seal) {
      const ctx = seal.getContext('2d');
      const d = ctx.getImageData(0, 0, seal.width, seal.height).data;
      const colors = new Set();
      let nonPaper = 0;
      const totalPx = seal.width * seal.height;
      for (let p = 0; p < totalPx; p += 97) {
        const i = p * 4;
        colors.add(`${d[i]},${d[i + 1]},${d[i + 2]}`);
        if (Math.abs(d[i] - 246) > 20 || Math.abs(d[i + 1] - 244) > 20) nonPaper++;
      }
      sealDrawn = colors.size > 4 && nonPaper > 10;
    }
    const rings = document.querySelector('header#top canvas.rg-rings__canvas');
    let ringsDrawn = false;
    let ringsRegent = false;
    if (rings) {
      const ctx = rings.getContext('2d');
      const d = ctx.getImageData(0, 0, rings.width, rings.height).data;
      const colors = new Set();
      let nonPaper = 0;
      const totalPx = rings.width * rings.height;
      for (let p = 0; p < totalPx; p += 97) {
        const i = p * 4;
        colors.add(`${d[i]},${d[i + 1]},${d[i + 2]}`);
        if (Math.abs(d[i] - 246) > 20 || Math.abs(d[i + 1] - 244) > 20) nonPaper++;
      }
      ringsDrawn = colors.size > 4 && nonPaper > 200;
      // Regent dots are few and ~2px: sample densely (every 10th pixel)
      // or the sparse stride misses them (the first mobile run did).
      for (let i = 0; i < d.length; i += 40) {
        if (d[i] === 91 && d[i + 1] === 61 && d[i + 2] === 245) {
          ringsRegent = true;
          break;
        }
      }
    }
    const ringLabels = ['PAY', 'STAKE', 'CLAIM', 'VOTE'].filter((n) =>
      document.querySelector(`header#top .rg-rings__label[data-ring="${n}"]`),
    );
    // Every label must sit inside the rings field (not pushed off-canvas).
    const labelsInside = ['PAY', 'STAKE', 'CLAIM', 'VOTE'].every((n) => {
      const el = document.querySelector(`header#top .rg-rings__label[data-ring="${n}"]`);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const field = document.querySelector('header#top .rg-rings')?.getBoundingClientRect();
      return (
        field &&
        r.top >= field.top - 1 &&
        r.bottom <= field.bottom + 1 &&
        r.left >= field.left - 1 &&
        r.right <= field.right + 1
      );
    });
    const flow = document.querySelector('.rg-flow');
    const flowText = flow?.innerText ?? '';
    const nodes = ['Grant', 'Decision', 'Signature', 'Anchor'].filter((n) => flowText.includes(n));
    const values = ['ebe6c42e', '6674a9cf', '4,627 bytes', '77652EC1'].filter((v) => flowText.includes(v));
    const pulse = document.querySelector('.rg-flow-pulse');
    // CSS animates cx; the attribute never changes, the computed value does.
    const cx1 = pulse ? getComputedStyle(pulse).cx : null;
    await new Promise((r) => setTimeout(r, 900));
    const cx2 = pulse ? getComputedStyle(pulse).cx : null;
    const caption = Array.from(document.querySelectorAll('header#top p')).some((p) =>
      p.textContent.includes('Each cell is one byte'),
    );
    const h1 = document.querySelector('header#top h1')?.getBoundingClientRect();
    const ringsField = document.querySelector('header#top .rg-rings')?.getBoundingClientRect();
    const ringsBottom = ringsField ? Math.round(ringsField.bottom) : null;
    const ringsTop = ringsField ? Math.round(ringsField.top) : null;
    const gridLeft = document.querySelector('header#top > div')?.getBoundingClientRect().left;
    const flowLeft = flow?.getBoundingClientRect().left;
    return {
      headerH: Math.round(header.getBoundingClientRect().height),
      seal: sealRect ? { w: Math.round(sealRect.width), h: Math.round(sealRect.height) } : null,
      sealDrawn,
      ringsDrawn,
      ringsRegent,
      ringLabels,
      labelsInside,
      nodes,
      values,
      pulseMoves: cx1 !== null && cx2 !== null && cx1 !== cx2,
      caption,
      h1: h1 ? { size: Math.round(parseFloat(getComputedStyle(document.querySelector('header#top h1')).fontSize)), top: Math.round(h1.top) } : null,
      ringsBottom,
      ringsTop,
      gridLeft: gridLeft !== undefined ? Math.round(gridLeft) : null,
      flowLeft: flowLeft !== undefined ? Math.round(flowLeft) : null,
      scrollW: document.documentElement.scrollWidth,
      vw: innerWidth,
      vh: innerHeight,
    };
  });
  check(`${vp.name} seal renders with drawn pixels`, h.seal && h.seal.w > 200 && h.sealDrawn, JSON.stringify(h.seal));
  check(`${vp.name} rings render with drawn stipple pixels`, h.ringsDrawn === true);
  check(`${vp.name} rings carry flat regent dots`, h.ringsRegent === true);
  check(`${vp.name} all 4 ring labels present`, h.ringLabels.length === 4, JSON.stringify(h.ringLabels));
  check(`${vp.name} ring labels sit inside the rings field`, h.labelsInside === true);
  check(`${vp.name} hero H1 is huge`, (h.h1?.size ?? 0) >= 54, `h1=${h.h1?.size}px`);
  check(`${vp.name} flow has all 4 nodes`, h.nodes.length === 4, JSON.stringify(h.nodes));
  check(`${vp.name} flow shows all 4 real values`, h.values.length === 4, JSON.stringify(h.values));
  check(`${vp.name} flow pulse moves`, h.pulseMoves === true);
  check(`${vp.name} no caption under the seal`, h.caption === false);
  // Two-column hero: the whole mosaic must sit above the fold on desktop.
  // On phones the hero stacks (type first), so only the rings' top must
  // start within two screens — the seal is reached with a short scroll.
  if (vp.name === 'desktop') {
    check(`${vp.name} mosaic fully above the fold`, h.ringsBottom !== null && h.ringsBottom <= h.vh, `ringsBottom=${h.ringsBottom} vh=${h.vh}`);
  } else {
    check(`${vp.name} rings start within reach`, h.ringsTop !== null && h.ringsTop < h.vh * 2, `ringsTop=${h.ringsTop} vh=${h.vh}`);
  }
  check(`${vp.name} equal left edges (grid vs flow)`, h.gridLeft === h.flowLeft, `grid=${h.gridLeft} flow=${h.flowLeft}`);
  check(`${vp.name} no horizontal overflow`, h.scrollW <= h.vw, `scrollW=${h.scrollW}`);
  console.log(`  ${vp.name}: h1 ${h.h1?.size}px, header ${h.headerH}px`);
  await page.close();
}
await browser.close();
console.log(failures === 0 ? '\nALL HERO CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
