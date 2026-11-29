// Judge 2 Round 4 — local Chromium RE-PROBE (fixes probe bugs in probe-local.mjs):
// seal canvas targeting, #story -140 offset, hash count by 8-char prefix,
// N3 innerHeight fix, judges/lab/overflow/hero-stats (never ran), extra FPS runs.
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:4173';
const OUT = new URL('../', import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
const R = { pass: [], fail: [], note: [] };
const log = (k, v) => { R[k].push(v); console.log(`[${k.toUpperCase()}]`, typeof v === 'string' ? v : JSON.stringify(v)); };

async function newPage(browser, w, h, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...opts });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  return { ctx, page, errors };
}

const browser = await chromium.launch();
const VH = 900;

// ---- A. Canvas inventory (why did seal hover miss?) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const cvs = await page.evaluate(() => [...document.querySelectorAll('canvas')].map(cv => {
    const r = cv.getBoundingClientRect();
    return { cls: cv.parentElement?.className?.slice(0, 40), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  }));
  log('note', `canvases on landing: ${JSON.stringify(cvs)}`);
  await ctx.close();
}

// ---- B. Seal tooltip, targeted at .rg-hero-art canvas (B2 redo) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const box = await page.locator('.rg-hero-art canvas').nth(1).boundingBox();
  log('note', `seal canvas box: ${JSON.stringify(box)}`);
  const tipText = async () => page.evaluate(() => document.querySelector('[data-seal-tip]')?.textContent ?? null);
  const pixels = () => page.evaluate(() => {
    const cv = document.querySelectorAll('.rg-hero-art canvas')[1];
    const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height;
    const g = c.getContext('2d'); g.drawImage(cv, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) { if (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235) n++; }
    return n;
  });
  const cell = { x: box.x + (3.5 / 20) * box.width, y: box.y + (3.5 / 20) * box.height };
  await page.mouse.move(cell.x, cell.y);
  await page.waitForTimeout(400);
  const t1 = await tipText();
  log(t1 && /byte #\d+ · 0x[0-9A-F]{2}/.test(t1) ? 'pass' : 'fail', `seal hover tooltip (redo): ${JSON.stringify(t1)}`);
  await page.screenshot({ path: OUT + 'r4-seal-hover.png' });
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(400);
  const t2 = await tipText();
  log(t2 === null ? 'pass' : 'fail', `seal tooltip after 200px scroll (redo): ${JSON.stringify(t2)} (must be null)`);
  // 60-step sweep, pixel stability on the REAL seal canvas
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForTimeout(600);
  const bb = await page.locator('.rg-hero-art canvas').nth(1).boundingBox();
  const px = [];
  for (let s = 0; s < 60; s++) {
    const fx = bb.x + (0.1 + 0.8 * (s / 59)) * bb.width;
    const fy = bb.y + (0.15 + 0.6 * Math.sin(s / 6)) * bb.height;
    await page.mouse.move(fx, fy, { steps: 1 });
    if (s % 5 === 0) px.push(await pixels());
    await page.waitForTimeout(16);
  }
  const minPx = Math.min(...px);
  log(minPx > 1000 ? 'pass' : 'fail', `seal 60-step sweep pixels (redo): [${px.join(',')}] min=${minPx}`);
  await page.screenshot({ path: OUT + 'r4-seal-sweep-end.png' });
  // scrolled hover tracks cursor
  await page.evaluate(() => scrollTo({ top: 700, behavior: 'instant' }));
  await page.waitForTimeout(600);
  const bb2 = await page.locator('.rg-hero-art canvas').nth(1).boundingBox();
  await page.mouse.move(bb2.x + 0.3 * bb2.width, bb2.y + 0.3 * bb2.height);
  await page.waitForTimeout(300);
  const t3 = await tipText();
  await page.mouse.move(bb2.x + 0.45 * bb2.width, bb2.y + 0.3 * bb2.height);
  await page.waitForTimeout(300);
  const t4 = await tipText();
  log(t3 && t4 ? 'pass' : 'fail', `seal scrolled hover (redo): before=${JSON.stringify(t3)} after-move=${JSON.stringify(t4)}`);
  await ctx.close();
}
// touch tap redo
{
  const { ctx, page } = await newPage(browser, 390, 844, { hasTouch: true });
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const box = await page.locator('.rg-hero-art canvas').nth(1).boundingBox();
  await page.touchscreen.tap(box.x + 0.25 * box.width, box.y + 0.25 * box.height);
  await page.waitForTimeout(400);
  const t = await page.evaluate(() => document.querySelector('[data-seal-tip]')?.textContent ?? null);
  log(t ? 'pass' : 'fail', `seal touch tap tooltip (redo): ${JSON.stringify(t)}`);
  await ctx.close();
}

