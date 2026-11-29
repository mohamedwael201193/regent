import { describe, it, expect } from 'vitest';
import {
  T, ALLOWED_INNER, isDenied, sendAuth, stakeAuth, genericAuth,
  grantMsg, revokeMsg, execMsg, innerSend, innerDelegate, innerClaim,
  innerVote, innerVoteV1beta1, decode,
} from '../src/msgs.js';
import { Any } from 'cosmjs-types/google/protobuf/any';

const OWNER = 'qor1owner0000000000000000000000000000000aa';
const AGENT = 'qor1agent0000000000000000000000000000000bb';
const PAYEE = 'qor1payee0000000000000000000000000000000cc';
const VAL = 'qorvaloper1gyvjym2qmf4fckpn68ehkwj9yr30eelpuxdx0y';

describe('msgs', () => {
  it('sendAuth encodes spend limit + allow list and decodes back', () => {
    const a = sendAuth(5_000_000n, [PAYEE]);
    expect(a.typeUrl).toBe(T.SendAuthz);
    const d = decode.sendAuth(a.value as Uint8Array);
    expect(d.spendLimit[0].denom).toBe('uqor');
    expect(d.spendLimit[0].amount).toBe('5000000');
    expect(d.allowList).toEqual([PAYEE]);
  });
  it('stakeAuth encodes delegate-only + max tokens + validators', () => {
    const a = stakeAuth([VAL], 20_000_000n);
    expect(a.typeUrl).toBe(T.StakeAuthz);
    const d = decode.stakeAuth(a.value as Uint8Array);
    expect(d.authorizationType).toBe(1); // AUTHORIZATION_TYPE_DELEGATE
    expect(d.maxTokens?.amount).toBe('20000000');
    expect(d.allowList?.address).toEqual([VAL]);
  });
  it('genericAuth encodes the message type URL', () => {
    for (const t of [T.Claim, T.Vote]) {
      const a = genericAuth(t);
      expect(decode.genericAuth(a.value as Uint8Array).msg).toBe(t);
    }
  });
  it('grant/revoke/exec encode with exact type URLs', () => {
    const g = grantMsg(OWNER, AGENT, sendAuth(1000n, [PAYEE]), new Date('2026-12-17T00:00:00Z'));
    expect(g.typeUrl).toBe(T.Grant);
    const gd = decode.grant(g.value as Uint8Array);
    expect(gd.granter).toBe(OWNER);
    expect(gd.grantee).toBe(AGENT);
    expect(gd.grant?.expiration?.seconds).toBe(1797465600n); // 2026-12-17T00:00:00Z
    const r = revokeMsg(OWNER, AGENT, T.Send);
    expect(decode.revoke(r.value as Uint8Array).msgTypeUrl).toBe(T.Send);
    const e = execMsg(AGENT, [innerSend(OWNER, PAYEE, 500_000n)]);
    expect(e.typeUrl).toBe(T.Exec);
    const ed = decode.exec(e.value as Uint8Array);
    // MsgExec has no granter field: the granter is the outer tx signer.
    expect(ed.grantee).toBe(AGENT);
    expect(ed.msgs[0].typeUrl).toBe(T.Send);
  });
  it('inner messages carry the OWNER as from/delegator/voter, never the agent', () => {
    const s = decode.send((innerSend(OWNER, PAYEE, 500_000n).value as Uint8Array));
    expect(s.fromAddress).toBe(OWNER);
    expect(s.toAddress).toBe(PAYEE);
    expect(s.amount[0].amount).toBe('500000');
    const d = decode.delegate(innerDelegate(OWNER, VAL, 2_000_000n).value as Uint8Array);
    expect(d.delegatorAddress).toBe(OWNER);
    expect(d.validatorAddress).toBe(VAL);
    const c = decode.claim(innerClaim(OWNER, VAL).value as Uint8Array);
    expect(c.delegatorAddress).toBe(OWNER);
    const v = decode.vote(innerVote(OWNER, 53n, 'yes', 'regent1:meta').value as Uint8Array);
    expect(v.voter).toBe(OWNER);
    expect(v.proposalId).toBe(53n);
    expect(v.option).toBe(1);
    expect(v.metadata).toBe('regent1:meta');
    expect(innerVoteV1beta1(OWNER, 53n, 'no').typeUrl).toBe(T.VoteV1beta1);
  });
  it('ALLOWED_INNER is exactly the four agent actions', () => {
    expect([...ALLOWED_INNER].sort()).toEqual([T.Send, T.Delegate, T.Claim, T.Vote].sort());
  });
  it('denylist matches exact types and wildcard prefixes', () => {
    expect(isDenied('/cosmos.staking.v1beta1.MsgUndelegate')).toBe(true);
    expect(isDenied('/cosmos.staking.v1beta1.MsgBeginRedelegate')).toBe(true);
    expect(isDenied('/cosmos.distribution.v1beta1.MsgSetWithdrawAddress')).toBe(true);
    expect(isDenied('/ibc.applications.transfer.v1.MsgTransfer')).toBe(true);
    expect(isDenied('/qorechain.crossvm.v1.MsgCrossVMCall')).toBe(true);
    expect(isDenied('/qorechain.pqc.v1.MsgRotatePQCKey')).toBe(true);
    expect(isDenied('/qorechain.pqc.v1.MsgRegisterPQCKeyV2')).toBe(true);
    expect(isDenied('/qorechain.abstractaccount.v1.MsgRegisterAuthenticator')).toBe(true);
    expect(isDenied('/cosmos.authz.v1beta1.MsgGrant')).toBe(true);
    expect(isDenied(T.Send)).toBe(false);
    expect(isDenied(T.Vote)).toBe(false);
    expect(isDenied('/cosmos.gov.v1.MsgVote')).toBe(false);
  });
  it('Any round-trips through protobuf', () => {
    const a = innerSend(OWNER, PAYEE, 1n);
    const back = Any.decode(Any.encode(a).finish());
    expect(back.typeUrl).toBe(T.Send);
  });
});
