// Detector + watcher + units tests.
import { describe, expect, it } from 'vitest';
import { parseQor, formatQor, minFee } from '../src/amounts.js';
import { buildActionMemo, buildVoteMetadata, parseMemo } from '../src/realAdapter.js';
import { compileGrantPlan, isDenied } from '../src/grants.js';
import { detectUnlogged } from '../src/detector.js';
import { newWatchState, tickOnce } from '../src/watch.js';
import { createFakeContext } from './fakeContext.js';
import type { TxData } from '../src/context.js';

describe('amounts', () => {
  it('parses and formats QOR without floats', () => {
    expect(parseQor('5')).toBe(5_000_000n);
    expect(parseQor('0.5')).toBe(500_000n);
    expect(parseQor('0.000001')).toBe(1n);
    expect(formatQor(5_500_000n)).toBe('5.5');
    expect(formatQor(500_000n)).toBe('0.5');
    expect(() => parseQor('1.1234567')).toThrow();
    expect(() => parseQor('abc')).toThrow();
    expect(minFee(400_000n)).toBe(40_000n);
  });
});

describe('memo grammar', () => {
  it('builds and parses action memos, rejects bad input', () => {
    const hash = 'a'.repeat(64);
    const memo = buildActionMemo(hash, 'pay', 'hosting bill');
    expect(memo).toBe(`regent1:${hash}|pay|hosting bill`);
    expect(parseMemo(memo)).toEqual({ hash, kind: 'pay', why: 'hosting bill' });
    expect(parseMemo(`regent1:head:7:${hash}`)).toEqual({ head: true, seq: 7, hash });
    expect(parseMemo('hello')).toBeNull();
    expect(() => buildActionMemo('xyz', 'pay', 'x')).toThrow();
    const meta = buildVoteMetadata(hash, 'rate limit');
    expect(meta).toBe(`regent1:${hash}|vote|rate limit`);
    expect(meta.length).toBeLessThanOrEqual(255);
  });
});

describe('grant compiler', () => {
  it('compiles four grants with the policy memo and worst case', () => {
    const { policy } = createFakeContext();
    const plan = compileGrantPlan(policy);
    expect(plan.msgs).toHaveLength(4);
    expect(plan.memo).toBe(`regent-policy:v1:${policy.hash}`);
    expect(plan.sentences).toHaveLength(4);
    expect(plan.worstCase).toContain('Nothing can reach a non-allow-listed address');
    expect(plan.gas).toBe(900_000n);
  });

  it('refuses a 31-day expiry and the denylist', () => {
    const { policy } = createFakeContext();
    expect(() => compileGrantPlan(policy, new Date(Date.now() + 31 * 24 * 3600_000))).toThrow();
    expect(isDenied('/cosmos.staking.v1beta1.MsgUndelegate')).toBe(true);
    expect(isDenied('/qorechain.pqc.v1.MsgRotatePQCKey')).toBe(true);
    expect(isDenied('/cosmos.bank.v1beta1.MsgSend')).toBe(false);
  });
});

describe('detector', () => {
  function tx(hash: string, memo: string): TxData {
    return {
      hash,
      code: 0,
      memo,
      height: '1',
      signer: 'qor1agent',
      innerTypes: [],
      hybridVerified: true,
      rawLog: '',
      events: [],
    };
  }

  it('reports zero false positives for logged txs and flags unknown hashes', async () => {
    const { ctx, state } = createFakeContext();
    const { hash } = await ctx.decide({
      kind: 'pay',
      subject: { type: 'request', ref: 'req-1' },
      what: 'Pay Rent.',
      why: 'bill',
      reasoning: 'x'.repeat(50),
      clauses: ['PAY1'],
      riskFlags: [],
      injectionDetected: false,
      confidence: 0.9,
      deciderMode: 'llm',
    });
    state.txs.push(tx('A'.repeat(64), `regent1:${hash}|pay|bill`));
    state.txs.push(tx('B'.repeat(64), `regent1:${'f'.repeat(64)}|pay|bill`));
    state.txs.push(tx('C'.repeat(64), ''));
    const res = await detectUnlogged(ctx, { alert: false });
    expect(res.checked).toBe(3);
    expect(res.unlogged.map((u) => u.hash)).toEqual(['B'.repeat(64), 'C'.repeat(64)]);
  });
});

