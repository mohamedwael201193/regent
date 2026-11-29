import { chromium } from 'playwright';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4173/?nolenis', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);
await page.locator('.rg-hero-art canvas').nth(1).scrollIntoViewIfNeeded();
await page.waitForTimeout(800);
const box = await page.locator('.rg-hero-art canvas').nth(1).boundingBox();
console.log('[TAP] seal box after scrollIntoView:', JSON.stringify(box));
console.log('[TAP] elementFromPoint:', await page.evaluate(([x, y]) => {
  const e = document.elementFromPoint(x, y);
  return e ? e.tagName + '.' + String(e.className).slice(0, 50) : 'none';
}, [box.x + 0.25 * box.width, box.y + 0.25 * box.height]));
await page.touchscreen.tap(box.x + 0.25 * box.width, box.y + 0.25 * box.height);
await page.waitForTimeout(400);
console.log('[TAP] tooltip:', JSON.stringify(await page.evaluate(() => document.querySelector('[data-seal-tip]')?.textContent ?? null)));
await page.screenshot({ path: '/home/hatch/workspace/regent/design/captures/round4/r4-seal-tap-mobile.png' });
await browser.close();
