// Authenticated messages between the owner and the agent.
//
// The rule this file enforces: the file is not evidence, the signature is. A
// message says who wrote it, to whom, in which thread, at which sequence, on
// top of which earlier message and when — and every one of those is checked
// three times: against the row it was stored in, against the message before it,
// and by verifying the signature over the exact text against the ML-DSA-87 key
// that signer has registered on chain. A row that fails any check is reported
// as refused with the reason, never dropped quietly.
//
// The format and the local checks live in packages/lab/message-thread.mjs, which
// scripts/verify-thread.mjs imports too: one implementation, so the terminal and
// the page cannot disagree.
import { verifyMessageWithChain } from "@qorechain/qoresign/network";
import { isQoreSignError } from "@qorechain/qoresign";
import {
  checkRow,
  parseMessageText,
  parseThread,
} from "../../packages/lab/message-thread.mjs";

export { checkRow, parseMessageText, parseThread };
export {
  MESSAGE_TITLE,
  MESSAGE_VERSION,
  MESSAGE_MAX_BODY,
  THREAD_OWNER,
  THREAD_AGENT,
} from "../../packages/lab/message-thread.mjs";

export interface MessageRow {
  thread: string;
  seq: number;
  prev: string;
  from: string;
  to: string;
  issuedAt: string;
  body: string;
  text: string;
  signature: unknown;
}

export interface CheckedMessage {
  seq: number;
  from: string;
  to: string;
  issuedAt: string;
  body: string;
  signatureType: string | null;
  verified: boolean;
  possessionProven: boolean;
  /** Why it was refused, in the chain's own code where the chain refused it. */
  reason: string | null;
}

/**
 * Verify every row: the local checks first (cheap, including the prev-hash
 * chain and the owner/agent pair), then the signature against the chain. A
 * chain failure is reported as the reason, so a message that could not be
 * checked never looks checked.
 */
export async function verifyThread(rows: MessageRow[], rest: string, chainId: string): Promise<CheckedMessage[]> {
  const out: CheckedMessage[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const sigType =
      typeof row.signature === "object" && row.signature !== null
        ? String((row.signature as { signatureType?: string }).signatureType ?? "") || null
        : null;
    const base = { seq: row.seq, from: row.from, to: row.to, issuedAt: row.issuedAt, body: row.body, signatureType: sigType };
    const local = checkRow(row, i + 1, { prevText: i === 0 ? undefined : rows[i - 1].text });
    if (local) {
      out.push({ ...base, verified: false, possessionProven: false, reason: local });
      continue;
    }
    try {
      const res = await verifyMessageWithChain({
        rest,
        chainId,
        signer: row.from,
        data: row.text,
        signature: row.signature as never,
      });
      out.push({ ...base, verified: true, possessionProven: res.possessionProven, reason: null });
    } catch (err) {
      const reason = isQoreSignError(err) ? err.code : "VerificationUnavailable";
      out.push({ ...base, verified: false, possessionProven: false, reason });
    }
  }
  return out;
}
