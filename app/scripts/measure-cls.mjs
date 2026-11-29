// Measure CLS per route x viewport with layout-shift attribution.
// Usage: node scripts/measure-cls.mjs
// Serves from the vite preview on http://127.0.0.1:4173 (start it first).
import { chromium } from 'playwright';

const ROUTES = ['/', '/app', '/owner', '/agent', '/policy', '/judges', '/lab'];
const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
];

const browser = await chromium.launch();
const rows = [];
for (const vp of VIEWPORTS) {
  for (const route of ROUTES) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    await page.addInitScript(() => {
      window.__shifts = [];
      window.__loadDoneAt = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (e.hadRecentInput) continue;
          window.__shifts.push({
            t: Math.round(e.startTime),
            value: e.value,
            sources: (e.sources || []).map((s) => ({
              node: s.node ? `${s.node.nodeName}.${(s.node.className || '').toString().slice(0, 40)}` : null,
              text: s.node && s.node.textContent ? s.node.textContent.trim().slice(0, 80) : null,
              prev: s.previousRect ? [Math.round(s.previousRect.x), Math.round(s.previousRect.y), Math.round(s.previousRect.width), Math.round(s.previousRect.height)] : null,
              cur: s.currentRect ? [Math.round(s.currentRect.x), Math.round(s.currentRect.y), Math.round(s.currentRect.width), Math.round(s.currentRect.height)] : null,
            })),
          });
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto(`http://127.0.0.1:4173${route}?nolenis`, { waitUntil: 'domcontentloaded' });
    await new Promise((r) => setTimeout(r, 2500));
    await page.evaluate(() => { window.__loadDoneAt = performance.now(); });
    // scroll through the page to trigger lazy/in-view content, then back up
    // (instant jumps: the page uses smooth scroll-behavior with Lenis off)
    await page.evaluate(async () => {
      const h = document.body.scrollHeight;
      for (let y = 0; y < h; y += 400) {
        scrollTo({ top: y, behavior: 'instant' });
        await new Promise((r) => setTimeout(r, 120));
      }
      scrollTo({ top: 0, behavior: 'instant' });
    });
    await new Promise((r) => setTimeout(r, 1500));
    const report = await page.evaluate(() => {
      const loadAt = window.__loadDoneAt;
      const load = window.__shifts.filter((s) => s.t < loadAt);
      const scroll = window.__shifts.filter((s) => s.t >= loadAt);
      return {
        loadCls: load.reduce((a, s) => a + s.value, 0),
        scrollCls: scroll.reduce((a, s) => a + s.value, 0),
        loadShifts: load,
        scrollShifts: scroll.length,
      };
    });
    const cls = report.loadCls + report.scrollCls;
    rows.push({ viewport: vp.name, route, cls: Math.round(cls * 1000) / 1000, loadCls: Math.round(report.loadCls * 1000) / 1000, scrollCls: Math.round(report.scrollCls * 1000) / 1000 });
    console.log(`${vp.name} ${route} CLS=${cls.toFixed(3)} (load ${report.loadCls.toFixed(3)} / scroll ${report.scrollCls.toFixed(3)})`);
    for (const s of report.loadShifts.slice(0, 5)) {
      console.log(`  LOAD +${s.value.toFixed(3)} @${s.t}ms`, JSON.stringify(s.sources).slice(0, 400));
    }
    console.log(`  scroll-phase shifts: ${report.scrollShifts}`);
    await page.close();
  }
}
await browser.close();
const worst = rows.reduce((a, r) => (r.cls > a.cls ? r : a), rows[0]);
console.log(`\nWORST: ${worst.viewport} ${worst.route} CLS=${worst.cls}`);
console.log(rows.every((r) => r.cls < 0.1) ? 'ALL UNDER 0.1' : 'ABOVE 0.1 — FIX NEEDED');
