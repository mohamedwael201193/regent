// Lab probe (harsh review R1, CRITICAL 3): every Lab button must do
// something VISIBLE — a result panel appears, a toast fires, the button
// label changes. Usage: node scripts/probe-lab.mjs (vite preview on 4173).
import { chromium } from 'playwright';

const BASE = 'http://127.0.0.1:4173';
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`${BASE}/lab`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);

// 1 · Simulate the attempt (first card).
{
  const before = await page.locator('#lab-sim-a').count();
  check('simulate: no result panel before click', before === 0);
  await page.locator('[data-testid="lab-attempt-a"]').click();
  await page.waitForTimeout(600);
  const panel = await page.locator('#lab-sim-a').count();
  const panelText = panel ? await page.locator('#lab-sim-a').innerText() : '';
  const label = await page.locator('[data-testid="lab-attempt-a"]').innerText();
  const toast = await page.locator('[role="status"]').last().innerText().catch(() => '');
  check('simulate: result panel appears', panel === 1, panelText.slice(0, 60));
  check('simulate: panel says REFUSED', panelText.includes('REFUSED'), panelText.slice(0, 80));
  check('simulate: panel is honest (not a chain call)', panelText.includes('not') && panelText.includes('chain call'), panelText.slice(0, 120));
  check('simulate: button label changes', label.includes('Simulated'), label);
  check('simulate: toast fires', toast.length > 10, toast.slice(0, 80));
}

// 2 · Broadcast for a real hash (keys not published -> unavailable message).
{
  await page.locator('[data-testid="lab-broadcast-a"]').click();
  await page.waitForTimeout(1200);
  const panel = await page.locator('#lab-broadcast-a').count();
  const panelText = panel ? await page.locator('#lab-broadcast-a').innerText() : '';
  check('broadcast: result panel appears', panel === 1, panelText.slice(0, 80));
  check('broadcast: says keys not published, no fee spent', panelText.includes('not published yet') && panelText.includes('No fee was spent'), panelText.slice(0, 120));
}

// 3 · Fire the forced transfer.
{
  await page.locator('[data-testid="lab-injection-fire"]').click();
  await page.waitForTimeout(800);
  const result = await page.locator('#lab-injection-result').count();
  const label = await page.locator('[data-testid="lab-injection-fire"]').innerText();
  const bodyText = await page.evaluate(() => document.body.innerText);
  check('injection: refused card appears', result === 1);
  check('injection: button label changes', label.includes('Fired'), label);
  check('injection: verbatim raw log shown', bodyText.includes('cannot send to qor1cfqyez7a5xfxk37a5x9x0rf04pmcdg72tffgfx address: unauthorized'), 'verbatim log present');
}

// 4 · Copy honesty on the page.
{
  const text = await page.evaluate(() => document.body.innerText);
  check('lab copy: no "published on purpose" claim without the Phase 6 qualifier', !text.includes('published on purpose. Try') && !text.includes('Drill keys are throwaways, published on purpose.'), '');
  check('lab copy: fee is 0.06 QOR', text.includes('0.06 QOR'), '');
  check('lab copy: no 0.04 QOR anywhere', !text.includes('0.04 QOR'), '');
  check('lab copy: "enrolls" not "enrols"', text.includes('enrolls') && !text.includes('enrols'), '');
  check('lab copy: "2 QOR (test QOR)"', text.includes('2 QOR (test QOR)'), '');
  check('lab copy: no truncated "qor1... address" log', !text.includes('qor1... address'), '');
}

await browser.close();
console.log(failures === 0 ? 'ALL LAB CHECKS PASSED' : `${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
