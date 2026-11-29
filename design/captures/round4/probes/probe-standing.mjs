import { chromium } from 'playwright';
const BASE = 'http://127.0.0.1:4173';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errs = [];
page.on('console', m => { if (m.type() === 'error' && !m.text().includes('ERR_TUNNEL')) errs.push(m.text().slice(0,120)); });
await page.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);
const landing = await page.evaluate(() => {
  const t = document.body.innerText;
  const marquees = document.querySelectorAll('.rg-marquee').length;
  const pills = [...document.querySelectorAll('.rg-marquee a')].map(a => a.textContent.trim());
  return {
    marquees, pills: pills.length,
    failed50: pills.filter(p => p.includes('50E58554')).map(p => p.slice(0, 40)),
    has4627: t.includes('4,627'), fee006: t.includes('0.06'),
    drillKeysPublished: /drill key(s)? (are|is) published|drill keys: [0-9a-f]{4,}/i.test(t),
    drillKeysHonest: t.includes('NOT published') || t.includes('not published'),
    alice: (t.match(/Alice/g) || []).length,
    gradients: [...document.querySelectorAll('*')].filter(el => getComputedStyle(el).backgroundImage.includes('gradient')).length,
    faqBtns: [...document.querySelectorAll('button')].filter(b => /chevron|faq/i.test(b.className + b.getAttribute('aria-label'))).length,
    faqQuestions: (t.match(/\?/g) || []).length,
  };
});
console.log('[LANDING]', JSON.stringify(landing, null, 1));
// FAQ chevrons: native <details>/<summary>, 5 questions
const faq = await page.evaluate(() => [...document.querySelectorAll('details')].map(d => ({
  q: d.querySelector('summary')?.textContent.trim().slice(0, 45),
  chevron: !!d.querySelector('.rg-faq-chevron'),
  open: d.open,
})));
console.log('[FAQ]', JSON.stringify(faq));
const sum = page.locator('details summary').first();
await sum.scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
await sum.click(); await page.waitForTimeout(500);
console.log('[FAQ] first details open after click:', await page.evaluate(() => document.querySelector('details')?.open));
await page.screenshot({ path: '/home/hatch/workspace/regent/design/captures/round4/r4-faq-open.png' });
// footer
const footer = await page.evaluate(() => {
  const f = document.querySelector('footer');
  if (!f) return null;
  const links = [...f.querySelectorAll('a')].map(a => ({ text: a.textContent.trim().slice(0, 30), href: a.getAttribute('href') }));
  return { text: f.innerText.replace(/\n/g, ' | ').slice(0, 400), links };
});
console.log('[FOOTER]', JSON.stringify(footer, null, 1));
// hero image
const hero = await page.evaluate(async () => {
  const img = [...document.querySelectorAll('header img, header [style*="hero-ridge"]')].map(e => e.tagName + ':' + (e.getAttribute('src') || e.getAttribute('style') || '').slice(0, 80));
  const bg = [...document.querySelectorAll('header *')].map(e => getComputedStyle(e).backgroundImage).filter(s => s.includes('hero-ridge'));
  return { img, bg: bg.slice(0, 2) };
});
console.log('[HERO]', JSON.stringify(hero));
console.log('[ERRORS non-tunnel]', JSON.stringify(errs));
await page.screenshot({ path: '/home/hatch/workspace/regent/design/captures/round4/r4-landing-desktop-full.png', fullPage: true });
const mctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const mp = await mctx.newPage();
await mp.goto(BASE + '/?nolenis', { waitUntil: 'domcontentloaded' });
await mp.waitForTimeout(2500);
await mp.screenshot({ path: '/home/hatch/workspace/regent/design/captures/round4/r4-landing-mobile-full.png', fullPage: true });
console.log('[MOBILE] overflow:', await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));
await browser.close();
console.log('DONE');
