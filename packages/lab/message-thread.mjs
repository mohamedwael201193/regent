// message-thread.mjs — the message format, in one place.
//
// The rule: the file is not evidence, the signature is. So the signed text says
// who, to whom, in which thread, at which sequence, on top of which earlier
// message and when — one field per line, in a fixed order — and every one of
// those is checked against the row it was stored in, against the message before
// it, and finally against the key that signer has registered on chain.
//
// Both the terminal script (scripts/verify-thread.mjs) and the API
// (api/src/messages.ts) import this file, so the page and the terminal cannot
// disagree about what a valid message is.
import { createHash } from 'node:crypto';

export const MESSAGE_TITLE = 'Regent message';
export const MESSAGE_VERSION = '1';
export const MESSAGE_MAX_BODY = 512;

/** The builder's pair: the owner account and the agent identity account. */
export const THREAD_OWNER = 'qor17svwqrwp4ctw2d3mlvmeewwvgye7p5pem802ec';
export const THREAD_AGENT = 'qor1tgrjesskedfhrxlycm8mwawsnwyyk6gmpysxq2';

/** The one thread this app reads and shows. */
export const THREAD_ID = 'regent/owner-agent/1';

/**
 * A message from the future is refused outright. A message in the past is
 * stored evidence, so the age bound only catches a timestamp that cannot be a
 * real message: one year.
 */
export const MESSAGE_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
export const MESSAGE_MAX_SKEW_MS = 5 * 60 * 1000;

/** A thread longer than this is refused rather than read half-verified. */
export const MESSAGE_MAX_ROWS = 200;

export const PREV_NONE = 'none';

const KEYS = ['version', 'thread', 'from', 'to', 'seq', 'prev', 'issuedAt', 'body'];
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Hash of a message text, hex sha256 — the link to the next message. */
export const hashText = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

/** The nine-line text: title plus eight fields, in this order. */
export function buildMessageText({ thread, from, to, seq, prev, issuedAt, body }) {
  return [
    MESSAGE_TITLE,
    `version: ${MESSAGE_VERSION}`,
    `thread: ${thread}`,
    `from: ${from}`,
    `to: ${to}`,
    `seq: ${seq}`,
    `prev: ${prev}`,
    `issuedAt: ${issuedAt}`,
    `body: ${body}`,
  ].join('\n');
}

export function parseMessageText(text) {
  if (typeof text !== 'string') return { ok: false, reason: 'MessageMalformed' };
  const lines = text.split('\n');
  if (lines.length !== KEYS.length + 1 || lines[0] !== MESSAGE_TITLE) {
    return { ok: false, reason: 'MessageMalformed' };
  }
  const fields = {};
  for (let i = 0; i < KEYS.length; i++) {
    const prefix = `${KEYS[i]}: `;
    if (!lines[i + 1].startsWith(prefix)) return { ok: false, reason: 'MessageMalformed' };
    fields[KEYS[i]] = lines[i + 1].slice(prefix.length);
  }
  if (fields.version !== MESSAGE_VERSION) return { ok: false, reason: 'MessageVersion' };
  if (!fields.body.trim()) return { ok: false, reason: 'MessageBody' };
  if (fields.body.length > MESSAGE_MAX_BODY) return { ok: false, reason: 'MessageBody' };
  if (!/^\d+$/.test(fields.seq)) return { ok: false, reason: 'MessageSeq' };
  if (fields.prev !== PREV_NONE && !/^[0-9a-f]{64}$/.test(fields.prev)) {
    return { ok: false, reason: 'MessagePrev' };
  }
  if (!ISO_UTC.test(fields.issuedAt) || !Number.isFinite(Date.parse(fields.issuedAt))) {
    return { ok: false, reason: 'MessageTime' };
  }
  return { ok: true, fields };
}

/**
 * Everything that can be checked without the chain:
 *  - the row agrees with the text it stores, field by field;
 *  - the sequence is the expected one, so 1..n with no gap and no repeat;
 *  - `prev` is `none` at seq 1 and the hash of the previous message's text after
 *    that, so removing or editing an earlier message breaks the chain here;
 *  - from/to are the owner/agent pair, in either direction;
 *  - issuedAt is well formed, not older than the age limit and not from the future.
 *
 * ctx: { prevText?, now?, owner?, agent?, thread?, maxAgeMs?, maxSkewMs? }
 */
export function checkRow(row, expectedSeq, ctx = {}) {
  const parsed = parseMessageText(row.text);
  if (!parsed.ok) return parsed.reason;
  const f = parsed.fields;
  if (f.thread !== row.thread) return 'ThreadMismatch';
  if (row.thread !== (ctx.thread ?? THREAD_ID)) return 'ThreadMismatch';
  if (f.from !== row.from) return 'FromMismatch';
  if (f.to !== row.to) return 'ToMismatch';
  if (Number(f.seq) !== row.seq) return 'SeqMismatch';
  if (f.prev !== row.prev) return 'PrevMismatch';
  if (f.issuedAt !== row.issuedAt) return 'TimeMismatch';
  if (f.body !== row.body) return 'BodyMismatch';
  if (row.seq !== expectedSeq) return 'SeqGap';

  const owner = ctx.owner ?? THREAD_OWNER;
  const agent = ctx.agent ?? THREAD_AGENT;
  if (!row.from.startsWith('qor1') || !row.to.startsWith('qor1')) return 'AddressMalformed';
  if (row.from === row.to) return 'SelfAddressed';
  const pair = (row.from === owner && row.to === agent) || (row.from === agent && row.to === owner);
  if (!pair) return 'NotTeamPair';

  if (row.seq === 1) {
    if (f.prev !== PREV_NONE) return 'PrevMismatch';
  } else {
    if (typeof ctx.prevText !== 'string') return 'PrevMissing';
    if (f.prev !== hashText(ctx.prevText)) return 'PrevMismatch';
  }

  const now = ctx.now ?? Date.now();
  const maxAge = ctx.maxAgeMs ?? MESSAGE_MAX_AGE_MS;
  const maxSkew = ctx.maxSkewMs ?? MESSAGE_MAX_SKEW_MS;
  const at = Date.parse(row.issuedAt);
  if (now - at > maxAge) return 'MessageStale';
  if (at - now > maxSkew) return 'MessageFromFuture';
  return null;
}

export function parseThread(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    rows.push(JSON.parse(line));
  }
  if (rows.length > MESSAGE_MAX_ROWS) {
    throw new Error(`the thread holds ${rows.length} messages, more than the ${MESSAGE_MAX_ROWS} this page reads`);
  }
  return rows;
}
