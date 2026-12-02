// Mutation testing for the two deployed contracts (MandateGate, DecisionLog).
// Each mutation is one exact-string replacement; the Foundry suite must fail on it.
// The file is always restored, also on Ctrl-C.  node contracts/script/mutation-check.mjs [--set v2] [ids...]
// --set v2 reads contracts/script/mutations-v2.json and writes contracts/mutations-v2-results.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const set = argv.includes('--set') ? argv[argv.indexOf('--set') + 1] : '';
const suffix = set ? `-${set}` : '';
const all = JSON.parse(readFileSync(join(root, `contracts/script/mutations${suffix}.json`), 'utf8'));
const only = argv.filter((a, i) => a !== '--set' && argv[i - 1] !== '--set');
const list = only.length ? all.filter((m) => only.includes(m.id)) : all;
let restore = null;
process.on('SIGINT', () => { if (restore) restore(); process.exit(130); });

const results = [];
for (const m of list) {
  const path = join(root, m.file);
  const src = readFileSync(path, 'utf8');
  const n = src.split(m.from).length - 1;
  if (n !== 1) { results.push({ ...m, status: 'not-applied', note: `pattern found ${n} times` }); console.log(m.id, 'NOT APPLIED', n); continue; }
  restore = () => writeFileSync(path, src);
  writeFileSync(path, src.replace(m.from, m.to));
  const r = spawnSync('forge', ['test', '--offline'], { cwd: root, encoding: 'utf8', env: { ...process.env, FOUNDRY_FUZZ_RUNS: process.env.FOUNDRY_FUZZ_RUNS ?? '64', FOUNDRY_INVARIANT_RUNS: process.env.FOUNDRY_INVARIANT_RUNS ?? '16' } });
  restore(); restore = null;
  const out = (r.stdout ?? '') + (r.stderr ?? '');
  const compiled = !/Compiler run failed|Error \(\d+\)/.test(out);
  const failed = Number((out.match(/(\d+) failed/g) ?? []).map((x) => parseInt(x)).reduce((a, b) => a + b, 0));
  const status = !compiled ? 'compile-error' : r.status !== 0 ? 'killed' : m.equivalent ? 'equivalent' : 'survived';
  const killers = [...out.matchAll(/\[FAIL[^\]]*\] (\w+)/g)].map((x) => x[1]).slice(0, 5);
  results.push({ id: m.id, file: m.file, what: m.what, status, failedTests: failed, killedBy: killers, ...(m.equivalent ? { equivalent: m.equivalent } : {}) });
  console.log(m.id, status.padEnd(13), String(failed).padStart(3), 'failing', m.what);
}
const killed = results.filter((r) => r.status === 'killed').length;
const counted = results.filter((r) => r.status === 'killed' || r.status === 'survived').length;
const summary = { ranAt: new Date().toISOString(), killed, survived: counted - killed, notCounted: results.length - counted, results };
writeFileSync(join(root, `contracts/mutations${suffix}-results.json`), JSON.stringify(summary, null, 1) + '\n');
console.log(`\n${killed} of ${counted} mutants killed`);
process.exit(counted - killed ? 1 : 0);
