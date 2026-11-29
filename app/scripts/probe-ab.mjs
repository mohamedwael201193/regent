// B4 A/B: isolate the per-frame cost by toggling suspects off, one at a time.
// Each variant: 3 throttled desktop runs (5 s rAF scroll, 4x CPU) + median.
// Variants are injected in-page after load (no source change), except
// 'nolenis' (URL param) and 'reduced' (context flag).
import { chromium } from 'playwright';

const BASE = 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VARIANTS = {
  baseline: { url: '/', inject: null },
  nolenis: { url: '/?nolenis', inject: null },
  'no-css-anim': {
    url: '/', inject: () => {
      const s = document.createElement('style');
      s.textContent = '*{animation:none!important;transition:none!important}';
      document.head.appendChild(s);
    },
  },
  'no-marquee': {
    url: '/', inject: () => {
      const el = document.querySelector('.rg-marquee__track');
      if (el) el.style.animation = 'none';
    },
  },
  'no-canvases': {
    url: '/', inject: () => {
      document.querySelectorAll('canvas').forEach((c) => { c.style.display = 'none'; });
    },
  },
  'no-backdrop': {
    url: '/', inject: () => {
      const s = document.createElement('style');
      s.textContent = '.rg-nav.is-pill{backdrop-filter:none!important;background:#f6f4ef!important}';
      document.head.appendChild(s);
    },
  },
  'no-sticky-story': {
    url: '/', inject: () => {
      const s = document.createElement('style');
      s.textContent = '#story>div{position:static!important}';
      document.head.appendChild(s);
    },
  },
  'canvas-will-change': {
    url: '/', inject: () => {
      const s = document.createElement('style');
      s.textContent = 'canvas{will-change:transform}';
      document.head.appendChild(s);
    },
  },
  'hero-will-change': {
    url: '/', inject: () => {
      const s = document.createElement('style');
      s.textContent = 'header#top{will-change:transform} canvas{will-change:transform}';
      document.head.appendChild(s);
    },
  },
  'no-seal-rings': {
    url: '/', inject: () => {
      document.querySelectorAll('.rg-hero-art canvas').forEach((c) => { c.style.display = 'none'; });
    },
  },
  'no-lattices': {
    url: '/', inject: () => {
      document.querySelectorAll('.rg-lattice').forEach((c) => { c.style.display = 'none'; });
    },
  },
  'lattice-static-img': {
    // Discriminator: keep the SAME lattice bitmaps on screen (as a parent
    // background-image snapshot) but remove the live <canvas> elements.
    // If fps jumps like no-lattices, the cost is canvas redraw; if it
    // stays ~baseline, the cost is compositing the bitmaps.
    url: '/', inject: () => {
      document.querySelectorAll('.rg-lattice').forEach((c) => {
        try {
          const url = c.toDataURL();
          c.parentElement.style.backgroundImage = `url(${url})`;
          c.parentElement.style.backgroundSize = '100% 100%';
          c.style.display = 'none';
        } catch { /* ignore */ }
      });
    },
  },
  'content-vis': {
    url: '/', inject: () => {
      const s = document.createElement('style');
      s.textContent = 'main>section{content-visibility:auto;contain-intrinsic-size:auto 800px}';
      document.head.appendChild(s);
    },
  },
};

const only = process.argv[2] ? process.argv[2].split(',') : Object.keys(VARIANTS);
const browser = await chromium.launch();
const out = {};
for (const name of only) {
  const v = VARIANTS[name];
  if (!v) { console.log('unknown variant', name); continue; }
  const fpss = [];
  const covs = [];
  for (let i = 0; i < 3; i++) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}${v.url}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await sleep(2200);
    if (v.inject) await page.evaluate(v.inject);
    await sleep(300);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const r = await page.evaluate(async () => {
      const H = document.documentElement.scrollHeight - innerHeight;
      let frames = 0; let last = performance.now(); const t0 = last;
      let maxY = 0;
      await new Promise((res) => {
        const f = (n) => {
          frames++; last = n;
          const k = (n - t0) / 5000;
          scrollTo(0, H * Math.min(k, 1));
          maxY = Math.max(maxY, scrollY);
          k < 1 ? requestAnimationFrame(f) : res();
        };
        requestAnimationFrame(f);
      });
      return { fps: Number((frames / 5).toFixed(1)), cov: +(maxY / H).toFixed(2) };
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    fpss.push(r.fps);
    covs.push(r.cov);
    await ctx.close();
  }
  fpss.sort((a, b) => a - b);
  out[name] = fpss;
  console.log(`${name}: runs [${fpss.join(', ')}] median ${fpss[1]} cov [${covs.join(', ')}]`);
}
// reduced-motion context (kills Lenis + framer-motion + marquee + pulses)
{
  const fpss = [];
  for (let i = 0; i < 3; i++) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await sleep(2200);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const r = await page.evaluate(async () => {
      const H = document.documentElement.scrollHeight - innerHeight;
      let frames = 0; let last = performance.now(); const t0 = last;
      await new Promise((res) => {
        const f = (n) => {
          frames++; last = n;
          const k = (n - t0) / 5000;
          scrollTo(0, H * Math.min(k, 1));
          k < 1 ? requestAnimationFrame(f) : res();
        };
        requestAnimationFrame(f);
      });
      return { fps: Number((frames / 5).toFixed(1)) };
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    fpss.push(r.fps);
    await ctx.close();
  }
  fpss.sort((a, b) => a - b);
  console.log(`reduced-motion: runs [${fpss.join(', ')}] median ${fpss[1]}`);
}
await browser.close();
console.log(JSON.stringify(out));
