import { describe, it, expect } from 'vitest';
import { decodeMandate } from './mandateGate';

const word = (h: string) => h.replace(/^0x/, '').padStart(64, '0');
describe('decodeMandate', () => {
  it('reads key hash, nonce, both caps and the payee list from mandateOf', () => {
    const ret = [word('ab'.repeat(32)), word('1'), word((50_000).toString(16)), word((120_000).toString(16)), word('0'), word('0'), word((7 * 32).toString(16)), word('1'), word('d309cb445aea1cf3271b59f5830573408d9c7f9a')].join('');
    const d = decodeMandate(ret);
    expect(d.nonce).toBe(1);
    expect(d.perTxUqor).toBe(50_000n);
    expect(d.dailyUqor).toBe(120_000n);
    expect(d.payeesEvm).toEqual(['0xd309cb445aea1cf3271b59f5830573408d9c7f9a']);
  });
  it('an unbound owner decodes to a zero key hash and no payees', () => {
    const ret = [...Array(6).fill(word('0')), word((7 * 32).toString(16)), word('0')].join('');
    const d = decodeMandate(ret);
    expect(/^0+$/.test(d.pkHash)).toBe(true);
    expect(d.payeesEvm).toEqual([]);
  });
});
