import { describe, expect, it } from 'vitest';
import { AGENT, AGENT_EVM, bech32ToHex, summarizeAgentTxs } from './stats';

const exec = (code: number, from: string, amount: string) => ({
  txhash: `H${code}${amount}`, height: '10', timestamp: '2026-12-02T13:00:00Z', code,
  tx: { body: { memo: 'regent1:abc', messages: [{ '@type': '/cosmos.authz.v1beta1.MsgExec', msgs: [{ '@type': '/cosmos.bank.v1beta1.MsgSend', from_address: from, amount: [{ denom: 'uqor', amount }] }] }] } },
  events: [{ type: 'pqc_hybrid_verify', attributes: [{ key: 'status', value: 'verified' }] }],
});

describe('/api/stats', () => {
  it('decodes the agent bech32 address to its EVM address', () => {
    expect(bech32ToHex(AGENT)).toBe(AGENT_EVM);
    expect(bech32ToHex('qor1tgrjesskedfhrxlycm8mwawsnwyyk6gmpysxq3')).toBeNull();
  });
  it('counts paid and chain-refused payments by code, and the owners behind them', () => {
    const s = summarizeAgentTxs([
      exec(0, 'qor1a', '50000'),
      exec(4, 'qor1b', '300000'),
      exec(5, 'qor1a', '600000'),
      { txhash: 'E', height: '9', timestamp: '2026-12-02T12:00:00Z', code: 0, tx: { body: { messages: [{ '@type': '/cosmos.evm.vm.v1.MsgEthereumTx' }] } }, events: [] },
    ], 4);
    expect(s.payments.paid).toBe(1);
    expect(s.payments.uqorPaid).toBe(50000);
    expect(s.payments.refusedByChain).toBe(2);
    expect(s.payments.refusedByCode).toEqual({ '4': 1, '5': 1 });
    expect(s.owners.sort()).toEqual(['qor1a', 'qor1b']);
    expect(s.hybridVerified).toBe(3);
    expect(s.anchorsEvm).toBe(1);
    expect(s.lastTx?.code).toBe(0);
    expect(s.lastTx?.kind).toBe('MsgExec');
  });
});
