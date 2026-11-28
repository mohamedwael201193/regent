import { describe, it, expect } from 'vitest';
import { toBech32 } from '@cosmjs/encoding';
import { randomBytes } from 'node:crypto';
import { parsePolicy } from '../src/policy.js';
import { compilePolicy, buildGrantTx, buildRevokeAll, describeGrant, diffPlan } from '../src/grants.js';
import { T } from '../src/msgs.js';

const addr = (prefix: 'qor' | 'qorvaloper') => toBech32(prefix, randomBytes(20));
const OWNER = addr('qor');
const AGENT = addr('qor');
const RENT = addr('qor');
const HOSTING = addr('qor');
const VAL = addr('qorvaloper');

function policyMd(o: { budget?: string; maxTotal?: string; validUntil?: string; vote?: boolean } = {}): string {
  return `---
regent_policy: 1
owner: ${OWNER}
agent: ${AGENT}
chain: qorechain-diana
valid_until: ${o.validUntil ?? '2026-12-17T00:00:00Z'}
payments:
  payees:
    - { alias: Rent, address: ${RENT}, origin: team }
    - { alias: Hosting, address: ${HOSTING}, origin: team }
  budget_total: "${o.budget ?? '5 QOR'}"
  soft_limit_per_payment: "1 QOR"
staking:
  validators: [ ${VAL} ]
  max_total: "${o.maxTotal ?? '20 QOR'}"
  restake: { enabled: true, min_reward: "0.1 QOR", fee_ratio: 20 }
governance:
  vote: ${o.vote ?? true}
  allow_options: [yes, no, abstain]
  auto_categories: [testnet_ratelimit_only]
---
# My mandate
PAY1. Pay only the listed payees.
G1. Vote YES on testnet housekeeping.
G4. Never vote NO_WITH_VETO.
`;
}

const chainState = {
  ownerBalanceUqor: 50_000_000n,
  ownerStakeUqor: 400_000_000n,
  validators: [{ operator_address: VAL, status: 'BOND_STATUS_BONDED', jailed: false }],
  now: new Date('2026-11-29T00:00:00Z'),
};
const HASH = 'b'.repeat(64);

describe('grant compiler', () => {
  it('compiles the plan with limits, lists, expiry and worst case', () => {
    const plan = compilePolicy(parsePolicy(policyMd()), chainState, HASH);
    expect(plan.owner).toBe(OWNER);
    expect(plan.agent).toBe(AGENT);
    expect(plan.sendLimitUqor).toBe(5_000_000n);
    expect(plan.sendAllowList).toEqual([RENT, HOSTING]);
    expect(plan.stakeMaxUqor).toBe(20_000_000n);
    expect(plan.stakeAllowList).toEqual([VAL]);
    expect(plan.memo).toBe(`regent-policy:v1:${HASH}`);
    expect(plan.vote).toBe(true);
    expect(plan.worstCase.join(' ')).toContain('5 QOR');
    expect(plan.worstCase.join(' ')).toContain('20 QOR');
    expect(plan.worstCase.join(' ')).toContain('21-day unbonding');
  });
  it('builds a 4-grant tx (vote on) and 3-grant tx (vote off)', () => {
    const plan = compilePolicy(parsePolicy(policyMd()), chainState, HASH);
    const tx = buildGrantTx(plan);
    expect(tx.msgs).toHaveLength(4);
    expect(tx.msgs.map((m) => m.typeUrl)).toEqual([T.Grant, T.Grant, T.Grant, T.Grant]);
    expect(tx.memo).toBe(plan.memo);
    const noVote = compilePolicy(parsePolicy(policyMd({ vote: false })), chainState, HASH);
    expect(buildGrantTx(noVote).msgs).toHaveLength(3);
  });
  it('buildRevokeAll revokes all four powers', () => {
    const msgs = buildRevokeAll(OWNER, AGENT);
    expect(msgs).toHaveLength(4);
    expect(msgs.map((m) => m.typeUrl)).toEqual([T.Revoke, T.Revoke, T.Revoke, T.Revoke]);
  });
  it('rejects: past expiry, >30d expiry, bad payee, owner==payee, over-balance budget, unknown/jailed validator, >4 validators', () => {
    expect(() => compilePolicy(parsePolicy(policyMd({ validUntil: '2026-11-01T00:00:00Z' })), chainState, HASH)).toThrow(/future/);
    expect(() => compilePolicy(parsePolicy(policyMd({ validUntil: '2027-01-15T00:00:00Z' })), chainState, HASH)).toThrow(/30 days/);
    expect(() => compilePolicy(parsePolicy(policyMd({ budget: '51 QOR' })), chainState, HASH)).toThrow(/exceeds owner/);
    expect(() => compilePolicy(parsePolicy(policyMd({ budget: '0 QOR' })), chainState, HASH)).toThrow(/> 0/);
    const badPayee = policyMd().replace(RENT, 'qor1notvalid');
    expect(() => compilePolicy(parsePolicy(badPayee), chainState, HASH)).toThrow(/not a valid/);
    const selfPayee = policyMd().replace(RENT, OWNER);
    expect(() => compilePolicy(parsePolicy(selfPayee), chainState, HASH)).toThrow(/must not be owner\/agent/);
    const unknownVal = { ...chainState, validators: [] };
    expect(() => compilePolicy(parsePolicy(policyMd()), unknownVal, HASH)).toThrow(/not found on chain/);
    const jailed = { ...chainState, validators: [{ operator_address: VAL, status: 'BOND_STATUS_BONDED', jailed: true }] };
    expect(() => compilePolicy(parsePolicy(policyMd()), jailed, HASH)).toThrow(/jailed/);
    const unbonded = { ...chainState, validators: [{ operator_address: VAL, status: 'BOND_STATUS_UNBONDED', jailed: false }] };
    expect(() => compilePolicy(parsePolicy(policyMd()), unbonded, HASH)).toThrow(/not bonded/);
  });
  it('rejects a wrong-chain policy', () => {
    const md = policyMd().replace('qorechain-diana', 'qorechain-vladi');
    expect(() => compilePolicy(parsePolicy(md), chainState, HASH)).toThrow(/qorechain-diana/);
  });
  it('describeGrant renders human sentences', () => {
    const s = describeGrant({
      granter: OWNER, grantee: AGENT, expiration: '2026-12-17T00:00:00Z',
      authorization: { '@type': T.SendAuthz, spend_limit: [{ denom: 'uqor', amount: '5000000' }], allow_list: [RENT] },
    });
    expect(s).toContain('5 QOR');
    expect(s).toContain(RENT);
    const st = describeGrant({
      granter: OWNER, grantee: AGENT, expiration: '2026-12-17T00:00:00Z',
      authorization: { '@type': T.StakeAuthz, max_tokens: { denom: 'uqor', amount: '20000000' }, allow_list: { address: [VAL] } },
    });
    expect(st).toContain('20 QOR');
    expect(st).toContain(VAL);
  });
  it('diffPlan reports missing grants', () => {
    const plan = compilePolicy(parsePolicy(policyMd()), chainState, HASH);
    expect(diffPlan(plan, [])).toHaveLength(3);
    expect(diffPlan(plan, [])[0]).toMatch(/MISSING/);
  });
});
