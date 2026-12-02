/**
 * Guarantees, checked against the chain when the page opens.
 *
 * Each check reads QoreChain directly (through the same-origin REST proxy or the
 * public EVM RPC) and judges the answer with a pure function below. A read that
 * fails is "unknown", never "proven": a guarantee is shown as proven only when the
 * chain said so just now.
 */
import { DECISION_LOG_ADDRESS, readAnchors } from './decisionLog';
import { LIVE_AGENT, RECORDED_OWNER } from './liveAgent';
import { GATE_OWNER, GATE_TXS, MANDATE_GATE, keccakB64, readGate, receiptStatus, type GateState } from './mandateGate';

export type GuaranteeId = 'agentKey' | 'agentKem' | 'payeeLists' | 'noWidening' | 'windowScope' | 'smartRule' | 'anchored' | 'pqGate';
export type GuaranteeStatus = 'proven' | 'failed' | 'unknown';
export interface Guarantee {
  id: GuaranteeId;
  status: GuaranteeStatus;
  detail: string;
  /** The public read that backs it, so anyone can repeat it. */
  source: string;
}

export const GUARANTEE_IDS: GuaranteeId[] = ['agentKey', 'agentKem', 'payeeLists', 'noWidening', 'windowScope', 'smartRule', 'anchored', 'pqGate'];

export const GUARANTEE_TITLES: Record<GuaranteeId, string> = {
  agentKey: 'Regent signs with an ML-DSA-87 key the chain holds, with proof of possession.',
  agentKem: 'Regent’s ML-KEM-1024 key for sealed commands is on chain.',
  payeeLists: 'Every payment grant to Regent, from every owner, has a payee list, a cap and an expiry.',
  noWidening: 'No owner has given Regent a power to grant, revoke or widen limits.',
  windowScope: 'Regent’s EVM window can reach only DecisionLog.',
  smartRule: 'The owner’s smart account caps Regent’s linked key at 0.05 QOR a transaction, 0.2 a day (amounts, not payees).',
  anchored: 'The newest decision anchored in DecisionLog equals the agent’s signed log.',
  pqGate: 'A stolen classical owner key cannot change the mandate (payee list or limits): MandateGate accepts only the owner’s ML-DSA-87 signature.',
};

const REST = 'https://api-testnet.qore.host';
const r = (id: GuaranteeId, status: GuaranteeStatus, detail: string, source: string): Guarantee => ({ id, status, detail, source });

export const provenCount = (gs: Guarantee[]) => gs.filter((g) => g.status === 'proven').length;

// ---- pure judges -----------------------------------------------------------

export function judgeAgentKey(j: unknown): Guarantee {
  const src = `${REST}/qorechain/pqc/v1/account/${LIVE_AGENT}`;
  const a = (j as { found?: boolean; account?: { algorithm_name?: string; key_type?: string; possession_proven?: boolean } })?.account;
  if (!(j as { found?: boolean })?.found || !a) return r('agentKey', 'failed', 'The chain holds no post-quantum key for Regent.', src);
  if (a.algorithm_name !== 'dilithium5') return r('agentKey', 'failed', `The registered key is ${a.algorithm_name ?? 'unknown'}, not ML-DSA-87.`, src);
  if (!a.possession_proven) return r('agentKey', 'failed', 'The key is registered without a proof of possession.', src);
  return r('agentKey', 'proven', `ML-DSA-87 (dilithium5), ${a.key_type ?? 'hybrid'} key, possession proven.`, src);
}

export function judgeAgentKem(j: unknown): Guarantee {
  const src = `${REST}/qorechain/pqc/v1/kem/${LIVE_AGENT}`;
  const k = (j as { found?: boolean; key?: { algorithm_id?: number; public_key?: string; registered_height?: string } })?.key;
  if (!(j as { found?: boolean })?.found || !k?.public_key) return r('agentKem', 'failed', 'No ML-KEM key is registered for Regent.', src);
  const bytes = Math.floor((k.public_key.replace(/=+$/, '').length * 3) / 4);
  if (k.algorithm_id !== 2 || bytes !== 1568) return r('agentKem', 'failed', `Registered key is algorithm ${k.algorithm_id}, ${bytes} bytes; ML-KEM-1024 is algorithm 2, 1,568 bytes.`, src);
  return r('agentKem', 'proven', `ML-KEM-1024, 1,568-byte key, registered at block ${k.registered_height ?? '?'}. The browser seals commands to exactly this key.`, src);
}

