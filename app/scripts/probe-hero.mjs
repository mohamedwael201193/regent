// Hero probe (tasteskill hero rules): the hero must never be bare.
// Usage: node scripts/probe-hero.mjs (vite preview on 4173 first).
// Checks at 1440x900 and 390x844:
//  - the seal canvas renders (non-zero, drawn pixels);
//  - the generated backdrop loads (hero-bg.webp, not an empty ground);
//  - the mechanism flow renders all 4 real-value nodes + pulses move;
//  - no caption sits under the seal;
//  - the hero fills the first screen alone (no next-section heading peeks in);
//  - hero grid / flow strip / number strip share the same left edge;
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
  const h = await page.evaluate(async () => {
    const header = document.querySelector('header#top');
    const seal = document.querySelector('header#top canvas');
    const sealRect = seal?.getBoundingClientRect();
    // Is the canvas actually drawn? Read its own bitmap directly: a
    // downscaled copy collapses the small ink cells into near-paper tones
    // and undercounts colours (the first probe failed on a drawn seal).
    let sealDrawn = false;
    if (seal) {
      const ctx = seal.getContext('2d');
      const d = ctx.getImageData(0, 0, seal.width, seal.height).data;
      const colors = new Set();
      let nonPaper = 0;
      for (let i = 0; i < d.length; i += 400) {
        colors.add(`${d[i]},${d[i + 1]},${d[i + 2]}`);
        if (Math.abs(d[i] - 246) > 20 || Math.abs(d[i + 1] - 244) > 20) nonPaper++;
      }
      sealDrawn = colors.size > 4 && nonPaper > 100;
    }
    const bg = getComputedStyle(header).backgroundImage;
    const img = await new Promise((res) => {
      const im = new Image();
      im.onload = () => res({ ok: true, w: im.naturalWidth });
      im.onerror = () => res({ ok: false, w: 0 });
      im.src = '/hero-bg.webp';
    });
    const flow = document.querySelector('.rg-flow');
    const flowText = flow?.innerText ?? '';
    const nodes = ['Grant', 'Decision', 'Signature', 'Anchor'].filter((n) => flowText.includes(n));
    const values = ['ebe6c42e', '6674a9cf', '4,629 bytes', '77652EC1'].filter((v) => flowText.includes(v));
    const pulse = document.querySelector('.rg-flow-pulse');
    // CSS animates cx; the attribute never changes, the computed value does.
    const cx1 = pulse ? getComputedStyle(pulse).cx : null;
    await new Promise((r) => setTimeout(r, 900));
    const cx2 = pulse ? getComputedStyle(pulse).cx : null;
    const caption = Array.from(document.querySelectorAll('header#top p')).some((p) =>
      p.textContent.includes('Each cell is one byte'),
    );
    const h1 = document.querySelector('header#top h1')?.getBoundingClientRect();
    const strip = document.querySelector('header#top + section');
    const stripTop = strip?.getBoundingClientRect().top ?? null;
    const stripH2 = strip?.querySelector('h2');
    const gridLeft = document.querySelector('header#top > div')?.getBoundingClientRect().left;
    const flowLeft = flow?.getBoundingClientRect().left;
    return {
      headerH: Math.round(header.getBoundingClientRect().height),
      seal: sealRect ? { w: Math.round(sealRect.width), h: Math.round(sealRect.height) } : null,
      sealDrawn,
      bg,
      img,
      nodes,
      values,
      pulseMoves: cx1 !== null && cx2 !== null && cx1 !== cx2,
      caption,
      h1: h1 ? { size: Math.round(parseFloat(getComputedStyle(document.querySelector('header#top h1')).fontSize)), top: Math.round(h1.top) } : null,
      stripTop: stripTop !== null ? Math.round(stripTop) : null,
      stripHasH2: !!stripH2,
      gridLeft: gridLeft !== undefined ? Math.round(gridLeft) : null,
      flowLeft: flowLeft !== undefined ? Math.round(flowLeft) : null,
      scrollW: document.documentElement.scrollWidth,
      vw: innerWidth,
      vh: innerHeight,
    };
  });
  check(`${vp.name} seal renders with drawn pixels`, h.seal && h.seal.w > 200 && h.sealDrawn, JSON.stringify(h.seal));
  check(`${vp.name} backdrop loads`, h.img.ok && h.img.w >= 1600, JSON.stringify(h.img));
  check(`${vp.name} flow has all 4 nodes`, h.nodes.length === 4, JSON.stringify(h.nodes));
  check(`${vp.name} flow shows all 4 real values`, h.values.length === 4, JSON.stringify(h.values));
  check(`${vp.name} flow pulse moves`, h.pulseMoves === true);
  check(`${vp.name} no caption under the seal`, h.caption === false);
  check(`${vp.name} hero fills the first screen alone`, h.stripTop !== null && h.stripTop >= h.vh - 40 && !h.stripHasH2, `headerH=${h.headerH} stripTop=${h.stripTop} vh=${h.vh}`);
  check(`${vp.name} equal left edges (grid vs flow)`, h.gridLeft === h.flowLeft, `grid=${h.gridLeft} flow=${h.flowLeft}`);
  check(`${vp.name} no horizontal overflow`, h.scrollW <= h.vw, `scrollW=${h.scrollW}`);
  console.log(`  ${vp.name}: h1 ${h.h1?.size}px, header ${h.headerH}px, bg=${h.bg.slice(0, 60)}`);
  await page.close();
}
await browser.close();
console.log(failures === 0 ? '\nALL HERO CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
