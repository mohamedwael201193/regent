// Judge 2 Round 4 — WebKit LIVE probe (https://regent-app-five.vercel.app).
// Adjudicates console errors (B1), hash counts (B5), agent feed (B7),
// anchor latency (B8), /owner overflow (B6), N1/N3. Writes probe-live.json + PNGs.
import { webkit } from 'playwright';
import fs from 'node:fs';

const BASE = 'https://regent-app-five.vercel.app';
const OUT = new URL('../', import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
const ROUTES = ['/', '/app', '/owner', '/agent', '/policy', '/judges', '/lab'];
const R = { pass: [], fail: [], note: [] };
const log = (k, v) => { R[k].push(v); console.log(`[${k.toUpperCase()}]`, typeof v === 'string' ? v : JSON.stringify(v)); };

async function newPage(browser, w, h, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...opts });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('requestfailed', r => errors.push('reqfail: ' + r.url().slice(0, 120)));
  return { ctx, page, errors };
}

const browser = await webkit.launch();

// ---- 1. Console errors live, all routes x 2 viewports (B1) ----
for (const [w, h, tag] of [[1440, 900, 'd'], [390, 844, 'm']]) {
  for (const route of ROUTES) {
    const { ctx, page, errors } = await newPage(browser, w, h);
    await page.goto(BASE + route + '?nolenis', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    const ov = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    log(errors.length === 0 ? 'pass' : 'fail', `LIVE console ${tag} ${route}: errors=${errors.length} overflow=${ov}px :: ${errors.slice(0, 3).join(' | ')}`);
    if (route === '/') await page.screenshot({ path: OUT + `r4-live-${tag}-landing.png` });
    if (route === '/owner') await page.screenshot({ path: OUT + `r4-live-${tag}-owner.png` });
    await ctx.close();
  }
}

// ---- 2. Hash duplication live (B5) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  const counts = await page.evaluate(() => {
    const out = {};
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      // Short form is first-8 + '…' + last-8 (marquee) or first-10 + '…' + last-8 (DarkStage).
      // Key on the first 8 chars; the DarkStage 10-char form yields a second
      // 8-char artifact (last 8 of the 10) — filter to the 10 known prefixes.
      for (const m of (n.nodeValue || '').match(/[0-9A-F]{8}…[0-9A-F]{4,8}/g) || []) {
        const pre = m.slice(0, 8);
        const inMarquee = !!n.parentElement?.closest('.rg-marquee');
        out[pre] = out[pre] || { total: 0, inMarquee: 0, outside: 0 };
        out[pre].total++; if (inMarquee) out[pre].inMarquee++; else out[pre].outside++;
      }
    }
    return out;
  });
  const KNOWN = ['77652EC1', '6B261D91', 'DF91D0E7', '4D4E0CDA', 'DBEEDAD3', '9E61D0B3', '6AD548B9', '6FFFCB6C', '50E58554', '05EFBF51'];
  const entries = Object.entries(counts).filter(([h]) => KNOWN.includes(h));
  const artifacts = Object.entries(counts).filter(([h]) => !KNOWN.includes(h));
  const bad = entries.filter(([, c]) => c.outside > 1);
  log(bad.length === 0 && entries.length === 10 ? 'pass' : 'fail', `LIVE hash duplication: ${entries.length} known prefixes; ${entries.map(([h, c]) => h + ':out' + c.outside + '/marq' + c.inMarquee).join(' ')}; artifacts(10-char DarkStage tails)=${JSON.stringify(artifacts)}`);
  // Alice / Hosting in live rendered text
  const liveText = await page.evaluate(() => document.body.innerText);
  const alice = (liveText.match(/Alice/g) || []).length;
  log('note', `LIVE rendered text: "Alice" occurrences=${alice}; "Hosting"=${(liveText.match(/Hosting/g) || []).length}`);
  await ctx.close();
}

// ---- 3. Agent feed live (B7): flash + 24 cards + nav latency ----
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
    if (s.zero || s.loading) flashes.push(`${el}ms zero=${s.zero} loading=${s.loading} cards=${s.cards}`);
    if (to24 > 0 && el > to24 + 500) break;
    await page.waitForTimeout(100);
  }
  log(firstPaint >= 0 && firstPaint < 3000 && to24 > 0 && flashes.length === 0 ? 'pass' : 'fail', `LIVE agent feed: firstPaint=${firstPaint}ms to24=${to24}ms flashes=${JSON.stringify(flashes)}`);
  await page.screenshot({ path: OUT + 'r4-live-agent.png' });
  await ctx.close();
}