// ---- C. Anchor /#story with -140 offset (B8 redo) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const t0 = Date.now();
  await page.getByRole('link', { name: 'How it works', exact: false }).first().click();
  let ms = -1;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(100);
    const ok = await page.evaluate(() => Math.abs(scrollY - (document.querySelector('#story').getBoundingClientRect().top + scrollY - 140)) < 80);
    if (ok) { ms = Date.now() - t0; break; }
  }
  const loading = await page.evaluate(() => document.body.innerText.includes('Loading'));
  log(ms > 0 && ms < 3000 && !loading ? 'pass' : 'fail', `anchor /#story (redo, offset -140): ${ms}ms loading=${loading}`);
  await ctx.close();
}

// ---- D. Hash duplication by 8-char prefix (B5 redo) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const counts = await page.evaluate(() => {
    const out = {};
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      for (const m of (n.nodeValue || '').match(/[0-9A-F]{8}…[0-9A-F]{4,8}/g) || []) {
        const pre = m.slice(0, 8);
        const inMarquee = !!n.parentElement?.closest('.rg-marquee');
        out[pre] = out[pre] || { total: 0, inMarquee: 0, outside: 0 };
        out[pre].total++; if (inMarquee) out[pre].inMarquee++; else out[pre].outside++;
      }
    }
    // also: full hashes in hrefs (TxLink / marquee links)
    const hrefs = {};
    for (const a of document.querySelectorAll('a[href*="/tx/"]')) {
      const h = a.href.split('/tx/')[1] || '';
      if (/^[0-9A-F]{64}$/.test(h)) { const pre = h.slice(0, 8); hrefs[pre] = (hrefs[pre] || 0) + 1; }
    }
    return { text: out, hrefs };
  });
  const entries = Object.entries(counts.text);
  const bad = entries.filter(([, c]) => c.outside > 1);
  log(bad.length === 0 && entries.length === 10 ? 'pass' : 'fail', `hash duplication (redo, short form): ${entries.length} distinct prefixes; ${entries.map(([h, c]) => h + ':out' + c.outside + '/marq' + c.inMarquee).join(' ')}; href full-hash links: ${JSON.stringify(counts.hrefs)}`);
  await ctx.close();
}

// ---- E. N3 story-tail (fixed) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const slots = await page.evaluate(() => [...document.querySelectorAll('.rg-story-slot')].map(el => Math.round(el.getBoundingClientRect().height)));
  const geo = await page.evaluate(() => {
    const story = document.querySelector('#story'), sh = document.querySelector('#shatter');
    return { storyTop: story.offsetTop, storyH: story.offsetHeight, shatterTop: sh.offsetTop, vh: innerHeight };
  });
  const steps = [];
  for (let f = 0; f <= 10; f++) {
    const y = geo.storyTop + (geo.storyH - geo.vh) * (f / 10);
    await page.evaluate((yy) => scrollTo({ top: yy, behavior: 'instant' }), y);
    await page.waitForTimeout(450);
    steps.push(await page.evaluate(() => document.querySelector('.rg-story-card-slot h3')?.textContent ?? null));
  }
  const gap = geo.shatterTop - (geo.storyTop + geo.storyH);
  log(steps[10] === 'Refused by the chain' && gap === 0 ? 'pass' : 'fail', `N3 story end: lastCard=${JSON.stringify(steps[10])} shatterGap=${gap}px slots=${JSON.stringify(slots)}`);
  log('note', `N3 steps: ${steps.join(' | ')}`);
  await ctx.close();
}

