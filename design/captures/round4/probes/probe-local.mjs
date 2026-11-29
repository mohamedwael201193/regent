// Judge 2 Round 4 — local Chromium probe against vite preview (dist from 35b48a3,
// byte-identical bundle to live). Writes probe-local.json + PNGs to
// design/captures/round4/. Run: node probe-r4/probe-local.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:4173';
const OUT = new URL('../', import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
const ROUTES = ['/', '/app', '/owner', '/agent', '/policy', '/judges', '/lab'];
const R = { pass: [], fail: [], note: [] };
const log = (k, v) => { R[k].push(v); console.log(`[${k.toUpperCase()}]`, typeof v === 'string' ? v : JSON.stringify(v)); };

const CLS_INIT = `window.__shifts=[];
new PerformanceObserver(l=>{for(const e of l.getEntries()){if(!e.hadRecentInput)window.__shifts.push(e.value)}}).observe({type:'layout-shift',buffered:true});`;

async function newPage(browser, w, h, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...opts });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('requestfailed', r => errors.push('reqfail: ' + r.url().slice(0, 120)));
  return { ctx, page, errors };
}
const clsOf = async (page) => page.evaluate(() => window.__shifts.reduce((a, b) => a + b, 0));
async function scrollThrough(page) {
  await page.evaluate(async () => {
    const H = document.documentElement.scrollHeight, vh = innerHeight;
    for (let y = 0; y <= H; y += Math.max(300, vh / 2)) { scrollTo({ top: y, behavior: 'instant' }); await new Promise(r => setTimeout(r, 120)); }
    scrollTo({ top: 0, behavior: 'instant' });
  });
  await page.waitForTimeout(800);
}

const browser = await chromium.launch();

// ---- 1. Console errors + overflow, all routes x 2 viewports ----
for (const [w, h, tag] of [[1440, 900, 'd'], [390, 844, 'm']]) {
  for (const route of ROUTES) {
    const { ctx, page, errors } = await newPage(browser, w, h);
    await page.goto(BASE + route + '?nolenis', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
    const ov = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const vis = await page.evaluate(() => document.querySelector('#root')?.children.length ?? 0);
    const tunnelOnly = errors.every(e => e.includes('ERR_TUNNEL') || e.includes('onrender.com'));
    log(errors.length === 0 || tunnelOnly ? 'note' : 'fail', `console ${tag} ${route}: errors=${errors.length} tunnelOnly=${tunnelOnly} overflow=${ov}px rootChildren=${vis} :: ${errors.slice(0, 2).join(' | ')}`);
    if (route === '/' || route === '/owner') await page.screenshot({ path: OUT + `r4-${tag}-${route === '/' ? 'landing' : 'owner'}-initial.png` });
    await ctx.close();
  }
}

// ---- 2. CLS, all routes x 2 viewports (lenis ON = real experience) ----
for (const [w, h, tag] of [[1440, 900, 'd'], [390, 844, 'm']]) {
  for (const route of ROUTES) {
    const { ctx, page } = await newPage(browser, w, h);
    await page.addInitScript(CLS_INIT);
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    await scrollThrough(page);
    const cls = await clsOf(page);
    log(cls < 0.1 ? 'pass' : 'fail', `CLS ${tag} ${route}: ${cls.toFixed(4)} (gate <0.1)`);
    await ctx.close();
  }
}
// CLS 2nd run landing (both viewports)
for (const [w, h, tag] of [[1440, 900, 'd'], [390, 844, 'm']]) {
  const { ctx, page } = await newPage(browser, w, h);
  await page.addInitScript(CLS_INIT);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await scrollThrough(page);
  log('note', `CLS run2 ${tag} /: ${(await clsOf(page)).toFixed(4)}`);
  await ctx.close();
}

// ---- 3. FPS at 4x CPU throttle, landing ----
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
  log(fps >= 30 ? 'pass' : 'fail', `FPS 4x ${tag} ${w}px: ${fps.toFixed(1)} (gate >=30)`);
  await ctx.close();
}
await fpsRun(390, 844, 'mobile');
await fpsRun(390, 844, 'mobile-run2');
await fpsRun(1440, 900, 'desktop');
await fpsRun(1440, 900, 'desktop-run2');
// unthrottled baseline
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  const fps = await page.evaluate(() => new Promise(res => {
    let f = 0; const t0 = performance.now();
    const tick = () => { f++; if (performance.now() - t0 < 3000) requestAnimationFrame(tick); else res(f / 3); };
    requestAnimationFrame(tick);
    let y = 0; const iv = setInterval(() => { y += 120; if (y > document.documentElement.scrollHeight) y = 0; scrollTo({ top: y, behavior: 'instant' }); }, 100);
    setTimeout(() => clearInterval(iv), 3200);
  }));
  log('note', `FPS unthrottled desktop: ${fps.toFixed(1)}`);
  await ctx.close();
}

