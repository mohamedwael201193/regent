// Grant compilation (plan 2.3). Builds the four authz grants from the
// compiled policy: Send (allow-list + cumulative spend limit), Stake
// (validator allow-list + max_tokens), Generic claim, Generic vote. The
// authorization values are encoded with cosmjs-types and wrapped as Any
// for the SDK's authz.grant builder.
//
// Hard denylist (never granted): MsgUndelegate, MsgBeginRedelegate,
// MsgSetWithdrawAddress, MsgMultiSend, IBC MsgTransfer, MsgCrossVMCall,
// MsgSubmitProposal, MsgDeposit, MsgGrant/MsgRevoke/MsgExec, any
// /qorechain.pqc.v1.* or /qorechain.abstractaccount.v1.* message, any EVM
// message. The compiler refuses any plan containing them.
import { GenericAuthorization } from 'cosmjs-types/cosmos/authz/v1beta1/authz';
import { SendAuthorization } from 'cosmjs-types/cosmos/bank/v1beta1/authz';
import { AuthorizationType, StakeAuthorization } from 'cosmjs-types/cosmos/staking/v1beta1/authz';
import { authz } from '@qorechain/sdk';
import { formatQor } from './amounts.js';
import type { PolicyInfo } from './context.js';

export const DENYLIST: readonly string[] = [
  '/cosmos.staking.v1beta1.MsgUndelegate',
  '/cosmos.staking.v1beta1.MsgBeginRedelegate',
  '/cosmos.distribution.v1beta1.MsgSetWithdrawAddress',
  '/cosmos.bank.v1beta1.MsgMultiSend',
  '/ibc.applications.transfer.v1.MsgTransfer',
  '/qorechain.crossvm.v1.MsgCrossVMCall',
  '/cosmos.gov.v1.MsgSubmitProposal',
  '/cosmos.gov.v1.MsgDeposit',
  '/cosmos.authz.v1beta1.MsgGrant',
  '/cosmos.authz.v1beta1.MsgRevoke',
  '/cosmos.authz.v1beta1.MsgExec',
];

export function isDenied(msgTypeUrl: string): boolean {
  if (DENYLIST.includes(msgTypeUrl)) return true;
  if (msgTypeUrl.startsWith('/qorechain.pqc.v1.')) return true;
  if (msgTypeUrl.startsWith('/qorechain.abstractaccount.v1.')) return true;
  if (msgTypeUrl.startsWith('/ethermint.evm.') || msgTypeUrl.includes('MsgEthereumTx')) return true;
  return false;
}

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
  const expiration = { seconds: BigInt(Math.floor(exp.getTime() / 1000)), nanos: 0 };

  const sendAuth = {
    typeUrl: '/cosmos.bank.v1beta1.SendAuthorization',
    value: SendAuthorization.encode({
      spendLimit: [{ denom: 'uqor', amount: policy.budgetTotalUqor.toString() }],
      allowList: policy.payees.map((p) => p.address),
    }).finish(),
  };
  const stakeAuth = {
    typeUrl: '/cosmos.staking.v1beta1.StakeAuthorization',
    value: StakeAuthorization.encode({
      maxTokens: { denom: 'uqor', amount: policy.maxTotalUqor.toString() },
      allowList: { address: policy.validators },
      authorizationType: AuthorizationType.AUTHORIZATION_TYPE_DELEGATE,
    }).finish(),
  };
  const claimAuth = {
    typeUrl: '/cosmos.authz.v1beta1.GenericAuthorization',
    value: GenericAuthorization.encode({
      msg: '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward',
    }).finish(),
  };
  const voteAuth = {
    typeUrl: '/cosmos.authz.v1beta1.GenericAuthorization',
    value: GenericAuthorization.encode({ msg: '/cosmos.gov.v1.MsgVote' }).finish(),
  };
  const msgs = [sendAuth, stakeAuth, claimAuth, voteAuth].map((a) =>
    authz.grant({
      granter: policy.owner,
      grantee: policy.agent,
      grant: { authorization: a, expiration },
    }),
  );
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
    memo: `regent-policy:v1:${policy.hash}`,
    gas: 900_000n,
    msgs: msgs as unknown as Array<{ typeUrl: string; value: Record<string, unknown> }>,
    sentences,
    worstCase,
    expiry: exp,
  };
}

export function buildRevokeAllMsgs(owner: string, agent: string): Array<unknown> {
  return [
    '/cosmos.bank.v1beta1.MsgSend',
    '/cosmos.staking.v1beta1.MsgDelegate',
    '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward',
    '/cosmos.gov.v1.MsgVote',
  ].map((msgTypeUrl) => {
    if (isDenied(msgTypeUrl)) throw new Error(`refusing to build a denied grant: ${msgTypeUrl}`);
    return authz.revoke({ granter: owner, grantee: agent, msgTypeUrl });
  });
}
