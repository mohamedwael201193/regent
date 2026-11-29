// msgs.ts — type URLs and builders. Encodings use cosmjs-types 0.11.0
// directly (same bytes the SDK helpers produce), so builders are unit
// testable offline and decode back to the exact type URLs.
import { Any } from 'cosmjs-types/google/protobuf/any';
import { SendAuthorization } from 'cosmjs-types/cosmos/bank/v1beta1/authz';
import { MsgSend } from 'cosmjs-types/cosmos/bank/v1beta1/tx';
import { StakeAuthorization, AuthorizationType } from 'cosmjs-types/cosmos/staking/v1beta1/authz';
import { MsgDelegate } from 'cosmjs-types/cosmos/staking/v1beta1/tx';
import { MsgWithdrawDelegatorReward } from 'cosmjs-types/cosmos/distribution/v1beta1/tx';
import { MsgVote } from 'cosmjs-types/cosmos/gov/v1/tx';
import { VoteOption } from 'cosmjs-types/cosmos/gov/v1/gov';
import { MsgVote as MsgVoteV1beta1 } from 'cosmjs-types/cosmos/gov/v1beta1/tx';
import { GenericAuthorization } from 'cosmjs-types/cosmos/authz/v1beta1/authz';
import { MsgGrant, MsgRevoke, MsgExec } from 'cosmjs-types/cosmos/authz/v1beta1/tx';
import { Timestamp } from 'cosmjs-types/google/protobuf/timestamp';

export const T = {
  Send: '/cosmos.bank.v1beta1.MsgSend',
  Delegate: '/cosmos.staking.v1beta1.MsgDelegate',
  Claim: '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward',
  Vote: '/cosmos.gov.v1.MsgVote',
  VoteV1beta1: '/cosmos.gov.v1beta1.MsgVote',
  Grant: '/cosmos.authz.v1beta1.MsgGrant',
  Revoke: '/cosmos.authz.v1beta1.MsgRevoke',
  Exec: '/cosmos.authz.v1beta1.MsgExec',
  SendAuthz: '/cosmos.bank.v1beta1.SendAuthorization',
  StakeAuthz: '/cosmos.staking.v1beta1.StakeAuthorization',
  GenericAuthz: '/cosmos.authz.v1beta1.GenericAuthorization',
  GrantAllowance: '/cosmos.feegrant.v1beta1.MsgGrantAllowance',
  BasicAllowance: '/cosmos.feegrant.v1beta1.BasicAllowance',
} as const;

/** The whole agent surface: the only inner message types an agent may exec. */
export const ALLOWED_INNER = [T.Send, T.Delegate, T.Claim, T.Vote] as const;

/** Hard denylist (plan 2.3): never granted; enforced by the compiler. */
export const DENYLIST: string[] = [
  '/cosmos.staking.v1beta1.MsgUndelegate',
  '/cosmos.staking.v1beta1.MsgBeginRedelegate',
  '/cosmos.distribution.v1beta1.MsgSetWithdrawAddress',
  '/cosmos.bank.v1beta1.MsgMultiSend',
  '/ibc.applications.transfer.v1.MsgTransfer',
  '/qorechain.crossvm.v1.MsgCrossVMCall',
  '/cosmos.gov.v1.MsgSubmitProposal',
  '/cosmos.gov.v1.MsgDeposit',
  T.Grant,
  T.Revoke,
  T.Exec,
  '/qorechain.pqc.v1.',
  '/qorechain.abstractaccount.v1.',
  '/ethermint.evm.v1.MsgEthereumTx',
];

export function isDenied(typeUrl: string): boolean {
  return DENYLIST.some((d) => (d.endsWith('.') ? typeUrl.startsWith(d) : typeUrl === d));
}

function toAny(typeUrl: string, value: Uint8Array): Any {
  return Any.fromPartial({ typeUrl, value });
}

export function sendAuth(limitUqor: bigint, allow: string[]): Any {
  return toAny(
    T.SendAuthz,
    SendAuthorization.encode(
      SendAuthorization.fromPartial({
        spendLimit: [{ denom: 'uqor', amount: limitUqor.toString() }],
        allowList: allow,
      }),
    ).finish(),
  );
}

export function stakeAuth(allowVals: string[], maxUqor: bigint): Any {
  return toAny(
    T.StakeAuthz,
    StakeAuthorization.encode(
      StakeAuthorization.fromPartial({
        authorizationType: AuthorizationType.AUTHORIZATION_TYPE_DELEGATE,
        allowList: { address: allowVals },
        maxTokens: { denom: 'uqor', amount: maxUqor.toString() },
      }),
    ).finish(),
  );
}

