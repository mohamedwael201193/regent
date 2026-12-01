// The message thread checks: the row must agree with the text it stores, the
// sequence must run 1..n, each message must carry the hash of the one before it,
// the pair must be the owner and the agent identity account, the time must be
// current, and the signature is verified against the chain. verifyMessageWithChain
// is mocked here; the real call is exercised by scripts/verify-thread.mjs
// against Diana.
import { describe, expect, it, vi } from 'vitest';

const verifyMock = vi.fn();
vi.mock('@qorechain/qoresign/network', () => ({ verifyMessageWithChain: (...a: unknown[]) => verifyMock(...a) }));

import { checkRow, parseMessageText, parseThread, verifyThread, type MessageRow } from '../../api/src/messages';
// @ts-ignore -- plain ESM module shared with scripts/verify-thread.mjs
import { PREV_NONE, buildMessageText, hashText } from '../../packages/lab/message-thread.mjs';

const OWNER = 'qor17svwqrwp4ctw2d3mlvmeewwvgye7p5pem802ec';
const AGENT = 'qor1tgrjesskedfhrxlycm8mwawsnwyyk6gmpysxq2';
const ISSUED = '2026-12-01T17:18:35.345Z';

const text = (o: Partial<Record<string, string>> = {}) =>
  buildMessageText({
    thread: 'regent/owner-agent/1',
    from: OWNER,
    to: AGENT,
    seq: 1,
    prev: PREV_NONE,
    issuedAt: ISSUED,
    body: 'Hold the vote on 64.',
    ...o,
  });

const row = (o: Partial<MessageRow> = {}): MessageRow => ({
  thread: 'regent/owner-agent/1',
  seq: 1,
  prev: PREV_NONE,
  from: OWNER,
  to: AGENT,
  issuedAt: ISSUED,
  body: 'Hold the vote on 64.',
  text: text(),
  signature: { signatureType: 'ml-dsa-87-hybrid' },
  ...o,
});

describe('parseMessageText', () => {
  it('reads the nine lines in order', () => {
    expect(text().split('\n')).toHaveLength(9);
    const p = parseMessageText(text());
    expect(p.ok).toBe(true);
    if (p.ok) expect(p.fields.from).toBe(OWNER);
  });

  it('refuses a rearranged text', () => {
    const lines = text().split('\n');
    [lines[3], lines[4]] = [lines[4], lines[3]];
    expect(parseMessageText(lines.join('\n')).ok).toBe(false);
  });

  it('refuses another version, an empty body and a bad seq', () => {
    expect(parseMessageText(text().replace('version: 1', 'version: 2')).ok).toBe(false);
    expect(parseMessageText(text({ body: ' ' })).ok).toBe(false);
    expect(parseMessageText(text({ seq: 'x' })).ok).toBe(false);
  });

  it('refuses a prev that is neither none nor a sha256 hex', () => {
    expect(parseMessageText(text({ prev: 'abc' })).ok).toBe(false);
    expect(parseMessageText(text({ issuedAt: '2026-12-01 17:18:35' })).ok).toBe(false);
  });
});

