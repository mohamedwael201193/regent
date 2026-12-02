import { describe, expect, it } from 'vitest';
import { judgeAgentKem, judgeAgentKey, judgeAnchored, judgeNoWidening, judgePayeeLists, judgeSmartRule, judgeWindow , judgePqGate } from './guarantees';
import { keccakB64 } from './mandateGate';

const send = (allow: string[], exp = '2099-01-01T00:00:00Z', granter = 'qor1a') => ({
  granter, expiration: exp,
  authorization: { '@type': '/cosmos.bank.v1beta1.SendAuthorization', spend_limit: [{ denom: 'uqor', amount: '1' }], allow_list: allow },
});

describe('live guarantees: judged from chain answers', () => {
  it('agent key needs ML-DSA-87 with possession proven', () => {
    expect(judgeAgentKey({ found: true, account: { algorithm_name: 'dilithium5', key_type: 'hybrid', possession_proven: true } }).status).toBe('proven');
    expect(judgeAgentKey({ found: true, account: { algorithm_name: 'dilithium5', possession_proven: false } }).status).toBe('failed');
    expect(judgeAgentKey({ found: false }).status).toBe('failed');
  });
  it('KEM key must be algorithm 2 with 1,568 bytes', () => {
    const key = btoa(String.fromCharCode(...new Uint8Array(1568)));
    expect(judgeAgentKem({ found: true, key: { algorithm_id: 2, public_key: key } }).status).toBe('proven');
    expect(judgeAgentKem({ found: true, key: { algorithm_id: 2, public_key: key.slice(0, 100) } }).status).toBe('failed');
  });
  it('every payment grant needs a payee list, a cap and a future expiry', () => {
    expect(judgePayeeLists([send(['qor1p']), send(['qor1q'], undefined, 'qor1b')]).detail).toMatch(/2 payment grants from 2 owners, 2 payees/);
    expect(judgePayeeLists([send([])]).status).toBe('failed');
    expect(judgePayeeLists([send(['qor1p'], '2000-01-01T00:00:00Z')]).status).toBe('failed');
    expect(judgePayeeLists([]).status).toBe('proven');
  });
  it('no grant may widen anything', () => {
    const vote = { expiration: '2099-01-01T00:00:00Z', authorization: { '@type': '/cosmos.authz.v1beta1.GenericAuthorization', msg: '/cosmos.gov.v1.MsgVote' } };
    const grantPower = { expiration: '2099-01-01T00:00:00Z', authorization: { '@type': '/cosmos.authz.v1beta1.GenericAuthorization', msg: '/cosmos.authz.v1beta1.MsgGrant' } };
    const genericSend = { expiration: '2099-01-01T00:00:00Z', authorization: { '@type': '/cosmos.authz.v1beta1.GenericAuthorization', msg: '/cosmos.bank.v1beta1.MsgSend' } };
    expect(judgeNoWidening([send(['qor1p']), vote]).status).toBe('proven');
    expect(judgeNoWidening([grantPower]).status).toBe('failed');
    expect(judgeNoWidening([genericSend]).status).toBe('failed');
    expect(judgeNoWidening([{ ...vote, expiration: null }]).status).toBe('failed');
  });
  it('window must target DecisionLog only', () => {
    expect(judgeWindow({ found: true, live: true, allowed_targets: ['0x05b978b827050c1127ecb04e49f95b7bd364aa40'], validators: [], staking_validators: [], ibc_receivers: [] }).status).toBe('proven');
    expect(judgeWindow({ found: true, live: true, allowed_targets: ['0x05b978b827050c1127ecb04e49f95b7bd364aa40', '0x1111111111111111111111111111111111111111'] }).status).toBe('failed');
    expect(judgeWindow({ found: false }).status).toBe('proven');
  });
  it('smart-account rule and anchors', () => {
    expect(judgeSmartRule({ rules: [{ enabled: true, per_tx_limit: '50000', daily_limit: '200000' }] }).status).toBe('proven');
    expect(judgeSmartRule({ rules: [{ enabled: false, per_tx_limit: '50000', daily_limit: '200000' }] }).status).toBe('failed');
    expect(judgeSmartRule({}).status).toBe('unknown');
    expect(judgeAnchored(5, { seq: 4, hash: 'ab'.repeat(32) }, 'anchored').status).toBe('proven');
    expect(judgeAnchored(5, { seq: 4, hash: 'ab'.repeat(32) }, 'mismatch').status).toBe('failed');
    expect(judgeAnchored(5, null, null).status).toBe('unknown');
  });
});

describe('pqGate judge', () => {
  const keyB64 = btoa('k'.repeat(2592));
  const g = { pkHash: keccakB64(keyB64), nonce: 1, perTxUqor: 50_000n, payees: 1 };
  const ok = ['reverted', 'reverted', 'success', 'reverted'] as const;
  it('proven when bound to the x/pqc key, a policy is accepted and every recorded attempt matches', () => {
    expect(judgePqGate(g, keyB64, [...ok]).status).toBe('proven');
  });
  it('failed when the gate holds another key', () => {
    expect(judgePqGate({ ...g, pkHash: '00'.repeat(32) }, keyB64, [...ok]).status).toBe('failed');
  });
  it('failed when a refused attempt was in fact accepted', () => {
    expect(judgePqGate(g, keyB64, ['success', 'reverted', 'success', 'reverted']).status).toBe('failed');
  });
  it('unknown when the key or a receipt cannot be read', () => {
    expect(judgePqGate(g, undefined, [...ok]).status).toBe('unknown');
    expect(judgePqGate(g, keyB64, ['reverted', null, 'success', 'reverted']).status).toBe('unknown');
  });
});
