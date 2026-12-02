// Regent monitor-api — keyless, read-only public backend (Render).
// Serves the proofs/claims feed with LIVE on-chain re-verification, the
// decision-log mirror, and an independent health endpoint.
//
// KEYLESS BY DESIGN: no signer, no private key, no keystore, no secrets.
// It only reads public data: the bundled snapshot (data/snapshot.json, a
// copy of app/public/snapshot.json), the public decision log
// (data/log.jsonl — absent until the log publisher publishes its first
// rows), and the public QoreChain testnet REST endpoint. It never writes
// to the chain and never holds any credential. Anything it cannot verify
// it reports honestly (verified: null / empty entries) — never invented.
//
// Endpoints (all GET, JSON, CORS *):
//   GET /          service info + endpoint list
//   GET /health    { ok, checks[] } — 200 when the chain is reachable with
//                  the right chain id and a fresh block, 503 otherwise.
//                  Also reports the Vercel /api/health status honestly
//                  (it serves 503 truthfully as of 2026-11-29: owner/agent
//                  not configured; the /api/rest proxy 404s — Vercel
//                  platform NOT_FOUND, no function matched).
//   GET /feed      snapshot claims, each re-verified live against the
//                  chain (tx lookup; code compared to the recorded code).
//                  Cached 120 s. verified: true | false | null
//                  (null = upstream unreachable, not a verdict).
//   GET /snapshot  the bundled snapshot as recorded
//   GET /log       decision-log mirror; today: { entries: [], count: 0 }
//                  with an honest note — evidence/log/regent-log.jsonl
//                  does not exist yet, so there are no live rows to serve.
//                  No fixture rows are mixed in here.
// Env (public values only, no secrets):
//   PORT, UPSTREAM_REST_URL (default https://api-testnet.qore.host),
//   VERCEL_APP_URL (default https://regent-app-six.vercel.app)
// Node built-ins only — no dependencies.
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT ?? 10000);
const REST = (process.env.UPSTREAM_REST_URL ?? 'https://api-testnet.qore.host').replace(/\/$/, '');
const VERCEL_APP = (process.env.VERCEL_APP_URL ?? 'https://regent-app-six.vercel.app').replace(/\/$/, '');
const FETCH_TIMEOUT_MS = 10_000;
const FEED_CACHE_MS = 120_000;
const HEALTH_CACHE_MS = 30_000;

const dir = dirname(fileURLToPath(import.meta.url));
const snapshot = JSON.parse(readFileSync(join(dir, 'data', 'snapshot.json'), 'utf8'));

function parseLog(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* skip corrupt lines */ }
  }
  return out;
}

// The published log lives in the repo at evidence/log/regent-log.jsonl, outside
// this service's Render root. REGENT_LOG_URL (the raw GitHub URL) is fetched
// and cached for 60 s; the local data/log.jsonl is only the fallback.
const LOG_URL = process.env.REGENT_LOG_URL ?? '';
let logCache = { at: 0, entries: null };
async function readLogEntries() {
  if (LOG_URL) {
    if (logCache.entries && Date.now() - logCache.at < 60_000) return logCache.entries;
    try {
      const res = await fetch(LOG_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (res.ok) {
        logCache = { at: Date.now(), entries: parseLog(await res.text()) };
        return logCache.entries;
      }
    } catch { /* fall through to the cache or the local file */ }
    if (logCache.entries) return logCache.entries;
  }
  const p = join(dir, 'data', 'log.jsonl');
  if (!existsSync(p)) return [];
  return parseLog(readFileSync(p, 'utf8'));
}

async function fetchJson(url) {
  try {
    const res = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return { status: res.status, json: null };
    return { status: res.status, json: await res.json() };
  } catch {
    return { status: 0, json: null };
  }
}

async function fetchStatus(url) {
  try {
    const res = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    return res.status;
  } catch {
    return 0;
  }
}

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'cache-control': 'no-store',
  });
  res.end(payload);
}

// --- /feed: claims re-verified live against the chain -----------------------
let feedCache = null; // { at, body }
async function buildFeed() {
  const now = Date.now();
  if (feedCache && now - feedCache.at < FEED_CACHE_MS) return feedCache.body;
  const claims = await Promise.all(
    (snapshot.claims ?? []).map(async (c) => {
      const { status, json } = await fetchJson(`${REST}/cosmos/tx/v1beta1/txs/${c.hash}`);
      const txResp = json?.tx_response ?? null;
      let verified = null;
      let height = null;
      let onChainCode = null;
      let onChainRawLog = null;
      if (status === 0 || txResp === null) {
        verified = null; // upstream unreachable — not a verdict
      } else {
        height = txResp.height ?? null;
        onChainCode = Number(txResp.code);
        onChainRawLog = String(txResp.raw_log ?? '').slice(0, 200);
        verified = onChainCode === Number(c.code);
      }
      return {
        hash: c.hash, kind: c.kind, label: c.label, code: c.code,
        memo: c.memo ?? '', rawLog: c.rawLog ?? '', recorded: c.recorded,
        identity: c.identity ?? null,
        verified, height, onChainCode, onChainRawLog,
      };
    }),
  );
  const body = {
    service: 'regent-monitor-api',
    capturedAt: snapshot.capturedAt,
    source: snapshot.source,
    chain: snapshot.chain,
    identity: snapshot.identity ?? null,
    grants: snapshot.grants ?? [],
    numbers: snapshot.numbers ?? {},
    stats: snapshot.stats ?? {},
    claims,
    verifiedAt: new Date(now).toISOString(),
    note: 'Claims are the recorded Round-3 probe proofs (28 Nov 2026, builder-run). '
      + 'verified=true means the tx exists on chain with the recorded result code right now; '
      + 'verified=null means the testnet REST endpoint did not answer, not that the claim failed.',
  };
  feedCache = { at: now, body };
  return body;
}

