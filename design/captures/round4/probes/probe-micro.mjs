// Judge 2 Round 4 — local Chromium micro-probes: seal sweep alpha-aware,
// scrolled hover at scroll 200, touch-tap diagnostics, judges re-check diagnosis.
import { chromium } from 'playwright';
const BASE = 'http://127.0.0.1:4173';
const browser = await chromium.launch();

// --- seal sweep, alpha-aware pixel count ---
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const pixels = () => page.evaluate(() => {
    const cv = document.querySelectorAll('.rg-hero-art canvas')[1];
    const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height;
    const g = c.getContext('2d'); g.drawImage(cv, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) { if (d[i + 3] > 10) n++; }
    return n;
  });
  const tipText = async () => page.evaluate(() => document.querySelector('[data-seal-tip]')?.textContent ?? null);
  const bb = await page.locator('.rg-hero-art canvas').nth(1).boundingBox();
  const px = []; let tipSeen = 0;
  for (let s = 0; s < 60; s++) {
    const fx = bb.x + (0.1 + 0.8 * (s / 59)) * bb.width;
    const fy = bb.y + (0.15 + 0.6 * Math.sin(s / 6)) * bb.height;
    await page.mouse.move(fx, fy, { steps: 1 });
    if (s % 5 === 0) { px.push(await pixels()); if (await tipText()) tipSeen++; }
    await page.waitForTimeout(16);
  }
  console.log('[SEAL-SWEEP] alpha-pixels every 5th:', JSON.stringify(px), 'min=', Math.min(...px), 'tipSeen(samples)=', tipSeen, '/12');
  // scrolled hover: scroll only 200px so the seal stays visible
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForTimeout(500);
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(600);
  const bb2 = await page.locator('.rg-hero-art canvas').nth(1).boundingBox();
  console.log('[SEAL-SCROLL] seal box after 200px scroll:', JSON.stringify(bb2));
  await page.mouse.move(bb2.x + 0.3 * bb2.width, bb2.y + 0.3 * bb2.height);
  await page.waitForTimeout(300);
  const t3 = await tipText();
  await page.mouse.move(bb2.x + 0.45 * bb2.width, bb2.y + 0.3 * bb2.height);
  await page.waitForTimeout(300);
  const t4 = await tipText();
  console.log('[SEAL-SCROLLED-HOVER] before=', JSON.stringify(t3), 'after-move=', JSON.stringify(t4));
  await ctx.close();
}
// --- touch tap diagnostics ---
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const box = await page.locator('.rg-hero-art canvas').nth(1).boundingBox();
  console.log('[SEAL-TAP] mobile seal box:', JSON.stringify(box));
  const el = await page.evaluate(([x, y]) => {
    const e = document.elementFromPoint(x, y);
    return e ? e.tagName + '.' + String(e.className).slice(0, 60) : 'none';
  }, [box.x + 0.25 * box.width, box.y + 0.25 * box.height]);
  console.log('[SEAL-TAP] elementFromPoint at tap:', el);
  await page.touchscreen.tap(box.x + 0.25 * box.width, box.y + 0.25 * box.height);
  await page.waitForTimeout(400);
  console.log('[SEAL-TAP] tooltip after tap:', JSON.stringify(await page.evaluate(() => document.querySelector('[data-seal-tip]')?.textContent ?? null)));
  await page.waitForTimeout(600);
  console.log('[SEAL-TAP] tooltip after 1s:', JSON.stringify(await page.evaluate(() => document.querySelector('[data-seal-tip]')?.textContent ?? null)));
  await ctx.close();
}
// --- judges re-check diagnosis ---
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error') console.log('[JUDGES] console-err:', m.text().slice(0, 160)); });
  page.on('requestfailed', r => console.log('[JUDGES] reqfail:', r.url().slice(0, 120), '|', r.failure()?.errorText));
  page.on('response', r => { if (r.status() >= 400) console.log('[JUDGES] HTTP' + r.status(), r.url().slice(0, 120)); });
  await page.goto(BASE + '/judges?nolenis', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  console.log('[JUDGES] re-check buttons:', await page.getByRole('button', { name: /re-check/i }).count());
  console.log('[JUDGES] body has MATCH before click:', (await page.evaluate(() => document.body.innerText)).includes('MATCH'));
  await page.getByRole('button', { name: /re-check/i }).first().click();
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(5000);
    const txt = await page.evaluate(() => document.body.innerText);
    const m = (txt.match(/MATCH/g) || []).length;
    const f = (txt.match(/MISMATCH|FAILED|ERROR/g) || []).length;
    console.log(`[JUDGES] t+${(i + 1) * 5}s MATCH=${m} flags=${f} len=${txt.length}`);
    if (m >= 10) break;
  }
  await ctx.close();
}
await browser.close();
console.log('DONE');
