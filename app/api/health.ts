// SYNC NOTE — this handler exists twice: api/health.ts and app/api/health.ts.
// Vercel collects Serverless Functions from <rootDirectory>/api/ only, and
// this project's rootDirectory is null (repo root), so the repo-root copy is
// the one that serves in production; app/api/ is the copy vitest runs
// (vitest include: api/**/*.test.ts). Keep both byte-identical:
// node scripts/check-api-sync.mjs
// Liveness truth endpoint (plan 4/5.4): { ok, checks: [{ name, ok, detail }] },
// HTTP 200 if all pass, 503 otherwise. Read-only; no keys, no signing.
// Checks: (1) four owner->agent grants present and unexpired for > 48 h;
// (2) agent float > 1 QOR; (3) last agent-signed anchor/heartbeat < 8 h;
// (4) public log head age < 12 h; (5) REST reachable and chain id correct;
// (6) no UNLOGGED agent tx in the last 50 (using the public log).
// Until Phase 1 completes (funding, registration, grants, daemon running)
// this endpoint truthfully reports 503 — that is the signal, not a bug.
const REST_TIMEOUT_MS = 10_000;
const HOUR_MS = 3_600_000;

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

interface LogEntryLike {
  hash?: string;
  ts?: string;
  type?: string;
  kind?: string;
  subject?: { type?: string; ref?: string };
}

async function fetchJson(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(REST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

async function fetchLog(url: string): Promise<LogEntryLike[] | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(REST_TIMEOUT_MS) });
    if (!res.ok) return null;
    const text = await res.text();
    const out: LogEntryLike[] = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line) as LogEntryLike);
      } catch {
        // skip corrupt lines; the log's own verifier reports them
      }
    }
    return out;
  } catch {
    return null;
  }
}

// Txs the owner has acknowledged as not agent decisions (ops/acknowledged-txs.json
// in the repo, next to the public log). Same file the local detector reads.
async function fetchAcknowledged(logUrl: string): Promise<Set<string>> {
  const url = logUrl.replace(/evidence\/log\/regent-log\.jsonl$/, 'ops/acknowledged-txs.json');
  if (url === logUrl) return new Set();
  const j = (await fetchJson(url)) as { acknowledged?: Array<{ hash?: string }> } | null;
  return new Set((j?.acknowledged ?? []).map((a) => String(a.hash ?? '').toUpperCase()));
}

const DECISION_LOG = '05b978b827050c1127ecb04e49f95b7bd364aa40';
const RECORD_SELECTOR = 'cca80438';

/** The log hash a raw EVM tx writes to DecisionLog via record(seq, prev, hash), or null when it is anything else. */
export function anchoredHash(raw: string): string | null {
  const hex = raw.toLowerCase().replace(/^0x/, '');
  const to = hex.indexOf('94' + DECISION_LOG);
  if (to < 0) return null;
  const at = hex.indexOf(RECORD_SELECTOR, to + 42);
  if (at < 0) return null;
  const hash = hex.slice(at + 8 + 128, at + 8 + 192);
  return /^[0-9a-f]{64}$/.test(hash) ? hash : null;
}

