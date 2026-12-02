// Rules daemon + watcher (plan 2 / 3.4 / 4.2). `regent watch --rules`.
// Loop (jittered), every 2 minutes:
//   - poll /cosmos/gov/v1/proposals?proposal_status=2; on a new voting
//     proposal write a brief to ~/.regent/inbox/proposals/<id>.json, push
//     ntfy, log a `flag` decision (decider.mode=rules)
//   - if the proposal's category is in governance.auto_categories and no
//     LLM decision exists after 20 minutes, the daemon appends a `rules`
//     decision and votes (YES only for auto categories; everything else is
//     flagged, never auto-abstained)
// Every 10 minutes: grant health (expiry < 48 h, remaining limit < 20%,
// float < 1 QOR) + the unlogged-activity detector.
// Every 6 hours: a heartbeat anchor if none was sent.
// Every 30 minutes: publish-log (local copy; --push only from the CLI).
// The daemon never touches the owner key and never sets REGENT_LAB_FORCE.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stderr } from 'node:process';
import { doAnchor } from './anchor.js';
import { parseQor } from './amounts.js';
import type { ProposalSummary, RegentContext } from './context.js';
import { detectUnlogged } from './detector.js';
import { notify } from './notify.js';
import { clientTick, smartAccountTick } from './clients.js';

export interface WatchState {
  seenProposals: Set<number>;
  flaggedAt: Map<number, number>;
  lastAnchorMs: number;
  lastHealthMs: number;
  lastPublishMs: number;
  lastDetectorMs: number;
}

export function newWatchState(): WatchState {
  return {
    seenProposals: new Set(),
    flaggedAt: new Map(),
    lastAnchorMs: 0,
    lastHealthMs: 0,
    lastPublishMs: 0,
    lastDetectorMs: 0,
  };
}

const TWO_MIN = 120_000;
const TEN_MIN = 600_000;
const THIRTY_MIN = 1_800_000;
const SIX_HOURS = 21_600_000;

function jitter(ms: number): number {
  return ms + Math.floor((Math.random() - 0.5) * ms * 0.2);
}

