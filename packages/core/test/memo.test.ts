import { describe, it, expect } from 'vitest';
import { buildActionMemo, buildPolicyMemo, buildHeadMemo, buildApproveMemo, parseMemo, MAX_MEMO_BYTES } from '../src/memo.js';

const HASH = 'a'.repeat(64);

describe('memo grammar', () => {
  it('builds action memos within the limit', () => {
    const m = buildActionMemo(HASH, 'pay', 'rent for May');
    expect(m).toBe(`regent1:${HASH}|pay|rent for May`);
    expect(new TextEncoder().encode(m).length).toBeLessThanOrEqual(MAX_MEMO_BYTES);
  });
  it('rejects | and non-ASCII in why, and why > 110 chars', () => {
    expect(() => buildActionMemo(HASH, 'pay', 'a|b')).toThrow();
    expect(() => buildActionMemo(HASH, 'pay', 'café')).toThrow();
    expect(() => buildActionMemo(HASH, 'pay', 'x'.repeat(111))).toThrow();
    expect(() => buildActionMemo('xyz', 'pay', 'ok')).toThrow();
    expect(() => buildActionMemo(HASH, 'Pay', 'ok')).toThrow();
  });
  it('builds policy/head/approve memos', () => {
    expect(buildPolicyMemo(HASH)).toBe(`regent-policy:v1:${HASH}`);
    expect(buildPolicyMemo(HASH).length).toBe(81); // "regent-policy:v1:" is 17 chars + 64 hex
    expect(buildHeadMemo(41, HASH)).toBe(`regent1:head:41:${HASH}`);
    expect(buildApproveMemo(HASH)).toBe(`regent1:approve:${HASH}`);
  });
  it('parses every memo form and rejects unknown ones', () => {
    expect(parseMemo(buildActionMemo(HASH, 'vote', 'rate limits only'))).toEqual({ type: 'action', hash: HASH, kind: 'vote', why: 'rate limits only' });
    expect(parseMemo(buildHeadMemo(3, HASH))).toEqual({ type: 'head', seq: 3, hash: HASH });
    expect(parseMemo(buildApproveMemo(HASH))).toEqual({ type: 'approve', hash: HASH });
    expect(parseMemo(buildPolicyMemo(HASH))).toEqual({ type: 'policy', hash: HASH });
    expect(parseMemo('hello world').type).toBe('unknown');
    expect(parseMemo('').type).toBe('unknown');
  });
});
