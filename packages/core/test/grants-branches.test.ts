import { describe, it, expect } from 'vitest';
import { toBech32 } from '@cosmjs/encoding';
import { randomBytes } from 'node:crypto';
import { parsePolicy } from '../src/policy.js';
import { compilePolicy, describeGrant, diffPlan } from '../src/grants.js';
import { T } from '../src/msgs.js';

const addr = (prefix: 'qor' | 'qorvaloper') => toBech32(prefix, randomBytes(20));
const OWNER = addr('qor');
const AGENT = addr('qor');
const RENT = addr('qor');
const VAL = addr('qorvaloper');
const HASH = 'e'.repeat(64);

const md = `---
regent_policy: 1
owner: ${OWNER}
agent: ${AGENT}
chain: qorechain-diana
valid_until: 2026-12-17T00:00:00Z
payments:
  payees:
    - alias: Rent
      address: ${RENT}
      origin: team
  budget_total: "5 QOR"
  soft_limit_per_payment: "1 QOR"
staking:
  validators: [ ${VAL} ]
  max_total: "20 QOR"
  restake: { enabled: true, min_reward: "0.1 QOR", fee_ratio: 20 }
governance:
  vote: true
  allow_options: [yes, no, abstain]
  auto_categories: [testnet_ratelimit_only]
---
# My mandate
PAY1. Pay only the listed payees.
G4. Never vote NO_WITH_VETO.
`;

const chainState = {
  ownerBalanceUqor: 50_000_000n,
  ownerStakeUqor: 0n,
  validators: [{ operator_address: VAL, status: 'BOND_STATUS_BONDED', jailed: false }],
  now: new Date('2026-11-29T00:00:00Z'),
};

describe('grants/policy branch fills', () => {
  it('parses block-style payee lists ("- alias: Rent" + continuation lines)', () => {
    const p = parsePolicy(md);
    const payments = p.front.payments as { payees: { alias: string; address: string; origin: string }[] };
    expect(payments.payees).toHaveLength(1);
    expect(payments.payees[0]).toEqual({ alias: 'Rent', address: RENT, origin: 'team' });
    const plan = compilePolicy(p, chainState, HASH);
    expect(plan.sendAllowList).toEqual([RENT]);
  });
  it('diffPlan reports expiry differences and denylisted on-chain grants', () => {
    const plan = compilePolicy(parsePolicy(md), chainState, HASH);
    const onChain = [
      { granter: OWNER, grantee: AGENT, expiration: '2026-12-01T00:00:00Z', authorization: { '@type': T.SendAuthz, spend_limit: [{ amount: '5000000' }], allow_list: [RENT] } },
      { granter: OWNER, grantee: AGENT, expiration: '2026-12-17T00:00:00Z', authorization: { '@type': '/cosmos.staking.v1beta1.MsgUndelegate' } },
    ];
    const diff = diffPlan(plan, onChain as never);
    expect(diff.some((d) => d.includes('EXPIRY DIFFERS'))).toBe(true);
    expect(diff.some((d) => d.includes('DENYLISTED'))).toBe(true);
    expect(diff.some((d) => d.includes('MISSING'))).toBe(true); // stake + generic missing
  });
  it('describeGrant falls back for unknown authorization types', () => {
    const s = describeGrant({
      granter: OWNER, grantee: AGENT, expiration: '2026-12-17T00:00:00Z',
      authorization: { '@type': '/example.v1.WeirdAuth' },
    });
    expect(s).toMatch(/unknown authorization/);
    const g = describeGrant({
      granter: OWNER, grantee: AGENT, expiration: '2026-12-17T00:00:00Z',
      authorization: { '@type': T.GenericAuthz, msg: T.Claim },
    });
    expect(g).toContain(T.Claim);
  });
  it('rejects no_with_veto without an explicit owner line (G4 absent)', () => {
    const noG4 = md.replace('G4. Never vote NO_WITH_VETO.\n', '').replace('[yes, no, abstain]', '[yes, no, abstain, no_with_veto]');
    expect(() => compilePolicy(parsePolicy(noG4), chainState, HASH)).toThrow(/explicit owner line/);
  });
});
