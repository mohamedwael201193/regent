/** Browser side of the per-owner command thread (packages/lab/client-thread.mjs).
 *  The nine-line text must match the agent's byte for byte: the agent hashes
 *  the previous row's text into `prev` and checks every field. */

/** The agent service. In production it is reached through the same-origin pass-through (/api/watch), so a
 *  restarting service never shows up as a CORS error; local dev talks to it directly. */
export const REGENT_WATCH_URL: string = import.meta.env.DEV
  ? ((import.meta.env.VITE_REGENT_WATCH_URL as string | undefined) ?? 'https://regent-watch.onrender.com')
  : '/api/watch';
export const CHAIN_ID = 'qorechain-diana';

export interface ThreadRow {
  version: string;
  thread: string;
  from: string;
  to: string;
  seq: number;
  prev: string;
  issuedAt: string;
  body: string;
  text: string;
  signature: unknown;
  /** ML-KEM-1024 envelope when the body is "sealed ml-kem-1024 <sha256>". */
  sealed?: string;
}

export const clientThreadId = (owner: string): string => `regent/client/${owner}`;

export function buildMessageText(f: { thread: string; from: string; to: string; seq: number; prev: string; issuedAt: string; body: string }): string {
  return [
    'Regent message',
    'version: 1',
    `thread: ${f.thread}`,
    `from: ${f.from}`,
    `to: ${f.to}`,
    `seq: ${f.seq}`,
    `prev: ${f.prev}`,
    `issuedAt: ${f.issuedAt}`,
    `body: ${f.body}`,
  ].join('\n');
}

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function nextRowFields(rows: ThreadRow[], o: { owner: string; agent: string; body: string }) {
  const seq = rows.length + 1;
  const prev = rows.length ? await sha256Hex(rows[rows.length - 1]!.text) : 'none';
  const thread = clientThreadId(o.owner);
  const issuedAt = new Date().toISOString();
  const text = buildMessageText({ thread, from: o.owner, to: o.agent, seq, prev, issuedAt, body: o.body });
  return { version: '1', thread, seq, prev, from: o.owner, to: o.agent, issuedAt, body: o.body, text };
}

export async function fetchThread(owner: string, signal?: AbortSignal): Promise<ThreadRow[]> {
  let r: Response | null = null;
  // The agent service may be restarting (it redeploys on every push): retry twice before saying it is unreachable.
  for (let i = 0; i < 3; i++) {
    try {
      r = await fetch(`${REGENT_WATCH_URL}/thread/${owner}`, { signal });
      if (r.ok || r.status < 500) break;
    } catch (e) {
      if (signal?.aborted) throw e;
      r = null;
    }
    await new Promise((res) => setTimeout(res, 2000 * (i + 1)));
  }
  if (!r) throw new Error('the agent service did not answer');
  if (!r.ok) throw new Error(`thread ${r.status}`);
  const j = (await r.json()) as { rows?: ThreadRow[] };
  return Array.isArray(j.rows) ? j.rows : [];
}

/** 64-hex transaction hashes inside an agent reply, in order. */
export function hashesIn(text: string): string[] {
  return Array.from(new Set(text.match(/\b[0-9A-F]{64}\b/g) ?? []));
}

/** How an agent reply reads at a glance. */
export function replyTone(body: string): 'ok' | 'refused' | 'info' {
  if (/refused|did not pay|did not act|not on your|no grant|stopped/i.test(body)) return 'refused';
  if (/\bcode 0\b|^Paid |Bill payment \d+ of \d+:/i.test(body)) return 'ok';
  return 'info';
}

/** The small fixed grammar, also checked in the browser before signing. */
export function looksLikeCommand(body: string): boolean {
  const t = body.trim().toLowerCase();
  return (
    /^pay \d{1,3}(\.\d{1,6})?\s*qor to qor1[02-9ac-hj-np-z]{38}( for .+)?$/.test(t) ||
    /^bill \d{1,3}(\.\d{1,6})?\s*qor to qor1[02-9ac-hj-np-z]{38} every \d{1,4} min x \d{1,2}( for .+)?$/.test(t) ||
    /^prove qor1[02-9ac-hj-np-z]{38}$/.test(t) ||
    t === 'stop' ||
    t === 'status'
  );
}

/** The agent's ML-KEM-1024 key, read from the chain through the same-origin proxy. */
export async function fetchAgentKemKey(agent: string, signal?: AbortSignal): Promise<{ publicKey: Uint8Array; height: string } | null> {
  const r = await fetch(`/api/rest/qorechain/pqc/v1/kem/${agent}`, { signal });
  if (!r.ok) throw new Error(`kem ${r.status}`);
  const j = (await r.json()) as { found?: boolean; key?: { algorithm_id?: number; public_key?: string; registered_height?: string } | null };
  if (!j.found || !j.key?.public_key || j.key.algorithm_id !== 2) return null;
  const bin = atob(j.key.public_key);
  const pk = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  if (pk.length !== 1568) return null;
  return { publicKey: pk, height: j.key.registered_height ?? '' };
}

const REASONS: Record<string, string> = {
  SealedHashMismatch: 'The sealed envelope does not match the hash you signed.',
  SealedEnvelopeMalformed: 'The sealed envelope could not be read.',
  SealedEnvelopeMissing: 'The message says it is sealed but carries no envelope.',
  BodyNotJson: 'The request was not readable.',
  AddressMalformed: 'That is not a valid qor1 address.',
  NotAddressedToRegent: 'The message is not addressed to this agent.',
  TooManyMessages: 'Too many messages in the last hour. Wait a little and try again.',
  ThreadCapReached: 'The agent is serving as many owners as it can right now.',
  PossessionNotProven: 'Your post-quantum key is on chain, but its proof of possession is not. Register it again.',
  KEY_NOT_REGISTERED: 'No post-quantum key is registered on chain for this address yet.',
  SignatureRefused: 'The signature did not verify against your keys on chain.',
  SeqMismatch: 'Another message arrived first. Send again.',
  PrevMismatch: 'Another message arrived first. Send again.',
  MessageFromFuture: "Your device clock is ahead of the agent's by more than 5 minutes.",
  DripNotConfigured: 'The test-QOR drip is not available right now.',
  AlreadyFunded: 'This address already received its test QOR.',
  DailyCapReached: "Today's test-QOR budget is used up. Try again tomorrow, or use the testnet faucet.",
  AccountAlreadyHasQor: 'This address already holds enough test QOR for fees.',
  DripFailed: 'The drip transaction failed. Try again in a minute.',
  ServerError: 'The agent hit an error. Try again in a minute.',
};

/** Plain words for a refusal code from the agent's endpoints. */
export function explainReason(j: { reason?: string; error?: string; detail?: string } | null | undefined, status: number): string {
  const code = j?.reason ?? j?.error;
  if (code && REASONS[code]) return REASONS[code]!;
  if (code) return `Refused: ${code}${j?.detail ? ` (${j.detail})` : ''}.`;
  return `The agent answered ${status}.`;
}
