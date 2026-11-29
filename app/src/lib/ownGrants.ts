/** The connected owner's own grants to the agent, read live from the chain.
 *  Working query: /cosmos/authz/v1beta1/grants?granter=<owner>&grantee=<agent> (the .../granter/X/grantee/Y form is not implemented by the node). */
export interface OwnGrant {
  kind: 'send' | 'stake' | 'claim' | 'vote';
  typeUrl: string;
  limitQor: number | null;
  remainingQor: number | null;
  allowList: string[];
  expires: string;
  sentence: string;
}

interface RawGrant {
  authorization?: { '@type'?: string; msg?: string; spend_limit?: { denom: string; amount: string }[]; max_tokens?: { denom: string; amount: string }; allow_list?: string[] | { address?: string[] } };
  expiration?: string | null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function untilText(iso: string | null | undefined): string {
  if (!iso) return 'with no expiry';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'with no expiry';
  const p = (n: number) => String(n).padStart(2, '0');
  return `until ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

const qor = (uqor: string | undefined): number | null => (uqor && /^\d+$/.test(uqor) ? Number(uqor) / 1e6 : null);
const fmt = (n: number) => String(Number(n.toFixed(6)));
const short = (a: string) => (a.length > 24 ? `${a.slice(0, 12)}…${a.slice(-6)}` : a);

export function parseOwnGrants(json: unknown): OwnGrant[] {
  const list = (json as { grants?: RawGrant[] } | null)?.grants ?? [];
  const out: OwnGrant[] = [];
  for (const g of list) {
    const a = g.authorization;
    const expires = g.expiration ?? '';
    const until = untilText(g.expiration);
    if (!a || typeof a['@type'] !== 'string') continue;
    if (a['@type'] === '/cosmos.bank.v1beta1.SendAuthorization') {
      const left = qor(a.spend_limit?.find((c) => c.denom === 'uqor')?.amount);
      const allow = Array.isArray(a.allow_list) ? a.allow_list : [];
      out.push({
        kind: 'send',
        typeUrl: a['@type'],
        limitQor: left,
        remainingQor: left,
        allowList: allow,
        expires,
        sentence: `Regent may send up to ${left === null ? 'an unreadable amount of' : fmt(left)} QOR${allow.length ? ` to ${allow.map(short).join(', ')}` : ''} ${until}. The limit shown is what is still available on chain.`,
      });
    } else if (a['@type'] === '/cosmos.staking.v1beta1.StakeAuthorization') {
      const max = qor(a.max_tokens?.amount);
      const allow = !Array.isArray(a.allow_list) ? (a.allow_list?.address ?? []) : [];
      out.push({
        kind: 'stake',
        typeUrl: a['@type'],
        limitQor: max,
        remainingQor: max,
        allowList: allow,
        expires,
        sentence: `Regent may stake up to ${max === null ? 'an unreadable amount of' : fmt(max)} QOR${allow.length ? ` with ${allow.map(short).join(', ')}` : ''} ${until}.`,
      });
    } else if (a['@type'] === '/cosmos.authz.v1beta1.GenericAuthorization' && a.msg === '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward') {
      out.push({ kind: 'claim', typeUrl: a['@type'], limitQor: null, remainingQor: null, allowList: [], expires, sentence: `Regent may claim your staking rewards ${until}. Rewards go to your own withdraw address.` });
    } else if (a['@type'] === '/cosmos.authz.v1beta1.GenericAuthorization' && a.msg === '/cosmos.gov.v1.MsgVote') {
      out.push({ kind: 'vote', typeUrl: a['@type'], limitQor: null, remainingQor: null, allowList: [], expires, sentence: `Regent may vote in governance as you ${until}.` });
    }
  }
  const order = { send: 0, stake: 1, claim: 2, vote: 3 } as const;
  return out.sort((x, y) => order[x.kind] - order[y.kind]);
}

export async function fetchOwnGrants(owner: string, agent: string): Promise<OwnGrant[]> {
  const res = await fetch(`/api/rest/cosmos/authz/v1beta1/grants?granter=${encodeURIComponent(owner)}&grantee=${encodeURIComponent(agent)}`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`grants lookup ${res.status}`);
  return parseOwnGrants(await res.json());
}