export function genericAuth(msgTypeUrl: string): Any {
  return toAny(
    T.GenericAuthz,
    GenericAuthorization.encode(GenericAuthorization.fromPartial({ msg: msgTypeUrl })).finish(),
  );
}

export function toTimestamp(d: Date): Timestamp {
  return Timestamp.fromPartial({ seconds: BigInt(Math.floor(d.getTime() / 1000)), nanos: 0 });
}

export interface EncodeObject {
  typeUrl: string;
  value: Any | Uint8Array;
}

export function grantMsg(granter: string, grantee: string, auth: Any, expiry: Date): EncodeObject {
  return {
    typeUrl: T.Grant,
    value: MsgGrant.encode(
      MsgGrant.fromPartial({ granter, grantee, grant: { authorization: auth, expiration: toTimestamp(expiry) } }),
    ).finish(),
  };
}

export function revokeMsg(granter: string, grantee: string, msgTypeUrl: string): EncodeObject {
  return {
    typeUrl: T.Revoke,
    value: MsgRevoke.encode(MsgRevoke.fromPartial({ granter, grantee, msgTypeUrl })).finish(),
  };
}

export function innerSend(from: string, to: string, uqor: bigint): Any {
  return toAny(
    T.Send,
    MsgSend.encode(MsgSend.fromPartial({ fromAddress: from, toAddress: to, amount: [{ denom: 'uqor', amount: uqor.toString() }] })).finish(),
  );
}

export function innerDelegate(delegator: string, validator: string, uqor: bigint): Any {
  return toAny(
    T.Delegate,
    MsgDelegate.encode(MsgDelegate.fromPartial({ delegatorAddress: delegator, validatorAddress: validator, amount: { denom: 'uqor', amount: uqor.toString() } })).finish(),
  );
}

export function innerClaim(delegator: string, validator: string): Any {
  return toAny(
    T.Claim,
    MsgWithdrawDelegatorReward.encode(MsgWithdrawDelegatorReward.fromPartial({ delegatorAddress: delegator, validatorAddress: validator })).finish(),
  );
}

export type VoteOptionName = 'yes' | 'no' | 'abstain' | 'no_with_veto';
export const VOTE_OPTION_MAP: Record<VoteOptionName, VoteOption> = {
  yes: VoteOption.VOTE_OPTION_YES,
  abstain: VoteOption.VOTE_OPTION_ABSTAIN,
  no: VoteOption.VOTE_OPTION_NO,
  no_with_veto: VoteOption.VOTE_OPTION_NO_WITH_VETO,
};

export function innerVote(voter: string, proposalId: bigint, option: VoteOptionName, metadata: string): Any {
  return toAny(
    T.Vote,
    MsgVote.encode(MsgVote.fromPartial({ proposalId, voter, option: VOTE_OPTION_MAP[option], metadata })).finish(),
  );
}

export function innerVoteV1beta1(voter: string, proposalId: bigint, option: VoteOptionName): Any {
  return toAny(
    T.VoteV1beta1,
    MsgVoteV1beta1.encode(MsgVoteV1beta1.fromPartial({ proposalId, voter, option: VOTE_OPTION_MAP[option] })).finish(),
  );
}

/**
 * MsgExec: the grantee (agent) executes inner messages. There is NO granter
 * field in the proto — x/authz matches the grant by
 * (msg.signers[0], grantee, MsgTypeURL(msg)), i.e. the granter is whoever
 * SIGNS the outer tx. Do NOT add a granter parameter here: a 3-arg form
 * silently mis-encodes (the inner array lands in the wrong slot) and the
 * signer chokes with "object.msgs?.map is not a function" (seen in PR5).
 */
export function execMsg(grantee: string, inner: Any[]): EncodeObject {
  return {
    typeUrl: T.Exec,
    value: MsgExec.encode(MsgExec.fromPartial({ grantee, msgs: inner })).finish(),
  };
}

// Decoders (used by tests and the lab to verify builders round-trip).
export const decode = {
  send: (b: Uint8Array) => MsgSend.decode(b),
  sendAuth: (b: Uint8Array) => SendAuthorization.decode(b),
  stakeAuth: (b: Uint8Array) => StakeAuthorization.decode(b),
  genericAuth: (b: Uint8Array) => GenericAuthorization.decode(b),
  delegate: (b: Uint8Array) => MsgDelegate.decode(b),
  claim: (b: Uint8Array) => MsgWithdrawDelegatorReward.decode(b),
  vote: (b: Uint8Array) => MsgVote.decode(b),
  grant: (b: Uint8Array) => MsgGrant.decode(b),
  revoke: (b: Uint8Array) => MsgRevoke.decode(b),
  exec: (b: Uint8Array) => MsgExec.decode(b),
};
