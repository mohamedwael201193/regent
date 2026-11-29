// Seal hover regression probe — the user-reported flicker (2026-11-29):
// hovering the mosaic made the WHOLE grid disappear and reappear, leaving
// only the "byte #… · 0x…" tooltip. This probe hovers across many cells,
// sweeps fast, leaves and re-enters, and asserts the grid bitmap NEVER
// collapses while the tooltip tracks the hovered cell.
// Usage: node scripts/probe-seal-hover.mjs [baseUrl] (vite preview on 4173 first).
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:4173';
const browser = await chromium.launch();
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

const sealStats = async (page) =>
  page.evaluate(() => {
    const seal = document.querySelector('header#top canvas:not(.rg-rings__canvas)');
    if (!seal) return { missing: true };
    const ctx = seal.getContext('2d');
    const d = ctx.getImageData(0, 0, seal.width, seal.height).data;
    let nonZero = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] !== 0) nonZero++;
    const tip = Array.from(document.querySelectorAll('header#top .rg-mono')).find((el) =>
      /^byte #\d+ · 0x[0-9A-F]{2}$/.test(el.textContent || ''),
    );
    return {
      w: seal.width,
      h: seal.height,
      nonZero,
      tooltip: tip ? tip.textContent : null,
    };
  });

const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`${BASE}/?nolenis`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 3000));
await page.evaluate(() => document.querySelector('header#top .rg-rings')?.scrollIntoView({ block: 'center' }));
await new Promise((r) => setTimeout(r, 1500));

const box = await page.evaluate(() => {
  const seal = document.querySelector('header#top canvas:not(.rg-rings__canvas)');
  const r = seal.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
});
console.log('seal box', JSON.stringify(box));
const base = await sealStats(page);
console.log('baseline', JSON.stringify(base));
check('baseline grid drawn', base.nonZero > 40000, `nonZero=${base.nonZero}`);

// 1 · Slow hover across one row, many cells: grid must never collapse.
let minSeen = base.nonZero;
const tooltips = new Set();
for (let i = 0; i < 20; i++) {
  const x = box.x + 20 + ((box.w - 40) * i) / 19;
  const y = box.y + box.h * 0.3;
  await page.mouse.move(x, y, { steps: 3 });
  await new Promise((r) => setTimeout(r, 120));
  const s = await sealStats(page);
  if (s.nonZero < minSeen) minSeen = s.nonZero;
  if (s.tooltip) tooltips.add(s.tooltip);
}
console.log(`slow sweep: min nonZero=${minSeen}, tooltips seen=${tooltips.size}`);
check('slow sweep: grid never collapses', minSeen > base.nonZero * 0.8, `min=${minSeen} base=${base.nonZero}`);
check('slow sweep: tooltip tracks cells', tooltips.size >= 5, `distinct=${tooltips.size}`);

// 2b · Continuous real-mouse sweep (small steps, not hops — the review
// harness used hops and could not reproduce the flicker): the grid must
// stay pixel-stable through a slow continuous drag across the whole seal.
{
  const before = await sealStats(page);
  await page.mouse.move(box.x + 10, box.y + box.h * 0.5);
  await page.mouse.move(box.x + box.w - 10, box.y + box.h * 0.5, { steps: 60 });
  const mid = await sealStats(page);
  await page.mouse.move(box.x + 10, box.y + box.h * 0.5, { steps: 60 });
  const after = await sealStats(page);
  console.log(`continuous sweep: before=${before.nonZero} mid=${mid.nonZero} after=${after.nonZero}`);
  check('continuous sweep: grid pixel-stable', mid.nonZero === before.nonZero && after.nonZero === before.nonZero, `before=${before.nonZero} mid=${mid.nonZero} after=${after.nonZero}`);
}

// 2c · Hovering the empty centre void inspects nothing: no stale tooltip.
await page.mouse.move(box.x + box.w / 2, box.y + box.h * 0.45, { steps: 5 });
await new Promise((r) => setTimeout(r, 200));
{
  const s = await sealStats(page);
  check('void hover: no stale tooltip over blank space', s.tooltip === null, `tooltip=${s.tooltip}`);
  check('void hover: grid intact', s.nonZero > base.nonZero * 0.8, `nonZero=${s.nonZero}`);
}