export default async function handler(req: any, res: any): Promise<void> {
  if (String(req.method ?? 'GET').toUpperCase() !== 'GET') {
    res.status(405);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: 'only GET is allowed' }));
    return;
  }
  const rest = (process.env.UPSTREAM_REST_URL ?? 'https://api-testnet.qore.host').replace(/\/$/, '');
  const owner = process.env.VITE_REGENT_OWNER ?? process.env.REGENT_OWNER ?? '';
  const agent = process.env.VITE_REGENT_AGENT ?? process.env.REGENT_AGENT ?? '';
  const logUrl = process.env.VITE_REGENT_LOG_URL ?? process.env.REGENT_LOG_URL ?? '';
  const checks: Check[] = [];
  const now = Date.now();

  // (5) REST reachable and chain id correct.
  const nodeInfo = (await fetchJson(`${rest}/cosmos/base/tendermint/v1beta1/node_info`)) as {
    default_node_info?: { network?: string };
  } | null;
  const network = nodeInfo?.default_node_info?.network;
  checks.push({
    name: 'rest_reachable_chain_id',
    ok: network === 'qorechain-diana',
    detail: network ? `chain id ${network}` : 'node_info unreachable',
  });

  // (1) Four owner->agent grants present and unexpired for > 48 h.
  if (!owner) {
    checks.push({ name: 'grants', ok: false, detail: 'owner address not configured' });
  } else {
    const data = (await fetchJson(`${rest}/cosmos/authz/v1beta1/grants/granter/${owner}`)) as {
      grants?: Array<{ authorization?: Record<string, unknown>; expiration?: string }>;
    } | null;
    const want = new Map<string, string>([
      ['/cosmos.bank.v1beta1.SendAuthorization', '/cosmos.bank.v1beta1.MsgSend'],
      ['/cosmos.staking.v1beta1.StakeAuthorization', '/cosmos.staking.v1beta1.MsgDelegate'],
      ['/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward', 'claim'],
      ['/cosmos.gov.v1.MsgVote', 'vote'],
    ]);
    const found = new Set<string>();
    const expiring: string[] = [];
    for (const g of data?.grants ?? []) {
      const auth = (g.authorization ?? {}) as Record<string, unknown>;
      const type = String(auth['@type'] ?? '');
      let key: string | null = null;
      if (type === '/cosmos.bank.v1beta1.SendAuthorization') key = type;
      else if (type === '/cosmos.staking.v1beta1.StakeAuthorization') key = type;
      else if (type === '/cosmos.authz.v1beta1.GenericAuthorization') {
        key = String(auth.msg ?? '');
      }
      if (!key || !want.has(key)) continue;
      const exp = Date.parse(g.expiration ?? '');
      if (Number.isNaN(exp) || exp - now <= 48 * HOUR_MS) {
        expiring.push(want.get(key) ?? key);
        continue;
      }
      found.add(key);
    }
    const missing = [...want.values()].filter((v) => {
      const k = [...want.entries()].find(([, val]) => val === v)?.[0];
      return k ? !found.has(k) : true;
    });
    const ok = missing.length === 0 && expiring.length === 0;
    checks.push({
      name: 'grants',
      ok,
      detail: ok
        ? '4 grants present, all valid > 48 h'
        : `missing: ${missing.join(', ') || 'none'}; expiring < 48 h: ${expiring.join(', ') || 'none'}`,
    });
  }

  // (2) Agent float > 1 QOR.
  if (!agent) {
    checks.push({ name: 'agent_float', ok: false, detail: 'agent address not configured' });
  } else {
    const data = (await fetchJson(`${rest}/cosmos/bank/v1beta1/balances/${agent}`)) as {
      balances?: Array<{ denom: string; amount: string }>;
    } | null;
    const row = (data?.balances ?? []).find((b) => b.denom === 'uqor');
    const bal = row ? BigInt(row.amount) : 0n;
    checks.push({
      name: 'agent_float',
      ok: bal > 1_000_000n,
      detail: `agent balance ${(Number(bal) / 1_000_000).toFixed(6)} QOR`,
    });
  }

  // (3)+(4)+(6) need the public log.
  const entries = logUrl ? await fetchLog(logUrl) : null;
  if (!entries) {
    checks.push({ name: 'last_anchor', ok: false, detail: logUrl ? 'public log unreachable' : 'log URL not configured' });
    checks.push({ name: 'log_head_age', ok: false, detail: logUrl ? 'public log unreachable' : 'log URL not configured' });
    checks.push({ name: 'unlogged', ok: false, detail: logUrl ? 'public log unreachable' : 'log URL not configured' });
  } else {
    const times = entries
      .map((e) => Date.parse(e.ts ?? ''))
      .filter((t) => !Number.isNaN(t));
    // (3) Last anchor/heartbeat: newest anchor entry or heartbeat skip decision.
    const anchorTimes = entries
      .filter(
        (e) =>
          e.type === 'anchor' ||
          (e.kind === 'skip' && e.subject?.ref === 'heartbeat'),
      )
      .map((e) => Date.parse(e.ts ?? ''))
      .filter((t) => !Number.isNaN(t));
    const lastAnchor = anchorTimes.length > 0 ? Math.max(...anchorTimes) : null;
    checks.push({
      name: 'last_anchor',
      ok: lastAnchor !== null && now - lastAnchor < 8 * HOUR_MS,
      detail:
        lastAnchor === null
          ? 'no anchor/heartbeat in the public log yet'
          : `last anchor/heartbeat ${((now - lastAnchor) / HOUR_MS).toFixed(1)} h ago`,
    });
    // (4) Public log head age < 12 h.
    const head = times.length > 0 ? Math.max(...times) : null;
    checks.push({
      name: 'log_head_age',
      ok: head !== null && now - head < 12 * HOUR_MS,
      detail:
        head === null
          ? 'public log is empty'
          : `log head ${((now - head) / HOUR_MS).toFixed(1)} h ago`,
    });
    // (6) No UNLOGGED agent tx in the last 50.
    if (!agent) {
      checks.push({ name: 'unlogged', ok: false, detail: 'agent address not configured' });
    } else {
      const decisionHashes = new Set(
        entries.filter((e) => !('type' in e) && typeof e.hash === 'string').map((e) => e.hash as string),
      );
      const data = (await fetchJson(
        `${rest}/cosmos/tx/v1beta1/txs?query=${encodeURIComponent(`message.sender='${agent}'`)}&limit=50&order_by=ORDER_BY_DESC`,
      )) as {
        txs?: Array<{ body?: { memo?: string; messages?: Array<{ '@type'?: string; raw?: string }> } }>;
        tx_responses?: Array<{ txhash?: string }>;
      } | null;
      // Every hash in the public log (decisions and other signed rows): an
      // EVM anchor is logged when it writes one of these to DecisionLog.
      const logHashes = new Set(
        entries.map((e) => (typeof e.hash === 'string' ? e.hash.toLowerCase() : '')).filter(Boolean),
      );
      let anchors = 0;
      let renewals = 0;
      const txs = data?.txs ?? [];
      const ack = await fetchAcknowledged(logUrl);
      const hashes = (data?.tx_responses ?? []).map((r) => String(r.txhash ?? '').toUpperCase());
      let unlogged = 0;
      for (const [i, tx] of txs.entries()) {
        if (ack.has(hashes[i] ?? '#')) continue;
        const msg = tx.body?.messages?.[0];
        if (msg?.['@type'] === '/cosmos.evm.vm.v1.MsgEthereumTx') {
          const anchored = anchoredHash(String(msg.raw ?? ''));
          if (anchored && logHashes.has(anchored)) { anchors++; continue; }
          unlogged++;
          continue;
        }
        const memo = String(tx.body?.memo ?? '');
        if (msg?.['@type'] === '/qorechain.pqc.v1.MsgOpenEVMWindow' && memo.startsWith('regent window keeper:')) { renewals++; continue; }
        if (/^regent1:head:\d+:[0-9a-f]{64}$/.test(memo)) continue;
        const m = /^regent1:([0-9a-f]{64})\|/.exec(memo);
        if (!m || !decisionHashes.has(m[1] as string)) unlogged++;
      }
      checks.push({
        name: 'unlogged',
        ok: unlogged === 0,
        detail: `${unlogged} unlogged agent tx(s) in the last ${txs.length} (${anchors} DecisionLog anchors of logged hashes, ${renewals} window renewals)`,
      });
    }
  }

  const ok = checks.every((c) => c.ok);
  res.status(ok ? 200 : 503);
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify({ ok, checks }));
}