interface Grant { granter?: string; authorization?: Record<string, unknown> & { '@type'?: string }; expiration?: string | null }

export function judgePayeeLists(grants: Grant[], now = Date.now()): Guarantee {
  const src = `${REST}/cosmos/authz/v1beta1/grants/grantee/${LIVE_AGENT}`;
  const sends = grants.filter((g) => g.authorization?.['@type'] === '/cosmos.bank.v1beta1.SendAuthorization');
  if (sends.length === 0) return r('payeeLists', 'proven', 'No owner has a payment grant to Regent right now, so it can pay no one.', src);
  const bad = sends.filter((g) => {
    const a = g.authorization as { allow_list?: string[]; spend_limit?: { amount?: string }[] };
    const exp = g.expiration ? Date.parse(g.expiration) : NaN;
    return !(Array.isArray(a.allow_list) && a.allow_list.length > 0) || !(Array.isArray(a.spend_limit) && a.spend_limit.length > 0) || !(exp > now);
  });
  const owners = new Set(sends.map((g) => g.granter)).size;
  if (bad.length) return r('payeeLists', 'failed', `${bad.length} of ${sends.length} payment grants lack a payee list, a cap or a future expiry.`, src);
  const payees = sends.reduce((n, g) => n + ((g.authorization as { allow_list?: string[] }).allow_list?.length ?? 0), 0);
  return r('payeeLists', 'proven', `${sends.length} payment grant${sends.length === 1 ? '' : 's'} from ${owners} owner${owners === 1 ? '' : 's'}, ${payees} payee${payees === 1 ? '' : 's'} listed in total, every one capped and expiring.`, src);
}

const GENERIC_OK = new Set(['/cosmos.gov.v1.MsgVote', '/cosmos.gov.v1beta1.MsgVote', '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward']);

export function judgeNoWidening(grants: Grant[]): Guarantee {
  const src = `${REST}/cosmos/authz/v1beta1/grants/grantee/${LIVE_AGENT}`;
  const odd = grants.filter((g) => {
    const a = g.authorization ?? {};
    const t = a['@type'];
    if (!g.expiration) return true;
    if (t === '/cosmos.bank.v1beta1.SendAuthorization') return false;
    if (t === '/cosmos.staking.v1beta1.StakeAuthorization') {
      const s = a as { authorization_type?: string; allow_list?: { address?: string[] } };
      return s.authorization_type !== 'AUTHORIZATION_TYPE_DELEGATE' || !(s.allow_list?.address?.length);
    }
    if (t === '/cosmos.authz.v1beta1.GenericAuthorization') return !GENERIC_OK.has(String((a as { msg?: string }).msg));
    return true;
  });
  if (odd.length) return r('noWidening', 'failed', `${odd.length} grant${odd.length === 1 ? '' : 's'} outside pay / delegate-to-listed-validator / vote / claim rewards.`, src);
  return r('noWidening', 'proven', `All ${grants.length} grants are pay-to-listed-payee, delegate-to-listed-validator, vote or claim rewards, each expiring. None can grant, revoke or move funds elsewhere.`, src);
}

