// gate-v2-rotation.mjs: MandateGateV2 on Diana (TESTNET, EVM 9800) against a real x/pqc key rotation.
//
// v2 asks the chain's own key registry (pqcKeyStatus precompile 0x0A02) before it accepts a key:
//   - bind only accepts the owner's registered, possession-proven ML-DSA-87 key, so nobody can squat an owner;
//   - after the owner rotates its key (MsgRotatePQCKey), the retired key can no longer change the policy and
//     allows() fails closed until the owner rebinds with the new key, which clears the old policy.
//
// Usage (from the repo root, Node 22):
//   QORE_ENV_FILE=<file with the funding seed> QORE_SECRET_FILE=<new json for this run's test keys> \
//     node scripts/pq/gate-v2-rotation.mjs
// Resumable: finished steps are skipped. Test keys go only to QORE_SECRET_FILE (mode 600); nothing secret is printed.
// Needs the compiled artifact: forge build. Public result: evidence/runs/2026-12-02-gate-v2.json.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { mldsa } from '@qorechain/pqc';
import {
  EthNativeSigner, getNetwork, deriveUnifiedAccount, unifiedAccountFromSeed, bank, buildRegisterPqcKeyMsg,
  signProofOfPossession, openEvmWindowMsg, rotatePqcKeyMsg, rotationSignBytes,
} from '@qorechain/sdk';
import { evmWindowCost } from '@qorechain/evm';
import { StargateClient } from '@cosmjs/stargate';
import { createPublicClient, createWalletClient, http, defineChain, encodeFunctionData, decodeErrorResult, keccak256, toHex, getAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const net = getNetwork('testnet');
if (net.chainId !== 'qorechain-diana') throw new Error('testnet only');
const REST = net.endpoints.rest;
const EXPL = 'https://explore.qore.network/tx/';
const PQC_VERIFY = '0x0000000000000000000000000000000000000a01';
const PQC_KEY_STATUS = '0x0000000000000000000000000000000000000a02';
const V1 = '0xdca4dc458f27cc4ca332ff7bdc5e6f80089a6a4f';
const SECRET = process.env.QORE_SECRET_FILE, ENV_FILE = process.env.QORE_ENV_FILE;
if (!SECRET || !ENV_FILE) throw new Error('set QORE_SECRET_FILE and QORE_ENV_FILE');
const root = new URL('../../', import.meta.url).pathname;
const OUT = root + 'evidence/runs/2026-12-02-gate-v2.json';
const art = JSON.parse(fs.readFileSync(root + 'contracts/out/MandateGateV2.sol/MandateGateV2.json', 'utf8'));
const abi = art.abi;
const v1abi = JSON.parse(fs.readFileSync(root + 'contracts/out/MandateGate.sol/MandateGate.json', 'utf8')).abi;
const chain = defineChain({ id: 9800, name: 'diana', nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 }, rpcUrls: { default: { http: ['https://evm-testnet.qore.host'] } } });
const pub = createPublicClient({ chain, transport: http() });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const u8 = (h) => Uint8Array.from(Buffer.from(String(h).replace(/^0x/, ''), 'hex'));
const hx = (u) => toHex(u);

// ---- keys (resumable) ----
const sec = fs.existsSync(SECRET) ? JSON.parse(fs.readFileSync(SECRET, 'utf8')) : {};
const r32 = () => crypto.randomBytes(32).toString('hex');
sec.owner ??= { secp: r32(), pqA: r32(), pqB: r32() };
sec.other ??= { pq: r32() }; // an ML-DSA-87 key that is valid but not the owner's
fs.writeFileSync(SECRET, JSON.stringify(sec, null, 1), { mode: 0o600 }); fs.chmodSync(SECRET, 0o600);
const OA = await unifiedAccountFromSeed(u8(sec.owner.secp), { pqcSecret: u8(sec.owner.pqA) });
const OB = await unifiedAccountFromSeed(u8(sec.owner.secp), { pqcSecret: u8(sec.owner.pqB) });
const X = (await unifiedAccountFromSeed(u8(r32()), { pqcSecret: u8(sec.other.pq) })).pqc;
const seed = fs.readFileSync(ENV_FILE, 'utf8').match(/^\s*seed\s*=\s*["']?([^"'\r\n]+?)["']?\s*$/mi)[1].trim().split(/\s+/).join(' ');
const main = await deriveUnifiedAccount(seed, 0);
const pkA = hx(OA.pqc.publicKey), pkB = hx(OB.pqc.publicKey), pkX = hx(X.publicKey);
const PAYEES = [getAddress(main.evm), getAddress('0x' + keccak256(toHex('regent/gate-v2/payee-2')).slice(26))];