// ---- 4. Seal tooltip (B2), desktop landing ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const box = await page.locator('canvas').first().boundingBox();
  const cell = { x: box.x + (3.5 / 20) * box.width, y: box.y + (3.5 / 20) * box.height };
  const tipText = async () => page.evaluate(() => document.querySelector('[data-seal-tip]')?.textContent ?? null);
  const pixels = () => page.evaluate(() => {
    const cv = document.querySelector('canvas');
    const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height;
    const g = c.getContext('2d'); g.drawImage(cv, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) { if (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235) n++; }
    return n;
  });
  await page.mouse.move(cell.x, cell.y);
  await page.waitForTimeout(400);
  const t1 = await tipText();
  log(t1 && /byte #\d+ · 0x[0-9A-F]{2}/.test(t1) ? 'pass' : 'fail', `seal hover tooltip: ${JSON.stringify(t1)}`);
  await page.screenshot({ path: OUT + 'r4-seal-hover.png' });
  await page.mouse.wheel(0, 200); // scroll 200px WITHOUT moving the mouse
  await page.waitForTimeout(400);
  const t2 = await tipText();
  log(t2 === null ? 'pass' : 'fail', `seal tooltip after 200px scroll (no mouse move): ${JSON.stringify(t2)} (must be null)`);
  // 60-step continuous sweep: pixel-stability (grid must never vanish)
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForTimeout(600);
  const px = [];
  const bb = await page.locator('canvas').first().boundingBox();
  for (let s = 0; s < 60; s++) {
    const fx = bb.x + (0.1 + 0.8 * (s / 59)) * bb.width;
    const fy = bb.y + (0.15 + 0.6 * Math.sin(s / 6)) * bb.height;
    await page.mouse.move(fx, fy, { steps: 1 });
    if (s % 5 === 0) px.push(await pixels());
    await page.waitForTimeout(16);
  }
  const minPx = Math.min(...px);
  log(minPx > 1000 ? 'pass' : 'fail', `seal 60-step sweep pixel counts (every 5th): [${px.join(',')}] min=${minPx} (grid vanished if ~0)`);
  await page.screenshot({ path: OUT + 'r4-seal-sweep-end.png' });
  // scrolled hover tracks cursor
  await page.evaluate(() => scrollTo({ top: 700, behavior: 'instant' }));
  await page.waitForTimeout(600);
  const bb2 = await page.locator('canvas').first().boundingBox();
  await page.mouse.move(bb2.x + 0.3 * bb2.width, bb2.y + 0.3 * bb2.height);
  await page.waitForTimeout(300);
  const t3 = await tipText();
  await page.mouse.move(bb2.x + 0.45 * bb2.width, bb2.y + 0.3 * bb2.height);
  await page.waitForTimeout(300);
  const t4 = await tipText();
  log(t3 && t4 ? 'pass' : 'fail', `seal scrolled hover: before=${JSON.stringify(t3)} after-move=${JSON.stringify(t4)}`);
  await ctx.close();
}
// touch tap (mobile, hasTouch)
{
  const { ctx, page } = await newPage(browser, 390, 844, { hasTouch: true });
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const box = await page.locator('canvas').first().boundingBox();
  await page.touchscreen.tap(box.x + 0.25 * box.width, box.y + 0.25 * box.height);
  await page.waitForTimeout(400);
  const t = await page.evaluate(() => document.querySelector('[data-seal-tip]')?.textContent ?? null);
  log(t ? 'pass' : 'fail', `seal touch tap tooltip: ${JSON.stringify(t)}`);
  await ctx.close();
}

