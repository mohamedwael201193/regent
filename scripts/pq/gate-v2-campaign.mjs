// Hostile-call campaign against MandateGateV2 (read-only, keyless, free).
//
// Seeds are V2's own accepted transactions from evidence/runs/2026-12-02-gate-v2.json: bind with key A,
// a policy signed with A, rebind with key B after MsgRotatePQCKey, a policy signed with B. Each attempt
// takes a seed, applies one hostile change, and replays it as an eth_call at the block just before the seed
// landed (so the only difference from an accepted call is the change), inside the window after
// MsgRotatePQCKey and before the rebind (bound to A, registry holds B), or at the latest block. An oracle in this file predicts the exact outcome; any mismatch exits 1.
//
//   node scripts/pq/gate-v2-campaign.mjs [--n 400] [--seed 42] [--out evidence/campaign/gate-v2-latest.json]
//
// Nothing is signed or sent. Diana testnet only.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ethers } from 'ethers';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const N = Number(arg('--n', 400));
let rng = Number(arg('--seed', Date.now() % 2 ** 31)) >>> 0;
const RNG_SEED = rng;
const OUT = arg('--out', join(root, 'evidence', 'campaign', 'gate-v2-latest.json'));
const RPC = process.env.REGENT_EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
const run = JSON.parse(readFileSync(join(root, 'evidence', 'runs', '2026-12-02-gate-v2.json'), 'utf8'));
// The compiled ABI when forge has built it; otherwise the same functions and errors, so CI needs no forge.
const ART = join(root, 'contracts', 'out', 'MandateGateV2.sol', 'MandateGateV2.json');
const abi = existsSync(ART) ? JSON.parse(readFileSync(ART, 'utf8')).abi : [
  'function bind(address owner, bytes pk, bytes sig)',
  'function rebind(address owner, bytes pk, bytes sig)',
  'function setPolicy(address owner, uint64 nonce, address[] payees, uint128 perTxUqor, uint128 dailyUqor, bytes pk, bytes sig)',
  'error AlreadyBound()', 'error NotBound()', 'error WrongKey()', 'error NotRegisteredKey()', 'error KeyNotCurrent()', 'error StillCurrent()',
  'error BadPqcSignature()', 'error BadNonce(uint64 expected, uint64 got)', 'error TooManyPayees()', 'error PrecompileCallFailed()',
];
const iface = new ethers.Interface(abi);
const provider = new ethers.JsonRpcProvider(RPC, 9800, { staticNetwork: true });
const rand = () => { rng = (rng * 1664525 + 1013904223) >>> 0; return rng / 2 ** 32; };
const pick = (a) => a[Math.floor(rand() * a.length)];
const GATE = run.gate;
const flip = (hex) => { const b = ethers.getBytes(hex); const i = Math.floor(rand() * b.length); b[i] ^= 1 << Math.floor(rand() * 8); return ethers.hexlify(b); };
const randAddr = () => ethers.getAddress(ethers.hexlify(ethers.randomBytes(20)));

// Seeds: decode the accepted calls.
const seeds = [];
for (const id of ['E3', 'E4', 'E7', 'E8']) {
  const st = run.steps.find((s) => s.id === id);
  const tx = await provider.getTransaction(st.hash);
  const p = iface.parseTransaction({ data: tx.data });
  seeds.push({ id, fn: p.name, args: [...p.args], block: Number(st.block) });
}
const latest = await provider.getBlockNumber();
const ROTATED = Number(run.steps.find((s) => s.id === 'E5').block) - 1; // after the rotation, before the rebind

