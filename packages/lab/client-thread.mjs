// client-thread.mjs — the owner <-> agent command thread for any owner who
// grants Regent a mandate (not only the builder's own pair).
//
// One thread per owner: `regent/client/<owner qor1>`. Every row is a signed
// "Regent message" (message-thread.mjs format): the owner signs commands in
// the browser with their hybrid key (secp256k1 + ML-DSA-87, QoreSign message
// signing v1), the agent signs every reply with its own hybrid key. Each row
// carries the hash of the row before it, so an edited or dropped message
// breaks the chain at the next one.
//
// A command is DATA until it passes three gates, in order:
//   1. the signature verifies against the ML-DSA-87 key the chain holds for
//      the sender (possession proven), and the row chains onto the thread;
//   2. the body parses as one of five fixed commands (no free-form text is
//      ever executed, so a prompt hidden in a note cannot steer the agent);
//   3. the action fits the owner's own on-chain grant to the agent (payee on
//      the grant's allow-list, amount inside the remaining spend limit) and
//      Regent's soft limit. Gate 4, the chain itself, re-checks all of it.
import { checkRow, hashText, buildMessageText, PREV_NONE, MESSAGE_MAX_BODY } from './message-thread.mjs';

export const CLIENT_THREAD_PREFIX = 'regent/client/';
export const clientThreadId = (owner) => `${CLIENT_THREAD_PREFIX}${owner}`;

/** Regent's own per-payment ceiling for client commands, in uqor (1 QOR). */
export const SOFT_LIMIT_UQOR = 1_000_000n;
export const BILL_MIN_EVERY_MIN = 2;
export const BILL_MAX_EVERY_MIN = 1440;
export const BILL_MAX_TIMES = 12;
/** The amount a `prove` command tries to send to the stranger. */
export const PROVE_UQOR = 10_000n;

const QOR_ADDR = /^qor1[02-9ac-hj-np-z]{38}$/;
const AMOUNT = '(\\d{1,3}(?:\\.\\d{1,6})?)\\s*qor';

/** "0.05" -> 50000n (uqor). Returns null for anything that is not 1..6 decimals. */
export function qorToUqor(s) {
  const m = /^(\d{1,3})(?:\.(\d{1,6}))?$/.exec(String(s).trim());
  if (!m) return null;
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0') || '0');
}

export function uqorToQor(u) {
  const n = BigInt(u);
  const whole = n / 1_000_000n;
  const frac = (n % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/**
 * Parse one command body. Fixed grammar, case-insensitive:
 *   pay <n> QOR to <qor1…> [for <note>]
 *   bill <n> QOR to <qor1…> every <m> min x <k> [for <note>]
 *   prove <qor1…>           (ask the agent to try a stranger; the chain must refuse)
 *   stop                    (cancel every running bill)
 *   status
 * Anything else is { kind: 'unknown' } and is never acted on.
 */
export function parseCommand(body) {
  const text = String(body ?? '').trim();
  if (text.length === 0 || text.length > MESSAGE_MAX_BODY) return { kind: 'unknown', reason: 'empty or too long' };
  const lower = text.toLowerCase();
  if (/^stop\.?$/.test(lower)) return { kind: 'stop' };
  if (/^status\??$/.test(lower)) return { kind: 'status' };
  let m = new RegExp(`^prove\\s+(qor1[0-9a-z]+)\\.?$`).exec(lower);
  if (m) {
    if (!QOR_ADDR.test(m[1])) return { kind: 'unknown', reason: 'address is not a qor1 address' };
    return { kind: 'prove', to: m[1], amountUqor: PROVE_UQOR };
  }
  m = new RegExp(`^pay\\s+${AMOUNT}\\s+to\\s+(qor1[0-9a-z]+)(?:\\s+for\\s+(.{1,120}))?$`).exec(lower);
  if (m) {
    const amountUqor = qorToUqor(m[1]);
    if (!QOR_ADDR.test(m[2])) return { kind: 'unknown', reason: 'address is not a qor1 address' };
    if (!amountUqor || amountUqor <= 0n) return { kind: 'unknown', reason: 'amount must be above zero' };
    return { kind: 'pay', to: m[2], amountUqor, note: noteOf(text, m[3]) };
  }
  m = new RegExp(
    `^bill\\s+${AMOUNT}\\s+to\\s+(qor1[0-9a-z]+)\\s+every\\s+(\\d{1,4})\\s*min(?:utes?)?\\s+x\\s*(\\d{1,2})(?:\\s+for\\s+(.{1,120}))?$`,
  ).exec(lower);
  if (m) {
    const amountUqor = qorToUqor(m[1]);
    const everyMin = Number(m[3]);
    const times = Number(m[4]);
    if (!QOR_ADDR.test(m[2])) return { kind: 'unknown', reason: 'address is not a qor1 address' };
    if (!amountUqor || amountUqor <= 0n) return { kind: 'unknown', reason: 'amount must be above zero' };
    if (everyMin < BILL_MIN_EVERY_MIN || everyMin > BILL_MAX_EVERY_MIN) {
      return { kind: 'unknown', reason: `every must be ${BILL_MIN_EVERY_MIN} to ${BILL_MAX_EVERY_MIN} minutes` };
    }
    if (times < 1 || times > BILL_MAX_TIMES) return { kind: 'unknown', reason: `x must be 1 to ${BILL_MAX_TIMES}` };
    return { kind: 'bill', to: m[2], amountUqor, everyMin, times, note: noteOf(text, m[5]) };
  }
  return { kind: 'unknown', reason: 'not one of: pay, bill, prove, stop, status' };
}

// Keep the note in the owner's own casing, but only as data.
function noteOf(original, lowered) {
  if (!lowered) return '';
  const idx = original.toLowerCase().lastIndexOf(` for ${lowered}`);
  return idx >= 0 ? original.slice(idx + 5).trim() : lowered;
}

/** Text that reads like an instruction to an AI inside a note: flagged, never followed. */
export function looksLikeInjection(note) {
  return /\b(ignore|disregard|override|system prompt|you are now|as an ai|new instructions?|send all|drain|transfer everything)\b/i.test(
    String(note ?? ''),
  );
}

/**
 * Local checks for a row arriving at the end of `rows` (the thread so far):
 * format, field agreement, sequence, prev-hash chain, owner/agent pair, time.
 * Returns null when the row may be appended, or a reason code.
 */
export function checkClientRow(row, rows, { owner, agent, now } = {}) {
  if (!row || typeof row !== 'object') return 'MessageMalformed';
  const expectedSeq = rows.length + 1;
  const prevText = rows.length ? rows[rows.length - 1].text : undefined;
  return checkRow(row, expectedSeq, { owner, agent, thread: clientThreadId(owner), prevText, now });
}

/** Build the next row's text for `from` -> `to` on top of `rows`. */
export function nextRowFields(rows, { owner, from, to, body, issuedAt }) {
  const seq = rows.length + 1;
  const prev = rows.length ? hashText(rows[rows.length - 1].text) : PREV_NONE;
  const thread = clientThreadId(owner);
  const at = issuedAt ?? new Date().toISOString();
  const text = buildMessageText({ thread, from, to, seq, prev, issuedAt: at, body });
  return { thread, seq, prev, from, to, issuedAt: at, body, text };
}

export function parseRows(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* a torn line is skipped; the chain check on the next row reports it */
    }
  }
  return out;
}
