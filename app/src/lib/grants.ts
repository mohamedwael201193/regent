/** Real authz message builders for the Owner console (plan §2.3).
 *  Uses @qorechain/sdk msg builders + cosmjs-types encodings.
 *  One grant exists per (granter, grantee, msg type); a second MsgGrant of
 *  the same type REPLACES it. */
import { SendAuthorization } from 'cosmjs-types/cosmos/bank/v1beta1/authz';
import { StakeAuthorization } from 'cosmjs-types/cosmos/staking/v1beta1/authz';
import { GenericAuthorization } from 'cosmjs-types/cosmos/authz/v1beta1/authz';
import { Any } from 'cosmjs-types/google/protobuf/any';
import { Timestamp } from 'cosmjs-types/google/protobuf/timestamp';

export type EncodeObject = { typeUrl: string; value: unknown };

const UQOR = 'uqor';
const SEND_TYPE = '/cosmos.bank.v1beta1.SendAuthorization';
const STAKE_TYPE = '/cosmos.staking.v1beta1.StakeAuthorization';
const GENERIC_TYPE = '/cosmos.authz.v1beta1.GenericAuthorization';

function toTimestamp(date: Date): Timestamp {
  const seconds = BigInt(Math.floor(date.getTime() / 1000));
  return { seconds, nanos: (date.getTime() % 1000) * 1_000_000 };
}

function packAuthorization(typeUrl: string, value: Uint8Array): Any {
  return { typeUrl, value };
}

export interface MandateInput {
  owner: string;
  agent: string;
  payees: string[];
  sendLimitQor: number;
  validators: string[];
  stakeMaxQor: number;
  validUntil: Date;
}

/** The four MsgGrant messages for "Let Regent act" (one tx). */
export function buildGrantMsgs(m: MandateInput, msg: { authz: { grant: (v: unknown) => EncodeObject } }): EncodeObject[] {
  const expiry = toTimestamp(m.validUntil);
  const sendAuth = packAuthorization(
    SEND_TYPE,
    SendAuthorization.encode({
      spendLimit: [{ denom: UQOR, amount: String(Math.round(m.sendLimitQor * 1_000_000)) }],
      allowList: m.payees,
    }).finish(),
  );
  const stakeAuth = packAuthorization(
    STAKE_TYPE,
    StakeAuthorization.encode({
      allowList: { address: m.validators },
      maxTokens: { denom: UQOR, amount: String(Math.round(m.stakeMaxQor * 1_000_000)) },
      authorizationType: 1, // AUTHORIZATION_TYPE_DELEGATE
    }).finish(),
  );
  const claimAuth = packAuthorization(
    GENERIC_TYPE,
    GenericAuthorization.encode({ msg: '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward' }).finish(),
  );
  const voteAuth = packAuthorization(
    GENERIC_TYPE,
    GenericAuthorization.encode({ msg: '/cosmos.gov.v1.MsgVote' }).finish(),
  );
  const grant = (authorization: Any) => msg.authz.grant({ granter: m.owner, grantee: m.agent, grant: { authorization, expiration: expiry } });
  return [grant(sendAuth), grant(stakeAuth), grant(claimAuth), grant(voteAuth)];
}

export function buildRevokeMsgs(
  owner: string,
  agent: string,
  msgTypes: string[],
  msg: { authz: { revoke: (v: unknown) => EncodeObject } },
): EncodeObject[] {
  return msgTypes.map((typeUrl) => msg.authz.revoke({ granter: owner, grantee: agent, msgTypeUrl: typeUrl }));
}

export const GRANT_MSG_TYPES = [
  '/cosmos.bank.v1beta1.MsgSend',
  '/cosmos.staking.v1beta1.MsgDelegate',
  '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward',
  '/cosmos.gov.v1.MsgVote',
];

/** Owner-signed native MsgSend (escalation approval, plan D8). The memo
 *  `regent1:approve:<hash>` goes on the transaction, not the message. */
export function buildApproveSend(
  owner: string,
  toAddress: string,
  amountUqor: bigint,
  msg: { bank: { send: (v: unknown) => EncodeObject } },
): EncodeObject {
  return msg.bank.send({ fromAddress: owner, toAddress, amount: [{ denom: UQOR, amount: amountUqor.toString() }] });
}

export function buildPolicyMemo(policyHash: string): string {
  return `regent-policy:v1:${policyHash}`;
}
