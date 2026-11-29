// run-all.mjs — run every probe in order, print a summary table.
// Each probe records its own result in evidence/probes.json (PASS / PARTIAL /
// FAIL / BLOCKED / OPEN). Funding-blocked probes exit 0 with BLOCKED; nothing
// here fakes a result. Usage: node packages/lab/run-all.mjs [--only pr1,pr2]
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ORDER = ['pr0', 'pr1', 'pr2', 'pr3', 'pr4', 'pr5', 'pr6', 'pr7', 'pr8', 'pr10', 'pr11', 'pr12', 'pr13', 'pr14', 'pr15', 'pr16', 'pr17', 'pr-meta'];
const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.slice('--only='.length).split(',') : null;
const list = only ? ORDER.filter((p) => only.includes(p)) : ORDER;

for (const p of list) {
  const file = join(ROOT, 'packages', 'lab', 'probes', `${p}.mjs`);
  if (!existsSync(file)) { console.log(`\n=== ${p.toUpperCase()} === (not written yet — skipped)`); continue; }
  console.log(`\n=== ${p.toUpperCase()} ===`);
  const r = spawnSync(process.execPath, [file], { stdio: 'inherit' });
  if (r.status !== 0) console.log(`(exit ${r.status} — result recorded in evidence/probes.json)`);
}
const doc = JSON.parse(readFileSync(join(ROOT, 'evidence', 'probes.json'), 'utf8'));
console.log('\n=== probe summary ===');
console.log('id       result    decision (first 90 chars)');
for (const p of doc.probes) {
  console.log(`${p.id.padEnd(9)}${String(p.result).padEnd(10)}${(p.decision ?? '').slice(0, 90)}`);
}
const counts = doc.probes.reduce((m, p) => { m[p.result] = (m[p.result] ?? 0) + 1; return m; }, {});
console.log('\ncounts:', JSON.stringify(counts));