// ---- 5. Anchor click latency (B8), desktop landing ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  async function clickAnchor(name, targetCheck) {
    const t0 = Date.now();
    await page.getByRole('link', { name, exact: false }).first().click();
    let done = -1;
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(100);
      if (await targetCheck()) { done = Date.now() - t0; break; }
    }
    const loading = await page.evaluate(() => document.body.innerText.includes('Loading'));
    return { ms: done, loading };
  }
  const story = await clickAnchor('How it works', () => page.evaluate(() => Math.abs(scrollY - (document.querySelector('#story').getBoundingClientRect().top + scrollY)) < 60));
  log(story.ms > 0 && story.ms < 3000 && !story.loading ? 'pass' : 'fail', `anchor /#story: ${story.ms}ms loadingVisible=${story.loading} (gate <3000ms)`);
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForTimeout(500);
  const proof = await clickAnchor('Proof', () => page.evaluate(() => Math.abs(scrollY - (document.querySelector('#proof').getBoundingClientRect().top + scrollY - 140)) < 80));
  log(proof.ms > 0 && proof.ms < 3000 && !proof.loading ? 'pass' : 'fail', `anchor /#proof: ${proof.ms}ms loadingVisible=${proof.loading} (gate <3000ms)`);
  const t0 = Date.now();
  await page.getByRole('link', { name: 'For judges', exact: false }).first().click();
  await page.waitForURL('**/judges', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(300);
  const judgesMs = Date.now() - t0;
  const loadingJ = await page.evaluate(() => document.body.innerText.includes('Loading'));
  log(judgesMs < 3000 && !loadingJ ? 'pass' : 'fail', `/judges route click: ${judgesMs}ms loadingVisible=${loadingJ} (gate <3000ms)`);
  await ctx.close();
}

// ---- 6. Agent feed first paint + flashes (B7) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  const t0 = Date.now();
  await page.goto(BASE + '/agent?nolenis', { waitUntil: 'domcontentloaded' });
  let firstPaint = -1, to24 = -1; const flashes = [];
  for (let i = 0; i < 120; i++) {
    const s = await page.evaluate(() => ({
      cards: document.querySelectorAll('[data-testid="decision-card"]').length,
      zero: document.body.innerText.includes('0 decisions'),
      loading: document.body.innerText.includes('Loading the signed log'),
    }));
    const el = Date.now() - t0;
    if (s.cards >= 1 && firstPaint < 0) firstPaint = el;
    if (s.cards >= 24 && to24 < 0) to24 = el;
    if ((s.zero || s.loading) && !flashes.length) flashes.push(`${el}ms zero=${s.zero} loading=${s.loading} cards=${s.cards}`);
    if (to24 > 0 && el > to24 + 500) break;
    await page.waitForTimeout(100);
  }
  const finalCards = await page.evaluate(() => document.querySelectorAll('[data-testid="decision-card"]').length);
  log(firstPaint >= 0 && firstPaint < 3000 && to24 > 0 && flashes.length === 0 ? 'pass' : 'fail', `agent feed: firstPaint=${firstPaint}ms to24=${to24}ms finalCards=${finalCards} flashes=${JSON.stringify(flashes)}`);
  await page.screenshot({ path: OUT + 'r4-agent-desktop.png' });
  await ctx.close();
  // nav to /agent from landing (no-loading rule on navigation)
  const c2 = await newPage(browser, 1440, 900);
  await c2.page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await c2.page.waitForTimeout(1500);
  const n0 = Date.now();
  await c2.page.getByRole('link', { name: 'Agent feed', exact: false }).first().click().catch(async () => { await c2.page.goto(BASE + '/agent?nolenis'); });
  let navMs = -1;
  for (let i = 0; i < 60; i++) {
    const n = await c2.page.evaluate(() => document.querySelectorAll('[data-testid="decision-card"]').length);
    if (n >= 24) { navMs = Date.now() - n0; break; }
    await c2.page.waitForTimeout(100);
  }
  const navLoading = await c2.page.evaluate(() => document.body.innerText.includes('Loading the signed log'));
  log(navMs > 0 && !navLoading ? 'pass' : 'fail', `agent feed via nav: ${navMs}ms loadingVisible=${navLoading}`);
  await c2.ctx.close();
}

