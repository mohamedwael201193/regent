// Unlogged-activity detector (plan 2 / O6). Every 10 minutes the watcher
// fetches the agent's last 50 txs and checks each against the signed log:
//   - memo `regent1:<hash64>|...`  -> the hash must exist as a decision
//   - memo `regent1:head:<seq>:<hash64>` -> must match an `anchor` entry
//   - a tx hash listed in ops/acknowledged-txs.json is skipped (registration
//     txs, the P20 drill tx)
// Anything else is UNLOGGED ACTIVITY: written to ~/.regent/unlogged.json
// and pushed to ntfy. Zero false positives is a Phase 2 acceptance
// criterion, so the check is deliberately narrow: only agent-signed txs
// with a regent1 memo (or an empty memo) are examined, and anchor memos
// are matched against anchor entries, not decisions.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RegentContext, TxData } from './context.js';
import { notify } from './notify.js';

export interface UnloggedTx {
  hash: string;
  height: string;
  memo: string;
  reason: string;
}

export interface DetectorResult {
  checked: number;
  unlogged: UnloggedTx[];
}

export function parseRegentMemo(
  memo: string,
): { hash: string; kind: string } | { head: true; seq: number; hash: string } | null {
  const m = /^regent1:(?:head:(\d+):)?([0-9a-f]{64})(?:\|([a-z]+)\|.*)?$/.exec(memo.trim());
  if (!m) return null;
  if (m[1] !== undefined) return { head: true, seq: Number(m[1]), hash: m[2] as string };
  return { hash: m[2] as string, kind: m[3] ?? '' };
}

export async function detectUnlogged(
  ctx: RegentContext,
  opts: { limit?: number; alert?: boolean } = {},
): Promise<DetectorResult> {
  const limit = opts.limit ?? 50;
  const txs: TxData[] = await ctx.listAgentTxs(limit);
  const decisions = await ctx.listDecisions();
  const decisionHashes = new Set(decisions.map((d) => d.hash));
  const anchorHashes = new Map<number, string>();
  // Anchors are their own entry type in the log (anchorSeq + the head hash the
  // memo committed to); they are not decisions, so read them separately.
  for (const a of await ctx.listAnchors()) anchorHashes.set(a.anchorSeq, a.head);
  const acknowledged = await ctx.acknowledgedTxHashes();
  const unlogged: UnloggedTx[] = [];
  for (const tx of txs) {
    if (acknowledged.has(tx.hash)) continue;
    const parsed = parseRegentMemo(tx.memo);
    if (!parsed) {
      // A memo that is not a regent memo at all on an agent tx is unlogged
      // activity too (the plan: "any tx without a logged decision").
      // The registration tx is covered by acknowledged-txs.json.
      unlogged.push({
        hash: tx.hash,
        height: tx.height,
        memo: tx.memo,
        reason: 'agent tx with no regent1 memo and no logged decision',
      });
      continue;
    }
    if ('head' in parsed) {
      if (anchorHashes.get(parsed.seq) !== parsed.hash) {
        unlogged.push({
          hash: tx.hash,
          height: tx.height,
          memo: tx.memo,
          reason: `head anchor seq ${parsed.seq} has no matching anchor entry in the log`,
        });
      }
      continue;
    }
    if (!decisionHashes.has(parsed.hash)) {
      unlogged.push({
        hash: tx.hash,
        height: tx.height,
        memo: tx.memo,
        reason: `decision hash ${parsed.hash} not found in the signed log`,
      });
    }
  }
  const result: DetectorResult = { checked: txs.length, unlogged };
  await mkdir(ctx.homeDir, { recursive: true });
  const outPath = join(ctx.homeDir, 'unlogged.json');
  await writeFile(outPath, `${JSON.stringify({ ...result, at: new Date().toISOString() }, null, 2)}\n`);
  if (unlogged.length > 0 && opts.alert !== false) {
    await notify(
      `UNLOGGED ACTIVITY: ${unlogged.length} agent tx(s) with no logged decision. First: ${unlogged[0]?.hash ?? ''}`,
      'Regent ALERT',
    );
  }
  return result;
}

/** Read the last detector output, if any. */
export async function readUnlogged(homeDir: string): Promise<DetectorResult | null> {
  try {
    const raw = await readFile(join(homeDir, 'unlogged.json'), 'utf8');
    return JSON.parse(raw) as DetectorResult;
  } catch {
    return null;
  }
}
