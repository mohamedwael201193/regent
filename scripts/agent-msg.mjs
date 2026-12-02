#!/usr/bin/env node
// Sign one Regent message with a builder test account and append it to the evidence
// thread (evidence/messages/thread.jsonl).
//
// Who signs: the two builder test accounts on the chain — the owner account and the
// agent identity account — each through this builder CLI, with the key that
// account has registered on chain. These are messages signed by those
// accounts; they are not an autonomous agent reply, and nothing in Regent yet
// acts on them as an instruction.
//
// Why a fixed text: a signature proves somebody signed *these bytes*. So the
// bytes say who, to whom, in which thread, at which sequence, on top of which
// earlier message and when — one field per line, in a fixed order. The API
// re-parses the same nine lines and checks every one of them against the row,
// against the message before it, and against the chain's own record before it
// accepts a signature. Nothing here is trusted because it is in the file.
//
//   node scripts/agent-msg.mjs --from owner --to agent --body "Hold the vote on 64."
//
// The passphrase is read from the builder test account's local keystore by the lab's
// loadTeamAccount; no key material is printed.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHAIN_ID, ROOT, loadTeamAccount } from '../packages/lab/lib.mjs';
import { PREV_NONE, buildMessageText, hashText, parseThread } from '../packages/lab/message-thread.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const THREAD = opt('thread', 'regent/owner-agent/1');
const FROM_ROLE = opt('from', 'owner');
const TO_ROLE = opt('to', 'agent');
const BODY = opt('body', '').replace(/\s+/g, ' ').trim();

if (!BODY) {
  console.error('usage: node scripts/agent-msg.mjs --from owner|agent --to agent|owner --body "one line"');
  process.exit(2);
}
if (BODY.length > 512) {
  console.error('body must be one line of at most 512 characters');
  process.exit(2);
}

const OUT_DIR = join(ROOT, 'evidence', 'messages');
const OUT = join(OUT_DIR, 'thread.jsonl');

const { acc: fromAcc, address: fromAddr } = await loadTeamAccount(FROM_ROLE);
const { address: toAddr } = await loadTeamAccount(TO_ROLE);

// The chain of messages: seq continues the thread, and prev is the hash of the
// last message's text, so an edited or removed message breaks every later one.
let seq = 1;
let prev = PREV_NONE;
if (existsSync(OUT)) {
  const rows = parseThread(readFileSync(OUT, 'utf8'));
  if (rows.length) {
    seq = rows.length + 1;
    prev = hashText(rows[rows.length - 1].text);
  }
}

const issuedAt = new Date().toISOString();
const text = buildMessageText({ thread: THREAD, from: fromAddr, to: toAddr, seq, prev, issuedAt, body: BODY });

const { signMessage } = await import('@qorechain/qoresign');

// The unified account is the coin-60 key, so its classical half is
// eth_secp256k1; the PQ half is the account's ML-DSA-87 key.
const privateKey = Uint8Array.from(Buffer.from(fromAcc.privateKey.replace(/^0x/, ''), 'hex'));
const publicKey = Uint8Array.from(Buffer.from(fromAcc.publicKey.replace(/^0x/, ''), 'hex'));
const signature = signMessage({
  chainId: CHAIN_ID,
  signer: fromAddr,
  data: text,
  classicalKey: { type: 'eth_secp256k1', privateKey, publicKey },
  pqKey: { secretKey: fromAcc.pqc.secretKey },
});

mkdirSync(OUT_DIR, { recursive: true });
const line = JSON.stringify({ thread: THREAD, seq, prev, from: fromAddr, to: toAddr, issuedAt, body: BODY, text, signature });
appendFileSync(OUT, line + '\n');

console.log(`signed seq ${seq} ${FROM_ROLE} -> ${TO_ROLE} (${signature.signatureType}) prev ${prev.slice(0, 12)}`);
console.log(`appended to evidence/messages/thread.jsonl`);
console.log(text);
