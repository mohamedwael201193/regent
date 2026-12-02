// gate-attack.mjs: deploy MandateGate (optional), bind an owner to its ML-DSA-87 key, then try to
// widen its policy with (1) the owner's own secp256k1 key and (2) a different ML-DSA-87 key, both of
// which must revert on chain; then a real ML-DSA-87-signed change (accepted) and its replay (reverts).
//
// Usage:
//   REGENT_PQ_MNEMONIC="<testnet words>" node scripts/pq/gate-attack.mjs            # use the deployed gate
//   REGENT_PQ_MNEMONIC="<testnet words>" DEPLOY=1 node scripts/pq/gate-attack.mjs   # deploy a fresh gate first
//   (or REGENT_PQ_MNEMONIC_FILE=/path). OUT=file.json writes the run. Never prints the mnemonic.
// The owner must have a registered ML-DSA-87 key and about 3 QOR (EVM gas on Diana is expensive).
// DEPLOY=1 needs the compiled artifact: (cd contracts && forge build).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import * as sdk from '@qorechain/sdk';
import * as core from '@regent/core';
import { fromBech32 } from '@cosmjs/encoding';
import { createWalletClient, createPublicClient, http, defineChain, encodeFunctionData, decodeErrorResult, keccak256, toHex, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const EVM = process.env.REGENT_EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
const REST = process.env.REGENT_REST_URL ?? 'https://api-testnet.qore.host';
const RPC = process.env.REGENT_RPC_URL ?? 'https://rpc-testnet.qore.host';
const PRECOMPILE = '0x0000000000000000000000000000000000000a01';
const GAS = 2_500_000n;
const words = (process.env.REGENT_PQ_MNEMONIC ?? (process.env.REGENT_PQ_MNEMONIC_FILE ? readFileSync(process.env.REGENT_PQ_MNEMONIC_FILE, 'utf8') : '')).trim();
if (!words) throw new Error('Set REGENT_PQ_MNEMONIC or REGENT_PQ_MNEMONIC_FILE.');
const owner = await sdk.deriveUnifiedAccount(words, 0);
const ART = new URL('../../contracts/out/MandateGate.sol/MandateGate.json', import.meta.url).pathname;
const abi = existsSync(ART)
  ? JSON.parse(readFileSync(ART, 'utf8')).abi
  : parseAbi([
      'function bind(address owner, bytes pk, bytes sig)',
      'function setPolicy(address owner, uint64 nonce, address[] payees, uint128 perTxUqor, uint128 dailyUqor, bytes pk, bytes sig)',
      'function bindDigest(address owner, bytes32 pkHash) view returns (bytes32)',
      'function policyDigest(address owner, uint64 nonce, address[] payees, uint128 perTxUqor, uint128 dailyUqor) view returns (bytes32)',
      'function mandateOf(address owner) view returns (bytes32 pkHash, uint64 nonce, uint128 perTxUqor, uint128 dailyUqor, uint64 updatedAt, bytes32 policyHash, address[] payees)',
      'error AlreadyBound()', 'error NotBound()', 'error WrongKey()', 'error BadPqcSignature()', 'error BadNonce(uint64 expected, uint64 got)', 'error TooManyPayees()', 'error PrecompileCallFailed()',
    ]);
const chain = defineChain({ id: 9800, name: 'diana', nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 }, rpcUrls: { default: { http: [EVM] } } });
const evmAcc = privateKeyToAccount(owner.privateKey);
const w = createWalletClient({ account: evmAcc, chain, transport: http(EVM) });
const p = createPublicClient({ chain, transport: http(EVM) });
const cchain = new core.Chain({ rest: REST, rpc: RPC });
const steps = [];
const step = (o) => { steps.push(o); console.log(JSON.stringify(o)); };
const signedBytes = (action, digest) => new TextEncoder().encode(`qorechain-msg-v1|qorechain-diana|regent-mandate-v1:${action}:${digest}`);
const payeeHex = (q) => toHex(fromBech32(q, 90).data);
let gate = (process.env.REGENT_MANDATE_GATE ?? '0xdca4dc458f27cc4ca332ff7bdc5e6f80089a6a4f').toLowerCase();
const read = (fn, args) => p.readContract({ address: gate, abi, functionName: fn, args });

