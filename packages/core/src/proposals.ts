// proposals.ts — decode gov proposal messages[] by @type, extract the
// risk-relevant fields, classify into the policy's auto categories.
import type { Proposal } from './chain.js';
import type { RiskFlag } from './decision.js';

export interface DecodedMessage {
  typeUrl: string;
  summary: string;
  fields: Record<string, unknown>;
}

export function decodeProposalMessages(p: Proposal): DecodedMessage[] {
  return (p.messages ?? []).map((m) => {
    const typeUrl = m['@type'] as string;
    const fields: Record<string, unknown> = { ...m };
    delete fields['@type'];
    return { typeUrl, summary: summarizeMessage(typeUrl, fields), fields };
  });
}

function summarizeMessage(typeUrl: string, f: Record<string, unknown>): string {
  const short = (v: unknown): string => {
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    return s.length > 120 ? s.slice(0, 120) + '…' : s;
  };
  if (typeUrl.endsWith('MsgAddRateLimit')) return `add rate limit: ${short(f)}`;
  if (typeUrl.endsWith('MsgUpdateParams')) return `update params: ${short(f)}`;
  if (typeUrl.endsWith('MsgStoreCode')) return `store contract code (code_id=${String(f.code_id ?? '?')})`;
  if (typeUrl.endsWith('MsgRegisterERC20')) return `register ERC20/token pair: ${short(f)}`;
  if (typeUrl.endsWith('MsgTripCircuitBreaker')) return `TRIP CIRCUIT BREAKER: ${short(f)}`;
  if (typeUrl.endsWith('MsgSubmitProposal')) return `submit proposal (nested)`;
  if (typeUrl.includes('bank') && typeUrl.endsWith('MsgSend')) return `send funds: ${short(f)}`;
  if (typeUrl.includes('distribution') && typeUrl.endsWith('MsgCommunityPoolSpend')) return `SPEND COMMUNITY POOL: ${short(f)}`;
  if (typeUrl.includes('upgrade') && typeUrl.endsWith('MsgSoftwareUpgrade')) return `software upgrade: ${short(f)}`;
  return `${typeUrl}: ${short(f)}`;
}

/** Risk flags derived from message types + title/summary text (rules-level). */
export function riskFlagsFor(p: Proposal, decoded: DecodedMessage[]): RiskFlag[] {
  const flags = new Set<RiskFlag>();
  const text = `${p.title ?? ''} ${p.summary ?? ''} ${p.metadata ?? ''}`.toLowerCase();
  for (const d of decoded) {
    if (d.typeUrl.includes('CommunityPoolSpend') || d.typeUrl.includes('MsgSend')) flags.add('spends_funds');
    if (d.typeUrl.includes('MsgUpdateParams') && /slash/i.test(JSON.stringify(d.fields))) flags.add('changes_slashing');
    if (d.typeUrl.includes('MsgUpdateParams') && /unbond/i.test(JSON.stringify(d.fields))) flags.add('changes_unbonding');
    if (d.typeUrl.includes('MsgUpdateParams') && /deposit/i.test(JSON.stringify(d.fields))) flags.add('changes_deposit');
    if (d.typeUrl.includes('MsgUpdateParams') && /inflation|mint/i.test(JSON.stringify(d.fields))) flags.add('changes_inflation');
    if (d.typeUrl.includes('MsgTripCircuitBreaker')) flags.add('trips_circuit_breaker');
    if (d.typeUrl.includes('MsgStoreCode')) flags.add('contract_store');
    if (d.typeUrl.includes('MsgAddRateLimit')) flags.add('allowlist_change');
    if (d.typeUrl.includes('SoftwareUpgrade') || /halt/i.test(text)) flags.add('halts_chain');
  }
  if (/spend|treasury|community pool/i.test(text)) flags.add('spends_funds');
  if (decoded.length === 0) flags.add('unclear');
  return [...flags];
}

/** Category for the rules engine auto-vote: only the exact rate-limit shape. */
export function classifyProposal(p: Proposal, decoded: DecodedMessage[]): string {
  if (decoded.length > 0 && decoded.every((d) => d.typeUrl.endsWith('MsgAddRateLimit'))) return 'testnet_ratelimit_only';
  return 'other';
}

/** Time left in the voting window (ms), or null if not voting. */
export function votingTimeLeftMs(p: Proposal, now = new Date()): number | null {
  if (p.status !== 'PROPOSAL_STATUS_VOTING_PERIOD' && p.status !== '2') return null;
  if (!p.voting_end_time) return null;
  return new Date(p.voting_end_time).getTime() - now.getTime();
}
