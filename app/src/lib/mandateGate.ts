/**
 * MandateGate on Diana: an owner's payee list and limits change only with the owner's
 * ML-DSA-87 signature, verified in the contract by the pqcVerify precompile (0x...0a01).
 * Read-only from the browser: eth_call and receipts on the public EVM RPC, the owner's
 * key from x/pqc through the REST proxy.
 */
import { keccak_256 } from '@noble/hashes/sha3.js';

export const MANDATE_GATE = '0xdca4dc458f27cc4ca332ff7bdc5e6f80089a6a4f';
export const GATE_OWNER = 'qor1dd2ztcpjl0c4yak0aww62wdg4gu8pcy4y734kc';
export const GATE_OWNER_EVM = '0x6b5425e032fBF15276cFeB9dA539a8AA3870e095';
const EVM_URL = 'https://evm-testnet.qore.host';

export interface GateTx { what: string; hash: string; expect: 'success' | 'reverted'; error?: string }
/** The recorded run (evidence/runs/2026-12-02-mandate-gate.json). */
export const GATE_TXS: GateTx[] = [
  { what: 'The owner’s own secp256k1 key sends a widened policy (a stranger payee, 1,000,000 QOR caps) with a secp256k1 signature', hash: '0x298caaa41a42a5566e406f4f4f3e52459e739e4b1d7cbbf743ab1ab622d08333', expect: 'reverted', error: 'BadPqcSignature' },
  { what: 'A different ML-DSA-87 key signs the same widened policy', hash: '0xed65c20a763c960460f43c765bd465322a0d33f54cab765f07afe6b1d1acdcaa', expect: 'reverted', error: 'BadPqcSignature' },
  { what: 'The owner’s ML-DSA-87 signature sets 1 payee, 0.05 QOR a payment, 0.2 QOR a day', hash: '0x4200018fdae363bece06560d5f35ab4b93c8a92d0d5c9319fad979eb643b98ed', expect: 'success' },
  { what: 'The same signed change sent again (replay)', hash: '0x0426acbbbeeabfaa20fe8ca743d3803491e92276344668c08967f7e8791d5e2a', expect: 'reverted', error: 'BadNonce' },
];

async function rpc(method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(EVM_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`EVM ${res.status}`);
  const j = (await res.json()) as { result?: unknown; error?: unknown };
  if (j.error) throw new Error('EVM error');
  return j.result;
}

export async function receiptStatus(hash: string): Promise<{ status: 'success' | 'reverted'; block: number } | null> {
  const rc = (await rpc('eth_getTransactionReceipt', [hash])) as { status?: string; blockNumber?: string } | null;
  if (!rc?.status) return null;
  return { status: rc.status === '0x1' ? 'success' : 'reverted', block: Number(BigInt(rc.blockNumber ?? '0x0')) };
}

export interface GateState { pkHash: string; nonce: number; perTxUqor: bigint; payees: number }

export async function readGate(owner = GATE_OWNER_EVM): Promise<GateState> {
  // mandateOf(address) = 0x3304fb83
  const ret = String(await rpc('eth_call', [{ to: MANDATE_GATE, data: '0x3304fb83' + owner.slice(2).toLowerCase().padStart(64, '0') }, 'latest'])).slice(2);
  const w = (i: number) => ret.slice(i * 64, i * 64 + 64);
  const payeesOffset = Number(BigInt('0x' + w(6))) / 32;
  return { pkHash: w(0), nonce: Number(BigInt('0x' + w(1))), perTxUqor: BigInt('0x' + w(2)), payees: Number(BigInt('0x' + (w(payeesOffset) || '0'))) };
}

export function keccakB64(b64: string): string {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return Array.from(keccak_256(u), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** An owner's full mandate in MandateGate, and whether its binding is to the key x/pqc holds now. */
export interface OwnerGate {
  bound: boolean;
  keyMatchesChain: boolean;
  nonce: number;
  perTxUqor: bigint;
  dailyUqor: bigint;
  payeesEvm: string[];
}

/** Pure: decode mandateOf's return data (hex without 0x). */
export function decodeMandate(ret: string): Omit<OwnerGate, 'keyMatchesChain' | 'bound'> & { pkHash: string } {
  const w = (i: number) => ret.slice(i * 64, i * 64 + 64);
  const off = Number(BigInt('0x' + (w(6) || '0'))) / 32;
  const n = Number(BigInt('0x' + (w(off) || '0')));
  const payeesEvm = Array.from({ length: n }, (_, i) => '0x' + w(off + 1 + i).slice(24));
  return { pkHash: w(0), nonce: Number(BigInt('0x' + (w(1) || '0'))), perTxUqor: BigInt('0x' + (w(2) || '0')), dailyUqor: BigInt('0x' + (w(3) || '0')), payeesEvm };
}

/** Read an owner's mandate. Throws if the gate or the key cannot be read (callers fail closed). */
export async function readOwnerGate(ownerEvm: string, pqPublicKeyB64: string | null): Promise<OwnerGate> {
  const ret = String(await rpc('eth_call', [{ to: MANDATE_GATE, data: '0x3304fb83' + ownerEvm.slice(2).toLowerCase().padStart(64, '0') }, 'latest'])).slice(2);
  if (!ret) throw new Error('MandateGate returned nothing');
  const d = decodeMandate(ret);
  const bound = !/^0+$/.test(d.pkHash);
  return { bound, keyMatchesChain: bound && !!pqPublicKeyB64 && keccakB64(pqPublicKeyB64) === d.pkHash, nonce: d.nonce, perTxUqor: d.perTxUqor, dailyUqor: d.dailyUqor, payeesEvm: d.payeesEvm };
}
