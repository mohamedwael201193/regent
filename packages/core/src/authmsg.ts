// authmsg.ts — verification helper for owner messages (QoreSign message-signing-v1, PQ part).
// A message signed with the ML-DSA-87 key the chain holds for the owner's address
// can be checked by anyone against that registered key. The agent does not yet
// act on owner commands: nothing in Regent consumes these messages as authority.
import { pqcSign, pqcVerify } from '@qorechain/sdk';
import { CHAIN_ID } from './chain.js';

export const MSG_DOMAIN = 'qorechain-msg-v1|';

export interface OwnerCommand {
  v: 1;
  kind: string;
  text: string;
  nonce: string;
  issuedAt: string;
  expiresAt: string;
  ref?: string;
}
export interface SignedOwnerCommand {
  signer: string;
  data: string; // canonical JSON of the command
  signature: string; // base64 ML-DSA-87
}

export function messageBytes(data: string, chainId: string = CHAIN_ID): Uint8Array {
  return new TextEncoder().encode(`${MSG_DOMAIN}${chainId}|${data}`);
}
export const b64 = (u: Uint8Array): string => Buffer.from(u).toString('base64');
const unb64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'base64'));

export function signOwnerCommand(
  signer: string,
  secretKey: Uint8Array,
  cmd: Omit<OwnerCommand, 'v'>,
  chainId: string = CHAIN_ID,
): SignedOwnerCommand {
  const data = JSON.stringify({ v: 1, ...cmd });
  if (data.length > 4096) throw new Error('command is longer than 4096 bytes');
  return { signer, data, signature: b64(pqcSign(secretKey, messageBytes(data, chainId))) };
}

export interface VerifyResult { ok: boolean; reason?: string; command?: OwnerCommand }

/** `registeredKeyB64` is the public key the chain reports for `signer`. */
export function verifyOwnerCommand(
  m: SignedOwnerCommand,
  registeredKeyB64: string,
  o: { expectedSigner: string; now?: Date; chainId?: string },
): VerifyResult {
  if (m.signer !== o.expectedSigner) return { ok: false, reason: 'signer is not the owner' };
  let cmd: OwnerCommand;
  try { cmd = JSON.parse(m.data) as OwnerCommand; } catch { return { ok: false, reason: 'command is not JSON' }; }
  if (!pqcVerify(unb64(registeredKeyB64), messageBytes(m.data, o.chainId), unb64(m.signature))) {
    return { ok: false, reason: 'signature does not match the key registered on chain' };
  }
  const now = (o.now ?? new Date()).getTime();
  if (Date.parse(cmd.expiresAt) < now) return { ok: false, reason: 'command expired', command: cmd };
  return { ok: true, command: cmd };
}

export async function fetchRegisteredKey(rest: string, address: string): Promise<string> {
  const r = await fetch(`${rest}/qorechain/pqc/v1/account/${address}`);
  if (!r.ok) throw new Error(`pqc account lookup failed: ${r.status}`);
  const j = (await r.json()) as { found?: boolean; account?: { public_key?: string } };
  if (!j.found || !j.account?.public_key) throw new Error('no ML-DSA key registered for this address');
  return j.account.public_key;
}
