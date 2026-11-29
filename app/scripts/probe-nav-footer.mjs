// Nav-on-scroll + footer probe (parent's Coldread failure modes).
// Usage: node scripts/probe-nav-footer.mjs
// Serves from the vite preview on http://127.0.0.1:4173 (start it first).
// Checks, at desktop 1280x800 and mobile 390x844:
//  (a) the landing nav stays correct while scrolling (fixed header visible,
//      hamburger on-screen, pill state sane, no overlap with content);
//  (b) the footer renders correctly at the bottom (no overlap with the CTA
//      card, no horizontal overflow, all links present);
//  (c) the app shell's sticky mobile header + bottom tab bar on /app.
import { chromium } from 'playwright';

const browser = await chromium.launch();
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

for (const vp of [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  await page.goto('http://127.0.0.1:4173/?nolenis', { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 2000));
  const total = await page.evaluate(() => document.body.scrollHeight);

  // (a) nav while scrolling: sample every 600px (instant jumps — the page
  // uses smooth scroll-behavior when Lenis is off, so plain scrollTo would
  // still be animating at the sample point)
  for (let y = 0; y < total; y += 600) {
    await page.evaluate((yy) => scrollTo({ top: yy, behavior: 'instant' }), y);
    await new Promise((r) => setTimeout(r, 350));
    const nav = await page.evaluate(() => {
      const h = document.querySelector('.rg-nav');
      if (!h) return { found: false };
      const r = h.getBoundingClientRect();
      const menu = document.querySelector('.rg-nav__menu');
      const mr = menu?.getBoundingClientRect();
      return {
        found: true,
        top: Math.round(r.top),
        height: Math.round(r.height),
        pill: h.className.includes('is-pill'),
        menu: mr ? { x: Math.round(mr.x), right: Math.round(mr.right), visible: getComputedStyle(menu).display !== 'none' } : null,
        vw: innerWidth,
      };
    });
    const menuOk = !nav.menu || !nav.menu.visible || (nav.menu.x >= 0 && nav.menu.right <= nav.vw);
    // top is 0 in the full-width state, 12 in the pill state
    check(`${vp.name} nav @${y}px (pill=${nav.pill})`, nav.found && (nav.top === 0 || nav.top === 12) && menuOk, JSON.stringify(nav));
  }

  // back to top, open the mobile menu and check it
  if (vp.name === 'mobile') {
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await new Promise((r) => setTimeout(r, 400));
    await page.getByRole('button', { name: 'Menu' }).click();
    await new Promise((r) => setTimeout(r, 800));
    const overlay = await page.evaluate(() => {
      // The menu overlay links are the 32px ones; the desktop nav (15px) and
      // footer (14px) links share the same labels.
      const links = Array.from(document.querySelectorAll('a')).filter(
        (a) => ['How it works', 'Proof', 'For judges', 'Lab'].includes(a.textContent.trim()) && getComputedStyle(a).fontSize === '32px',
      );
      return links.map((a) => {
        const r = a.getBoundingClientRect();
        return { label: a.textContent.trim(), x: Math.round(r.x), right: Math.round(r.right), inView: r.right <= innerWidth && r.x >= 0 };
      });
    });
    check('mobile menu links on-screen', overlay.every((o) => o.inView) && overlay.length === 4, JSON.stringify(overlay));
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Close' }).click().catch(() => {});
  }

  // (b) footer at the very bottom
  await page.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
  await new Promise((r) => setTimeout(r, 800));
  const foot = await page.evaluate(() => {
    const f = document.querySelector('footer');
    if (!f) return { found: false };
    const r = f.getBoundingClientRect();
    const cta = document.querySelector('[data-dark]');
    const cr = cta?.getBoundingClientRect();
    return {
      found: true,
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      height: Math.round(r.height),
      vw: innerWidth,
      scrollW: document.documentElement.scrollWidth,
      ctaBottom: cr ? Math.round(cr.bottom) : null,
      overlapsCta: cr ? r.top < cr.bottom : false,
      links: Array.from(f.querySelectorAll('a')).map((a) => a.textContent.trim()),
      text: f.innerText.slice(0, 120).replace(/\n/g, ' | '),
    };
  });
  check(`${vp.name} footer found`, foot.found);
  check(`${vp.name} footer below CTA (no overlap)`, foot.overlapsCta === false, `footerTop=${foot.top} ctaBottom=${foot.ctaBottom}`);
  check(`${vp.name} footer no horizontal overflow`, foot.scrollW <= foot.vw, `scrollW=${foot.scrollW} vw=${foot.vw}`);
  check(`${vp.name} footer links present`, ['Owner console', 'Agent feed', 'Policy', 'For judges', 'Lab'].every((l) => foot.links.includes(l)), JSON.stringify(foot.links));
  console.log(`  footer: ${foot.text}`);
  await page.close();

  // (c) app shell on /app at this viewport
  const app = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  await app.goto('http://127.0.0.1:4173/app?nolenis', { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 2000));
  const appTotal = await app.evaluate(() => document.body.scrollHeight);
  await app.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
  await new Promise((r) => setTimeout(r, 600));
  const shell = await app.evaluate(() => {
    const header = document.querySelector('header');
    const hr = header?.getBoundingClientRect();
    const tabbar = document.querySelector('.rg-tabbar');
    const tr = tabbar?.getBoundingClientRect();
    const main = document.querySelector('main');
    const mr = main?.getBoundingClientRect();
    return {
      headerTop: hr ? Math.round(hr.top) : null,
      tabbar: tr ? { bottom: Math.round(tr.bottom), top: Math.round(tr.top), vh: innerHeight } : null,
      mainBottom: mr ? Math.round(mr.bottom) : null,
      scrollW: document.documentElement.scrollWidth,
      vw: innerWidth,
    };
  });
  if (vp.name === 'mobile') {
    check('mobile app sticky header stays at top on scroll', shell.headerTop === 0, `headerTop=${shell.headerTop}`);
    check('mobile tab bar pinned to bottom', shell.tabbar !== null && shell.tabbar.bottom === shell.tabbar.vh, `tabbar=${JSON.stringify(shell.tabbar)}`);
    check('mobile app no horizontal overflow', shell.scrollW <= shell.vw, `scrollW=${shell.scrollW}`);
  } else {
    check('desktop app no horizontal overflow', shell.scrollW <= shell.vw, `scrollW=${shell.scrollW}`);
  }
  await app.close();
}
await browser.close();
console.log(failures === 0 ? '\nALL NAV/FOOTER CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
