// B4 profiler: CDP Profiler (JS function self-time) + Tracing (pipeline
// categories) during one 5 s throttled scroll, desktop 1440, lenis ON.
// Writes /tmp/regent-fps/trace-<mode>.json and prints aggregates.
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:4173';
const mode = process.argv[2] || 'lenis';
const suffix = mode === 'nolenis' ? '?nolenis' : '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = `/tmp/regent-fps/trace-${mode}.json`;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await page.goto(`${BASE}/${suffix}`, { waitUntil: 'domcontentloaded' });
await sleep(2500);
await cdp.send('Profiler.enable');
await cdp.send('Profiler.start');
await cdp.send('Tracing.start', {
  categories: 'devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame,disabled-by-default-devtools.timeline.stack,blink,cc,renderer,gpu',
  transferMode: 'ReturnAsStream',
});
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
const r = await page.evaluate(async () => {
  const H = document.documentElement.scrollHeight - innerHeight;
  let frames = 0;
  let last = performance.now();
  const t0 = last;
  await new Promise((res) => {
    const f = (n) => {
      frames++;
      last = n;
      const k = (n - t0) / 5000;
      scrollTo(0, H * Math.min(k, 1));
      k < 1 ? requestAnimationFrame(f) : res();
    };
    requestAnimationFrame(f);
  });
  return { frames, fps: Number((frames / 5).toFixed(1)) };
});
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
const { profile } = await cdp.send('Profiler.stop');
await cdp.send('Profiler.disable');
const traceDone = new Promise((res) => cdp.on('Tracing.tracingComplete', res));
await cdp.send('Tracing.end');
const tracing = await traceDone;
console.log('fps', JSON.stringify(r), 'trace stream', tracing.stream);
await sleep(500);
// Drain the trace stream via CDP IO.read.
let traceText = '';
let eof = false;
while (!eof) {
  const chunk = await cdp.send('IO.read', { handle: tracing.stream, size: 1024 * 1024 });
  traceText += chunk.data;
  eof = chunk.eof;
}
await cdp.send('IO.close', { handle: tracing.stream });
fs.writeFileSync(out, traceText);
console.log('trace bytes', traceText.length, '->', out);

// --- Profiler aggregate: self time by function ---
const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
const selfByFn = new Map();
let totalSelf = 0;
for (const n of profile.nodes) {
  if (!n.hitCount) continue;
  const fn = n.callFrame.functionName || '(anon)';
  const url = (n.callFrame.url || '').split('/').pop();
  const key = `${fn} @ ${url}:${n.callFrame.lineNumber}`;
  selfByFn.set(key, (selfByFn.get(key) || 0) + n.hitCount);
  totalSelf += n.hitCount;
}
// hitCount is in samples; each sample ~= 1ms at default interval under no throttle scaling.
// Print top 25 by samples.
console.log('PROFILER total samples', totalSelf);
for (const [k, v] of [...selfByFn.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)) {
  console.log(`  ${String(v).padStart(5)}  ${k}`);
}

// --- Tracing aggregate: time by event name (main-thread timeline events) ---
const trace = JSON.parse(traceText);
const byName = new Map();
const byCat = new Map();
for (const e of trace.traceEvents || []) {
  if (!e.dur || e.dur < 1000) continue; // >=1ms
  const key = e.name;
  byName.set(key, (byName.get(key) || 0) + e.dur / 1000);
  byCat.set(e.cat || '?', (byCat.get(e.cat || '?') || 0) + e.dur / 1000);
}
console.log('TRACE top events (ms, >=1ms events only):');
for (const [k, v] of [...byName.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)) {
  console.log(`  ${String(Math.round(v)).padStart(7)}  ${k}`);
}
console.log('TRACE by category (ms):');
for (const [k, v] of [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
  console.log(`  ${String(Math.round(v)).padStart(7)}  ${k}`);
}
await browser.close();
