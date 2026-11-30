// tx.ts — the ONE place that signs/broadcasts (plan Phase 1).
// Result distinguishes mined-with-failure (hash, code != 0) from
// rejected-at-admission (no hash). Every bigint is converted to string
// before it can reach JSON.
import { StargateClient } from '@cosmjs/stargate';
import { EthNativeSigner, qorechainRegistry, type UnifiedAccount } from '@qorechain/sdk';
import { CHAIN_ID } from './chain.js';
import { minFee } from './units.js';
import type { Chain } from './chain.js';
import type { EncodeObject } from './msgs.js';

export interface TxResult {
  admitted: boolean;
  hash?: string;
  code?: number;
  rawLog?: string;
  height?: string;
  gasUsed?: string;
  error?: string;
}

/** EthNativeSigner encodes every message through its registry (`encodeAsAny`),
 *  which expects a message OBJECT. Our builders return protobuf BYTES, so a
 *  raw Uint8Array would be re-read as an empty message by the registry (the
 *  chain then answers "authorization is nil" for a grant and "empty address
 *  string" for a send). Decode bytes back to the object first; the registry
 *  re-encodes them byte-for-byte. */
const registry = qorechainRegistry();
export function toSignable(m: EncodeObject): { typeUrl: string; value: unknown } {
  if (!(m.value instanceof Uint8Array)) return m as { typeUrl: string; value: unknown };
  const t = registry.lookupType(m.typeUrl);
  if (!t) throw new Error(`message type not in registry: ${m.typeUrl}`);
  return { typeUrl: m.typeUrl, value: t.decode(m.value) };
}

const locks = new Map<string, Promise<unknown>>();

/** Cross-process tx lock is enforced by the caller (lock file); this is the
 *  in-process mutex per address so two awaits cannot race a sequence. */
async function withLock<T>(addr: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(addr) ?? Promise.resolve();
  let release!: () => void;
  const cur = new Promise<void>((r) => { release = r; });
  locks.set(addr, prev.then(() => cur));
  await prev;
  try { return await fn(); } finally { release(); }
}

export async function sendTx(
  chain: Chain,
  acc: UnifiedAccount,
  msgs: EncodeObject[],
  o: { gas: bigint; memo?: string; mode?: 'hybrid' | 'classical'; feeGranter?: string; pollMs?: number; maxPolls?: number },
): Promise<TxResult> {
  return withLock(acc.cosmos, async () => {
    const acct = await chain.account(acc.cosmos);
    if (!acct.exists) return { admitted: false, error: `account ${acc.cosmos} does not exist on chain` };
    const signer = new EthNativeSigner(acc, { signMode: o.mode ?? 'hybrid', rest: chain.rest });
    const client = await StargateClient.connect(chain.rpc);
    const fee = {
      amount: [{ denom: 'uqor', amount: minFee(o.gas).toString() }],
      gas: o.gas.toString(),
      ...(o.feeGranter ? { granter: o.feeGranter } : {}),
    };
    const attempt = async (sequence: bigint): Promise<TxResult> => {
      try {
        const res = await signer.signAndBroadcast(client, {
          chainId: CHAIN_ID,
          accountNumber: acct.accountNumber,
          sequence,
          fee,
          messages: msgs.map(toSignable) as never,
          memo: o.memo,
        });
        const hash = (res as { transactionHash?: string }).transactionHash ?? '';
        // Poll for the mined result (default up to 45 s; tests pass small values).
        const pollMs = o.pollMs ?? 1000;
        const maxPolls = o.maxPolls ?? 45;
        for (let i = 0; i < maxPolls; i++) {
          const tx = await chain.tx(hash).catch(() => null);
          if (tx) {
            return {
              admitted: true, hash, code: tx.code, rawLog: tx.rawLog, height: tx.height,
              gasUsed: (res as { gasUsed?: bigint }).gasUsed?.toString(),
            };
          }
          await new Promise((r) => setTimeout(r, pollMs));
        }
        return { admitted: true, hash, code: undefined, error: 'mined result not visible after 45s' };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/account sequence mismatch/i.test(msg)) {
          const fresh = await chain.account(acc.cosmos);
          return attempt(fresh.sequence);
        }
        // A broadcast the node refused after hashing can still carry the tx hash
        // ("... (tx <hash>)"). If that tx was mined, report it as mined, with its code.
        const m = /\b([0-9A-Fa-f]{64})\b/.exec(msg);
        if (m) {
          const hash = (m[1] ?? "").toUpperCase();
          for (let i = 0; i < (o.maxPolls ?? 45); i++) {
            const tx = await chain.tx(hash).catch(() => null);
            if (tx) return { admitted: true, hash, code: tx.code, rawLog: tx.rawLog, height: tx.height };
            await new Promise((r) => setTimeout(r, o.pollMs ?? 1000));
          }
        }
        return { admitted: false, error: msg };
      }
    };
    return attempt(acct.sequence);
  });
}
