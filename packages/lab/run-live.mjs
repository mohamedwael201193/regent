// run-live.mjs — run the FUNDED live probes in order (Gate G0 + live proofs).
// Usage: node packages/lab/run-live.mjs [--only smoke]
//   --only smoke: PR1/PR6/PR11 smoke (re-run after a chain upgrade/reset).
// Requires funded builder test accounts (see scripts/make-probe-accounts.mjs and the
// faucet). Each probe records BLOCKED with the shortfall if unfunded.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const onlySmoke = process.argv.includes('--only') && process.argv.includes('smoke');
const list = onlySmoke ? ['pr1', 'pr6', 'pr11'] : ['pr1', 'pr2', 'pr3', 'pr4', 'pr5', 'pr7', 'pr8', 'pr10', 'pr11', 'pr15', 'pr17', 'pr-meta'];
for (const p of list) {
  const file = join(ROOT, 'packages', 'lab', 'probes', `${p}.mjs`);
  if (!existsSync(file)) { console.log(`\n=== ${p.toUpperCase()} === (not written yet — skipped)`); continue; }
  console.log(`\n=== ${p.toUpperCase()} ===`);
  const r = spawnSync(process.execPath, [join(ROOT, 'packages', 'lab', 'probes', `${p}.mjs`)], { stdio: 'inherit' });
  if (r.status !== 0) console.log(`(exit ${r.status} — see evidence/probes.json)`);
}
console.log('\nDone. See evidence/probes.json and evidence/spend.json for the ledger.');
