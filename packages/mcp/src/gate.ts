// gate.ts: Regent reads the owner's post-quantum mandate from MandateGate on Diana.
// The payee list and per-payment cap there change only with the owner's ML-DSA-87
// signature (checked in the contract by the pqcVerify precompile). A binding counts
// only if its key hash equals keccak256 of the key x/pqc holds for the owner.
import { fromBech32 } from '@cosmjs/encoding';
import { keccak256, decodeFunctionResult, encodeFunctionData, parseAbi, toHex } from 'viem';

export const MANDATE_GATE = (process.env.REGENT_MANDATE_GATE ?? '0xdca4dc458f27cc4ca332ff7bdc5e6f80089a6a4f').toLowerCase();
const ABI = parseAbi([
  'function mandateOf(address owner) view returns (bytes32 pkHash, uint64 nonce, uint128 perTxUqor, uint128 dailyUqor, uint64 updatedAt, bytes32 policyHash, address[] payees)',
]);

export interface GateMandate {
  pkHash: string;
  nonce: number;
  perTxUqor: bigint;
  dailyUqor: bigint;
  payees: string[]; // lower-case 0x addresses
  keyMatchesChain: boolean;
}

export const qorToHex = (q: string): string => toHex(fromBech32(q, 90).data).toLowerCase();

/** Pure: may Regent pay `to` this amount for an owner with this gate mandate? */
export function gateVerdict(m: GateMandate | null, to: string, amountUqor: bigint): { ok: true } | { ok: false; reason: string } {
  if (!m || m.nonce === 0 || !m.keyMatchesChain) return { ok: true }; // no post-quantum mandate: the grant alone governs
  if (!m.payees.includes(qorToHex(to))) return { ok: false, reason: 'not on the payee list you signed with your ML-DSA-87 key in MandateGate' };
  if (amountUqor > m.perTxUqor) return { ok: false, reason: `above the ${m.perTxUqor} uqor per-payment cap you signed with your ML-DSA-87 key in MandateGate` };
  return { ok: true };
}

export async function readGateMandate(evmUrl: string, restUrl: string, owner: string): Promise<GateMandate | null> {
  const data = encodeFunctionData({ abi: ABI, functionName: 'mandateOf', args: [qorToHex(owner) as `0x${string}`] });
  const r = await fetch(evmUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: MANDATE_GATE, data }, 'latest'] }),
    signal: AbortSignal.timeout(10_000),
  });
  const j = (await r.json()) as { result?: `0x${string}`; error?: unknown };
  if (!j.result || j.result === '0x') throw new Error('MandateGate read failed');
  const [pkHash, nonce, perTx, daily, , , payees] = decodeFunctionResult({ abi: ABI, functionName: 'mandateOf', data: j.result });
  if (/^0x0+$/.test(pkHash)) return null;
  const acct = (await (await fetch(`${restUrl}/qorechain/pqc/v1/account/${owner}`, { signal: AbortSignal.timeout(10_000) })).json()) as { account?: { public_key?: string } };
  const reg = acct.account?.public_key ? keccak256(Buffer.from(acct.account.public_key, 'base64')) : '';
  return { pkHash, nonce: Number(nonce), perTxUqor: perTx, dailyUqor: daily, payees: payees.map((p) => p.toLowerCase()), keyMatchesChain: reg === pkHash };
}
