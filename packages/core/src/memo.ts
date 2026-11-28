// memo.ts — memo grammar (plan 3.3). max_memo_characters = 256 (MEASURED).
export const MAX_MEMO_BYTES = 256;

export function utf8Bytes(s: string): number {
  return new TextEncoder().encode(s).length;
}

/** Agent action tx memo: regent1:<hash64>|<kind>|<why> (<= 192 chars by construction). */
export function buildActionMemo(hash: string, kind: string, why: string): string {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('decision hash must be 64 lowercase hex');
  if (!/^[a-z]+$/.test(kind)) throw new Error(`bad kind: ${kind}`);
  if (why.includes('|')) throw new Error('why must not contain "|"');
  if (!/^[\x20-\x7E]*$/.test(why)) throw new Error('why must be ASCII printable');
  if (why.length > 110) throw new Error('why must be <= 110 chars');
  const memo = `regent1:${hash}|${kind}|${why}`;
  if (utf8Bytes(memo) > MAX_MEMO_BYTES) throw new Error('memo exceeds 256 bytes');
  return memo;
}

/** Owner grant tx memo: regent-policy:v1:<hash64> (17 + 64 = 81 chars). */
export function buildPolicyMemo(policyHash: string): string {
  if (!/^[0-9a-f]{64}$/.test(policyHash)) throw new Error('policy hash must be 64 lowercase hex');
  return `regent-policy:v1:${policyHash}`;
}

/** Head anchor memo: regent1:head:<seq>:<hash64>. */
export function buildHeadMemo(seq: number, headHash: string): string {
  if (!/^[0-9a-f]{64}$/.test(headHash)) throw new Error('head hash must be 64 lowercase hex');
  return `regent1:head:${seq}:${headHash}`;
}

/** Owner escalation approval memo: regent1:approve:<hash64>. */
export function buildApproveMemo(decisionHash: string): string {
  if (!/^[0-9a-f]{64}$/.test(decisionHash)) throw new Error('decision hash must be 64 lowercase hex');
  return `regent1:approve:${decisionHash}`;
}

export type ParsedMemo =
  | { type: 'action'; hash: string; kind: string; why: string }
  | { type: 'head'; seq: number; hash: string }
  | { type: 'approve'; hash: string }
  | { type: 'policy'; hash: string }
  | { type: 'unknown'; raw: string };

export function parseMemo(s: string): ParsedMemo {
  let m = /^regent-policy:v1:([0-9a-f]{64})$/.exec(s);
  if (m) return { type: 'policy', hash: m[1]! };
  m = /^regent1:head:(\d+):([0-9a-f]{64})$/.exec(s);
  if (m) return { type: 'head', seq: Number(m[1]), hash: m[2]! };
  m = /^regent1:approve:([0-9a-f]{64})$/.exec(s);
  if (m) return { type: 'approve', hash: m[1]! };
  m = /^regent1:([0-9a-f]{64})\|([a-z]+)\|(.*)$/.exec(s);
  if (m) return { type: 'action', hash: m[1]!, kind: m[2]!, why: m[3]! };
  return { type: 'unknown', raw: s };
}