// Oracle. `at` is 'before' (the block before the seed) or 'latest' (after rotation, rebind and policy 2).
function predict(seed, change, at) {
  const { fn } = seed;
  if (at === 'before') {
    if (change === 'none') return 'success';
    if (change === 'owner') return fn === 'bind' ? 'NotRegisteredKey' : 'NotBound';
    if (change === 'pk') return fn === 'setPolicy' ? 'WrongKey' : 'NotRegisteredKey';
    if (change === 'sig' || change === 'cap' || change === 'nonce' || change === 'payee') return 'BadPqcSignature';
  }
  if (at === 'rotated') {
    // bound to A, registry holds B, nonce 1
    if (change === 'owner') return fn === 'bind' ? 'NotRegisteredKey' : 'NotBound';
    if (seed.id === 'E3') return 'AlreadyBound';
    if (seed.id === 'E4') return change === 'pk' ? 'WrongKey' : 'KeyNotCurrent';
    if (seed.id === 'E7') return change === 'none' ? 'success' : change === 'pk' ? 'NotRegisteredKey' : 'BadPqcSignature';
    if (seed.id === 'E8') return 'WrongKey';
  }
  // latest: bound to B, registry B, nonce 2
  if (change === 'none') return { E3: 'AlreadyBound', E4: 'WrongKey', E7: 'StillCurrent', E8: 'BadNonce' }[seed.id];
  if (change === 'owner') return fn === 'bind' ? 'NotRegisteredKey' : 'NotBound';
  if (change === 'pk') return fn === 'bind' ? 'AlreadyBound' : fn === 'rebind' ? 'StillCurrent' : 'WrongKey';
  if (change === 'sig') return { E3: 'AlreadyBound', E4: 'WrongKey', E7: 'StillCurrent', E8: 'BadPqcSignature' }[seed.id];
  if (change === 'cap' || change === 'payee') return seed.id === 'E4' ? 'WrongKey' : 'BadPqcSignature';
  if (change === 'nonce') return seed.id === 'E4' ? 'WrongKey' : 'BadPqcSignature';
}
function mutate(seed, change) {
  const a = [...seed.args];
  if (seed.fn === 'setPolicy') {
    // (owner, nonce, payees, perTx, daily, pk, sig)
    if (change === 'owner') a[0] = randAddr();
    if (change === 'nonce') a[1] = a[1] + 1n;
    if (change === 'payee') a[2] = [...a[2].slice(0, -1), randAddr()];
    if (change === 'cap') a[3] = a[3] * 10n;
    if (change === 'pk') a[5] = flip(a[5]);
    if (change === 'sig') a[6] = flip(a[6]);
  } else {
    // (owner, pk, sig)
    if (change === 'owner') a[0] = randAddr();
    if (change === 'pk') a[1] = flip(a[1]);
    if (change === 'sig') a[2] = flip(a[2]);
  }
  return iface.encodeFunctionData(seed.fn, a);
}
async function outcome(data, blockTag) {
  try { await provider.call({ to: GATE, data, blockTag }); return 'success'; } catch (e) {
    const d = e?.data ?? e?.info?.error?.data ?? e?.error?.data;
    try { return iface.parseError(d).name; } catch { return `undecoded ${String(e.shortMessage ?? e.message).slice(0, 60)}`; }
  }
}

const isControl = (seed, change, at) => change === 'none' && (at === 'before' || (at === 'rotated' && seed.id === 'E7'));
const rows = []; const tally = {}; let violations = 0, hostile = 0, controls = 0, accepted = 0;
for (let i = 0; i < N; i++) {
  const seed = pick(seeds);
  const r0 = rand(); const at = r0 < 0.5 ? 'before' : r0 < 0.75 ? 'rotated' : 'latest';
  const changes = seed.fn === 'setPolicy' ? ['none', 'owner', 'pk', 'sig', 'cap', 'nonce', 'payee'] : ['none', 'owner', 'pk', 'sig'];
  const change = rand() < 0.12 ? 'none' : pick(changes.slice(1));
  const expected = predict(seed, change, at);
  const got = await outcome(mutate(seed, change), at === 'before' ? seed.block - 1 : at === 'rotated' ? ROTATED : latest);
  const ok = got === expected;
  if (!ok) violations++;
  if (got === 'success') accepted++;
  if (isControl(seed, change, at)) controls++; else hostile++;
  const k = `${seed.id}/${change}/${at}`; tally[k] = tally[k] ?? { expected, n: 0, ok: 0 }; tally[k].n++; if (ok) tally[k].ok++;
  rows.push({ i, seed: seed.id, change, at, expected, got, ok });
  if (!ok) console.log('VIOLATION', JSON.stringify(rows.at(-1)));
}
const hostileAccepted = rows.filter((r) => !isControl({ id: r.seed }, r.change, r.at) && r.got === 'success').length;
const out = {
  what: 'Read-only hostile campaign against MandateGateV2: each call is an accepted V2 transaction with one hostile change, replayed by eth_call before the seed landed, between the key rotation and the rebind, or at the latest block. An oracle predicts the exact custom error.',
  gate: GATE, rpc: RPC, rngSeed: RNG_SEED, latestBlock: latest, ranAt: new Date().toISOString(), calls: N, hostile, controls,
  hostileAccepted, controlsAccepted: rows.filter((r) => isControl({ id: r.seed }, r.change, r.at) && r.got === 'success').length, violations,
  byCase: tally, rows,
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify({ calls: N, hostile, hostileAccepted, controls, controlsAccepted: out.controlsAccepted, violations, out: OUT }));
process.exit(violations ? 1 : 0);
