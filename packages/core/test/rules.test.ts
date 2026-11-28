import { describe, it, expect } from 'vitest';
import { decodeProposalMessages, riskFlagsFor, classifyProposal, votingTimeLeftMs } from '../src/proposals.js';
import { rulesVote, rulesPay, type PolicyRulesView } from '../src/rules.js';
import { assessRestake } from '../src/rewards.js';
import { isValidQorAddress, isValidValidatorAddress } from '../src/chain.js';
import { toBech32 } from '@cosmjs/encoding';
import { randomBytes } from 'node:crypto';
import type { Proposal } from '../src/chain.js';

const RATE_LIMIT_MSG = { '@type': '/qorechain.ratelimit.v1.MsgAddRateLimit', chain: 'qorechain-diana', limit: '100' };
const STORE_MSG = { '@type': '/cosmos.wasm.v1.MsgStoreCode', code_id: '7', sender: 'qor1x' };
const SPEND_MSG = { '@type': '/cosmos.distribution.v1.MsgCommunityPoolSpend', recipient: 'qor1x', amount: [{ denom: 'uqor', amount: '1000000' }] };

function proposal(over: Partial<Proposal> = {}): Proposal {
  return {
    id: '47', status: 'PROPOSAL_STATUS_VOTING_PERIOD', title: 'Add IBC rate limits', summary: 'Adds rate limits for the new token.',
    metadata: '', messages: [RATE_LIMIT_MSG], voting_end_time: new Date(Date.now() + 3 * 3600_000).toISOString(),
    ...over,
  };
}

const policy: PolicyRulesView = {
  autoCategories: ['testnet_ratelimit_only'],
  allowOptions: ['yes', 'no', 'abstain'],
  payees: [{ alias: 'Rent', address: toBech32('qor', randomBytes(20)) }],
  softLimitUqor: 1_000_000n,
  validators: [],
  minRewardUqor: 100_000n,
  feeRatio: 20,
};

describe('proposals + rules engine', () => {
  it('classifies rate-limit-only proposals as auto', () => {
    const p = proposal();
    const d = decodeProposalMessages(p);
    expect(d).toHaveLength(1);
    expect(d[0].summary).toMatch(/rate limit/i);
    expect(classifyProposal(p, d)).toBe('testnet_ratelimit_only');
    expect(riskFlagsFor(p, d)).toContain('allowlist_change');
  });
  it('flags spend / store-code / breaker proposals as non-auto', () => {
    expect(classifyProposal(proposal({ messages: [SPEND_MSG] }), decodeProposalMessages(proposal({ messages: [SPEND_MSG] })))).toBe('other');
    const flags = riskFlagsFor(proposal({ messages: [SPEND_MSG] }), decodeProposalMessages(proposal({ messages: [SPEND_MSG] })));
    expect(flags).toContain('spends_funds');
    const storeFlags = riskFlagsFor(proposal({ messages: [STORE_MSG] }), decodeProposalMessages(proposal({ messages: [STORE_MSG] })));
    expect(storeFlags).toContain('contract_store');
  });
  it('rules vote YES only for auto categories, flags the rest', () => {
    expect(rulesVote(proposal(), policy)).toMatchObject({ action: 'vote', option: 'yes', clauses: ['G1'] });
    const v = rulesVote(proposal({ messages: [SPEND_MSG], title: 'Spend from the community pool' }), policy);
    expect(v.action).toBe('flag');
    expect((v as { clauses: string[] }).clauses).toContain('G2');
    const ending = proposal({ voting_end_time: new Date(Date.now() + 5 * 60_000).toISOString() });
    expect(rulesVote(ending, policy).action).toBe('skip');
  });
  it('votingTimeLeftMs returns null outside voting', () => {
    expect(votingTimeLeftMs(proposal({ status: 'PROPOSAL_STATUS_PASSED' }))).toBeNull();
    expect(votingTimeLeftMs(proposal())).toBeGreaterThan(0);
  });
  it('rules pay: exact match pays, alias mismatch / address mismatch / over-limit flags', () => {
    const payee = policy.payees[0];
    const seen = new Set<string>();
    expect(rulesPay({ id: 'r1', alias: 'Rent', address: payee.address, amountQor: '0.5' }, policy, seen)).toMatchObject({ action: 'pay' });
    expect(rulesPay({ id: 'r2', alias: 'Rent', address: payee.address, amountQor: '1.5' }, policy, seen).action).toBe('flag');
    expect(rulesPay({ id: 'r3', alias: 'Rent', address: toBech32('qor', randomBytes(20)), amountQor: '0.5' }, policy, seen).action).toBe('flag');
    expect(rulesPay({ id: 'r4', alias: 'Stranger', address: toBech32('qor', randomBytes(20)), amountQor: '0.5' }, policy, seen).action).toBe('flag');
    expect(rulesPay({ id: 'r1', alias: 'Rent', address: payee.address, amountQor: '0.5' }, policy, new Set(['r1'])).action).toBe('skip');
    expect(rulesPay({ id: 'r5', alias: 'Rent', address: payee.address, amountQor: 'abc' }, policy, seen).action).toBe('flag');
  });
  it('restake assessment respects min_reward and fee ratio', () => {
    expect(assessRestake(50_000n, 40_000n, 100_000n, 20).shouldRestake).toBe(false);
    expect(assessRestake(1_000_000n, 40_000n, 100_000n, 20).shouldRestake).toBe(true);
    expect(assessRestake(1_000_000n, 40_000n, 100_000n, 20).delegateUqor).toBe(980_000n);
    expect(assessRestake(500_000n, 40_000n, 100_000n, 20).shouldRestake).toBe(false); // 500k < 40k*20
  });
  it('bech32 validation accepts real prefixes and rejects the rest', () => {
    expect(isValidQorAddress(toBech32('qor', randomBytes(20)))).toBe(true);
    expect(isValidQorAddress('qor1notvalid')).toBe(false);
    expect(isValidQorAddress(toBech32('qorvaloper', randomBytes(20)))).toBe(false);
    expect(isValidQorAddress('0x1234')).toBe(false);
    expect(isValidValidatorAddress(toBech32('qorvaloper', randomBytes(20)))).toBe(true);
    expect(isValidValidatorAddress(toBech32('qor', randomBytes(20)))).toBe(false);
  });
});
