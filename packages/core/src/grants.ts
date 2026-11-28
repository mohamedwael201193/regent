// grants.ts — compile a parsed policy into the grant plan (plan 2.3),
// with compiler rules, worst-case sentences, diff vs on-chain grants.
import { parseQor, formatQor } from './units.js';
import { isValidQorAddress, isValidValidatorAddress, type Grant, type Validator } from './chain.js';
import { isDenied, T, sendAuth, stakeAuth, genericAuth, grantMsg, revokeMsg, type EncodeObject } from './msgs.js';
import { buildPolicyMemo } from './memo.js';
import type { ParsedPolicy } from './policy.js';

export interface ChainState {
  ownerBalanceUqor: bigint;
  ownerStakeUqor: bigint;
  validators: Pick<Validator, 'operator_address' | 'status' | 'jailed'>[];
  now?: Date;
}

export interface GrantPlan {
  owner: string;
  agent: string;
  expiry: Date;
  policyHash: string;
  memo: string;
  sendLimitUqor: bigint;
  sendAllowList: string[];
  stakeMaxUqor: bigint;
  stakeAllowList: string[];
  vote: boolean;
  allowOptions: string[];
  worstCase: string[];
  gas: bigint;
}

export const MAX_EXPIRY_DAYS = 30;
export const GRANT_GAS = 900_000n; // 4x MsgGrant; measured in PR1, refined after

/** Policy amounts are written as "5 QOR" / "0.1 QOR"; strip the unit suffix. */
export function parsePolicyAmount(s: string): bigint {
  return parseQor(s.trim().replace(/\s*QOR$/i, ''));
}

function frontOf(p: ParsedPolicy): Record<string, unknown> {
  return p.front;
}

export function compilePolicy(policy: ParsedPolicy, chain: ChainState, policyHashHex: string): GrantPlan {
  const f = frontOf(policy);
  const now = chain.now ?? new Date();
  const owner = f.owner as string;
  const agent = f.agent as string;
  if (!isValidQorAddress(owner)) throw new Error(`policy owner is not a valid qor1 address: ${owner}`);
  if (!isValidQorAddress(agent)) throw new Error(`policy agent is not a valid qor1 address: ${agent}`);
  if (owner === agent) throw new Error('owner and agent must differ');
  if (f.chain !== 'qorechain-diana') throw new Error(`policy chain must be qorechain-diana, got ${f.chain}`);

  const validUntil = new Date(f.valid_until as string);
  if (Number.isNaN(validUntil.getTime())) throw new Error('valid_until is not a date');
  if (validUntil <= now) throw new Error('valid_until must be in the future');
  if (validUntil.getTime() - now.getTime() > MAX_EXPIRY_DAYS * 86400_000) {
    throw new Error('expiry must be at most 30 days from signing');
  }

  const payments = f.payments as { payees?: { alias: string; address: string }[]; budget_total?: string; soft_limit_per_payment?: string };
  const payees = payments?.payees ?? [];
  if (payees.length === 0) throw new Error('policy must list at least one payee');
  if (payees.length > 8) throw new Error('at most 8 payees');
  const sendAllowList: string[] = [];
  for (const p of payees) {
    if (!isValidQorAddress(p.address)) throw new Error(`payee ${p.alias} is not a valid qor1 address: ${p.address}`);
    if (p.address === owner || p.address === agent) throw new Error(`payee ${p.alias} must not be owner/agent`);
    sendAllowList.push(p.address);
  }
  const sendLimitUqor = parsePolicyAmount(String(payments?.budget_total ?? '0'));
  if (sendLimitUqor <= 0n) throw new Error('budget_total must be > 0');
  if (sendLimitUqor > chain.ownerBalanceUqor) throw new Error('budget_total exceeds owner liquid balance');

  const staking = f.staking as { validators?: string[]; max_total?: string };
  const stakeAllowList = staking?.validators ?? [];
  if (stakeAllowList.length === 0 || stakeAllowList.length > 4) throw new Error('staking.validators must list 1-4 validators');
  for (const v of stakeAllowList) {
    if (!isValidValidatorAddress(v)) throw new Error(`validator is not a valid qorvaloper1 address: ${v}`);
    const onChain = chain.validators.find((x) => x.operator_address === v);
    if (!onChain) throw new Error(`validator not found on chain: ${v}`);
    if (onChain.status !== 'BOND_STATUS_BONDED') throw new Error(`validator not bonded: ${v}`);
    if (onChain.jailed) throw new Error(`validator jailed: ${v}`);
  }
  const stakeMaxUqor = parsePolicyAmount(String(staking?.max_total ?? '0'));
  if (stakeMaxUqor <= 0n) throw new Error('max_total must be > 0');

  const gov = f.governance as { vote?: boolean; allow_options?: string[] };
  const allowOptions = gov?.allow_options ?? [];
  for (const o of allowOptions) {
    if (!['yes', 'no', 'abstain', 'no_with_veto'].includes(o)) throw new Error(`bad vote option: ${o}`);
  }
  if (allowOptions.includes('no_with_veto')) {
    // Veto needs an explicit owner line; the default policy forbids it (G4).
    if (!policy.clauses.G4?.includes('NO_WITH_VETO')) throw new Error('no_with_veto needs an explicit owner line in the policy');
  }

  const aliases = payees.map((p) => p.alias).join(', ');
  const worstCase = [
    `Payments: at most ${formatQor(sendLimitUqor)} QOR in total, only to ${aliases}.`,
    `Staking: at most ${formatQor(stakeMaxUqor)} QOR with ${stakeAllowList.join(', ')} (21-day unbonding).`,
    `Votes: the agent can cast or flip votes as you until you revote; ${allowOptions.join('/')} only.`,
    `Fees: at most the agent fee float.`,
    `Everything expires ${validUntil.toISOString()}; revoke any time, effective the next block.`,
  ];
  return {
    owner,
    agent,
    expiry: validUntil,
    policyHash: policyHashHex,
    memo: buildPolicyMemo(policyHashHex),
    sendLimitUqor,
    sendAllowList,
    stakeMaxUqor,
    stakeAllowList,
    vote: gov?.vote === true,
    allowOptions,
    worstCase,
    gas: GRANT_GAS,
  };
}

