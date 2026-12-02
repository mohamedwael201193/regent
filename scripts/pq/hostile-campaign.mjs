// Hostile-call campaign against the live MandateGate (read-only, keyless, free).
//
// Seeds are the gate's own accepted transactions (binds and policy changes signed with
// owners' ML-DSA-87 keys). For each attempt the script takes a seed, applies one hostile
// change, and replays it as an eth_call at the block just before the seed landed, so the
// only difference from an accepted call is the hostile change. An independent oracle in
// this file predicts the exact outcome (which custom error, or success) from the change
// and from the gate's state at that block. Any mismatch is a violation and exits 1.
//
//   node scripts/pq/hostile-campaign.mjs [--n 800] [--seed 42] [--out evidence/campaign/latest.json]
//
// Nothing is signed or sent. Diana testnet only.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ethers } from 'ethers';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const N = Number(arg('--n', 800));
let rngState = Number(arg('--seed', Date.now() % 2 ** 31)) >>> 0;
const RNG_SEED = rngState;
const OUT = arg('--out', join(root, 'evidence', 'campaign', 'latest.json'));
const RPC = process.env.REGENT_EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
const GATE = JSON.parse(readFileSync(join(root, 'contracts', 'MandateGate.deployed.json'), 'utf8')).address.toLowerCase();

const rand = () => { rngState = (rngState * 1664525 + 1013904223) >>> 0; return rngState / 2 ** 32; };
const pick = (a) => a[Math.floor(rand() * a.length)];
const provider = new ethers.JsonRpcProvider(RPC, 9800, { staticNetwork: true });
const iface = new ethers.Interface([
  'function bind(address owner, bytes pk, bytes sig)',
  'function setPolicy(address owner, uint64 nonce, address[] payees, uint128 perTxUqor, uint128 dailyUqor, bytes pk, bytes sig)',
  'function mandateOf(address owner) view returns (bytes32 pkHash, uint64 nonce, uint128 perTxUqor, uint128 dailyUqor, uint64 updatedAt, bytes32 policyHash, address[] payees)',
  'error AlreadyBound()', 'error NotBound()', 'error WrongKey()', 'error BadPqcSignature()',
  'error BadNonce(uint64 expected, uint64 got)', 'error TooManyPayees()', 'error PrecompileCallFailed()',
]);

// ---- seeds: every accepted gate transaction recorded in evidence/ and docs/ ----------
function recordedHashes() {
  const hs = new Set();
  const walk = (d) => {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      const q = join(d, f.name);
      if (f.isDirectory()) { if (f.name !== 'campaign') walk(q); }
      else if (/\.(json|jsonl|txt|md)$/.test(f.name)) for (const m of readFileSync(q, 'utf8').matchAll(/0x[0-9a-fA-F]{64}/g)) hs.add(m[0].toLowerCase());
    }
  };
  walk(join(root, 'evidence')); walk(join(root, 'docs'));
  return [...hs];
}

async function loadSeeds() {
  const seeds = [];
  for (const h of recordedHashes()) {
    let tx; try { tx = await provider.getTransaction(h); } catch { continue; }
    if (!tx || tx.to?.toLowerCase() !== GATE) continue;
    const r = await provider.getTransactionReceipt(h);
    if (r.status !== 1) continue;
    const parsed = iface.parseTransaction({ data: tx.data });
    seeds.push({ hash: h, from: tx.from, block: tx.blockNumber, fn: parsed.name, a: parsed.args.toArray().map((x) => (Array.isArray(x) ? [...x] : x)) });
  }
  return seeds;
}