// 2d · Scrolled state: the seal must not shear (no scroll transform) and
// the tooltip must track the cursor while scrolled. Scroll only 150px so
// the seal stays below the fixed nav pill (a hover point under the pill
// never reaches the canvas — that is the probe's aim, not the site's).
await page.evaluate(() => window.scrollBy(0, 150));
await new Promise((r) => setTimeout(r, 600));
{
  const s = await sealStats(page);
  check('scrolled: grid unsheared (bitmap unchanged)', s.nonZero === base.nonZero, `nonZero=${s.nonZero} base=${base.nonZero}`);
  const box2 = await page.evaluate(() => {
    const seal = document.querySelector('header#top canvas:not(.rg-rings__canvas)');
    const r = seal.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  // Aim at a real cell in the visible part of the seal, clear of the nav.
  const aimX = box2.x + box2.w * 0.3;
  const aimY = Math.max(box2.y + box2.h * 0.3, 120);
  await page.mouse.move(aimX, aimY, { steps: 5 });
  await new Promise((r) => setTimeout(r, 200));
  const t = await page.evaluate(() => {
    const tip = document.querySelector('[data-seal-tip]');
    if (!tip) return null;
    const r = tip.getBoundingClientRect();
    return { tipX: Math.round(r.x), tipY: Math.round(r.y) };
  });
  const s2 = await sealStats(page);
  console.log(`scrolled hover: tooltip at ${JSON.stringify(t)}, cursor near ${Math.round(aimX)},${Math.round(aimY)}`);
  check('scrolled: tooltip tracks the cursor', t !== null && Math.abs(t.tipX - aimX) < 120, `tooltip=${JSON.stringify(t)}`);
  check('scrolled: tooltip shows a byte', s2.tooltip !== null, `tooltip=${s2.tooltip}`);
}
await page.evaluate(() => window.scrollTo(0, 0));
await new Promise((r) => setTimeout(r, 400));
minSeen = base.nonZero;
await page.mouse.move(box.x + 10, box.y + box.h * 0.6);
for (let i = 0; i < 10; i++) {
  await page.mouse.move(box.x + 10 + ((box.w - 20) * i) / 9, box.y + box.h * (0.2 + (i % 5) * 0.15), { steps: 2 });
  const s = await sealStats(page);
  if (s.nonZero < minSeen) minSeen = s.nonZero;
}
console.log(`fast sweep: min nonZero=${minSeen}`);
check('fast sweep: grid never collapses', minSeen > base.nonZero * 0.8, `min=${minSeen} base=${base.nonZero}`);

// 3 · Leave and re-enter repeatedly: no blank frame on re-entry.
for (let i = 0; i < 5; i++) {
  await page.mouse.move(box.x - 60, box.y - 60);
  await new Promise((r) => setTimeout(r, 150));
  await page.mouse.move(box.x + box.w / 2, box.y + box.h / 2);
  await new Promise((r) => setTimeout(r, 150));
  const s = await sealStats(page);
  if (s.nonZero < minSeen) minSeen = s.nonZero;
  check(`re-entry ${i + 1}: grid intact`, s.nonZero > base.nonZero * 0.8, `nonZero=${s.nonZero}`);
}
// 4 · Mouse leave: tooltip gone, grid intact.
await page.mouse.move(box.x - 60, box.y - 60);
await new Promise((r) => setTimeout(r, 300));
const after = await sealStats(page);
check('after leave: tooltip gone', after.tooltip === null, `tooltip=${after.tooltip}`);
check('after leave: grid intact', after.nonZero > base.nonZero * 0.8, `nonZero=${after.nonZero}`);

// 5 · Touch emulation: tap + drag on the seal must not blank the grid.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const tpage = await ctx.newPage();
  await tpage.goto(`${BASE}/?nolenis`, { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 3000));
  await tpage.evaluate(() => document.querySelector('header#top .rg-rings')?.scrollIntoView({ block: 'center' }));
  await new Promise((r) => setTimeout(r, 1500));
  const tbox = await tpage.evaluate(() => {
    const seal = document.querySelector('header#top canvas:not(.rg-rings__canvas)');
    const r = seal.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const tbase = await sealStats(tpage);
  // Tap a real cell (0.3/0.3) — the centre is the key cutout, which
  // inspects nothing by design.
  await tpage.touchscreen.tap(tbox.x + tbox.w * 0.3, tbox.y + tbox.h * 0.3);
  await new Promise((r) => setTimeout(r, 400));
  const tafter = await sealStats(tpage);
  console.log(`touch: base nonZero=${tbase.nonZero}, after tap nonZero=${tafter.nonZero}, tooltip=${tafter.tooltip}`);
  check('touch tap: grid intact', tafter.nonZero > tbase.nonZero * 0.8, `nonZero=${tafter.nonZero}`);
  check('touch tap: tooltip shows a byte', tafter.tooltip !== null, `tooltip=${tafter.tooltip}`);
  await ctx.close();
}

await browser.close();
console.log(failures === 0 ? '\nALL SEAL-HOVER CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
