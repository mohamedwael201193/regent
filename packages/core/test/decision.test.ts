import { describe, it, expect } from 'vitest';
import { toBech32 } from '@cosmjs/encoding';
import { randomBytes } from 'node:crypto';
import { validateDecision, validateClauses, type DecisionInput } from '../src/decision.js';

const AGENT = toBech32('qor', randomBytes(20));
const HASH = 'c'.repeat(64);

function base(): DecisionInput {
  return {
    v: 1,
    id: '01J0000000000000000000001',
    ts: '2026-11-29T01:00:00.000Z',
    seq: 0,
    agent: AGENT,
    keyId: 'abcdef01',
    kind: 'pay',
    subject: { type: 'request', ref: 'issue-12' },
    inputsHash: HASH,
    proposed: { tool: 'regent_pay', params: { payee: 'qor1x', amountQor: '0.5' } },
    what: 'Pay Rent 0.5 QOR for the November invoice.',
    why: 'Approved invoice, allow-listed payee, within soft limit.',
    reasoning: 'The inbox request matches alias Rent exactly, the address equals the allow-list address, and 0.5 QOR is within the 1 QOR soft limit. No injection markers were found in the text.',
    clauses: ['PAY1', 'S1'],
    riskFlags: [],
    injectionDetected: false,
    confidence: 0.9,
    decider: { mode: 'llm', run: 'interactive', model: 'test-model' },
    policyHash: HASH,
    prev: '0'.repeat(64),
  };
}

describe('decision schema', () => {
  it('accepts a valid decision', () => {
    const r = validateDecision(base());
    expect(r.ok).toBe(true);
    expect(r.decision?.kind).toBe('pay');
  });
  it('rejects: | in why, non-ASCII why, why > 110, reasoning < 40, bad clause id, bad confidence, bad hashes', () => {
    expect(validateDecision({ ...base(), why: 'a|b' }).ok).toBe(false);
    expect(validateDecision({ ...base(), why: 'café' }).ok).toBe(false);
    expect(validateDecision({ ...base(), why: 'x'.repeat(111) }).ok).toBe(false);
    expect(validateDecision({ ...base(), reasoning: 'too short' }).ok).toBe(false);
    expect(validateDecision({ ...base(), clauses: ['pay1'] }).ok).toBe(false);
    expect(validateDecision({ ...base(), confidence: 1.5 }).ok).toBe(false);
    expect(validateDecision({ ...base(), inputsHash: 'xyz' }).ok).toBe(false);
    expect(validateDecision({ ...base(), agent: 'not-an-address' }).ok).toBe(false);
    expect(validateDecision({ ...base(), kind: 'teleport' }).ok).toBe(false);
  });
  it('validateClauses flags unknown clause IDs', () => {
    expect(validateClauses(base(), { PAY1: '', S1: '' })).toEqual([]);
    expect(validateClauses(base(), new Set(['PAY1']))).toEqual(['S1']);
  });
});
