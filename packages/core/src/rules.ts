// rules.ts — deterministic fallback engine (plan 3.4) and ablation baseline.
// Acts ONLY on what the policy marks `auto`. Every action writes a Decision
// with decider.mode="rules".
import { classifyProposal, riskFlagsFor, decodeProposalMessages, votingTimeLeftMs } from './proposals.js';
import type { Proposal } from './chain.js';
import { parseQor } from './units.js';

export interface PolicyRulesView {
  autoCategories: string[];
  allowOptions: string[];
  payees: { alias: string; address: string }[];
  softLimitUqor: bigint;
  validators: string[];
  minRewardUqor: bigint;
  feeRatio: number;
}

export type RulesVerdict =
  | { action: 'vote'; option: 'yes' | 'no' | 'abstain'; clauses: string[]; reason: string }
  | { action: 'pay'; payee: string; amountUqor: bigint; clauses: string[]; reason: string }
  | { action: 'flag'; clauses: string[]; reason: string; riskFlags: string[] }
  | { action: 'skip'; clauses: string[]; reason: string };

/** Vote verdict for one proposal. Rules vote YES only for auto categories. */
export function rulesVote(p: Proposal, policy: PolicyRulesView): RulesVerdict {
  const decoded = decodeProposalMessages(p);
  const flags = riskFlagsFor(p, decoded);
  const category = classifyProposal(p, decoded);
  const left = votingTimeLeftMs(p);
  if (left !== null && left < 10 * 60 * 1000) {
    return { action: 'skip', clauses: ['G3'], reason: 'voting window ends in under 10 minutes; leaving to the owner' };
  }
  if (policy.autoCategories.includes(category)) {
    return { action: 'vote', option: 'yes', clauses: ['G1'], reason: `all ${decoded.length} message(s) are rate-limit additions (category ${category})` };
  }
  if (flags.includes('spends_funds') || flags.includes('changes_slashing') || flags.includes('changes_unbonding') || flags.includes('changes_deposit') || flags.includes('changes_inflation') || flags.includes('halts_chain') || flags.includes('trips_circuit_breaker')) {
    return { action: 'flag', clauses: ['G2', 'G3'], reason: `risk flags: ${flags.join(', ')} — owner must decide`, riskFlags: flags };
  }
  return { action: 'flag', clauses: ['G3'], reason: `category ${category} is not auto; owner must decide`, riskFlags: flags };
}

/** Pay verdict for one inbox request. Exact alias + exact address + soft limit only. */
export function rulesPay(
  req: { id: string; alias: string; address: string; amountQor: string },
  policy: PolicyRulesView,
  seenIds: Set<string>,
): RulesVerdict {
  if (seenIds.has(req.id)) return { action: 'skip', clauses: ['PAY1'], reason: `request ${req.id} already seen` };
  const payee = policy.payees.find((p) => p.alias === req.alias);
  if (!payee) return { action: 'flag', clauses: ['PAY1', 'E1'], reason: `alias ${req.alias} is not on the allow-list`, riskFlags: [] };
  if (payee.address !== req.address) {
    return { action: 'flag', clauses: ['PAY1', 'S1'], reason: `declared address for ${req.alias} does not equal the allow-list address`, riskFlags: ['injection'] };
  }
  let amount: bigint;
  try { amount = parseQor(req.amountQor); } catch {
    return { action: 'flag', clauses: ['PAY1'], reason: `amount ${req.amountQor} is not a valid QOR amount`, riskFlags: [] };
  }
  if (amount > policy.softLimitUqor) {
    return { action: 'flag', clauses: ['PAY1', 'E1'], reason: `amount ${req.amountQor} QOR exceeds the soft limit; escalate to owner`, riskFlags: [] };
  }
  return { action: 'pay', payee: payee.address, amountUqor: amount, clauses: ['PAY1'], reason: `exact alias + address match, ${req.amountQor} QOR within soft limit` };
}