// ---- F. FPS 4x extra runs (B4 distribution) ----
async function fpsRun(w, h, tag) {
  const { ctx, page } = await newPage(browser, w, h);
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const fps = await page.evaluate(() => new Promise(res => {
    let frames = 0; const t0 = performance.now();
    const tick = () => { frames++; if (performance.now() - t0 < 5000) requestAnimationFrame(tick); else res(frames / 5); };
    requestAnimationFrame(tick);
    let y = 0; const iv = setInterval(() => { y += 120; if (y > document.documentElement.scrollHeight) y = 0; scrollTo({ top: y, behavior: 'instant' }); }, 100);
    setTimeout(() => clearInterval(iv), 5200);
  }));
  log(fps >= 30 ? 'pass' : 'fail', `FPS 4x ${tag}: ${fps.toFixed(1)} (gate >=30)`);
  await ctx.close();
}
await fpsRun(390, 844, 'mobile-run3');
await fpsRun(390, 844, 'mobile-run4');
await fpsRun(1440, 900, 'desktop-run3');
await fpsRun(1440, 900, 'desktop-run4');

// ---- G. Judges re-check (standing) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/judges?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const t0 = Date.now();
  await page.getByRole('button', { name: /re-check/i }).first().click().catch(e => log('fail', 'judges re-check click failed: ' + e.message));
  let match = -1;
  for (let i = 0; i < 90; i++) {
    const m = (await page.evaluate(() => document.body.innerText).catch(() => '')).match(/MATCH/g);
    if (m && m.length >= 10) { match = m.length; break; }
    await page.waitForTimeout(1000);
  }
  log(match === 10 ? 'pass' : 'fail', `judges re-check: MATCH=${match} in ${Date.now() - t0}ms`);
  await page.screenshot({ path: OUT + 'r4-judges-desktop.png' });
  await ctx.close();
}

// ---- H. Lab buttons (standing) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/lab?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const sims = await page.getByRole('button', { name: /Simulate/i }).count();
  let changed = 0;
  for (let i = 0; i < sims; i++) {
    const t0txt = await page.evaluate(() => document.body.innerText);
    await page.getByRole('button', { name: /Simulate/i }).nth(i).click();
    await page.waitForTimeout(800);
    if ((await page.evaluate(() => document.body.innerText)) !== t0txt) changed++;
  }
  const fire = page.getByRole('button', { name: /Fire the forced transfer/i }).first();
  let fireChanged = false;
  if (await fire.count()) {
    const t0txt = await page.evaluate(() => document.body.innerText);
    await fire.click(); await page.waitForTimeout(1000);
    fireChanged = (await page.evaluate(() => document.body.innerText)) !== t0txt;
  }
  log(changed === sims && sims > 0 && fireChanged ? 'pass' : 'fail', `lab: ${sims} Simulate, ${changed} changed; Fire changed=${fireChanged}`);
  await page.screenshot({ path: OUT + 'r4-lab-desktop.png' });
  await ctx.close();
}

// ---- I. /owner overflow @390px 15s (B6) ----
async function overflowWatch(label, setup) {
  const { ctx, page } = await newPage(browser, 390, 844);
  await setup(page);
  const samples = [];
  for (let i = 0; i < 30; i++) {
    samples.push(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));
    await page.waitForTimeout(500);
  }
  const max = Math.max(...samples);
  log(max <= 1 ? 'pass' : 'fail', `B6 overflow ${label} @390px 15s: max=${max}px over:${samples.map((s, i) => s > 1 ? `${(i * 0.5).toFixed(1)}s:${s}` : null).filter(Boolean).join(',') || 'none'}`);
  if (max > 1) await page.screenshot({ path: OUT + `r4-owner-overflow-${label}.png` });
  await ctx.close();
}
await overflowWatch('fresh-load', async (p) => { await p.goto(BASE + '/owner?nolenis', { waitUntil: 'domcontentloaded' }); });
await overflowWatch('spa-nav', async (p) => {
  await p.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);
  await p.getByRole('link', { name: 'Owner console', exact: false }).first().click();
  await p.waitForTimeout(500);
});

// ---- J. Hero stats from 0ms (standing) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/?nolenis', { waitUntil: 'commit' });
  const vals = [];
  for (let i = 0; i < 20; i++) {
    vals.push(await page.evaluate(() => [...document.querySelectorAll('.rg-nums')].slice(0, 4).map(el => el.textContent.trim()).join(',')).catch(() => 'n/a'));
    await page.waitForTimeout(100);
  }
  log('note', `hero stats first 2s: first=${JSON.stringify(vals[0])} last=${JSON.stringify(vals[vals.length - 1])}`);
  await ctx.close();
}

await browser.close();
fs.writeFileSync(OUT + 'probe-local2.json', JSON.stringify(R, null, 2));
console.log(`DONE pass=${R.pass.length} fail=${R.fail.length} note=${R.note.length}`);