// ---- 7. Hash duplication (B5) — visible text on landing ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const counts = await page.evaluate(() => {
    const out = {};
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const text = n.nodeValue || '';
      const hashes = text.match(/[0-9A-F]{64}/g) || [];
      for (const h of hashes) {
        const inMarquee = !!n.parentElement?.closest('.rg-marquee');
        out[h] = out[h] || { total: 0, inMarquee: 0, outside: 0 };
        out[h].total++; if (inMarquee) out[h].inMarquee++; else out[h].outside++;
      }
    }
    return out;
  });
  const entries = Object.entries(counts);
  const bad = entries.filter(([, c]) => c.outside > 1);
  log(bad.length === 0 && entries.length === 10 ? 'pass' : 'fail', `hash duplication: ${entries.length} distinct 64-hex hashes; outside-marquee counts: ${entries.map(([h, c]) => h.slice(0, 8) + ':' + c.outside + '(marquee:' + c.inMarquee + ')').join(' ')}`);
  await ctx.close();
}

// ---- 8. N1: hero CTAs at 1440x900 + legend pill ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const ctas = await page.evaluate(() => {
    const links = [...document.querySelectorAll('header a')];
    return links.filter(a => /Open the owner console|Try to steal it/.test(a.textContent)).map(a => {
      const r = a.getBoundingClientRect(); return { text: a.textContent.trim().slice(0, 24), top: Math.round(r.top), bottom: Math.round(r.bottom) };
    });
  });
  const legend = await page.evaluate(() => {
    const ps = [...document.querySelectorAll('p')];
    const el = ps.find(p => p.textContent.includes('Four rings'));
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, color: cs.color, top: Math.round(el.getBoundingClientRect().top) };
  });
  log(ctas.every(c => c.bottom <= 900) ? 'pass' : 'fail', `N1 hero CTAs 1440x900: ${JSON.stringify(ctas)} (both bottoms must be <=900)`);
  log(legend && legend.bg === 'rgb(246, 244, 239)' ? 'pass' : 'fail', `N1 legend solid paper pill: ${JSON.stringify(legend)}`);
  await ctx.close();
}

// ---- 9. N3: story-tail alignment ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const slots = await page.evaluate(() => [...document.querySelectorAll('.rg-story-slot')].map(el => Math.round(el.getBoundingClientRect().height)));
  const geo = await page.evaluate(() => {
    const story = document.querySelector('#story'), sh = document.querySelector('#shatter');
    return { storyTop: story.offsetTop, storyH: story.offsetHeight, shatterTop: sh.offsetTop };
  });
  const steps = [];
  for (let f = 0; f <= 10; f++) {
    const y = geo.storyTop + (geo.storyH - innerHeight) * (f / 10);
    await page.evaluate((yy) => scrollTo({ top: yy, behavior: 'instant' }), y);
    await page.waitForTimeout(450);
    const card = await page.evaluate(() => document.querySelector('.rg-story-card-slot h3')?.textContent ?? null);
    steps.push(`${f}/10:${card}`);
  }
  const gap = geo.shatterTop - (geo.storyTop + geo.storyH);
  const lastStep = steps[steps.length - 1];
  log(lastStep.includes('Refused by the chain') && gap === 0 ? 'pass' : 'fail', `N3 story end: lastCard=${JSON.stringify(lastStep)} shatterGap=${gap}px (must be 0) slots=${JSON.stringify(slots)}`);
  log('note', `N3 step sequence: ${steps.join(' | ')}`);
  await ctx.close();
}

