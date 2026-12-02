// classical-only.mjs: show that QoreChain refuses a classical-only transaction from an account
// that registered an ML-DSA-87 key. Builds a MsgSend by hand, signs keccak256(SignDoc) with the
// account's ethsecp256k1 key ONLY (no ML-DSA-87 layer), and broadcasts it in sync mode.
// Expected: code 20 (codespace pqc) for a PQ-registered account. Nothing moves.
//
// Usage: REGENT_PQ_MNEMONIC="<testnet words>" node scripts/pq/classical-only.mjs
//    or: REGENT_PQ_MNEMONIC_FILE=/path/to/file node scripts/pq/classical-only.mjs
// The mnemonic is read from the environment and never printed. Testnet only.
import { readFileSync } from 'node:fs';
import { mnemonicToSeedSync } from '@scure/bip39';
import { HDKey } from '@scure/bip32';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { Registry, makeAuthInfoBytes, makeSignDoc } from '@cosmjs/proto-signing';
import { defaultRegistryTypes } from '@cosmjs/stargate';
import { toBech32 } from '@cosmjs/encoding';
import { TxRaw, SignDoc } from 'cosmjs-types/cosmos/tx/v1beta1/tx';
import { Any } from 'cosmjs-types/google/protobuf/any';
import { BinaryWriter } from 'cosmjs-types/binary';

const REST = process.env.REGENT_REST_URL ?? 'https://api-testnet.qore.host';
const words = (process.env.REGENT_PQ_MNEMONIC ?? (process.env.REGENT_PQ_MNEMONIC_FILE ? readFileSync(process.env.REGENT_PQ_MNEMONIC_FILE, 'utf8') : '')).trim();
if (!words) throw new Error('Set REGENT_PQ_MNEMONIC or REGENT_PQ_MNEMONIC_FILE (a testnet account with a registered ML-DSA-87 key).');
const key = HDKey.fromMasterSeed(mnemonicToSeedSync(words)).derive("m/44'/60'/0'/0/0");
const addr = toBech32('qor', keccak_256(secp256k1.getPublicKey(key.privateKey, false).slice(1)).slice(-20));
const pq = await (await fetch(`${REST}/qorechain/pqc/v1/account/${addr}`)).json();
const acct = (await (await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${addr}`)).json()).account;
console.log(JSON.stringify({ account: addr, pqKeyRegistered: Boolean(pq?.account?.public_key), accountNumber: acct.account_number, sequence: acct.sequence }));

const bodyBytes = new Registry(defaultRegistryTypes).encodeTxBody({
  messages: [{ typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: { fromAddress: addr, toAddress: addr, amount: [{ denom: 'uqor', amount: '1' }] } }],
  memo: 'regent: classical-only test from a PQ-registered account (expect code 20)',
});
const pkw = new BinaryWriter();
pkw.uint32(10).bytes(secp256k1.getPublicKey(key.privateKey, true));
const pubkey = Any.fromPartial({ typeUrl: '/cosmos.evm.crypto.v1.ethsecp256k1.PubKey', value: pkw.finish() });
const authInfoBytes = makeAuthInfoBytes([{ pubkey, sequence: Number(acct.sequence) }], [{ denom: 'uqor', amount: '20000' }], 200_000, undefined, undefined);
const doc = makeSignDoc(bodyBytes, authInfoBytes, 'qorechain-diana', Number(acct.account_number));
const sig = secp256k1.sign(keccak_256(SignDoc.encode(doc).finish()), key.privateKey, { prehash: false, format: 'compact' });
const tx_bytes = Buffer.from(TxRaw.encode({ bodyBytes, authInfoBytes, signatures: [sig] }).finish()).toString('base64');
const r = await (await fetch(`${REST}/cosmos/tx/v1beta1/txs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tx_bytes, mode: 'BROADCAST_MODE_SYNC' }) })).json();
const t = r.tx_response ?? r;
console.log(JSON.stringify({ code: t.code, codespace: t.codespace, txhash: t.txhash, rawLog: String(t.raw_log ?? r.message ?? '').slice(0, 300) }));
process.exitCode = t.code === 20 ? 0 : 1;