export async function writeProposalBrief(
  ctx: RegentContext,
  proposal: ProposalSummary,
): Promise<string> {
  const dir = join(ctx.homeDir, 'inbox', 'proposals');
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${proposal.id}.json`);
  await writeFile(path, `${JSON.stringify(proposal, null, 2)}\n`, { mode: 0o600 });
  return path;
}

/** One watcher pass: proposals, auto-vote, health, detector, anchor, publish. */
export async function tickOnce(ctx: RegentContext, state: WatchState): Promise<void> {
  const now = Date.now();
  // --- governance poll -------------------------------------------------
  let voting: ProposalSummary[] = [];
  try {
    voting = await ctx.listProposals('voting', 20);
  } catch (err) {
    stderr.write(`[regent watch] proposals poll failed: ${err instanceof Error ? err.message : String(err)}\n`);
  }
  for (const p of voting) {
    if (!state.seenProposals.has(p.id)) {
      state.seenProposals.add(p.id);
      state.flaggedAt.set(p.id, now);
      await writeProposalBrief(ctx, p);
      await notify(`New voting proposal #${p.id} needs review.`, 'Regent proposal');
      await ctx.decide({
        kind: 'flag',
        subject: { type: 'proposal', ref: String(p.id) },
        what: `New voting proposal #${p.id} needs review.`,
        why: 'new proposal',
        reasoning: `Proposal #${p.id} entered VOTING_PERIOD. Its title and summary are third-party chain data, read in the proposal brief, not repeated in the log. Flagged for the owner / LLM tick; the rules daemon votes only for auto_categories.`,
        clauses: ['G3'],
        riskFlags: [],
        injectionDetected: false,
        confidence: 1,
        deciderMode: 'rules',
      });
    }
    // Auto-vote: only for auto categories, only after 20 min with no LLM
    // decision, only while the window still has > 3 min left.
    const flaggedAt = state.flaggedAt.get(p.id) ?? now;
    if (now - flaggedAt >= 20 * 60_000) {
      const detail = await ctx.getProposal(p.id);
      const { category, auto } = await ctx.classifyProposal(detail);
      const already = await ctx.executedDecisionFor('vote', String(p.id));
      if (auto && !already && detail.status === 'VOTING_PERIOD') {
        const endsAt = detail.votingEndTime ? Date.parse(detail.votingEndTime) : 0;
        if (!endsAt || endsAt - now > 3 * 60_000) {
          const policy = await ctx.loadPolicy();
          if (policy.allowOptions.includes('yes')) {
            const { decisionId, hash } = await ctx.decide({
              kind: 'vote',
              subject: { type: 'proposal', ref: String(p.id) },
              what: `Vote YES on proposal #${p.id} (${category}).`,
              why: 'auto category yes',
              reasoning: `Rules daemon auto-vote: proposal #${p.id} falls in auto category ${category}, which the policy allows the daemon to vote YES on. No LLM decision arrived within 20 minutes.`,
              clauses: ['G1'],
              riskFlags: [],
              injectionDetected: false,
              confidence: 0.95,
              proposed: {
                tool: 'regent_vote',
                params: { proposalId: p.id, option: 'yes' },
              },
              deciderMode: 'rules',
            });
            const memo = ctx.buildActionMemo(hash, 'vote', 'auto category yes');
            const metadata = ctx.buildVoteMetadata(hash, 'auto category yes');
            const tx = await ctx.sendAgentExec(
              [
                ctx.buildInner('vote', {
                  voter: policy.owner,
                  proposalId: BigInt(p.id),
                  option: 'yes',
                  metadata,
                }),
              ],
              { gas: 400_000n, memo },
            );
            await ctx.appendOutcome(hash, {
              decisionHash: hash,
              txHash: tx.hash,
              admitted: tx.admitted,
              code: tx.code,
              rawLog: tx.rawLog,
              height: tx.height,
              gasUsed: tx.gasUsed,
              error: tx.error,
            });
            await ctx.markConsumed(decisionId);
            await notify(`Regent auto-voted YES on proposal #${p.id} (${category})`, 'Regent vote');
          }
        }
      }
    }
  }

  // --- grant health + detector (every 10 min) --------------------------
  if (now - state.lastHealthMs >= TEN_MIN) {
    state.lastHealthMs = now;
    try {
      await grantHealth(ctx);
    } catch (err) {
      stderr.write(`[regent watch] grant health failed: ${err instanceof Error ? err.message : String(err)}\n`);
    }
  }
  if (now - state.lastDetectorMs >= TEN_MIN) {
    state.lastDetectorMs = now;
    try {
      const res = await detectUnlogged(ctx);
      if (res.unlogged.length > 0) {
        stderr.write(`[regent watch] UNLOGGED ACTIVITY: ${res.unlogged.length} tx(s)\n`);
      }
    } catch (err) {
      stderr.write(`[regent watch] detector failed: ${err instanceof Error ? err.message : String(err)}\n`);
    }
  }

  // --- heartbeat anchor (every 6 h) ------------------------------------
  if (now - state.lastAnchorMs >= SIX_HOURS) {
    state.lastAnchorMs = now;
    try {
      const res = await doAnchor(ctx, 'heartbeat');
      stderr.write(`[regent watch] heartbeat anchor: ${res.tx.hash ?? res.tx.error ?? 'failed'}\n`);
    } catch (err) {
      stderr.write(`[regent watch] heartbeat failed: ${err instanceof Error ? err.message : String(err)}\n`);
    }
  }

  // --- publish-log (every 30 min, local copy only) ---------------------
  if (now - state.lastPublishMs >= THIRTY_MIN) {
    state.lastPublishMs = now;
    try {
      const { publishLog } = await import('./publish.js');
      const res = await publishLog(ctx.homeDir, ctx.repoRoot, { push: false });
      if (res.newLines > 0) stderr.write(`[regent watch] published ${res.newLines} log lines\n`);
    } catch (err) {
      stderr.write(`[regent watch] publish-log failed: ${err instanceof Error ? err.message : String(err)}\n`);
    }
  }
}