export function buildGrantTx(plan: GrantPlan): { msgs: EncodeObject[]; memo: string; gas: bigint } {
  const msgs: EncodeObject[] = [
    grantMsg(plan.owner, plan.agent, sendAuth(plan.sendLimitUqor, plan.sendAllowList), plan.expiry),
    grantMsg(plan.owner, plan.agent, stakeAuth(plan.stakeAllowList, plan.stakeMaxUqor), plan.expiry),
    grantMsg(plan.owner, plan.agent, genericAuth(T.Claim), plan.expiry),
  ];
  if (plan.vote) msgs.push(grantMsg(plan.owner, plan.agent, genericAuth(T.Vote), plan.expiry));
  return { msgs, memo: plan.memo, gas: plan.gas };
}

export function buildRevokeAll(owner: string, agent: string): EncodeObject[] {
  return [T.Send, T.Delegate, T.Claim, T.Vote].map((t) => revokeMsg(owner, agent, t));
}

export function describeGrant(g: Grant): string {
  const a = g.authorization;
  switch (a['@type']) {
    case T.SendAuthz: {
      const limit = (a.spend_limit as { amount?: string }[] | undefined)?.[0]?.amount;
      const allow = (a.allow_list as string[] | undefined)?.join(', ') ?? '';
      if (limit === undefined) return `may send to ${allow} (limit unreadable)`;
      return `may send up to ${formatQor(BigInt(limit))} QOR in total to ${allow}`;
    }
    case T.StakeAuthz: {
      const max = (a.max_tokens as { amount?: string } | undefined)?.amount;
      const allow = ((a.allow_list as { address?: string[] } | undefined)?.address ?? []).join(', ');
      if (max === undefined) return `may stake with ${allow} (limit unreadable)`;
      return `may stake up to ${formatQor(BigInt(max))} QOR with ${allow}`;
    }
    case T.GenericAuthz:
      return `may execute ${String(a.msg ?? '')}`;
    default:
      return `unknown authorization ${a['@type']}`;
  }
}

/** Diff a plan against grants currently on chain; returns human sentences. */
export function diffPlan(plan: GrantPlan, onChain: Grant[]): string[] {
  const out: string[] = [];
  const byType = new Map(onChain.map((g) => [g.authorization['@type'], g]));
  const want: [string, string][] = [
    [T.SendAuthz, `SendAuthorization ${formatQor(plan.sendLimitUqor)} QOR to ${plan.sendAllowList.length} payee(s)`],
    [T.StakeAuthz, `StakeAuthorization ${formatQor(plan.stakeMaxUqor)} QOR with ${plan.stakeAllowList.length} validator(s)`],
    [T.GenericAuthz, 'GenericAuthorization (claim/vote)'],
  ];
  for (const [type, desc] of want) {
    const g = byType.get(type);
    if (!g) out.push(`MISSING on chain: ${desc}`);
    else {
      const exp = new Date(g.expiration);
      if (exp < plan.expiry) out.push(`EXPIRY DIFFERS on chain for ${type}: on-chain ${exp.toISOString()}, plan ${plan.expiry.toISOString()}`);
    }
  }
  for (const g of onChain) {
    if (isDenied(g.authorization['@type'])) out.push(`DENYLISTED grant on chain: ${g.authorization['@type']}`);
  }
  return out;
}
