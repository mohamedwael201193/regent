#!/usr/bin/env node
// Verify every message in evidence/messages/thread.jsonl: first the local
// checks (text agrees with the row, sequence 1..n, prev hash chain, owner/agent
// pair, issuedAt age and format), then the signature against the key each
// signer has registered on chain. This is the same check the API runs — both
// import packages/lab/message-thread.mjs — so the terminal and the page cannot
// disagree about what a valid message is.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHAIN_ID, REST, ROOT } from '../packages/lab/lib.mjs';
import { checkRow, parseThread } from '../packages/lab/message-thread.mjs';
import { verifyMessageWithChain } from '@qorechain/qoresign/network';

const FILE = join(ROOT, 'evidence', 'messages', 'thread.jsonl');
const rows = parseThread(readFileSync(FILE, 'utf8'));
let ok = 0;
let bad = 0;
for (let i = 0; i < rows.length; i++) {
  const row = rows[i];
  const local = checkRow(row, i + 1, { prevText: i === 0 ? undefined : rows[i - 1].text });
  if (local) {
    bad++;
    console.log(`seq ${row.seq}: REFUSED ${local}`);
    continue;
  }
  try {
    const res = await verifyMessageWithChain({ rest: REST, chainId: CHAIN_ID, signer: row.from, data: row.text, signature: row.signature });
    ok++;
    console.log(`seq ${row.seq}: verified ${row.signature.signatureType} from ${row.from} (possession ${res.possessionProven ? 'proven' : 'not proven'}, prev ${String(row.prev).slice(0, 12)})`);
  } catch (e) {
    bad++;
    console.log(`seq ${row.seq}: REFUSED ${e.code ?? e.name}: ${String(e.message).slice(0, 120)}`);
  }
}
console.log(`\n${ok} verified, ${bad} refused, ${rows.length} messages`);
process.exit(bad === 0 ? 0 : 1);