export function judgeWindow(j: unknown): Guarantee {
  const src = `${REST}/qorechain/pqc/v1/evm_window/${LIVE_AGENT}`;
  const w = j as { found?: boolean; live?: boolean; allowed_targets?: string[]; validators?: string[]; staking_validators?: string[]; ibc_receivers?: string[]; remaining_blocks?: string };
  if (!w?.found || !w.live) return r('windowScope', 'proven', 'No EVM window is open right now, so Regent can send no EVM transaction at all.', src);
  const targets = (w.allowed_targets ?? []).map((t) => t.toLowerCase());
  const extra = (w.validators?.length ?? 0) + (w.staking_validators?.length ?? 0) + (w.ibc_receivers?.length ?? 0);
  if (targets.length !== 1 || targets[0] !== DECISION_LOG_ADDRESS || extra) return r('windowScope', 'failed', `The window lists ${targets.length} target(s) and ${extra} other receiver(s).`, src);
  return r('windowScope', 'proven', `Open for ${w.remaining_blocks ?? '?'} more blocks; its only target is DecisionLog ${DECISION_LOG_ADDRESS.slice(0, 8)}…`, src);
}

export function judgeSmartRule(j: unknown): Guarantee {
  const src = `${REST}/qorechain/abstractaccount/v1/accounts/${RECORDED_OWNER}/spending_rules`;
  const rules = (j as { rules?: { enabled?: boolean; per_tx_limit?: string; daily_limit?: string }[] })?.rules;
  if (!Array.isArray(rules)) return r('smartRule', 'unknown', 'The spending rules could not be read.', src);
  const ok = rules.find((x) => x.enabled && x.per_tx_limit === '50000' && x.daily_limit === '200000');
  return ok
    ? r('smartRule', 'proven', 'Enabled: 50,000 uqor per transaction, 200,000 uqor per day.', src)
    : r('smartRule', 'failed', 'No enabled rule with 0.05 QOR per transaction and 0.2 QOR per day.', src);
}

export function judgeAnchored(count: number, newestLogged: { seq: number; hash: string } | null, state: string | null): Guarantee {
  const src = `DecisionLog ${DECISION_LOG_ADDRESS} on the QoreChain EVM, and the agent’s public log`;
  if (count === 0) return r('anchored', 'failed', 'DecisionLog holds no anchor for Regent.', src);
  if (!newestLogged) return r('anchored', 'unknown', `DecisionLog holds ${count} anchors; the public log did not include entry ${count - 1}.`, src);
  return state === 'anchored'
    ? r('anchored', 'proven', `${count} anchors on chain. Entry ${newestLogged.seq}: ${newestLogged.hash.slice(0, 12)}… matches.`, src)
    : r('anchored', 'failed', `Entry ${newestLogged.seq} on chain does not equal the log’s hash.`, src);
}

export function judgePqGate(g: GateState, registeredKeyB64: string | undefined, statuses: Array<'success' | 'reverted' | null>): Guarantee {
  const src = `eth_call ${MANDATE_GATE} mandateOf(${GATE_OWNER})`;
  if (!registeredKeyB64) return r('pqGate', 'unknown', 'The owner’s ML-DSA-87 key could not be read from x/pqc.', src);
  if (g.pkHash !== keccakB64(registeredKeyB64)) return r('pqGate', 'failed', 'The key MandateGate holds for the owner is not the one x/pqc holds.', src);
  if (g.nonce < 1) return r('pqGate', 'failed', 'No ML-DSA-87-signed policy has been accepted yet.', src);
  const mismatch = GATE_TXS.filter((t, i) => statuses[i] !== t.expect);
  if (mismatch.length) return r('pqGate', statuses.includes(null) ? 'unknown' : 'failed', `${mismatch.length} recorded gate transaction(s) do not match their claimed result.`, src);
  const refused = GATE_TXS.filter((t) => t.expect === 'reverted').length;
  return r('pqGate', 'proven', `Bound to the owner’s x/pqc key; policy #${g.nonce} accepted with its ML-DSA-87 signature (${g.payees} payee, ${Number(g.perTxUqor) / 1e6} QOR a payment). ${refused} attempts reverted on chain: a classical signature, another post-quantum key, a replay.`, src);
}

// ---- reads -----------------------------------------------------------------

async function rest(path: string): Promise<unknown> {
  const res = await fetch(`/api/rest${path}`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`REST ${res.status}`);
  if (!(res.headers.get('content-type') ?? '').includes('json')) throw new Error('not JSON');
  return res.json();
}