// --- /health: independent health signal (not Vercel) ------------------------
let healthCache = null; // { at, status, body }
async function buildHealth() {
  const now = Date.now();
  if (healthCache && now - healthCache.at < HEALTH_CACHE_MS) return healthCache;
  const checks = [];
  const { status: niStatus, json: ni } = await fetchJson(`${REST}/cosmos/base/tendermint/v1beta1/node_info`);
  const network = ni?.default_node_info?.network ?? null;
  checks.push({
    name: 'rest_reachable_chain_id',
    ok: network === 'qorechain-diana',
    detail: network ? `chain id ${network}` : `node_info unreachable (HTTP ${niStatus})`,
  });
  const { json: latest } = await fetchJson(`${REST}/cosmos/base/tendermint/v1beta1/blocks/latest`);
  const header = latest?.block?.header ?? null;
  const blockTime = header?.time ? Date.parse(header.time) : NaN;
  const blockAgeS = Number.isNaN(blockTime) ? null : Math.max(0, Math.round((now - blockTime) / 1000));
  checks.push({
    name: 'latest_block',
    ok: header !== null && blockAgeS !== null && blockAgeS < 600,
    detail: header ? `height ${header.height}, ${blockAgeS}s old` : 'latest block unreachable',
  });
  const vercelStatus = await fetchStatus(`${VERCEL_APP}/api/health`);
  checks.push({
    name: 'vercel_health',
    ok: vercelStatus === 200 || vercelStatus === 503,
    detail: vercelStatus === 0
      ? 'Vercel app unreachable'
      : `Vercel /api/health -> HTTP ${vercelStatus} (200 = all checks pass, 503 = truthfully failing until grants/funding land, 404 = function not served)`,
  });
  const snapAgeH = (now - Date.parse(snapshot.capturedAt)) / 3_600_000;  checks.push({
    name: 'snapshot_freshness',
    ok: true,
    detail: `snapshot captured ${snapshot.capturedAt} (${snapAgeH.toFixed(1)}h ago); /feed re-verifies every claim live`,
  });
  const logEntries = await readLogEntries();
  checks.push({
    name: 'decision_log',
    ok: true,
    detail: logEntries.length === 0
      ? '0 live decision-log rows published yet (no log reachable at REGENT_LOG_URL or data/log.jsonl; /log reports this honestly)'
      : `${logEntries.length} decision-log rows mirrored`,
  });
  const coreOk = checks[0].ok && checks[1].ok;
  const body = { ok: coreOk, service: 'regent-monitor-api', checks, checkedAt: new Date(now).toISOString() };
  const out = { status: coreOk ? 200 : 503, body };
  healthCache = { at: now, ...out };
  return out;
}

const server = createServer(async (req, res) => {
  const method = String(req.method ?? 'GET').toUpperCase();
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET',
      'access-control-allow-headers': 'content-type, accept',
    });
    res.end();
    return;
  }
  if (method !== 'GET') {
    send(res, 405, { error: 'only GET is allowed' });
    return;
  }
  if (url.pathname === '/') {
    send(res, 200, {
      service: 'regent-monitor-api',
      keyless: true,
      description: 'Keyless read-only public backend for Regent: live-verified proofs/claims feed, decision-log mirror, independent health. No signer, no keys, no secrets.',
      repo: 'https://github.com/mohamedwael201193/regent',
      app: VERCEL_APP,
      chain: 'qorechain-diana (testnet)',
      endpoints: ['GET /health', 'GET /feed', 'GET /snapshot', 'GET /log'],
    });
    return;
  }
  if (url.pathname === '/health') {
    const { status, body } = await buildHealth();
    send(res, status, body);
    return;
  }
  if (url.pathname === '/feed') {
    send(res, 200, await buildFeed());
    return;
  }
  if (url.pathname === '/snapshot') {
    send(res, 200, snapshot);
    return;
  }
  if (url.pathname === '/log') {
    const entries = await readLogEntries();
    send(res, 200, {
      entries,
      count: entries.length,
      source: entries.length === 0
        ? 'No live decision-log rows published yet. The log publisher (regent publish-log) has not published evidence/log/regent-log.jsonl; until it does this mirror is honestly empty. Builder-run probe decisions are served by /feed.'
        : 'Mirror of evidence/log/regent-log.jsonl as published by the log publisher.',
    });
    return;
  }
  send(res, 404, { error: 'not found', endpoints: ['GET /health', 'GET /feed', 'GET /snapshot', 'GET /log'] });
});

server.listen(PORT, () => {
  console.log(`regent-monitor-api listening on ${PORT} (rest=${REST})`);
});