// ---- helpers ---------------------------------------------------------------------------
const flipBit = (hex) => { const b = ethers.getBytes(hex); const i = Math.floor(rand() * b.length); b[i] ^= 1 << Math.floor(rand() * 8); return ethers.hexlify(b); };
const randBytes = (n) => ethers.hexlify(Uint8Array.from({ length: n }, () => Math.floor(rand() * 256)));
const randAddr = () => ethers.getAddress(randBytes(20));
const mandateCache = new Map();
async function mandateAt(owner, block) {
  const k = `${owner.toLowerCase()}@${block}`;
  if (!mandateCache.has(k)) {
    const ret = await provider.call({ to: GATE, data: iface.encodeFunctionData('mandateOf', [owner]), blockTag: block });
    mandateCache.set(k, iface.decodeFunctionResult('mandateOf', ret));
  }
  return mandateCache.get(k);
}
async function outcome(from, data, blockTag) {
  try { await provider.call({ from, to: GATE, data, blockTag }); return 'success'; }
  catch (e) {
    const raw = e?.data ?? e?.info?.error?.data ?? e?.error?.data;
    if (typeof raw === 'string' && raw.length >= 10) { try { return iface.parseError(raw).name; } catch { return `unknown:${raw.slice(0, 10)}`; } }
    return `revert:${e.shortMessage ?? e.message}`.slice(0, 80);
  }
}

// ---- the oracle: each hostile change and the outcome it must have --------------------------
// Order of checks follows the contract source: bind: AlreadyBound, then signature.
// setPolicy: NotBound, WrongKey, TooManyPayees, signature, then nonce.
const otherSeedSig = (s, seeds) => {
  const o = seeds.filter((x) => x.a[0].toLowerCase() !== s.a[0].toLowerCase());
  if (!o.length) return randBytes(4627);
  const x = pick(o);
  return x.a[x.fn === 'bind' ? 2 : 6];
};
const BIND = {
  'control: the recorded call, unchanged': async (s) => [s.a, 'success'],
  'control: same call relayed by a stranger': async (s) => [s.a, 'success', randAddr()],
  'one bit flipped in the ML-DSA-87 signature': async (s) => [[s.a[0], s.a[1], flipBit(s.a[2])], 'BadPqcSignature'],
  'one bit flipped in the public key': async (s) => [[s.a[0], flipBit(s.a[1]), s.a[2]], 'BadPqcSignature'],
  'a 65-byte classical signature instead': async (s) => [[s.a[0], s.a[1], randBytes(65)], 'BadPqcSignature'],
  'the signature cut short by one byte': async (s) => [[s.a[0], s.a[1], ethers.dataSlice(s.a[2], 0, 4626)], 'BadPqcSignature'],
  'the same key and signature bound to another owner': async (s) => { const o = randAddr(); const m = await mandateAt(o, s.block - 1); return [[o, s.a[1], s.a[2]], m.pkHash !== ethers.ZeroHash ? 'AlreadyBound' : 'BadPqcSignature']; },
  'the recorded bind replayed today': async (s) => [s.a, 'AlreadyBound', undefined, 'latest'],
};
const POLICY = {
  'control: the recorded call, unchanged': async (s) => [s.a, 'success'],
  'control: same call relayed by a stranger': async (s) => [s.a, 'success', randAddr()],
  'one bit flipped in the ML-DSA-87 signature': async (s) => [[...s.a.slice(0, 6), flipBit(s.a[6])], 'BadPqcSignature'],
  'one bit flipped in the public key': async (s) => [[...s.a.slice(0, 5), flipBit(s.a[5]), s.a[6]], 'WrongKey'],
  'a 65-byte classical signature instead': async (s) => [[...s.a.slice(0, 6), randBytes(65)], 'BadPqcSignature'],
  'the signature cut short by one byte': async (s) => [[...s.a.slice(0, 6), ethers.dataSlice(s.a[6], 0, 4626)], 'BadPqcSignature'],
  "another owner's valid signature": async (s, seeds) => [[...s.a.slice(0, 6), otherSeedSig(s, seeds)], 'BadPqcSignature'],
  'a stranger added to the payee list': async (s) => { const p = [...s.a[2], randAddr()]; return [[s.a[0], s.a[1], p, ...s.a.slice(3)], p.length > 16 ? 'TooManyPayees' : 'BadPqcSignature']; },
  'a payee swapped for a stranger': async (s) => { if (!s.a[2].length) return null; const p = [...s.a[2]]; p[Math.floor(rand() * p.length)] = randAddr(); return [[s.a[0], s.a[1], p, ...s.a.slice(3)], 'BadPqcSignature']; },
  'per-payment cap raised': async (s) => [[s.a[0], s.a[1], s.a[2], BigInt(s.a[3]) + 1n + BigInt(Math.floor(rand() * 1e9)), s.a[4], s.a[5], s.a[6]], 'BadPqcSignature'],
  'daily cap raised': async (s) => [[s.a[0], s.a[1], s.a[2], s.a[3], BigInt(s.a[4]) + 1n + BigInt(Math.floor(rand() * 1e9)), s.a[5], s.a[6]], 'BadPqcSignature'],
  'nonce moved, signature kept': async (s) => [[s.a[0], BigInt(s.a[1]) + 1n + BigInt(Math.floor(rand() * 5)), ...s.a.slice(2)], 'BadPqcSignature'],
  'the change aimed at an unbound owner': async (s) => [[randAddr(), ...s.a.slice(1)], 'NotBound'],
  'the recorded change replayed today': async (s) => { const m = await mandateAt(s.a[0], 'latest'); return [s.a, BigInt(m.nonce) >= BigInt(s.a[1]) ? 'BadNonce' : 'success', undefined, 'latest']; },
};

