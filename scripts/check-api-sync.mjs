// check-api-sync.mjs — the Vercel API handlers exist twice and must stay
// byte-identical: api/<name> (the copy Vercel serves — functions are
// collected from <rootDirectory>/api/ only, and rootDirectory is null)
// and app/api/<name> (the copy vitest runs). If this fails, copy the
// changed file over its twin (in either direction) and re-run.
// Usage: node scripts/check-api-sync.mjs  (also: npm run check:api-sync)
import { readFileSync } from 'node:fs';

const FILES = ['health.ts', 'rest-proxy.ts', 'rpc.ts', 'messages.ts', 'watch.ts', 'stats.ts'];
let bad = false;
for (const f of FILES) {
  const a = readFileSync(new URL(`../api/${f}`, import.meta.url), 'utf8');
  const b = readFileSync(new URL(`../app/api/${f}`, import.meta.url), 'utf8');
  if (a !== b) {
    bad = true;
    console.error(`MISMATCH: api/${f} != app/api/${f} — copy one over the other`);
  }
}
if (bad) process.exit(1);
console.log(`api sync ok: ${FILES.length}/${FILES.length} handlers byte-identical`);
