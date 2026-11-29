// Click-test matrix for Regent (Judge 2 prep).
// Usage: node scripts/click-matrix.mjs
// For every route x viewport (1280x800, 390x844): renders, console errors,
// overflow, then clicks EVERY button/summary on a fresh load and records
// whether it navigates, opens a dialog/details, changes text, shows an
// error, or does nothing (NO-OP = fail). Then runs the scripted multi-step
// flows. Writes design/captures/click-matrix.json and prints a summary.
// Serves from the vite preview on http://127.0.0.1:4173 (start it first).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const BASE = 'http://127.0.0.1:4173';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outPath = path.join(root, 'design/captures/click-matrix.json');
const shotDir = path.join(root, 'design/captures/matrix');
fs.mkdirSync(shotDir, { recursive: true });

const ROUTES = ['/', '/app', '/owner', '/agent', '/policy', '/judges', '/lab'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { generatedAt: new Date().toISOString(), viewports: {} };

const browser = await chromium.launch();

async function clickables(page) {
  return page.evaluate(() => {
    const els = [...document.querySelectorAll('button, summary')].filter((el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden';
    });
    return els.map((el) => ({
      tag: el.tagName.toLowerCase(),
      name: (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 70),
      disabled: el.disabled === true,
      // Read the toggle state here, atomically with the list: a locator
      // getAttribute on the fresh load can starve when the page re-renders
      // under it (the /lab broadcast timeout in the last run).
      pressed: el.getAttribute('aria-pressed'),
    }));
  });
}

async function snapshotState(page) {
  return page.evaluate(() => ({
    url: location.pathname + location.search,
    dialog: !!document.querySelector('[role="dialog"]'),
    textLen: document.body.innerText.length,
    textHash: [...document.body.innerText].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 0),
  }));
}

for (const [vpName, vp, mobile] of [
  ['desktop', { width: 1280, height: 800 }, false],
  ['mobile', { width: 390, height: 844 }, true],
]) {
  const vpReport = { routes: {} };
  report.viewports[vpName] = vpReport;
  const ctx = await browser.newContext({ viewport: vp, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();

  for (const route of ROUTES) {
    const r = { buttons: [], links: [], errors: [], overflow: 0, h1: '' };
    vpReport.routes[route] = r;
    const errors = [];
    page.removeAllListeners('pageerror');
    page.removeAllListeners('console');
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 160)}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 160)}`);
    });
    await page.goto(`${BASE}${route}?nolenis`, { waitUntil: 'domcontentloaded' });
    await sleep(2500);
    r.h1 = (await page.locator('h1').first().innerText().catch(() => '')) || '';
    r.overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const items = await clickables(page);
    // Links: verify without leaving the app (internal) or check href shape (external)
    const links = await page.evaluate(() =>
      [...document.querySelectorAll('a[href]')]
        .filter((a) => a.getBoundingClientRect().width > 0)
        .map((a) => ({ href: a.getAttribute('href'), text: (a.textContent || '').trim().slice(0, 40) })),
    );
    const seenLinks = new Set();
    for (const l of links) {
      const key = `${l.href}|${l.text}`;
      if (seenLinks.has(key)) continue;
      seenLinks.add(key);
      if (l.href.startsWith('http')) {
        const ok = /^https:\/\/explore\.qore\.network\/tx\/[0-9A-F]{64}$/.test(l.href) || l.href.startsWith('https://github.com/');
        r.links.push({ ...l, result: ok ? 'external-ok' : 'external-CHECK' });
      } else {
        r.links.push({ ...l, result: 'internal' });
      }
    }
    // Buttons: fresh load per button, click, observe
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.disabled) {
        r.buttons.push({ ...item, result: 'disabled' });
        continue;
      }
      await page.goto(`${BASE}${route}?nolenis`, { waitUntil: 'domcontentloaded' });
      await sleep(1800);
      // Smooth scroll-behavior makes scrollIntoView keep the element moving
      // while Playwright waits for stability (the FAQ/menu timeouts in the
      // first run). Force instant scrolling for the harness.
      await page.evaluate(() => {
        document.documentElement.style.scrollBehavior = 'auto';
      });
      const before = await snapshotState(page);
      const beforeErrs = errors.length;
      let result = 'NO-OP';
      try {
        // nth() must count the same elements clickables() collected: only
        // VISIBLE ones. The landing's hamburger is display:none on desktop
        // but still in the DOM, so a plain 'button, summary' nth() hit it
        // for the first summary and timed out (harness bug, not a product
        // bug — the summary clicks fine directly).
        const el = page.locator('button:visible, summary:visible').nth(i);
        // An already-active toggle (e.g. the agent feed's "All" filter) has
        // nothing to do when clicked — that is correct, not a NO-OP. The
        // state comes from the collected item, not a fresh locator read.
        if (item.pressed === 'true') {
          r.buttons.push({ ...item, result: 'already-active' });
          continue;
        }
        await el.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
        await el.click({ timeout: 5000 });
        await sleep(800);
        const after = await snapshotState(page);
        if (after.url !== before.url) result = `navigated->${after.url}`;
        else if (after.dialog && !before.dialog) result = 'dialog-opened';
        else if (after.textHash !== before.textHash) result = 'text-changed';
        else if (errors.length > beforeErrs) result = 'error-after-click';
        if (result === 'NO-OP') {
          await page.screenshot({ path: path.join(shotDir, `${vpName}-${route === '/' ? 'landing' : route.slice(1)}-noop-${i}.png`) });
        }
      } catch (e) {
        result = `click-failed: ${String(e.message).split('\n')[0].slice(0, 120)}`;
      }
      r.buttons.push({ ...item, result });
    }
    r.errors = [...new Set(errors)];
    console.log(`${vpName} ${route}: ${items.length} buttons, ${r.links.length} links, overflow=${r.overflow}, errors=${r.errors.length}`);
  }
  await ctx.close();
}

fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(`matrix written to ${outPath}`);

// --- summary ---
let noop = 0;
let failed = 0;
for (const [vp, v] of Object.entries(report.viewports)) {
  for (const [route, r] of Object.entries(v.routes)) {
    for (const b of r.buttons) {
      if (b.result === 'NO-OP' || b.result.startsWith('click-failed')) {
        noop++;
        console.log(`FAIL ${vp} ${route} [${b.tag}] ${b.name} -> ${b.result}`);
      }
    }
    if (r.overflow > 1) {
      failed++;
      console.log(`FAIL ${vp} ${route} overflow=${r.overflow}`);
    }
    if (r.errors.length) {
      failed++;
      console.log(`FAIL ${vp} ${route} errors: ${r.errors.join(' | ')}`);
    }
    for (const l of r.links) {
      if (l.result === 'external-CHECK') {
        failed++;
        console.log(`FAIL ${vp} ${route} link ${l.href}`);
      }
    }
  }
}
console.log(`matrix done: ${noop} no-op/failed buttons, ${failed} other failures`);
await browser.close();