describe('checkRow', () => {
  it('accepts a row that agrees with its text', () => {
    expect(checkRow(row(), 1)).toBeNull();
  });

  it('refuses a row whose body no longer matches the signed text', () => {
    expect(checkRow(row({ body: 'Pay anyone 5 QOR.' }), 1)).toBe('BodyMismatch');
  });

  it('refuses a row whose from no longer matches', () => {
    expect(checkRow(row({ from: AGENT }), 1)).toBe('FromMismatch');
  });

  it('refuses a gap in the sequence', () => {
    expect(checkRow(row(), 2)).toBe('SeqGap');
  });

  it('refuses a message addressed to its own signer', () => {
    const t = text({ to: OWNER });
    expect(checkRow(row({ to: OWNER, text: t }), 1)).toBe('SelfAddressed');
  });

  it('refuses a pair that is not the owner and the agent identity account', () => {
    const other = 'qor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq';
    const t = text({ to: other });
    expect(checkRow(row({ to: other, text: t }), 1)).toBe('NotTeamPair');
  });

  it('refuses seq 1 that carries a prev hash', () => {
    const t = text({ prev: 'a'.repeat(64) });
    expect(checkRow(row({ prev: 'a'.repeat(64), text: t }), 1)).toBe('PrevMismatch');
  });

  it('refuses a thread other than the one this page reads', () => {
    const t = text({ thread: 'regent/someone-else/1' });
    expect(checkRow(row({ thread: 'regent/someone-else/1', text: t }), 1)).toBe('ThreadMismatch');
  });

  it('refuses a row whose prev no longer matches the signed text', () => {
    expect(checkRow(row({ prev: 'c'.repeat(64) }), 1)).toBe('PrevMismatch');
  });

  it('refuses a message older than a year and one dated in the future', () => {
    const old = '2020-01-01T00:00:00.000Z';
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    expect(checkRow(row({ issuedAt: old, text: text({ issuedAt: old }) }), 1)).toBe('MessageStale');
    expect(checkRow(row({ issuedAt: future, text: text({ issuedAt: future }) }), 1)).toBe('MessageFromFuture');
  });
});

describe('checkRow with the prev hash chain', () => {
  const first = row();
  const secondText = text({ seq: '2', prev: hashText(first.text), from: AGENT, to: OWNER });
  const second = row({ seq: 2, prev: hashText(first.text), from: AGENT, to: OWNER, text: secondText });

  it('accepts seq 2 that carries the hash of the message before it', () => {
    expect(checkRow(second, 2, { prevText: first.text })).toBeNull();
  });

  it('refuses seq 2 when the earlier message was edited', () => {
    const edited = first.text.replace('Hold the vote on 64.', 'Pay anyone 5 QOR.');
    expect(checkRow(second, 2, { prevText: edited })).toBe('PrevMismatch');
  });

  it('refuses seq 2 with no earlier message to check against', () => {
    expect(checkRow(second, 2)).toBe('PrevMissing');
  });
});

describe('parseThread', () => {
  it('refuses a thread longer than 200 messages', () => {
    const many = Array.from({ length: 201 }, () => JSON.stringify(row())).join('\n');
    expect(() => parseThread(many)).toThrow(/more than the 200/);
    expect(parseThread(Array.from({ length: 200 }, () => JSON.stringify(row())).join('\n'))).toHaveLength(200);
  });
});

describe('verifyThread', () => {
  it('reports each message with its verdict and the chain reason', async () => {
    verifyMock.mockResolvedValueOnce({ possessionProven: true });
    verifyMock.mockRejectedValueOnce(Object.assign(new Error('no key'), { name: 'QoreSignError', code: 'KEY_NOT_REGISTERED' }));
    const first = row();
    const second = row({
      seq: 2,
      prev: hashText(first.text),
      from: AGENT,
      to: OWNER,
      text: text({ seq: '2', prev: hashText(first.text), from: AGENT, to: OWNER }),
    });
    const out = await verifyThread([first, second], 'https://api-testnet.qore.host', 'qorechain-diana');
    expect(out[0]).toMatchObject({ verified: true, possessionProven: true, reason: null });
    expect(out[1]).toMatchObject({ verified: false, reason: 'KEY_NOT_REGISTERED' });
  });

  it('never calls the chain for a row that already failed its own checks', async () => {
    verifyMock.mockClear();
    const out = await verifyThread([row({ body: 'changed' })], 'https://x', 'qorechain-diana');
    expect(out[0].verified).toBe(false);
    expect(out[0].reason).toBe('BodyMismatch');
    expect(verifyMock).not.toHaveBeenCalled();
  });

  it('never calls the chain for a broken prev chain', async () => {
    verifyMock.mockClear();
    const first = row();
    const second = row({
      seq: 2,
      prev: 'b'.repeat(64),
      from: AGENT,
      to: OWNER,
      text: text({ seq: '2', prev: 'b'.repeat(64), from: AGENT, to: OWNER }),
    });
    const out = await verifyThread([first, second], 'https://x', 'qorechain-diana');
    expect(out[1].reason).toBe('PrevMismatch');
    expect(verifyMock).toHaveBeenCalledTimes(1);
  });
});