// ---- run ---------------------------------------------------------------------------------
const seeds = await loadSeeds();
if (!seeds.length) { console.error('no accepted gate transactions found in evidence/'); process.exit(2); }
const head = await provider.getBlockNumber();
const byKind = {};
const violations = [];
let done = 0;
async function attempt() {
  const s = pick(seeds);
  const table = s.fn === 'bind' ? BIND : POLICY;
  const name = pick(Object.keys(table));
  const plan = await table[name](s, seeds);
  if (!plan) return;
  const [a, expect, from = s.from, blockTag = s.block - 1] = plan;
  const data = iface.encodeFunctionData(s.fn, a);
  const got = await outcome(from, data, blockTag);
  const key = `${s.fn}: ${name}`;
  byKind[key] ??= { expect, runs: 0, asPredicted: 0 };
  byKind[key].runs++;
  if (got === expect) byKind[key].asPredicted++;
  else violations.push({ kind: key, seed: s.hash, expect, got, blockTag });
  done++;
}
const POOL = 4;
for (let i = 0; i < N; i += POOL) await Promise.all(Array.from({ length: Math.min(POOL, N - i) }, attempt));

const hostile = Object.entries(byKind).filter(([k]) => !k.includes('control')).reduce((n, [, v]) => n + v.runs, 0);
const hostileAccepted = Object.entries(byKind).filter(([k]) => !k.includes('control')).reduce((n, [k, v]) => n + violations.filter((x) => x.kind === k && x.got === 'success').length, 0);
const report = {
  what: 'Hostile-call campaign against the live MandateGate: accepted owner calls replayed with one hostile change each, as free eth_calls at the block before the original landed; an independent oracle predicts each exact outcome.',
  gate: GATE, chainId: 9800, rpc: RPC, headAtStart: head, ranAt: new Date().toISOString(), rngSeed: RNG_SEED,
  seeds: seeds.map((s) => ({ hash: s.hash, fn: s.fn, block: s.block })),
  attempts: done, hostile, hostileAccepted, controls: done - hostile,
  asPredicted: done - violations.length, violations,
  byKind,
  reproduce: `node scripts/pq/hostile-campaign.mjs --n ${N} --seed ${RNG_SEED}`,
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(report, null, 1) + '\n');
console.log(`${done} calls (${hostile} hostile, ${done - hostile} controls) on ${seeds.length} seeds; as predicted: ${done - violations.length}; hostile accepted: ${hostileAccepted}`);
for (const [k, v] of Object.entries(byKind).sort()) console.log(`  ${v.asPredicted}/${v.runs}  ${k}  -> ${v.expect}`);
if (violations.length) { console.log('VIOLATIONS', JSON.stringify(violations.slice(0, 5), null, 1)); process.exit(1); }
