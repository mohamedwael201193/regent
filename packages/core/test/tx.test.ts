import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  signAndBroadcast: vi.fn(),
  connect: vi.fn(),
}));
vi.mock('@cosmjs/stargate', () => ({
  StargateClient: { connect: mocks.connect },
}));
vi.mock('@qorechain/sdk', () => ({
  EthNativeSigner: class {
    constructor(
      public acc: unknown,
      public opts: unknown,
    ) {}
    signAndBroadcast = mocks.signAndBroadcast;
  },
  qorechainRegistry: () => ({
    lookupType: (url: string) =>
      url.startsWith('/cosmos.') ? { decode: (b: Uint8Array) => ({ decodedFrom: Array.from(b) }) } : undefined,
  }),
}));

import { sendTx } from '../src/tx.js';

const ACC = { cosmos: 'qor1agent0000000000000000000000000000000bb' } as never;
const MSGS = [{ typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: new Uint8Array([1, 2, 3]) }] as never;

function chainStub(account: unknown, tx: unknown) {
  return {
    rest: 'https://api-testnet.qore.host',
    rpc: 'https://rpc-testnet.qore.host',
    account: vi.fn(async () => account),
    tx: vi.fn(async () => tx),
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.connect.mockResolvedValue({});
});

describe('sendTx (mocked signer)', () => {
  it('broadcasts, polls, returns mined code 0 + gasUsed as string', async () => {
    mocks.signAndBroadcast.mockResolvedValue({ transactionHash: 'A'.repeat(64), gasUsed: 200000n });
    const chain = chainStub(
      { accountNumber: 42n, sequence: 7n, exists: true },
      { code: 0, height: '100', rawLog: 'ok' },
    );
    const r = await sendTx(chain, ACC, MSGS, { gas: 400_000n, memo: 'regent1:m' });
    expect(r).toMatchObject({ admitted: true, code: 0, hash: 'A'.repeat(64), gasUsed: '200000' });
    const call = mocks.signAndBroadcast.mock.calls[0][1];
    expect(call.chainId).toBe('qorechain-diana');
    expect(call.accountNumber).toBe(42n);
    expect(call.sequence).toBe(7n);
    expect(call.fee.amount[0].amount).toBe('40000'); // ceil(400000 * 0.1)
    expect(call.fee.gas).toBe('400000');
    expect(call.memo).toBe('regent1:m');
  });
  it('hands the signer decoded message objects, not raw bytes', async () => {
    mocks.signAndBroadcast.mockResolvedValue({ transactionHash: 'D'.repeat(64), gasUsed: 1n });
    const chain = chainStub({ accountNumber: 1n, sequence: 0n, exists: true }, { code: 0 });
    await sendTx(chain, ACC, MSGS, { gas: 100_000n });
    expect(mocks.signAndBroadcast.mock.calls[0][1].messages).toEqual([
      { typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: { decodedFrom: [1, 2, 3] } },
    ]);
  });
  it('passes feeGranter through', async () => {
    mocks.signAndBroadcast.mockResolvedValue({ transactionHash: 'B'.repeat(64), gasUsed: 1n });
    const chain = chainStub({ accountNumber: 1n, sequence: 0n, exists: true }, { code: 0 });
    await sendTx(chain, ACC, MSGS, { gas: 100_000n, feeGranter: 'qor1owner0000000000000000000000000000000aa' });
    expect(mocks.signAndBroadcast.mock.calls[0][1].fee.granter).toBe('qor1owner0000000000000000000000000000000aa');
  });
  it('mined failure returns admitted true with the non-zero code', async () => {
    mocks.signAndBroadcast.mockResolvedValue({ transactionHash: 'C'.repeat(64), gasUsed: 190000n });
    const chain = chainStub({ accountNumber: 1n, sequence: 0n, exists: true }, { code: 5, rawLog: 'unauthorized' });
    const r = await sendTx(chain, ACC, MSGS, { gas: 400_000n });
    expect(r).toMatchObject({ admitted: true, code: 5, rawLog: 'unauthorized' });
  });
  it('broadcast throw (admission rejection) returns admitted false, no hash', async () => {
    mocks.signAndBroadcast.mockRejectedValue(new Error('account sequence mismatch: wrong'));
    // First attempt throws sequence mismatch -> refetch (sequence 8) -> throws again with a different error.
    mocks.signAndBroadcast.mockRejectedValueOnce(new Error('account sequence mismatch'));
    const chain = chainStub({ accountNumber: 1n, sequence: 8n, exists: true }, null);
    mocks.signAndBroadcast.mockRejectedValue(new Error('insufficient funds'));
    const r = await sendTx(chain, ACC, MSGS, { gas: 400_000n });
    expect(r.admitted).toBe(false);
    expect(r.hash).toBeUndefined();
    expect(r.error).toMatch(/insufficient funds/);
  });
  it('sequence mismatch refetches once and retries', async () => {
    mocks.signAndBroadcast
      .mockRejectedValueOnce(new Error('account sequence mismatch, expected 9'))
      .mockResolvedValueOnce({ transactionHash: 'D'.repeat(64), gasUsed: 10n });
    const chain = chainStub({ accountNumber: 1n, sequence: 9n, exists: true }, { code: 0 });
    const r = await sendTx(chain, ACC, MSGS, { gas: 400_000n });
    expect(r).toMatchObject({ admitted: true, code: 0, hash: 'D'.repeat(64) });
    expect(mocks.signAndBroadcast).toHaveBeenCalledTimes(2);
    expect(mocks.signAndBroadcast.mock.calls[1][1].sequence).toBe(9n);
  });
  it('returns admitted:true with an error when the tx never appears (fast poll)', async () => {
    mocks.signAndBroadcast.mockResolvedValue({ transactionHash: 'E'.repeat(64) }); // no gasUsed
    const chain = chainStub({ accountNumber: 1n, sequence: 0n, exists: true }, null);
    (chain.tx as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const r = await sendTx(chain, ACC, MSGS, { gas: 400_000n, pollMs: 1, maxPolls: 3 });
    expect(r).toMatchObject({ admitted: true, hash: 'E'.repeat(64) });
    expect(r.error).toMatch(/not visible/);
    expect(r.code).toBeUndefined();
    expect(r.gasUsed).toBeUndefined();
  });
  it('missing account returns admitted false without signing', async () => {
    const chain = chainStub({ accountNumber: 0n, sequence: 0n, exists: false }, null);
    const r = await sendTx(chain, ACC, MSGS, { gas: 400_000n });
    expect(r).toMatchObject({ admitted: false });
    expect(r.error).toMatch(/does not exist/);
    expect(mocks.signAndBroadcast).not.toHaveBeenCalled();
  });
});