describe('detector anchors', () => {
  it('accepts a head memo that matches an anchor entry, flags one that does not', async () => {
    const { ctx, state } = createFakeContext();
    const head = 'a'.repeat(64);
    state.anchors.push({ anchorSeq: 1, head });
    const mk = (hash: string, memo: string) => ({
      hash, code: 0, memo, height: '1', signer: 'qor1agent', innerTypes: [], hybridVerified: true, rawLog: '', events: [],
    });
    state.txs.push(mk('D'.repeat(64), `regent1:head:1:${head}`));
    state.txs.push(mk('E'.repeat(64), `regent1:head:2:${'b'.repeat(64)}`));
    state.txs.push(mk('F'.repeat(64), `regent1:head:1:${'c'.repeat(64)}`));
    const res = await detectUnlogged(ctx, { alert: false });
    expect(res.unlogged.map((u) => u.hash)).toEqual(['E'.repeat(64), 'F'.repeat(64)]);
  });
});

describe('watcher tick', () => {
  it('flags a new voting proposal and writes a brief', async () => {
    const { ctx, state } = createFakeContext();
    const watchState = newWatchState();
    // skip the 10-min / 6-h / 30-min side paths so only the proposal path runs
    watchState.lastHealthMs = Date.now();
    watchState.lastDetectorMs = Date.now();
    watchState.lastAnchorMs = Date.now();
    watchState.lastPublishMs = Date.now();
    const before = state.decisions.size;
    await tickOnce(ctx, watchState);
    // one flag decision for proposal 60
    expect(state.decisions.size).toBe(before + 1);
    const flag = [...state.decisions.values()].find((d) => d.kind === 'flag');
    expect(flag?.subject.ref).toBe('60');
    expect(watchState.seenProposals.has(60)).toBe(true);
    expect(state.execCalls).toHaveLength(0);
  });

  it('auto-votes a rate-limit proposal after 20 minutes with no LLM decision', async () => {
    const { ctx, state } = createFakeContext();
    const watchState = newWatchState();
    watchState.lastHealthMs = Date.now();
    watchState.lastDetectorMs = Date.now();
    watchState.lastAnchorMs = Date.now();
    watchState.lastPublishMs = Date.now();
    await tickOnce(ctx, watchState);
    // simulate 21 minutes passing since the flag
    watchState.flaggedAt.set(60, Date.now() - 21 * 60_000);
    await tickOnce(ctx, watchState);
    expect(state.execCalls).toHaveLength(1);
    expect(state.execCalls[0]?.inner[0]?.typeUrl).toBe('/cosmos.gov.v1.MsgVote');
    const vote = [...state.decisions.values()].find((d) => d.kind === 'vote');
    expect(vote?.deciderMode).toBe('rules');
    expect(vote?.subject.ref).toBe('60');
  });

  it('does not auto-vote twice for the same proposal', async () => {
    const { ctx, state } = createFakeContext();
    const watchState = newWatchState();
    watchState.lastHealthMs = Date.now();
    watchState.lastDetectorMs = Date.now();
    watchState.lastAnchorMs = Date.now();
    watchState.lastPublishMs = Date.now();
    await tickOnce(ctx, watchState);
    watchState.flaggedAt.set(60, Date.now() - 21 * 60_000);
    await tickOnce(ctx, watchState);
    expect(state.execCalls).toHaveLength(1);
    await tickOnce(ctx, watchState);
    expect(state.execCalls).toHaveLength(1);
  });
});
