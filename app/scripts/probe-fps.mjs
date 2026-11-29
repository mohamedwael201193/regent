// B4 fps probe — replicates Judge 2 round 4's protocol:
// CDP Emulation.setCPUThrottlingRate 4, rAF count over 5 s while scrolling,
// 8 runs (4 mobile 390px + 4 desktop 1440px) in ONE browser session,
// plus unthrottled baselines. Also records, per run:
//   - frame-gap histogram (long frames >50ms)
//   - time spent INSIDE the probe's own rAF callback (scrollTo + bookkeeping)
//     vs the gap between callbacks, to separate JS cost from paint/raster cost
//   - longtask entries observed during the scroll (names the blocking work)
// Usage: node /tmp/regent-fps/probe-fps.mjs [lenis|nolenis] [runs]
// Default: lenis (the real page), 4 runs per viewport.
import { chromium } from 'playwright';

const BASE = 'http://127.0.0.1:4173';
const mode = process.argv[2] || 'lenis';
const runsPerVp = Number(process.argv[3] || 4);
const suffix = mode === 'nolenis' ? '?nolenis' : '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const results = [];

async function oneRun(ctx, label, throttle) {
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await page.goto(`${BASE}/${suffix}`, { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  // Arm longtask observer before the scroll.
  await page.evaluate(() => {
    window.__lt = [];
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) window.__lt.push({ d: Math.round(e.duration), name: e.name, start: Math.round(e.startTime) });
      }).observe({ entryTypes: ['longtask'] });
    } catch { /* ignore */ }
    window.__rafMs = 0;
    window.__rafN = 0;
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  const r = await page.evaluate(async () => {
    const H = document.documentElement.scrollHeight - innerHeight;
    let frames = 0;
    let longFrames = 0;
    let last = performance.now();
    const t0 = last;
    let maxGap = 0;
    let maxY = 0;
    const gaps = [];
    await new Promise((res) => {
      const f = (n) => {
        const cb0 = performance.now();
        frames++;
        const gap = n - last;
        gaps.push(Math.round(gap));
        if (gap > 50) longFrames++;
        if (gap > maxGap) maxGap = Math.round(gap);
        last = n;
        const k = (n - t0) / 5000;
        scrollTo(0, H * Math.min(k, 1));
        maxY = Math.max(maxY, scrollY);
        window.__rafMs += performance.now() - cb0;
        window.__rafN++;
        k < 1 ? requestAnimationFrame(f) : res();
      };
      requestAnimationFrame(f);
    });
    // Coverage: the scroll must actually happen during the run, not after
    // (see J2-R4-B4: with CSS smooth scroll-behavior the page sat at 0
    // until the loop ended). Sample after a short settle too.
    await new Promise((r) => setTimeout(r, 400));
    maxY = Math.max(maxY, scrollY);
    return { frames, fps: Number((frames / 5).toFixed(1)), longFrames, maxGap, scrollH: H, cov: +(maxY / H).toFixed(2), rafMs: Math.round(window.__rafMs), rafN: window.__rafN, longtasks: window.__lt };
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await page.close();
  const out = { label, throttle, ...r, rafMsPerFrame: r.rafN ? +(r.rafMs / r.rafN).toFixed(2) : 0 };
  console.log(JSON.stringify(out));
  results.push(out);
  return out;
}

for (const [name, vp, mobile] of [
  ['mobile-390', { width: 390, height: 844 }, true],
  ['desktop-1440', { width: 1440, height: 900 }, false],
]) {
  const ctx = await browser.newContext({ viewport: vp, isMobile: mobile, hasTouch: mobile });
  // Unthrottled baseline first (same session, same context shape).
  await oneRun(ctx, `${name}-unthrottled`, 1);
  for (let i = 1; i <= runsPerVp; i++) await oneRun(ctx, `${name}-4x-run${i}`, 4);
  await ctx.close();
}
await browser.close();
const throttled = results.filter((r) => r.throttle === 4);
console.log('SUMMARY', JSON.stringify({
  mode,
  throttledFps: throttled.map((r) => r.fps),
  min: Math.min(...throttled.map((r) => r.fps)),
  allGe30: throttled.every((r) => r.fps >= 30),
  unthrottled: results.filter((r) => r.throttle === 1).map((r) => `${r.label}=${r.fps}`),
}));