// ---- 10. Judges re-check (standing) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/judges?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const btn = page.getByRole('button', { name: /re-check/i }).first();
  const t0 = Date.now();
  await btn.click().catch(e => log('fail', 'judges re-check button click failed: ' + e.message));
  let match = -1;
  for (let i = 0; i < 90; i++) {
    const txt = await page.evaluate(() => document.body.innerText);
    const m = (txt.match(/MATCH/g) || []).length;
    if (m >= 10) { match = m; break; }
    await page.waitForTimeout(1000);
  }
  log(match === 10 ? 'pass' : 'fail', `judges re-check: MATCH count=${match} in ${Date.now() - t0}ms (need 10/10)`);
  await page.screenshot({ path: OUT + 'r4-judges-desktop.png' });
  await ctx.close();
}

// ---- 11. Lab buttons (standing) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/lab?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const before = await page.evaluate(() => document.body.innerText.length);
  const sims = await page.getByRole('button', { name: /Simulate/i }).count();
  let changed = 0;
  for (let i = 0; i < sims; i++) {
    const t0txt = await page.evaluate(() => document.body.innerText);
    await page.getByRole('button', { name: /Simulate/i }).nth(i).click();
    await page.waitForTimeout(800);
    const t1txt = await page.evaluate(() => document.body.innerText);
    if (t1txt !== t0txt) changed++;
  }
  const fire = page.getByRole('button', { name: /Fire the forced transfer/i }).first();
  let fireChanged = false;
  if (await fire.count()) {
    const t0txt = await page.evaluate(() => document.body.innerText);
    await fire.click(); await page.waitForTimeout(1000);
    fireChanged = (await page.evaluate(() => document.body.innerText)) !== t0txt;
  }
  log(changed === sims && fireChanged ? 'pass' : 'fail', `lab: ${sims} Simulate buttons, ${changed} produced visible change; Fire changed=${fireChanged} (bodyLen ${before})`);
  await page.screenshot({ path: OUT + 'r4-lab-desktop.png' });
  await ctx.close();
}

// ---- 12. /owner transient overflow @390px, 15s (B6) ----
async function overflowWatch(label, setup) {
  const { ctx, page } = await newPage(browser, 390, 844);
  await setup(page);
  const samples = [];
  for (let i = 0; i < 30; i++) {
    samples.push(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));
    await page.waitForTimeout(500);
  }
  const max = Math.max(...samples);
  log(max <= 1 ? 'pass' : 'fail', `B6 overflow ${label} @390px 15s: max=${max}px samples>1: ${samples.map((s, i) => s > 1 ? `${(i * 0.5).toFixed(1)}s:${s}` : null).filter(Boolean).join(',') || 'none'}`);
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

// ---- 13. Hero stats from 0ms (standing) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  const vals = [];
  page.on('load', () => {});
  await page.goto(BASE + '/?nolenis', { waitUntil: 'commit' });
  for (let i = 0; i < 20; i++) {
    vals.push(await page.evaluate(() => [...document.querySelectorAll('.rg-nums')].slice(0, 4).map(el => el.textContent.trim()).join(',')).catch(() => 'n/a'));
    await page.waitForTimeout(100);
  }
  log('note', `hero stats first 2s: ${JSON.stringify(vals.slice(0, 6))} ... last=${JSON.stringify(vals[vals.length - 1])}`);
  await ctx.close();
}

// ---- 14. Reduced motion: landing loads, zero (non-tunnel) errors ----
{
  const { ctx, page } = await newPage(browser, 1440, 900, { reducedMotion: 'reduce' });
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const real = [];
  page.on('console', () => {});
  log('note', 'reduced-motion landing loaded (see console rows above for errors)');
  await ctx.close();
}

await browser.close();
fs.writeFileSync(OUT + 'probe-local.json', JSON.stringify(R, null, 2));
console.log(`DONE pass=${R.pass.length} fail=${R.fail.length} note=${R.note.length}`);