async function allGrants(): Promise<Grant[]> {
  const out: Grant[] = [];
  let key = '';
  for (let i = 0; i < 10; i++) {
    const q = key ? `?pagination.key=${encodeURIComponent(key)}` : '';
    const j = (await rest(`/cosmos/authz/v1beta1/grants/grantee/${LIVE_AGENT}${q}`)) as { grants?: Grant[]; pagination?: { next_key?: string | null } };
    if (!Array.isArray(j.grants)) throw new Error('grants unreadable');
    out.push(...j.grants);
    key = j.pagination?.next_key ?? '';
    if (!key) break;
  }
  return out;
}

const unknown = (id: GuaranteeId, source: string): Guarantee => r(id, 'unknown', 'This could not be read from the chain right now.', source);

/** Run every check in parallel; each result arrives through onResult as soon as it is known. */
export async function runGuarantees(logUrl: string | undefined, onResult: (g: Guarantee) => void): Promise<Guarantee[]> {
  const grantsP = allGrants();
  const tasks: Promise<Guarantee>[] = [
    rest(`/qorechain/pqc/v1/account/${LIVE_AGENT}`).then(judgeAgentKey, () => unknown('agentKey', `${REST}/qorechain/pqc/v1/account/${LIVE_AGENT}`)),
    rest(`/qorechain/pqc/v1/kem/${LIVE_AGENT}`).then(judgeAgentKem, () => unknown('agentKem', `${REST}/qorechain/pqc/v1/kem/${LIVE_AGENT}`)),
    grantsP.then((g) => judgePayeeLists(g), () => unknown('payeeLists', `${REST}/cosmos/authz/v1beta1/grants/grantee/${LIVE_AGENT}`)),
    grantsP.then(judgeNoWidening, () => unknown('noWidening', `${REST}/cosmos/authz/v1beta1/grants/grantee/${LIVE_AGENT}`)),
    rest(`/qorechain/pqc/v1/evm_window/${LIVE_AGENT}`).then(judgeWindow, () => unknown('windowScope', `${REST}/qorechain/pqc/v1/evm_window/${LIVE_AGENT}`)),
    rest(`/qorechain/abstractaccount/v1/accounts/${RECORDED_OWNER}/spending_rules`).then(judgeSmartRule, () => unknown('smartRule', `${REST}/qorechain/abstractaccount/v1/accounts/${RECORDED_OWNER}/spending_rules`)),
    (async () => {
      try {
        const text = logUrl ? await (await fetch(logUrl, { signal: AbortSignal.timeout(15_000) })).text() : '';
        const rows = text.split('\n').map((l) => { try { return JSON.parse(l) as { seq?: number; hash?: string }; } catch { return null; } });
        const logged = rows.filter((x): x is { seq: number; hash: string } => !!x && typeof x.seq === 'number' && typeof x.hash === 'string');
        const { count } = await readAnchors([]);
        const newest = logged.filter((e) => e.seq === count - 1).pop() ?? null;
        const state = newest ? (await readAnchors([newest])).states[newest.seq] ?? null : null;
        return judgeAnchored(count, newest, state);
      } catch {
        return unknown('anchored', `DecisionLog ${DECISION_LOG_ADDRESS}`);
      }
    })(),
    (async () => {
      try {
        const [g, acct, statuses] = await Promise.all([
          readGate(),
          rest(`/qorechain/pqc/v1/account/${GATE_OWNER}`) as Promise<{ account?: { public_key?: string } }>,
          Promise.all(GATE_TXS.map((t) => receiptStatus(t.hash).then((x) => x?.status ?? null, () => null))),
        ]);
        return judgePqGate(g, acct.account?.public_key, statuses);
      } catch {
        return unknown('pqGate', `eth_call ${MANDATE_GATE} mandateOf(${GATE_OWNER})`);
      }
    })(),
  ];
  return Promise.all(tasks.map((t) => t.then((g) => { onResult(g); return g; })));
}
