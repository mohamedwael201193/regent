/** Worst-case maths from on-chain grants (plan §4, worstCase.ts). */

export interface GrantLike {
  kind: 'send' | 'stake' | 'claim' | 'vote';
  limitQor: number | null;
  remainingQor: number | null;
  allowList: string[];
}

export function worstCaseSentences(grants: GrantLike[], agentFloatQor: number): string[] {
  const out: string[] = [];
  const send = grants.find((g) => g.kind === 'send');
  if (send) {
    const amount =
      send.remainingQor ?? send.limitQor ?? 0;
    const names = send.allowList.length ? send.allowList.join(', ') : 'the listed payees';
    out.push(
      `Payments to ${names}: at most ${amount} QOR in total. Nothing can reach an address outside the list — the chain refuses it.`,
    );
  }
  const stake = grants.find((g) => g.kind === 'stake');
  if (stake) {
    const amount = stake.remainingQor ?? stake.limitQor ?? 0;
    const names = stake.allowList.length ? stake.allowList.join(', ') : 'the listed validators';
    out.push(
      `Staking with ${names}: at most ${amount} QOR, and it stays your delegation (21-day unbonding).`,
    );
  }
  if (grants.some((g) => g.kind === 'vote')) {
    out.push('Governance: the agent can cast or flip votes as you until you revote or revoke.');
  }
  out.push(`Fees: at most the agent float, ${agentFloatQor} QOR.`);
  return out;
}