// ---- evidence ----
const ev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {
  what: 'MandateGateV2 follows the x/pqc key registry through the pqcKeyStatus precompile (0x0A02): a bind with any key other than the owner\'s registered ML-DSA-87 key is refused, and after a real MsgRotatePQCKey the retired key cannot change the policy and allows() fails closed until the owner rebinds with the new key.',
  builderRun: 'Fresh test account created and funded for this run by the builder (main test wallet qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus). Diana testnet; QOR has no value. The live agent still reads MandateGate v1; v2 is additive.',
  script: 'scripts/pq/gate-v2-rotation.mjs', network: 'Diana testnet (qorechain-diana, EVM 9800)', precompiles: { pqcVerify: PQC_VERIFY, pqcKeyStatus: PQC_KEY_STATUS },
  owner: { evm: OA.evm, cosmos: OA.cosmos }, keyHashA: keccak256(pkA), keyHashB: keccak256(pkB), otherKeyHash: keccak256(pkX), payees: PAYEES,
  startedAt: new Date().toISOString(), steps: [], reads: [],
};
const save = () => fs.writeFileSync(OUT, JSON.stringify(ev, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n');
save();
const done = (id) => ev.steps.some((s) => s.id === id);
const signedBytes = (action, digest) => new TextEncoder().encode(`qorechain-msg-v1|qorechain-diana|regent-mandate-v1:${action}:${digest}`);

async function cosmosTx(acc, mode, messages, gas = '800000', fee = '100000') {
  const j = await (await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${acc.cosmos}`)).json().catch(() => ({}));
  const a = j.account?.base_account ?? j.account ?? {};
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: REST });
  const c = await StargateClient.connect(net.endpoints.rpc);
  try {
    return await signer.signAndBroadcast(c, { chainId: net.chainId, accountNumber: BigInt(a.account_number ?? 0), sequence: BigInt(a.sequence ?? 0), fee: { amount: [{ denom: 'uqor', amount: fee }], gas }, messages });
  } finally { c.disconnect(); }
}
async function nativeRow(id, step, hash, extra = {}) {
  await sleep(2500);
  const j = await (await fetch(`${REST}/cosmos/tx/v1beta1/txs/${hash}`)).json().catch(() => ({}));
  const tr = j.tx_response ?? {};
  const hy = (tr.events ?? []).find((e) => e.type === 'pqc_hybrid_verify');
  ev.steps.push({ id, step, lane: 'native', hash, url: EXPL + hash, rest: `${REST}/cosmos/tx/v1beta1/txs/${hash}`, height: tr.height, code: tr.code, pqcHybridVerify: hy ? (hy.attributes ?? []).map((x) => `${x.key}=${x.value}`).join(' ') : null, ...extra });
  save(); console.log('NATIVE', id, hash, 'code', tr.code);
  if (tr.code !== 0) throw new Error(`${id} failed with code ${tr.code}: ${tr.raw_log}`);
}
const decode = (e, a = abi) => {
  const d = e?.walk?.((q) => typeof q?.data === 'string')?.data ?? e?.data;
  try { return decodeErrorResult({ abi: a, data: d }).errorName; } catch { return `undecoded ${String(e?.shortMessage ?? d).slice(0, 80)}`; }
};
const wallet = createWalletClient({ account: privateKeyToAccount(OA.privateKey), chain, transport: http() });
const gate = () => ev.gate;
const read = (fn, args) => pub.readContract({ address: gate(), abi, functionName: fn, args });
async function evmStep(id, step, data, expect) {
  let predicted = 'success';
  try { await pub.call({ account: OA.evm, to: gate(), data }); } catch (e) { predicted = decode(e); }
  if (predicted !== expect) throw new Error(`${id}: eth_call says ${predicted}, expected ${expect}; nothing sent`);
  const gas = expect === 'success' ? ((await pub.estimateGas({ account: OA.evm, to: gate(), data })) * 13n) / 10n : 600_000n; // Diana bills >=50% of the limit on a revert
  const gasPrice = ((await pub.getGasPrice()) * 13n) / 10n;
  const hash = await wallet.sendTransaction({ to: gate(), data, gas, type: 'legacy', gasPrice });
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 90_000 });
  let onChain = rc.status === 'success' ? 'success' : 'reverted';
  if (onChain === 'reverted') { try { await pub.call({ account: OA.evm, to: gate(), data, blockNumber: rc.blockNumber - 1n }); } catch (e) { onChain = decode(e); } }
  ev.steps.push({ id, step, lane: 'evm', hash, url: EXPL + hash, block: String(rc.blockNumber), status: rc.status, predicted, onChain, gasUsed: String(rc.gasUsed) });
  save(); console.log('EVM', id, hash, rc.status, onChain);
  if (onChain !== expect) throw new Error(`${id}: chain answered ${onChain}, expected ${expect}`);
}
async function snapshot(label) {
  const m = await read('mandateOf', [OA.evm]);
  const reg = await read('registryKeyHash', [OA.evm]);
  const r = { label, block: String(await pub.getBlockNumber()), registryKeyHash: reg, registryIs: reg === ev.keyHashA ? 'A' : reg === ev.keyHashB ? 'B' : 'none',
    boundKeyHash: m[0], boundIs: m[0] === ev.keyHashA ? 'A' : m[0] === ev.keyHashB ? 'B' : 'none', nonce: String(m[1]), perTxUqor: String(m[2]), payees: m[6],
    allowsPayee1_10000uqor: await read('allows', [OA.evm, PAYEES[0], 10_000n]) };
  ev.reads.push(r); save(); console.log('READ', JSON.stringify(r));
  return r;
}
const policyCall = async (pkHex, secret, nonce) => {
  const d = await read('policyDigest', [OA.evm, nonce, PAYEES, 50_000n, 200_000n]);
  return encodeFunctionData({ abi, functionName: 'setPolicy', args: [OA.evm, nonce, PAYEES, 50_000n, 200_000n, pkHex, hx(mldsa.sign(secret, signedBytes('policy', d)))] });
};
const bindCall = async (fn, pkHex, secret) => {
  const d = await read('bindDigest', [OA.evm, keccak256(pkHex)]);
  return encodeFunctionData({ abi, functionName: fn, args: [OA.evm, pkHex, hx(mldsa.sign(secret, signedBytes('bind', d)))] });
};
const send = (to, u) => bank.send({ fromAddress: main.cosmos, toAddress: to, amount: [{ denom: 'uqor', amount: String(u) }] });
async function openWindow(id, acc, label, maxTxs, targets) {
  const gp = ((await pub.getGasPrice()) * 13n) / 10n;
  const maxValue = evmWindowCost({ gas: 2_500_000n, maxFeePerGas: gp }) * BigInt(maxTxs) + 100_000n;
  const r = await cosmosTx(acc, 'hybrid', [openEvmWindowMsg({ sender: acc.cosmos, blocks: 2500, maxTxs, maxValue, ...(targets ? { allowedTargets: targets } : {}) })]);
  await nativeRow(id, label, r.transactionHash, { maxValueUqor: String(maxValue) });
}

// ---- run ----
if (!done('N1')) {
  const r = await cosmosTx(main, 'hybrid', [send(OA.cosmos, 3_000_000)], '300000', '60000');
  await nativeRow('N1', 'main test wallet funds the owner (3 QOR); hybrid-signed', r.transactionHash);
}
if (!done('N2')) {
  const pop = signProofOfPossession({ chainId: net.chainId, account: OA.cosmos, keypair: OA.pqc });
  const r = await cosmosTx(OA, 'classical', [buildRegisterPqcKeyMsg(OA.cosmos, { pqcKeypair: OA.pqc, ecdsaPubkey: u8(OA.publicKey), proofOfPossession: pop })], '400000', '60000');
  await nativeRow('N2', 'owner registers ML-DSA-87 key A with proof of possession (classical-signed, as the chain requires for the first key)', r.transactionHash);
}
if (!done('N3')) await openWindow('N3', OA, 'owner opens a 5-tx EVM window, hybrid-signed with key A (unscoped, because the first tx deploys the gate)', 5);
if (!done('E1')) {
  const gasPrice = ((await pub.getGasPrice()) * 13n) / 10n;
  const hash = await wallet.deployContract({ abi, bytecode: art.bytecode.object, args: [PQC_VERIFY, PQC_KEY_STATUS], gas: 2_000_000n, type: 'legacy', gasPrice });
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (rc.status !== 'success') throw new Error('deploy failed');
  ev.gate = getAddress(rc.contractAddress);
  ev.steps.push({ id: 'E1', step: 'deploy MandateGateV2(pqcVerify 0x0A01, pqcKeyStatus 0x0A02)', lane: 'evm', hash, url: EXPL + hash, block: String(rc.blockNumber), status: rc.status, address: ev.gate, gasUsed: String(rc.gasUsed) });
  save(); console.log('EVM E1 deploy', ev.gate);
  await sleep(3000);
}
if (!done('C1')) {
  // Contrast, read only: v1 accepts a bind for this owner with a key that is not the owner's.
  const d1 = await pub.readContract({ address: V1, abi: v1abi, functionName: 'bindDigest', args: [OA.evm, keccak256(pkX)] });
  const data = encodeFunctionData({ abi: v1abi, functionName: 'bind', args: [OA.evm, pkX, hx(mldsa.sign(X.secretKey, signedBytes('bind', d1)))] });
  let v1 = 'success'; try { await pub.call({ account: OA.evm, to: V1, data }); } catch (e) { v1 = decode(e, v1abi); }
  ev.steps.push({ id: 'C1', step: 'eth_call only (nothing sent): MandateGate v1 would accept a bind for this owner with a valid ML-DSA-87 key that is not the owner\'s', lane: 'eth_call', contract: V1, block: String(await pub.getBlockNumber()), answer: v1 });
  save(); console.log('C1 v1 answer', v1);
}
if (!done('E2')) await evmStep('E2', 'bind for the owner with a different, validly signed ML-DSA-87 key (a squatter): refused because pqcKeyStatus says the owner\'s key is A', await bindCall('bind', pkX, X.secretKey), 'NotRegisteredKey');
if (!done('E3')) await evmStep('E3', 'owner binds its registered key A (pqcVerify checks the signature, pqcKeyStatus confirms A is the registered key)', await bindCall('bind', pkA, OA.pqc.secretKey), 'success');
if (!done('E4')) await evmStep('E4', 'owner sets a policy signed with key A (nonce 1, 2 payees, 50,000 uqor per payment)', await policyCall(pkA, OA.pqc.secretKey, 1n), 'success');
if (!ev.reads.some((r) => r.label === 'before rotation')) await snapshot('before rotation');
if (!done('N4')) {
  const txt = new TextEncoder().encode(rotationSignBytes(net.chainId, 1, OA.cosmos, OA.pqc.publicKey, OB.pqc.publicKey));
  const msg = rotatePqcKeyMsg({ sender: OA.cosmos, oldPublicKey: OA.pqc.publicKey, newPublicKey: OB.pqc.publicKey, oldSignature: mldsa.sign(OA.pqc.secretKey, txt), newSignature: mldsa.sign(OB.pqc.secretKey, txt) });
  const r = await cosmosTx(OA, 'hybrid', [msg], '900000', '120000');
  await nativeRow('N4', 'owner rotates its x/pqc key A -> B (MsgRotatePQCKey: both keys sign; the tx is hybrid-signed with A)', r.transactionHash);
}
if (!ev.reads.some((r) => r.label === 'after rotation, before rebind')) {
  const s = await snapshot('after rotation, before rebind');
  if (s.registryIs !== 'B' || s.boundIs !== 'A' || s.allowsPayee1_10000uqor !== false) throw new Error('unexpected state after rotation');
}
if (!done('N5')) await openWindow('N5', OB, 'owner reopens an EVM window, now hybrid-signed with key B, scoped to the gate only (the rotation closed the earlier window)', 4, [gate()]);
if (!done('E5')) await evmStep('E5', 'the retired key A signs a policy change (valid ML-DSA-87 signature, right nonce): refused because x/pqc now holds B', await policyCall(pkA, OA.pqc.secretKey, 2n), 'KeyNotCurrent');
if (!done('E6')) await evmStep('E6', 'the new key B tries to change the policy before rebinding: refused (the gate is still bound to A)', await policyCall(pkB, OB.pqc.secretKey, 2n), 'WrongKey');
if (!done('E7')) await evmStep('E7', 'owner rebinds key B (signed by B; pqcKeyStatus confirms B); the old policy is cleared, the nonce is kept', await bindCall('rebind', pkB, OB.pqc.secretKey), 'success');
if (!ev.reads.some((r) => r.label === 'after rebind')) await snapshot('after rebind');
if (!done('E8')) await evmStep('E8', 'owner sets a new policy signed with key B (nonce 2)', await policyCall(pkB, OB.pqc.secretKey, 2n), 'success');
if (!ev.reads.some((r) => r.label === 'final')) await snapshot('final');
ev.finishedAt = new Date().toISOString();
ev.result = 'pass';
save();
console.log('done', ev.gate);
