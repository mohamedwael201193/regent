// lib.mjs — shared helpers for Regent lab scripts (probes, proofs, drill, campaign).
// REST + EVM eth_call parts are dependency-free; SDK parts dynamic-import
// @qorechain/sdk so this file loads even before `npm ci`.
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const REST = process.env.REGENT_REST_URL ?? 'https://api-testnet.qore.host';
export const RPC = process.env.REGENT_RPC_URL ?? 'https://rpc-testnet.qore.host';
export const EVM = process.env.REGENT_EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
export const CHAIN_ID = 'qorechain-diana';
export const EXPLORER = 'https://explore.qore.network/tx/';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function restGet(path, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(`${REST}${path}`, { headers: { accept: 'application/json' } });
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    if (res.status === 429 || res.status >= 500) { await sleep(1000 * 2 ** i); continue; }
    throw new Error(`GET ${path} -> HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  throw new Error(`GET ${path} failed after retries`);
}

export async function assertChainId() {
  const info = await restGet('/cosmos/base/tendermint/v1beta1/node_info');
  const net = info?.default_node_info?.network;
  if (net !== CHAIN_ID) throw new Error(`refusing: chain id is ${net}, expected ${CHAIN_ID}`);
  return info;
}

export async function seqOf(addr) {
  const r = await restGet(`/cosmos/auth/v1beta1/accounts/${addr}`);
  const a = r?.account?.base_account ?? r?.account;
  if (!a?.account_number) return { accountNumber: 0n, sequence: 0n, exists: false };
  return { accountNumber: BigInt(a.account_number), sequence: BigInt(a.sequence ?? '0'), exists: true };
}

export async function bankUqor(addr) {
  const r = await restGet(`/cosmos/bank/v1beta1/balances/${addr}`);
  const row = (r?.balances ?? []).find((b) => b.denom === 'uqor');
  return row ? BigInt(row.amount) : 0n;
}

export async function keyStatus(addr) {
  const r = await restGet(`/qorechain/pqc/v1/account/${addr}`);
  const a = r?.account ?? {};
  return {
    registered: !!a.registered,
    algorithmId: a.algorithm_id ?? 0,
    possessionProven: !!a.possession_proven,
    publicKeyB64: a.public_key ?? null,
  };
}

export async function txByHash(hash) {
  return restGet(`/cosmos/tx/v1beta1/txs/${hash}`);
}

/** eth_call to a precompile. Returns the raw hex result. */
export async function ethCall(to, data) {
  const res = await fetch(EVM, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
  });
  if (!res.ok) throw new Error(`eth_call -> HTTP ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(`eth_call error: ${JSON.stringify(j.error)}`);
  return j.result;
}

/** pqcKeyStatus(address) precompile 0x...0a02: returns registered/algo/PoP. */
export async function keyStatusViaPrecompile(evmAddress0x) {
  // pqcKeyStatus(address) selector = keccak256("pqcKeyStatus(address)")[0:4].
  // The selector is resolved at runtime from the SDK/pqc docs; PR6 records it.
  throw new Error('keyStatusViaPrecompile: selector resolved in PR6 — use REST keyStatus until then');
}

// --- SDK-backed helpers (dynamic import; fail loudly if the API differs) ---

export async function loadSdk() {
  const sdk = await import('@qorechain/sdk');
  return sdk;
}

/**
 * Broadcast messages with a UnifiedAccount through EthNativeSigner.
 * Returns { admitted, hash?, code?, rawLog?, height?, gasUsed?, error? }.
 * Mirrors @regent/core sendTx; kept here so probes can run without a build.
 */
export async function cosmosTx(acc, msgs, { gas, memo, mode = 'hybrid', feeGranter } = {}) {
  const sdk = await loadSdk();
  const { StargateClient } = await import('@cosmjs/stargate');
  const { accountNumber, sequence, exists } = await seqOf(acc.cosmos);
  if (!exists) return { admitted: false, error: `account ${acc.cosmos} does not exist on chain` };
  const signer = new sdk.EthNativeSigner(acc, { signMode: mode, rest: REST });
  const client = await StargateClient.connect(RPC);
  const fee = {
    amount: [{ denom: 'uqor', amount: String((BigInt(gas) + 9n) / 10n) }],
    gas: String(gas),
    ...(feeGranter ? { granter: feeGranter } : {}),
  };
  // Broadcast with one sequence-mismatch retry (mirrors @regent/core sendTx).
  const attempt = async (seq) => {
    const res = await signer.signAndBroadcast(client, {
      chainId: CHAIN_ID, accountNumber, sequence: seq, fee, messages: msgs, memo,
    });
    return res;
  };
  let res;
  try {
    res = await attempt(sequence);
  } catch (e) {
    if (e instanceof Error && /sequence mismatch/i.test(e.message)) {
      const fresh = await seqOf(acc.cosmos);
      try {
        res = await attempt(fresh.sequence);
      } catch (e2) {
        return { admitted: false, error: e2 instanceof Error ? e2.message : String(e2) };
      }
    } else {
      return { admitted: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  try {
    const hash = res.transactionHash;
    for (let i = 0; i < 45; i++) {
      const tx = await txByHash(hash).catch(() => null);
      if (tx?.tx_response) {
        return {
          admitted: true, hash, code: Number(tx.tx_response.code ?? 0),
          rawLog: tx.tx_response.raw_log ?? '', height: tx.tx_response.height ?? '',
          gasUsed: res.gasUsed?.toString(),
        };
      }
      await sleep(1000);
    }
    return { admitted: true, hash, error: 'mined result not visible after 45s' };
  } catch (e) {
    return { admitted: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Load a builder test account: keystore from ~/.regent or ~/.regent-probes, passphrase
 * from ~/.regent-probes/passphrases.env (0600). Returns { acc, address }.
 * Never prints secrets. The mnemonic lives only in this function's scope.
 */
export async function loadTeamAccount(role) {
  const { openKeystoreMnemonic } = await import('@regent/core');
  const sdk = await loadSdk();
  const home = process.env.HOME ?? '';
  const ksPath = [join(home, '.regent'), join(home, '.regent-probes')]
    .map((d) => join(d, `${role}.keystore.json`))
    .find((p) => existsSync(p));
  if (!ksPath) throw new Error(`loadTeamAccount: no keystore for role ${role} (looked in ~/.regent and ~/.regent-probes)`);
  const passFile = join(home, '.regent-probes', 'passphrases.env');
  const envKey = `REGENT_${role.toUpperCase().replaceAll('-', '_')}_PASSPHRASE`;
  const lines = existsSync(passFile) ? readFileSync(passFile, 'utf8') : '';
  const m = lines.match(new RegExp(`^${envKey}=(.+)$`, 'm'));
  if (!m) throw new Error(`loadTeamAccount: no ${envKey} in ~/.regent-probes/passphrases.env`);
  const ks = JSON.parse(readFileSync(ksPath, 'utf8'));
  const mnemonic = openKeystoreMnemonic(ks, m[1].trim());
  const acc = await sdk.deriveUnifiedAccount(mnemonic, 0);
  return { acc, address: acc.cosmos, keystorePath: ksPath };
}

/**
 * Register a fresh account with V2 + proof-of-possession (classical-signed first tx).
 * Real SDK flow, verified by introspection 2026-11-29:
 *   signProofOfPossession({keypair, chainId, account}) -> 4627-byte ML-DSA-87 sig
 *   verifyProofOfPossession({chainId, account, publicKey, proof})  // note: `proof`, not `proofOfPossession`
 *   buildRegisterPqcKeyMsg(sender, {pqcKeypair, ecdsaPubkey, proofOfPossession})
 *     -> /qorechain.pqc.v1.MsgRegisterPQCKeyV2 (ecdsaPubkey must be 33-byte compressed secp256k1;
 *        acc.publicKey is a 0x-hex string, decoded with fromHex first)
 * Returns { admitted, hash?, code?, alreadyRegistered? }. The on-chain
 * registered flag is re-checked by the caller (PR1) via REST keyStatus.
 */
export async function registerWithPoP(acc, { gas = 400_000n } = {}) {
  const sdk = await loadSdk();
  const { fromHex } = await import('@cosmjs/encoding');
  const st = await keyStatus(acc.cosmos);
  if (st.registered) return { admitted: false, alreadyRegistered: true, status: st };
  const pop = sdk.signProofOfPossession({ keypair: acc.pqc, chainId: CHAIN_ID, account: acc.cosmos });
  const ok = sdk.verifyProofOfPossession({ chainId: CHAIN_ID, account: acc.cosmos, publicKey: acc.pqc.publicKey, proof: pop });
  if (!ok) throw new Error('registerWithPoP: local PoP verification failed before broadcast — refusing to send');
  const ecdsa = fromHex(acc.publicKey.startsWith('0x') ? acc.publicKey.slice(2) : acc.publicKey);
  const msg = sdk.buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, ecdsaPubkey: ecdsa, proofOfPossession: pop });
  const res = await cosmosTx(acc, [msg], { gas, memo: 'regent:register-pqc-v2' });
  return { ...res, popVerifiedLocally: ok, msgTypeUrl: msg.typeUrl };
}

/**
 * Fresh random account record.
 * The mnemonic is held ONLY in this closure — it is never a property of the
 * returned object, so JSON.stringify(record) can never leak it (the old
 * version returned { ..., mnemonic, account } and was unsafe to persist).
 * Use saveKeystore(passphrase) to encrypt it to disk, and backupToFile(path)
 * to write a 0600 backup file outside the repo. The UnifiedAccount itself
 * (which also carries the mnemonic as .mnemonic) is NOT returned either;
 * callers that need to sign must load the keystore through the lab CLI.
 */
export async function newAccountRecord(role) {
  const { newMnemonic, createKeystore } = await import('@regent/core');
  const sdk = await loadSdk();
  const mnemonic = newMnemonic();
  const acc = await sdk.deriveUnifiedAccount(mnemonic, 0);
  const address = acc.cosmos;
  return {
    role,
    address,
    async saveKeystore(passphrase) {
      const ks = await createKeystore(role, mnemonic, passphrase, sdk.deriveUnifiedAccount);
      return ks;
    },
    backupToFile(path) {
      writeFileSync(path, mnemonic + '\n', { mode: 0o600 });
      return path;
    },
  };
}

// --- Evidence writers ---

export function recordProbe(entry) {
  const p = join(ROOT, 'evidence', 'probes.json');
  const doc = JSON.parse(readFileSync(p, 'utf8'));
  const i = doc.probes.findIndex((x) => x.id === entry.id);
  const full = { ...entry, at: new Date().toISOString() };
  if (i >= 0) doc.probes[i] = full; else doc.probes.push(full);
  writeFileSync(p, JSON.stringify(doc, null, 2) + '\n');
  console.log(`probe ${entry.id}: ${entry.result} — ${entry.decision ?? ''}`);
  return full;
}

export function recordRun(run) {
  const dir = join(ROOT, 'evidence', 'runs');
  mkdirSync(dir, { recursive: true });
  const p = join(dir, `${run.id}.json`);
  writeFileSync(p, JSON.stringify({ ...run, at: new Date().toISOString() }, null, 2) + '\n');
  console.log(`run ${run.id}: ${run.txHash ? `tx ${run.txHash} code ${run.code}` : 'no tx'} — ${run.claim}`);
  return p;
}

export function recordSpend(entry) {
  const p = join(ROOT, 'evidence', 'spend.json');
  const doc = JSON.parse(readFileSync(p, 'utf8'));
  doc.ledger.push({ ...entry, at: new Date().toISOString() });
  doc.totalSpentQor = String(doc.ledger.reduce((s, e) => s + Number(e.qor ?? 0), 0));
  writeFileSync(p, JSON.stringify(doc, null, 2) + '\n');
}

/** Append a JSONL row to evidence/campaign/<file>. */
export function campaignRow(file, row) {
  const dir = join(ROOT, 'evidence', 'campaign');
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, file), JSON.stringify(row) + '\n');
}

export function readJson(rel, fallback) {
  const p = join(ROOT, rel);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback;
}
