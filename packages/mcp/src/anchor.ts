// Head / heartbeat anchoring (plan 3.3, P15). The agent self-sends 1 uqor
// with memo `regent1:head:<seq>:<hash>` where <hash> is the current log
// head. A `heartbeat` first appends a `skip` decision ("heartbeat") so the
// head changes. Shared by the `regent_anchor` tool and the watcher.
import type { RegentContext, TxResult } from './context.js';

export interface AnchorResult {
  seq: number;
  head: string;
  memo: string;
  tx: TxResult;
}

export async function doAnchor(
  ctx: RegentContext,
  type: 'head' | 'heartbeat',
): Promise<AnchorResult> {
  if (type === 'heartbeat') {
    await ctx.decide({
      kind: 'skip',
      subject: { type: 'rewards', ref: 'heartbeat' },
      what: 'Heartbeat anchor: no action needed.',
      why: 'heartbeat',
      reasoning:
        'Scheduled heartbeat: the agent is alive, grants are healthy, and no proposal, payment or restake needs action in this tick. Anchoring the log head on chain.',
      clauses: [],
      riskFlags: [],
      injectionDetected: false,
      confidence: 1,
      deciderMode: 'rules',
    });
  }
  const head = await ctx.logHead();
  const memo = `regent1:head:${head.seq}:${head.hash}`;
  const tx = await ctx.sendAgentSelfSend(1n, memo);
  if (tx.admitted && tx.code === 0) {
    await ctx.appendAnchor(head.seq, head.hash);
  }
  return { seq: head.seq, head: head.hash, memo, tx };
}
