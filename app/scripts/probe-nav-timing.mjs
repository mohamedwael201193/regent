// Nav-timing probe (standing no-loading rule, harsh review R1): every
// route switch must be instant — no "Loading…" text, no blank frame, no
// full-page reload. Cold first visit to each route + warm switches via the
// AppShell nav (the landing pill nav only links /judges, /lab, /owner).
// Usage: node scripts/probe-nav-timing.mjs (vite preview on 4173 first).
import { chromium } from 'playwright';

const BASE = 'http://127.0.0.1:4173';
const ROUTES = ['/app', '/owner', '/agent', '/policy', '/judges', '/lab'];

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

const browser = await chromium.launch();

// Cold first visits: fresh context per route (no cache, no chunks).
for (const route of ROUTES) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  const t0 = Date.now();
  await p.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded' });
  try {
    await p.waitForFunction(
      () => !document.body.innerText.includes('Loading') && document.querySelector('main h1, main h2, h1') !== null,
      { timeout: 5000 },
    );
  } catch {
    // fall through to the assertions below
  }
  const ms = Date.now() - t0;
  const bodyText = await p.evaluate(() => document.body.innerText);
  const blank = bodyText.trim().length < 50;
  check(`cold ${route}: renders in ${ms}ms`, ms < 2000, `${ms}ms`);
  check(`cold ${route}: no "Loading…" text`, !bodyText.includes('Loading'), bodyText.includes('Loading') ? 'Loading… found in DOM' : '');
  check(`cold ${route}: not a blank frame`, !blank, `body chars=${bodyText.trim().length}`);
  await ctx.close();
}

// Warm switches on one page via the AppShell nav: each click must render
// within ~300ms with no Loading text and no blank frame.
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`${BASE}/app`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1000);
for (const route of ROUTES) {
  if (route === '/app') continue;
  const t0 = Date.now();
  await page.locator(`nav a[href="${route}"]`).first().click();
  await page.waitForTimeout(300);
  const ms = Date.now() - t0;
  const text = await page.evaluate(() => document.body.innerText);
  check(`warm ${route}: ${ms}ms, rendered, no Loading…`, ms < 1000 && !text.includes('Loading') && text.trim().length > 50, `${ms}ms url=${page.url()}`);
  const okUrl = page.url().endsWith(route);
  check(`warm ${route}: url is ${route}`, okUrl, page.url());
}

await browser.close();
console.log(failures === 0 ? 'ALL NAV-TIMING CHECKS PASSED' : `${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
