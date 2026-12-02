// QoreX, the QoreChain wallet, as an owner signer next to the in-browser key.
//
// The page never holds a key in this path. QoreX signs every transaction with
// secp256k1 + ML-DSA-87 (its reply's `shield` field says "shielded" when the
// post-quantum layer was added; anything else is reported as it came), and
// signs Regent's command messages with signArbitrary, which answers in the
// QoreSign message-signing-v1 shape the agent already verifies against the
// ML-DSA-87 key the chain holds for the account.
// API: window.qorex.native (enable, getKey, signAndBroadcast, signArbitrary).
import type { EncodeObject } from './grants';

export const QOREX_CHAIN_ID = 'qorechain-diana';

export interface QoreXResult {
  txHash?: string;
  transactionHash?: string;
  code?: number;
  height?: number | string;
  rawLog?: string;
  shield?: string;
}
export interface QoreXMessageSignature {
  signatureType?: string;
  classical?: { keyType?: string; publicKey?: string; signature?: string };
  pq?: { algorithmId?: number; signature?: string };
}
export interface QoreXNative {
  capabilities?: string[];
  enable: (chainId: string) => Promise<unknown>;
  getKey?: (chainId: string) => Promise<{ bech32Address?: string; address?: string }>;
  signAndBroadcast: (input: { chainId: string; messages: { typeUrl: string; value: Uint8Array }[]; memo?: string; gasLimit?: number }) => Promise<QoreXResult>;
  signArbitrary?: (chainId: string, signer: string, data: string) => Promise<QoreXMessageSignature>;
}

export function qorexNative(): QoreXNative | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { qorex?: { native?: QoreXNative } }).qorex?.native;
}

/** Wait briefly for the extension to inject its provider. */
export async function waitForQorex(ms = 2500): Promise<QoreXNative | undefined> {
  const t0 = Date.now();
  for (;;) {
    const n = qorexNative();
    if (n || Date.now() - t0 > ms) return n;
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** One approval per site; reveals only the public address. */
export async function qorexConnect(native: QoreXNative): Promise<string> {
  await native.enable(QOREX_CHAIN_ID);
  const key = await native.getKey?.(QOREX_CHAIN_ID);
  const addr = key?.bech32Address ?? key?.address;
  if (!addr || !addr.startsWith('qor1')) throw new Error('QoreX returned no qorechain-diana address.');
  return addr;
}

export interface QoreXOutcome {
  hash: string;
  code: number;
  rawLog?: string;
  shield?: string;
}

/** Sign and broadcast in QoreX. Messages are encoded with the chain's own registry. */
export async function qorexSignAndBroadcast(native: QoreXNative, messages: EncodeObject[], memo: string, gasLimit: string): Promise<QoreXOutcome> {
  const sdk = await import('@qorechain/sdk');
  const registry = sdk.qorechainRegistry();
  const encoded = messages.map((m) => ({ typeUrl: m.typeUrl, value: registry.encode(m as never) }));
  const r = await native.signAndBroadcast({ chainId: QOREX_CHAIN_ID, messages: encoded, memo, gasLimit: Number(gasLimit) });
  const hash = String(r.txHash ?? r.transactionHash ?? '').replace(/^0x/, '').toUpperCase();
  if (!hash) throw new Error('QoreX returned no transaction hash.');
  return { hash, code: typeof r.code === 'number' ? r.code : 0, rawLog: r.rawLog, shield: r.shield };
}

/** The honest reading of QoreX's `shield` field. */
export function shieldText(shield: string | undefined): string {
  if (!shield) return 'QoreX did not report whether the post-quantum layer was added, so it is not claimed.';
  if (shield === 'shielded') return 'Shielded: QoreX signed with secp256k1 and ML-DSA-87 together.';
  return `QoreX reports "${shield}": not the hybrid signature.`;
}

/** Sign a Regent message in QoreX (QoreSign message-signing-v1, ML-DSA-87 layer required). */
export async function qorexSignMessage(native: QoreXNative, signer: string, text: string): Promise<QoreXMessageSignature> {
  if (!native.signArbitrary) throw new Error('This QoreX build cannot sign messages. Use the in-browser key for commands.');
  const sig = await native.signArbitrary(QOREX_CHAIN_ID, signer, text);
  if (!sig?.pq?.signature || (sig.pq.algorithmId !== undefined && sig.pq.algorithmId !== 1)) {
    throw new Error('QoreX returned no ML-DSA-87 layer, so Regent would refuse the command.');
  }
  if (!sig.classical?.signature || !sig.classical.publicKey) throw new Error('QoreX returned no classical layer.');
  return { signatureType: sig.signatureType, classical: sig.classical, pq: sig.pq };
}

/**
 * The owner's reply key for sealed answers when QoreX signs: QoreX holds no
 * KEM key, so this browser keeps one ML-KEM-1024 key pair per address
 * (sealed answers open on this device; the commands themselves still go
 * sealed to Regent's on-chain key).
 */
export async function qorexOwnerKem(address: string): Promise<{ publicKey: Uint8Array; secretKey: Uint8Array }> {
  const { b64, unb64, deriveKemKeypair } = await import('./sealed');
  const slot = `regent.ownerKem.${address}`;
  let seed = localStorage.getItem(slot);
  if (!seed) {
    seed = b64(crypto.getRandomValues(new Uint8Array(32)));
    localStorage.setItem(slot, seed);
  }
  return deriveKemKeypair(unb64(seed), 'regent-owner-kem-v1');
}
