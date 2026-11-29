// Capture script for Regent (patterns.md §6, adapted).
// Usage: node scripts/capture.mjs
//  - renders app/public/og.png (1200x630) from og.svg
//  - section + route stills at 1280x800 and 390x844 into design/captures/stills/
//  - desktop + mobile landing scroll videos into design/captures/videos/
//  - reduced-motion + 4x CPU-throttled mobile perf check (prints results)
// Serves from the vite preview on http://127.0.0.1:4173 (start it first).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const BASE = 'http://127.0.0.1:4173';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const stillsDir = path.join(root, 'design/captures/stills');
const videosDir = path.join(root, 'design/captures/videos');
fs.mkdirSync(stillsDir, { recursive: true });
fs.mkdirSync(videosDir, { recursive: true });

const browser = await chromium.launch();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- 1) og.png 1200x630 from og.svg ---
{
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 630 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/og.svg`, { waitUntil: 'domcontentloaded' });
  await sleep(800);
  await page.locator('svg').screenshot({ path: path.join(root, 'app/public/og.png') });
  await ctx.close();
  console.log('og.png written');
}

// --- 2) stills ---
const ROUTES = ['/', '/app', '/owner', '/agent', '/policy', '/judges', '/lab'];
const SECTIONS = [
  ['hero', '#top'],
  ['story', '#story'],
  ['shatter', '#shatter'],
  ['proof', '#proof'],
];
for (const [name, vp, mobile] of [
  ['desktop', { width: 1280, height: 800 }, false],
  ['mobile', { width: 390, height: 844 }, true],
]) {
  const dir = path.join(stillsDir, name);
  fs.mkdirSync(dir, { recursive: true });
  const ctx = await browser.newContext({ viewport: vp, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  // Landing sections
  await page.goto(`${BASE}/?nolenis`, { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  for (const [sname, sel] of SECTIONS) {
    await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'start' }), sel);
    await sleep(900);
    await page.screenshot({ path: path.join(dir, `landing-${sname}.png`) });
  }
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await sleep(900);
  await page.screenshot({ path: path.join(dir, 'landing-cta.png') });
  await page.screenshot({ path: path.join(dir, 'landing-full.png'), fullPage: true });
  // Each route
  for (const route of ROUTES) {
    await page.goto(`${BASE}${route}?nolenis`, { waitUntil: 'domcontentloaded' });
    await sleep(2500);
    const slug = route === '/' ? 'landing' : route.slice(1);
    await page.screenshot({ path: path.join(dir, `route-${slug}.png`) });
  }
  await ctx.close();
  console.log(`stills ${name} done`);
}

// --- 3) scroll videos ---
async function recordVideo(which) {
  const mobile = which === 'mobile';
  const vp = mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  const tmp = `/tmp/regent-vid-${which}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile, recordVideo: { dir: tmp, size: vp } });
  const page = await ctx.newPage();
  const t0 = Date.now();
  await page.goto(`${BASE}/?nolenis`, { waitUntil: 'domcontentloaded' });
  const start = (Date.now() - t0) / 1000;
  await sleep(2000);
  await page.evaluate(() => {
    window.__glide = (y, ms) =>
      new Promise((res) => {
        const a = scrollY;
        const t = performance.now();
        const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
        const f = (n) => {
          const k = Math.min(1, (n - t) / ms);
          scrollTo(0, a + (y - a) * ease(k));
          k < 1 ? requestAnimationFrame(f) : res();
        };
        requestAnimationFrame(f);
      });
  });
  const H = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  await page.evaluate((h) => window.__glide(h, 14000), H);
  await sleep(1200);
  const dur = (Date.now() - t0) / 1000 - start;
  const vpath = await page.video().path();
  await ctx.close();
  const out = path.join(videosDir, `landing-${which}.mp4`);
  execFileSync(
    'ffmpeg',
    ['-y', '-ss', String(start + 0.15), '-i', vpath, '-t', String(dur), '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out],
    { stdio: 'inherit' },
  );
  console.log(`video ${which} done -> ${out}`);
}
await recordVideo('desktop');
await recordVideo('mobile');

// --- 4) reduced motion + 4x CPU-throttled mobile perf ---
{
  const rCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const rPage = await rCtx.newPage();
  const errs = [];
  rPage.on('pageerror', (e) => errs.push(e.message));
  await rPage.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await sleep(2000);
  const lenisOn = await rPage.evaluate(() => document.documentElement.classList.contains('lenis'));
  console.log('reduced-motion:', JSON.stringify({ lenisOn, errors: errs.length }));
  await rCtx.close();

  const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  const mPage = await mCtx.newPage();
  const cdp = await mCtx.newCDPSession(mPage);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await mPage.goto(`${BASE}/?nolenis`, { waitUntil: 'domcontentloaded' });
  await sleep(2000);
  const perf = await mPage.evaluate(async () => {
    const H = document.documentElement.scrollHeight - innerHeight;
    let frames = 0;
    let longFrames = 0;
    let last = performance.now();
    const t0 = last;
    await new Promise((res) => {
      const f = (n) => {
        frames++;
        if (n - last > 50) longFrames++;
        last = n;
        const k = (n - t0) / 8000;
        scrollTo(0, H * Math.min(k, 1));
        k < 1 ? requestAnimationFrame(f) : res();
      };
      requestAnimationFrame(f);
    });
    return { fps: Number((frames / 8).toFixed(1)), longFrames };
  });
  console.log('mobile 4x throttle:', JSON.stringify(perf));
  await mCtx.close();
}

await browser.close();
console.log('capture done');