// ---- 4. Anchor latency live (B8), WebKit ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  async function clickAnchor(name, targetCheck) {
    const t0 = Date.now();
    await page.getByRole('link', { name, exact: false }).first().click();
    let done = -1;
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(100);
      if (await targetCheck().catch(() => false)) { done = Date.now() - t0; break; }
    }
    const loading = await page.evaluate(() => document.body.innerText.includes('Loading'));
    return { ms: done, loading };
  }
  const story = await clickAnchor('How it works', () => page.evaluate(() => Math.abs(scrollY - (document.querySelector('#story').getBoundingClientRect().top + scrollY)) < 60));
  log(story.ms > 0 && story.ms < 3000 && !story.loading ? 'pass' : 'fail', `LIVE anchor /#story: ${story.ms}ms loading=${story.loading}`);
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForTimeout(500);
  const proof = await clickAnchor('Proof', () => page.evaluate(() => Math.abs(scrollY - (document.querySelector('#proof').getBoundingClientRect().top + scrollY - 140)) < 80));
  log(proof.ms > 0 && proof.ms < 3000 && !proof.loading ? 'pass' : 'fail', `LIVE anchor /#proof: ${proof.ms}ms loading=${proof.loading}`);
  const t0 = Date.now();
  await page.getByRole('link', { name: 'For judges', exact: false }).first().click();
  await page.waitForURL('**/judges', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(300);
  const judgesMs = Date.now() - t0;
  const loadingJ = await page.evaluate(() => document.body.innerText.includes('Loading'));
  log(judgesMs < 3000 && !loadingJ ? 'pass' : 'fail', `LIVE /judges route click: ${judgesMs}ms loading=${loadingJ}`);
  await ctx.close();
}

// ---- 5. /owner overflow live @390px, 15s (B6) ----
async function overflowWatch(label, setup) {
  const { ctx, page } = await newPage(browser, 390, 844);
  await setup(page);
  const samples = [];
  for (let i = 0; i < 30; i++) {
    samples.push(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));
    await page.waitForTimeout(500);
  }
  const max = Math.max(...samples);
  log(max <= 1 ? 'pass' : 'fail', `LIVE B6 overflow ${label} @390px 15s: max=${max}px over:${samples.map((s, i) => s > 1 ? `${(i * 0.5).toFixed(1)}s:${s}` : null).filter(Boolean).join(',') || 'none'}`);
  await ctx.close();
}
await overflowWatch('fresh-load', async (p) => { await p.goto(BASE + '/owner?nolenis', { waitUntil: 'domcontentloaded' }); });
await overflowWatch('spa-nav', async (p) => {
  await p.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);
  await p.getByRole('link', { name: 'Owner console', exact: false }).first().click();
  await p.waitForTimeout(500);
});

// ---- 6. N1 live + N3 live (quick) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const ctas = await page.evaluate(() => [...document.querySelectorAll('header a')].filter(a => /Open the owner console|Try to steal it/.test(a.textContent)).map(a => {
    const r = a.getBoundingClientRect(); return { text: a.textContent.trim().slice(0, 24), top: Math.round(r.top), bottom: Math.round(r.bottom) };
  }));
  log(ctas.every(c => c.bottom <= 900) ? 'pass' : 'fail', `LIVE N1 hero CTAs 1440x900: ${JSON.stringify(ctas)}`);
  const geo = await page.evaluate(() => {
    const story = document.querySelector('#story'), sh = document.querySelector('#shatter');
    return { gap: sh.offsetTop - (story.offsetTop + story.offsetHeight), slots: [...document.querySelectorAll('.rg-story-slot')].map(el => Math.round(el.getBoundingClientRect().height)) };
  });
  await page.evaluate(() => { const s = document.querySelector('#story'); scrollTo({ top: s.offsetTop + s.offsetHeight - innerHeight, behavior: 'instant' }); });
  await page.waitForTimeout(600);
  const lastCard = await page.evaluate(() => document.querySelector('.rg-story-card-slot h3')?.textContent ?? null);
  log(lastCard === 'Refused by the chain' && geo.gap === 0 ? 'pass' : 'fail', `LIVE N3 story end: card=${JSON.stringify(lastCard)} gap=${geo.gap}px slots=${JSON.stringify(geo.slots)}`);
  await ctx.close();
}

// ---- 7. Judges re-check live (standing) ----
{
  const { ctx, page } = await newPage(browser, 1440, 900);
  await page.goto(BASE + '/judges?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const t0 = Date.now();
  const btns = await page.locator('[data-testid^="recheck-"]').count();
  log('note', `LIVE judges re-check buttons: ${btns}`);
  for (let i = 0; i < btns; i++) {
    await page.locator('[data-testid^="recheck-"]').nth(i).click().catch(() => {});
    await page.waitForTimeout(300);
  }
  let match = -1, failN = 0;
  for (let i = 0; i < 90; i++) {
    const txt = await page.evaluate(() => document.body.innerText).catch(() => '');
    match = (txt.match(/Matches the claim/g) || []).length;
    failN = (txt.match(/Does not match/g) || []).length;
    if (match + failN >= 10) break;
    await page.waitForTimeout(1000);
  }
  log(match === 10 ? 'pass' : 'fail', `LIVE judges re-check: Matches=${match} DoesNotMatch=${failN} in ${Date.now() - t0}ms (need 10/10)`);
  await ctx.close();
}

await browser.close();
fs.writeFileSync(OUT + 'probe-live.json', JSON.stringify(R, null, 2));
console.log(`DONE pass=${R.pass.length} fail=${R.fail.length} note=${R.note.length}`);
