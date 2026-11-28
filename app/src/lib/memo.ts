/** Memo grammar (plan §2.5, §3.3). Memos stay under the 256-char chain limit. */

export function buildActionMemo(decisionHash: string, kind: string, why: string): string {
  const cleanWhy = why.replace(/\|/g, ' ').slice(0, 110);
  return `regent1:${decisionHash}|${kind}|${cleanWhy}`;
}

export function buildPolicyMemo(policyHash: string): string {
  return `regent-policy:v1:${policyHash}`;
}

export function buildApproveMemo(decisionHash: string): string {
  return `regent1:approve:${decisionHash}`;
}

export function parseMemo(memo: string): { decisionHash: string; kind: string; why: string } | null {
  const m = /^regent1:([0-9a-f]{64})\|([a-z]+)\|(.{1,110})$/.exec(memo);
  if (!m) return null;
  return { decisionHash: m[1], kind: m[2], why: m[3] };
}

export function memoByteLength(memo: string): number {
  return new TextEncoder().encode(memo).length;
}
