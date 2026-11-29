import { describe, it, expect } from 'vitest';
import { qorechainRegistry } from '@qorechain/sdk';
import { genericAuth, grantMsg, sendAuth, stakeAuth, T } from '../src/msgs.js';
import { toSignable } from '../src/tx.js';

// Real SDK registry, no mocks. EthNativeSigner re-encodes every message with
// registry.encodeAsAny, so the object we hand it must round-trip to the exact
// bytes our builders produced. A raw Uint8Array does not (the chain then
// reports "authorization is nil").
describe('toSignable (real registry)', () => {
  const owner = 'qor1wfn3fmdjpnkp4z9lp0u6gc7d0gsg328sqyvnj4';
  const agent = 'qor1t4sruezfzpwt569tc6xwk8yc6es6ly4qel6gc9';
  const exp = new Date('2026-12-17T00:00:00Z');
  const reg = qorechainRegistry();
  const cases = [
    ['send', sendAuth(5_000_000n, [agent])],
    ['stake', stakeAuth(['qorvaloper1gyvjym2qmf4fckpn68ehkwj9yr30eelpuxdx0y'], 20_000_000n)],
    ['claim', genericAuth(T.Claim)],
    ['vote', genericAuth(T.Vote)],
  ] as const;
  for (const [name, auth] of cases) {
    it(`${name} grant re-encodes to identical bytes`, () => {
      const m = grantMsg(owner, agent, auth, exp);
      const any = reg.encodeAsAny(toSignable(m) as never);
      expect(any.typeUrl).toBe(T.Grant);
      expect(Buffer.from(any.value).toString('hex')).toBe(Buffer.from(m.value as Uint8Array).toString('hex'));
    });
  }
  it('rejects a type missing from the registry', () => {
    expect(() => toSignable({ typeUrl: '/nope.v1.Msg', value: new Uint8Array([1]) })).toThrow(/not in registry/);
  });
});
