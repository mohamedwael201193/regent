// pr6.mjs — PR6 ML-DSA format agreement: Node vs chain precompile.
// Browser leg is deferred to the Phase 4 Playwright suite (heavy, sequenced).
// No chain writes; signing is local. Uses the PROBE account's ML-DSA-87 key.
import { recordProbe, ethCall, loadTeamAccount } from '../lib.mjs';
import { createHash } from 'node:crypto';

const PRECOMPILE = '0x0000000000000000000000000000000000000a01';
const SELECTOR = 'f52bde0a'; // keccak256("pqcVerify(bytes,bytes,bytes)")[0:4], authoring check

function abiEncodeBytes3(a, b, c) {
  // pqcVerify(bytes pk, bytes sig, bytes msg): 3 offsets + 3 (len + data padded to 32).
  const args = [a, b, c];
  const head = Buffer.alloc(96);
  const tails = [];
  let off = 96;
  args.forEach((x, i) => {
    head.writeUInt32BE(off, i * 32 + 28);
    const len = Buffer.alloc(32);
    len.writeUInt32BE(x.length, 28);
    const pad = Buffer.alloc(Math.ceil(x.length / 32) * 32);
    x.copy(pad);
    tails.push(len, pad);
    off += 32 + pad.length;
  });
  return Buffer.concat([Buffer.from(SELECTOR, 'hex'), head, ...tails]);
}

async function main() {
  const { acc, address } = await loadTeamAccount('probe');
  const pqc = await import('@qorechain/pqc');
  const msg = `regent-log-v1|qorechain-diana|${createHash('sha256').update('pr6-probe').digest('hex')}`;
  const msgBytes = Buffer.from(msg, 'utf8');
  const sig = pqc.mldsa.sign(acc.pqc.secretKey, msgBytes);
  const nodeOk = pqc.mldsa.verify(acc.pqc.publicKey, msgBytes, sig);
  const flipped = Buffer.from(msgBytes);
  flipped[0] ^= 1;
  const nodeFlip = pqc.mldsa.verify(acc.pqc.publicKey, flipped, sig);
  const chainData = '0x' + abiEncodeBytes3(Buffer.from(acc.pqc.publicKey), Buffer.from(sig), msgBytes).toString('hex');
  const chainGood = await ethCall(PRECOMPILE, chainData);
  const chainFlipData = '0x' + abiEncodeBytes3(Buffer.from(acc.pqc.publicKey), Buffer.from(sig), flipped).toString('hex');
  const chainFlip = await ethCall(PRECOMPILE, chainFlipData);
  const chainOk = chainGood.endsWith('01');
  const chainFlipOk = chainFlip.endsWith('00');
  console.log(JSON.stringify({
    sigBytes: sig.length, pkBytes: acc.pqc.publicKey.length,
    nodeOk, nodeFlip, chainGood: chainGood.slice(-66), chainFlip: chainFlip.slice(-66),
  }, null, 2));
  const pass = nodeOk && !nodeFlip && chainOk && chainFlipOk;
  recordProbe({
    id: 'PR6',
    question: 'ML-DSA format agreement: Node @qorechain/pqc vs chain pqcVerify precompile vs browser',
    procedure: 'sign regent-log-v1|qorechain-diana|<sha256 hex> with probe ML-DSA-87 key; verify in Node (mldsa.verify), via eth_call pqcVerify(0x...0a01, selector 0xf52bde0a), and one-bit flip must fail both',
    result: pass ? 'PARTIAL' : 'FAIL',
    txHashes: [],
    errorText: pass ? '' : JSON.stringify({ nodeOk, nodeFlip, chainGood, chainFlip }),
    decision: pass
      ? 'Node and chain agree (good -> 1, one-bit flip -> 0). PARTIAL, not PASS: the browser leg (Vite build + headless Chromium) is still unrun — it runs in the Phase 4 Playwright suite; until then no browser-verification claim is made.'
      : 'Node/chain disagreement — do not claim format agreement; see errorText.',
    extra: { address, sigBytes: sig.length, pkBytes: acc.pqc.publicKey.length, nodeOk, nodeFlip, chainOk, chainFlipOk, browserLeg: 'PENDING (Playwright, Phase 4)' },
  });
}
main().catch((e) => {
  recordProbe({ id: 'PR6', question: 'ML-DSA format agreement', procedure: 'sign + verify Node + eth_call precompile', result: 'FAIL', txHashes: [], errorText: String(e?.message ?? e), decision: 'Probe crashed; fix and re-run before any verification claim.' });
  process.exit(1);
});
