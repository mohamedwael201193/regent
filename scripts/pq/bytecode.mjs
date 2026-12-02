// bytecode.mjs: does the code deployed at MandateGate (and at DecisionLog) equal what the sources in contracts/ compile to?
// Compile first with `forge build` (foundry.toml pins solc 0.8.24, optimizer 200 runs). The only bytes
// that differ legitimately are the immutable pqcVerify address (a constructor argument), so they are
// filled with the deployed value before comparing. Without a fresh build, the keccak of the on-chain
// code is compared with the hash recorded in contracts/MandateGate.deployed.json.
//
// Usage: forge build && node scripts/pq/bytecode.mjs          (compare)
//        forge build && node scripts/pq/bytecode.mjs --write  (record the expected hash)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname;
const ART = `${ROOT}contracts/out/MandateGate.sol/MandateGate.json`;
const RECORD = `${ROOT}contracts/MandateGate.deployed.json`;
export const GATE = '0xdca4dc458f27cc4ca332ff7bdc5e6f80089a6a4f';
export const PQC_VERIFY = '0x0000000000000000000000000000000000000a01';

async function getCode(evm, address) {
  const r = await fetch(evm, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getCode', params: [address, 'latest'] }), signal: AbortSignal.timeout(15_000) });
  return String((await r.json()).result ?? '0x').toLowerCase();
}

/** Pure: put the immutable's value into the compiled runtime code at every reference. */
export function fillImmutables(runtimeHex, refs, value32Hex) {
  let code = runtimeHex.replace(/^0x/, '').toLowerCase();
  for (const list of Object.values(refs ?? {})) for (const { start, length } of list) code = code.slice(0, start * 2) + value32Hex.slice(0, length * 2) + code.slice((start + length) * 2);
  return '0x' + code;
}

/** keccak: (Buffer) => hex string with or without 0x. Injected so reverify stays on Node built-ins. */
export async function compareGate({ evm = 'https://evm-testnet.qore.host', address = GATE, keccak } = {}) {
  const hash = (hex) => '0x' + String(keccak(Buffer.from(hex.replace(/^0x/, ''), 'hex'))).replace(/^0x/, '');
  const onchain = await getCode(evm, address);
  if (existsSync(ART)) {
    const a = JSON.parse(readFileSync(ART, 'utf8'));
    const filled = fillImmutables(a.deployedBytecode.object, a.deployedBytecode.immutableReferences, PQC_VERIFY.slice(2).padStart(64, '0'));
    return { mode: 'compiled', solc: a.metadata?.compiler?.version ?? null, match: filled === onchain, onchainKeccak: hash(onchain), compiledKeccak: hash(filled), bytes: (onchain.length - 2) / 2 };
  }
  if (existsSync(RECORD)) {
    const rec = JSON.parse(readFileSync(RECORD, 'utf8'));
    return { mode: 'recorded', solc: rec.solc, match: rec.runtimeKeccak === hash(onchain), onchainKeccak: hash(onchain), compiledKeccak: rec.runtimeKeccak, bytes: (onchain.length - 2) / 2 };
  }
  return { mode: 'none', match: false, onchainKeccak: hash(onchain) };
}

export const DECISION_LOG = '0x05b978b827050c1127ecb04e49f95b7bd364aa40';
const LOG_ART = `${ROOT}contracts/out/DecisionLog.sol/DecisionLog.json`;
const LOG_RECORD = `${ROOT}contracts/DecisionLog.deployed.json`;

/** DecisionLog has no constructor arguments and no immutables: the deployed code must equal the compiled code byte for byte. */
export async function compareLog({ evm = 'https://evm-testnet.qore.host', address = DECISION_LOG, keccak } = {}) {
  const hash = (hex) => '0x' + String(keccak(Buffer.from(hex.replace(/^0x/, ''), 'hex'))).replace(/^0x/, '');
  const onchain = await getCode(evm, address);
  if (existsSync(LOG_ART)) {
    const a = JSON.parse(readFileSync(LOG_ART, 'utf8'));
    const compiled = String(a.deployedBytecode.object).toLowerCase();
    return { mode: 'compiled', solc: a.metadata?.compiler?.version ?? null, match: compiled === onchain, onchainKeccak: hash(onchain), compiledKeccak: hash(compiled), bytes: (onchain.length - 2) / 2 };
  }
  if (existsSync(LOG_RECORD)) {
    const rec = JSON.parse(readFileSync(LOG_RECORD, 'utf8'));
    return { mode: 'recorded', solc: rec.solc, match: rec.runtimeKeccak === hash(onchain), onchainKeccak: hash(onchain), compiledKeccak: rec.runtimeKeccak, bytes: (onchain.length - 2) / 2 };
  }
  return { mode: 'none', match: false, onchainKeccak: hash(onchain) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { keccak_256 } = await import('@noble/hashes/sha3.js');
  const r = await compareGate({ keccak: (b) => Buffer.from(keccak_256(b)).toString('hex') });
  console.log(JSON.stringify(r));
  if (process.argv.includes('--write')) {
    if (r.mode !== 'compiled' || !r.match) throw new Error('Refusing to record: build with forge first and make sure it matches.');
    writeFileSync(RECORD, JSON.stringify({ address: GATE, chainId: 9800, solc: r.solc, optimizerRuns: 200, constructor: { pqcVerify: PQC_VERIFY }, runtimeKeccak: r.compiledKeccak, bytes: r.bytes, how: 'forge build && node scripts/pq/bytecode.mjs' }, null, 1) + '\n');
    console.log('recorded', RECORD);
  }
  const l = await compareLog({ keccak: (b) => Buffer.from(keccak_256(b)).toString('hex') });
  console.log(JSON.stringify(l));
  if (process.argv.includes('--write')) {
    if (l.mode !== 'compiled' || !l.match) throw new Error('Refusing to record DecisionLog: build with forge first and make sure it matches.');
    writeFileSync(LOG_RECORD, JSON.stringify({ address: DECISION_LOG, chainId: 9800, solc: l.solc, optimizerRuns: 200, constructor: {}, runtimeKeccak: l.compiledKeccak, bytes: l.bytes, how: 'forge build && node scripts/pq/bytecode.mjs' }, null, 1) + '\n');
    console.log('recorded', LOG_RECORD);
  }
  process.exitCode = r.match && l.match ? 0 : 1;
}