export async function grantHealth(ctx: RegentContext): Promise<string[]> {
  const alerts: string[] = [];
  const policy = await ctx.loadPolicy();
  const grants = await ctx.listGrants();
  const now = Date.now();
  for (const g of grants) {
    if (g.expiry) {
      const msLeft = Date.parse(g.expiry) - now;
      if (msLeft < 48 * 3600_000) {
        alerts.push(`grant ${g.msgTypeUrl} expires in ${Math.max(0, Math.round(msLeft / 3600_000))}h`);
      }
    }
    if (g.remainingUqor !== null && g.msgTypeUrl.includes('SendAuthorization')) {
      const pct = Number((g.remainingUqor * 100n) / policy.budgetTotalUqor);
      if (pct < 20) alerts.push(`send budget under 20% remaining (${pct}%)`);
    }
  }
  const floatQor = await ctx.agentFloat();
  if (floatQor < parseQor('1')) alerts.push('agent float under 1 QOR');
  if (alerts.length > 0) {
    await notify(`Regent grant health: ${alerts.join('; ')}`, 'Regent health');
  }
  return alerts;
}

/** The always-on loop. Runs until the process is stopped.
 *  Every 15 s: client threads (signed owner commands) and due bills.
 *  Every ~2 min: the rules pass above, plus the daily linked-key lane. */
/** The DecisionLog contract the agent anchors its log hashes in (testnet). */
export const DECISION_LOG = '0x05b978b827050c1127ecb04e49f95b7bd364aa40';
const TEN_MIN_KEEPER = 10 * 60_000;

export async function runWatch(ctx: RegentContext): Promise<never> {
  const state = newWatchState();
  stderr.write('[regent watch] rules daemon started (chain qorechain-diana)\n');
  let nextRules = 0;
  let nextWindow = Date.now() + 60_000;
  let nextKem = Date.now() + 20_000;
  for (;;) {
    try {
      await clientTick(ctx);
    } catch (err) {
      stderr.write(`[regent watch] client tick failed: ${err instanceof Error ? err.message : String(err)}\n`);
    }
    if (Date.now() >= nextRules) {
      nextRules = Date.now() + jitter(TWO_MIN);
      try {
        await tickOnce(ctx, state);
      } catch (err) {
        stderr.write(`[regent watch] tick failed: ${err instanceof Error ? err.message : String(err)}\n`);
      }
      if (process.env.REGENT_SMART_LANE !== 'off') {
        try {
          const policy = await ctx.loadPolicy();
          const hosting = policy.payees.find((p) => p.alias === 'Hosting') ?? policy.payees[0];
          if (hosting) {
            await smartAccountTick(ctx, { to: hosting.address, amountUqor: 20_000n, overUqor: 60_000n });
          }
        } catch (err) {
          stderr.write(`[regent watch] linked-key lane failed: ${err instanceof Error ? err.message : String(err)}\n`);
        }
      }
    }
    // Sealed commands: keep the agent's ML-KEM-1024 key published on chain.
    if (Date.now() >= nextKem && ctx.ensureKemKey) {
      nextKem = Date.now() + 6 * 3600_000;
      try {
        const k = await ctx.ensureKemKey();
        stderr.write(`[regent watch] ML-KEM-1024 key: ${k.status}${k.hash ? ` tx ${k.hash} code ${k.code}` : ''}${k.height ? ` height ${k.height}` : ''}${k.error ? ` (${k.error})` : ''}\n`);
        if (k.status === 'failed') nextKem = Date.now() + 10 * 60_000;
      } catch (err) {
        nextKem = Date.now() + 10 * 60_000;
        stderr.write(`[regent watch] ML-KEM-1024 key check failed: ${err instanceof Error ? err.message : String(err)}\n`);
      }
    }
    if (Date.now() >= nextWindow && process.env.REGENT_WINDOW_KEEPER !== 'off' && ctx.keepAnchorWindow) {
      nextWindow = Date.now() + jitter(TEN_MIN_KEEPER);
      try {
        // Never spend the float the agent needs for owners' payments and bills.
        if ((await ctx.agentFloat()) < parseQor('2')) throw new Error('agent float under 2 QOR, anchoring skipped');
        const res = await ctx.keepAnchorWindow({ decisionLog: process.env.REGENT_DECISION_LOG ?? DECISION_LOG, maxPerTick: 20 });
        if (res.opened || res.anchored.length > 0 || res.note) {
          stderr.write(`[regent watch] window keeper: opened ${res.opened ? `${res.opened.hash} code ${res.opened.code}` : 'no'}, anchored ${res.anchored.length} of ${res.pending}${res.note ? `, ${res.note}` : ''}\n`);
        }
      } catch (err) {
        stderr.write(`[regent watch] window keeper failed: ${err instanceof Error ? err.message : String(err)}\n`);
      }
    }
    await new Promise((r) => setTimeout(r, 15_000));
  }
}