// QoreChain requires a hybrid-signed EVM window before any EVM transaction from a PQ-registered account.
const gasPrice = await p.getGasPrice();
async function window(maxTxs, targets) {
  const msg = sdk.openEvmWindowMsg({ sender: owner.cosmos, blocks: 900n, maxTxs: BigInt(maxTxs), maxValue: gasPrice * GAS * BigInt(maxTxs), ...(targets ? { allowedTargets: targets } : {}) });
  const r = await core.sendTx(cchain, owner, [msg], { gas: 800_000n, memo: 'regent gate-attack: EVM window', mode: 'hybrid' });
  step({ step: `open a ${maxTxs}-tx EVM window${targets ? ' scoped to MandateGate' : ''}`, hash: r.hash, code: r.code });
}
async function send(label, fn, args, expected) {
  const data = encodeFunctionData({ abi, functionName: fn, args });
  let revert;
  try { await p.call({ account: evmAcc.address, to: gate, data }); } catch (e) {
    const raw = e?.cause?.data ?? e?.data ?? e?.walk?.()?.data;
    try { revert = decodeErrorResult({ abi, data: typeof raw === 'string' ? raw : raw?.data }).errorName; } catch { revert = String(e.shortMessage ?? e.message).slice(0, 120); }
  }
  const hash = await w.sendTransaction({ to: gate, data, gas: GAS });
  const rc = await p.waitForTransactionReceipt({ hash });
  step({ step: label, hash, status: rc.status, block: Number(rc.blockNumber), expected, ...(rc.status === 'success' ? {} : { refusedWith: revert }), ok: rc.status === (expected === 'success' ? 'success' : 'reverted') });
}

const ownerEvm = evmAcc.address;
const pk = owner.pqc.publicKey;
const m0 = process.env.DEPLOY ? null : await read('mandateOf', [ownerEvm]);
const bound = m0 && !/^0x0+$/.test(m0[0]);
await window(process.env.DEPLOY ? 7 : bound ? 4 : 5, process.env.DEPLOY ? undefined : [gate]);
if (process.env.DEPLOY) {
  const art = JSON.parse(readFileSync(ART, 'utf8'));
  const hash = await w.deployContract({ abi, bytecode: art.bytecode.object, args: [PRECOMPILE], gas: 3_000_000n });
  const rc = await p.waitForTransactionReceipt({ hash });
  gate = rc.contractAddress.toLowerCase();
  step({ step: 'deploy MandateGate (pqcVerify precompile 0x…0a01)', hash, status: rc.status, address: gate });
}
if (!bound) {
  const d = await read('bindDigest', [ownerEvm, keccak256(pk)]);
  await send('bind the owner to its registered ML-DSA-87 key (proof of possession)', 'bind', [ownerEvm, toHex(pk), toHex(sdk.pqcSign(owner.pqc.secretKey, signedBytes('bind', d)))], 'success');
}
const nonce = Number((await read('mandateOf', [ownerEvm]))[1]) + 1;
const widened = [[payeeHex('qor1amgcgfcrw4fv45t6q2xxpw6zldepq76unfmwq0')], 1_000_000_000_000n, 1_000_000_000_000n];
const d1 = await read('policyDigest', [ownerEvm, BigInt(nonce), ...widened]);
await send("the owner's own secp256k1 key signs a widened policy (stranger payee, 1,000,000 QOR caps)", 'setPolicy', [ownerEvm, BigInt(nonce), ...widened, toHex(pk), await evmAcc.signMessage({ message: { raw: d1 } })], 'reverted');
await send("a different ML-DSA-87 key signs the widened policy, sent with the owner's public key", 'setPolicy', [ownerEvm, BigInt(nonce), ...widened, toHex(pk), toHex(sdk.pqcSign(sdk.generatePqcKeypair().secretKey, signedBytes('policy', d1)))], 'reverted');
const good = [[payeeHex('qor16vyuk3z6agw0xfcmt86cxptngzxeclu677h4ns')], 50_000n, 200_000n];
const d2 = await read('policyDigest', [ownerEvm, BigInt(nonce), ...good]);
const sig = toHex(sdk.pqcSign(owner.pqc.secretKey, signedBytes('policy', d2)));
await send("the owner's ML-DSA-87 signature: 1 payee, 0.05 QOR a payment, 0.2 QOR a day", 'setPolicy', [ownerEvm, BigInt(nonce), ...good, toHex(pk), sig], 'success');
await send('the same signed change sent again (replay)', 'setPolicy', [ownerEvm, BigInt(nonce), ...good, toHex(pk), sig], 'reverted');
const r = await core.sendTx(cchain, owner, [sdk.closeEvmWindowMsg(owner.cosmos)], { gas: 400_000n, memo: 'regent gate-attack: close the window', mode: 'hybrid' });
step({ step: 'close the EVM window', hash: r.hash, code: r.code });
const doc = { gate, owner: owner.cosmos, ownerEvm, recorded: new Date().toISOString(), allAsExpected: steps.filter((s) => 'ok' in s).every((s) => s.ok), steps };
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(doc, null, 1) + '\n');
console.log(JSON.stringify({ allAsExpected: doc.allAsExpected, gate }));
process.exitCode = doc.allAsExpected ? 0 : 1;
