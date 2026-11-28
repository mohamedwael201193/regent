// Grant compilation (plan 2.3). Builds the four authz grants from the
// policy: Send (allow-list + cumulative spend limit), Stake (validator
// allow-list + max_tokens), Generic claim, Generic vote.
//
// Message building delegates to @regent/core (msgs.ts: sendAuth, stakeAuth,
// genericAuth, grantMsg, buildRevokeAll, buildPolicyMemo, DENYLIST,
// isDenied). This module keeps the MCP-facing compileGrantPlan API — same
// validation (expiry in future, at most 30 days) and same CLI sentences —
// so the CLI is unchanged. Full chain-state validation (budget vs owner
// balance, validators bonded) is core's compilePolicy; the CLI's grant
// apply path re-checks live balances via the adapter before signing.
import {
  buildPolicyMemo,
  buildRevokeAll,
  DENYLIST,
  genericAuth,
  grantMsg,
  isDenied,
  sendAuth,
  stakeAuth,
  T,
} from '@regent/core';
import { formatQor } from './amounts.js';
import type { PolicyInfo } from './context.js';

export { DENYLIST, isDenied };

export interface GrantPlan {
  memo: string;
  gas: bigint;
  msgs: Array<{ typeUrl: string; value: Record<string, unknown> }>;
  sentences: string[];
  worstCase: string;
  expiry: Date;
}

export function compileGrantPlan(policy: PolicyInfo, expiry?: Date): GrantPlan {
  const exp = expiry ?? new Date(policy.validUntil);
  if (Number.isNaN(exp.getTime())) throw new Error('policy valid_until is not a valid date');
  if (exp.getTime() <= Date.now()) throw new Error('grant expiry must be in the future');
  if (exp.getTime() - Date.now() > 30 * 24 * 3600_000) {
    throw new Error('grant expiry must be at most 30 days from signing');
  }
  const msgs = [
    grantMsg(policy.owner, policy.agent, sendAuth(policy.budgetTotalUqor, policy.payees.map((p) => p.address)), exp),
    grantMsg(policy.owner, policy.agent, stakeAuth(policy.validators, policy.maxTotalUqor), exp),
    grantMsg(policy.owner, policy.agent, genericAuth(T.Claim), exp),
    grantMsg(policy.owner, policy.agent, genericAuth(T.Vote), exp),
  ];
  const payeeNames = policy.payees.map((p) => p.alias).join(', ');
  const sentences = [
    `Regent may send up to ${formatQor(policy.budgetTotalUqor)} QOR in total to ${payeeNames} until ${exp.toISOString()}.`,
    `Regent may stake up to ${formatQor(policy.maxTotalUqor)} QOR with ${policy.validators.join(', ')} until ${exp.toISOString()}.`,
    'Regent may claim your staking rewards.',
    'Regent may vote in governance as you.',
  ];
  const worstCase =
    `Worst case with the agent key stolen: payments to the listed payees up to ` +
    `${formatQor(policy.budgetTotalUqor)} QOR total; staking up to ${formatQor(policy.maxTotalUqor)} QOR ` +
    `with the listed validators (21-day unbonding); votes cast or flipped until you revote; ` +
    `fees up to the agent float. Nothing can reach a non-allow-listed address.`;
  return {
    memo: buildPolicyMemo(policy.hash),
    gas: 900_000n,
    msgs: msgs as unknown as Array<{ typeUrl: string; value: Record<string, unknown> }>,
    sentences,
    worstCase,
    expiry: exp,
  };
}

export function buildRevokeAllMsgs(owner: string, agent: string): Array<unknown> {
  for (const msgTypeUrl of [T.Send, T.Delegate, T.Claim, T.Vote]) {
    if (isDenied(msgTypeUrl)) throw new Error(`refusing to build a denied grant: ${msgTypeUrl}`);
  }
  return buildRevokeAll(owner, agent);
}
