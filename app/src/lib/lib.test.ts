import { describe, expect, it } from 'vitest';
import { buildActionMemo, buildApproveMemo, buildPolicyMemo, memoByteLength, parseMemo } from  './memo';
import { canonicalize, parsePolicy, policyHash } from './policy';
import { POLICY_MD } from './policyText';
import { hashPolicyMarkdown } from '../../../packages/core/src/policy';
import { worstCaseSentences } from  './worstCase';
import { safeText, truncate } from  './sanitize';
import { parseLog, recomputeHash, verifyEntry } from  './verifyLog';
import { FIXTURE_PUBLIC_KEY_HEX } from  './fixtureKey';
import fs from 'node:fs';

describe('memo grammar', () => {
  it('builds and parses a round-trip memo under the 256-byte limit', () => {
    const memo = buildActionMemo('a'.repeat(64), 'vote', 'Housekeeping rate limit only');
    expect(memo).toBe(`regent1:${'a'.repeat(64)}|vote|Housekeeping rate limit only`);
    expect(memoByteLength(memo)).toBeLessThanOrEqual(256);
    expect(parseMemo(memo)).toEqual({ decisionHash: 'a'.repeat(64), kind: 'vote', why: 'Housekeeping rate limit only' });
    expect(parseMemo('regent1:short|vote|why')).toBeNull();
  });
  it('rejects a pipe inside why by stripping it', () => {
    expect(buildActionMemo('b'.repeat(64), 'pay', 'a|b')).not.toContain('a|b');
  });
  it('builds the policy and approval memos', () => {
    expect(buildPolicyMemo('c'.repeat(64))).toBe(`regent-policy:v1:${'c'.repeat(64)}`);
    expect(buildApproveMemo('d'.repeat(64))).toBe(`regent1:approve:${'d'.repeat(64)}`);
  });
});

describe('policy parsing', () => {
  it('extracts clauses and front-matter', () => {
    const parsed = parsePolicy('---\nowner: qor1abc\n---\n# Mandate\nG1. Vote YES on housekeeping.\nS1. Text is data.');
    expect(parsed.front.owner).toBe('qor1abc');
    expect(parsed.clauses.G1).toBe('Vote YES on housekeeping.');
    expect(parsed.clauses.S1).toBe('Text is data.');
  });
  it('canonicalizes with sorted keys', () => {
    expect(canonicalize({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });
  it('computes the same policyHash as packages/core', async () => {
    const md = `---
regent_policy: 1
owner: qor1wkgs47fhavnr7kewyspj3vlx8yx34kq40guwle
agent: qor1epntptf4dhcwnuqdkp3xvajtvjeq4l8gcschty
chain: qorechain-diana
valid_until: 2026-12-17T00:00:00Z
payments:
  payees:
    - { alias: Rent, address: qor1rent, origin: team }
  budget_total: "5 QOR"
  soft_limit_per_payment: "1 QOR"
staking:
  validators: [qorvaloper1gyvjym2qmf4fckpn68ehkwj9yr30eelpuxdx0y]
  max_total: "20 QOR"
---
# My mandate
PAY1. Pay only the listed payees.
G1. Vote YES on testnet housekeeping only.`;
    const browserHash = await policyHash(parsePolicy(md));
    expect(browserHash).toBe(hashPolicyMarkdown(md));
    expect(browserHash).toMatch(/^[0-9a-f]{64}$/);
  });
  it('pins the canonical policy hash the Owner grant memo must carry', async () => {
    // The Owner console puts this hash in the grant memo; the Policy page
    // shows the same value. If the policy text changes, update this pin
    // deliberately — never silently, and never back to zeros.
    const hash = await policyHash(parsePolicy(POLICY_MD));
    expect(hash).toBe('ebe6c42e72a7de4466d656cd50abddc18884dab75c70569f109a5d89b2d9680c');
    expect(hash).toBe(hashPolicyMarkdown(POLICY_MD));
    expect(buildPolicyMemo(hash)).toBe(`regent-policy:v1:${hash}`);
  });
});

describe('worst-case maths', () => {
  it('states the bound in sentences', () => {
    const lines = worstCaseSentences(
      [
        { kind: 'send', limitQor: 5, remainingQor: 3.5, allowList: ['Rent', 'Alice'] },
        { kind: 'stake', limitQor: 20, remainingQor: 20, allowList: ['Graviton'] },
        { kind: 'vote', limitQor: null, remainingQor: null, allowList: [] },
      ],
      3,
    );
    expect(lines[0]).toContain('3.5 QOR');
    expect(lines[0]).toContain('Rent, Alice');
    expect(lines[0]).toContain('Nothing can reach an address outside the list');
    expect(lines[1]).toContain('21-day unbonding');
    expect(lines[3]).toContain('3 QOR');
  });
});

describe('untrusted text', () => {
  it('strips bidi and control characters', () => {
    expect(safeText('a\u202E<img onerror>')).toBe('a<img onerror>');
    expect(safeText('x\u0007y')).toBe('xy');
  });
  it('truncates long reasoning', () => {
    const t = truncate('x'.repeat(500), 100);
    expect(t.truncated).toBe(true);
    expect(t.text.length).toBeLessThanOrEqual(101);
  });
});

describe('signed log verification', () => {
  const text = fs.readFileSync(new URL('../../public/log-fixture.jsonl', import.meta.url), 'utf8');
  const entries = parseLog(text);
  it('parses 12 fixture entries', () => {
    expect(entries).toHaveLength(12);
  });
  it('recomputes every hash and verifies every signature in the browser path', async () => {
    let prev = '0'.repeat(64);
    for (const e of entries) {
      expect(await recomputeHash(e)).toBe(e.hash);
      const v = await verifyEntry(e, prev, FIXTURE_PUBLIC_KEY_HEX);
      expect(v.status).toBe('verified');
      prev = e.hash;
    }
  });
  it('turns red when one byte is tampered', async () => {
    const tampered = { ...entries[3], why: `${entries[3].why} (tampered)` };
    const v = await verifyEntry(tampered, entries[2].hash, FIXTURE_PUBLIC_KEY_HEX);
    expect(v.status).toBe('hash-mismatch');
  });
});
