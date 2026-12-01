// SYNC NOTE — this handler exists twice: api/rest-proxy.ts and app/api/rest-proxy.ts.
// Vercel collects Serverless Functions from <rootDirectory>/api/ only, and
// this project's rootDirectory is null (repo root), so the repo-root copy is
// the one that serves in production; app/api/ is the copy vitest runs
// (vitest include: api/**/*.test.ts). Keep both byte-identical:
// node scripts/check-api-sync.mjs
// GET-only REST proxy to the QoreChain testnet REST endpoint.
// Static file (not a [...path] catch-all): the catch-all
// app/api/rest/[...path].ts never routed in production — Vercel answered
// platform 404 (NOT_FOUND) for every /api/rest/* path while the static
// health.ts / rpc.ts next to it served fine. This file is reached by an
// explicit rewrite in vercel.json (root and app):
//   /api/rest/(.*) -> /api/rest-proxy?path=/$1
// Forwards only allow-listed path prefixes to UPSTREAM_REST_URL, with size
// caps and cache headers. No credentials are attached; no key material is
// ever accepted or logged here. A POST to exactly
// /cosmos/tx/v1beta1/simulate is allowed (body <= 64 KB) for the lab dry-run.
const ALLOW_PREFIXES = [
  '/cosmos/auth/v1beta1/',
  '/cosmos/bank/v1beta1/balances/',
  '/cosmos/tx/v1beta1/txs',
  '/cosmos/authz/v1beta1/grants',
  '/cosmos/gov/v1/proposals',
  '/cosmos/gov/v1/params/',
  '/cosmos/staking/v1beta1/validators',
  '/cosmos/staking/v1beta1/delegations/',
  '/qorechain/abstractaccount/v1/accounts/',

  '/cosmos/staking/v1beta1/pool',
  '/cosmos/distribution/v1beta1/delegators/',
  '/cosmos/feegrant/v1beta1/allowances/',
  '/cosmos/mint/v1beta1/inflation',
  '/cosmos/base/tendermint/v1beta1/',
  '/cosmos/base/node/v1beta1/',
  '/cosmos/upgrade/v1beta1/applied_plan/',
  '/qorechain/pqc/v1/',
  '/qorechain/ai/v1/stats',
] as const;

const SIMULATE_PATH = '/cosmos/tx/v1beta1/simulate';
const MAX_QUERY_CHARS = 1024;
const MAX_SIMULATE_BODY_BYTES = 64 * 1024;
const MAX_UPSTREAM_BODY_BYTES = 5 * 1024 * 1024;

/** True when the reconstructed path may be proxied. Exported for tests. */
export function isAllowedRestPath(path: string): boolean {
  return ALLOW_PREFIXES.some((p) => path.startsWith(p));
}

function badPath(rawUrl: string, segments: string[]): string | null {
  if (/%2e/i.test(rawUrl)) return 'encoded dot in path';
  for (const s of segments) {
    if (s === '' || s === '.' || s === '..') return 'empty or dot segment in path';
    if (s.includes('..')) return 'dot-dot in path';
  }
  return null;
}

function json(res: any, status: number, body: unknown): void {
  res.status(status);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
}

/** Per-account state that changes with the owner's own transactions. */
const ACCOUNT_STATE =
  /^\/(cosmos\/(auth\/v1beta1\/accounts|bank\/v1beta1\/(balances|spendable_balances)|authz\/v1beta1\/grants)|qorechain\/(pqc\/v1\/account|abstractaccount\/v1))(\/|\?|$)/;

export default async function handler(req: any, res: any): Promise<void> {
  const method = String(req.method ?? 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    res.status(204);
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-methods', 'GET, POST');
    res.setHeader('access-control-allow-headers', 'content-type, accept');
    res.end();
    return;
  }
  const rawUrl = String(req.url ?? '');
  // The rewrite passes the upstream path as ?path=/cosmos/... ; any other
  // query params on the original request are forwarded, minus `path`.
  // Parse the query from the raw URL (callers/tests may carry it only
  // there, not in req.query).
  const rawPath = req.query?.path;
  const pathStr = Array.isArray(rawPath) ? `/${rawPath.join('/')}` : String(rawPath ?? '');
  // Keep empty/dot segments for validation (badPath rejects them) — only
  // the leading empty from the leading slash is dropped.
  const segments = pathStr.split('/').slice(pathStr.startsWith('/') ? 1 : 0);
  const qIndex = rawUrl.indexOf('?');
  const forwarded = new URLSearchParams(qIndex >= 0 ? rawUrl.slice(qIndex + 1) : '');
  forwarded.delete('path');
  const query = forwarded.toString();
  if (query.length > MAX_QUERY_CHARS) {
    json(res, 400, { error: 'query string over 1 KB' });
    return;
  }
  const path = `/${segments.join('/')}`;
  const pathProblem = badPath(rawUrl, segments);
  if (pathProblem) {
    json(res, 400, { error: pathProblem });
    return;
  }
  const isSimulate = path === SIMULATE_PATH;
  if (method === 'POST' && !isSimulate) {
    json(res, 405, { error: 'only GET is proxied (POST only for /cosmos/tx/v1beta1/simulate)' });
    return;
  }
  if (method !== 'GET' && method !== 'POST') {
    json(res, 405, { error: 'method not allowed' });
    return;
  }
  if (!isSimulate && !isAllowedRestPath(path)) {
    json(res, 403, { error: 'path not on the allow-list' });
    return;
  }
  const upstream = (process.env.UPSTREAM_REST_URL ?? 'https://api-testnet.qore.host').replace(
    /\/$/,
    '',
  );
  const url = `${upstream}${path}${query ? `?${query}` : ''}`;
  let upstreamRes: Response;
  try {
    if (method === 'POST') {
      const rawBody =
        typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? '');
      if (new TextEncoder().encode(rawBody).length > MAX_SIMULATE_BODY_BYTES) {
        json(res, 413, { error: 'simulate body over 64 KB' });
        return;
      }
      upstreamRes = await fetch(url, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: rawBody,
        signal: AbortSignal.timeout(20_000),
      });
    } else {
      upstreamRes = await fetch(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(20_000),
      });
    }
  } catch (err) {
    json(res, 502, { error: `upstream unreachable: ${err instanceof Error ? err.message : String(err)}` });
    return;
  }
  const text = await upstreamRes.text();
  if (new TextEncoder().encode(text).length > MAX_UPSTREAM_BODY_BYTES) {
    json(res, 502, { error: 'upstream response over 5 MB' });
    return;
  }
  // Cache: lists are fresh for 5 s; a finalized /txs/{hash} (tx_response.code
  // present) is immutable for an hour. Account state an owner just changed
  // (sequence, balance, PQ key, grants, linked keys) and any error answer
  // (e.g. a tx not indexed yet) are never cached: a stale sequence makes the
  // next signature fail, a stale 404 hides a tx that just landed.
  let cache = 's-maxage=5, stale-while-revalidate=30';
  if (upstreamRes.status !== 200 || ACCOUNT_STATE.test(path)) {
    cache = 'no-store';
  } else if (/^\/cosmos\/tx\/v1beta1\/txs\/[0-9a-fA-F]{64}$/.test(path)) {
    try {
      const parsed = JSON.parse(text) as { tx_response?: { code?: unknown } };
      if (parsed.tx_response && typeof parsed.tx_response.code === 'number') {
        cache = 's-maxage=3600, immutable';
      }
    } catch {
      // not JSON; keep the list cache header
    }
  }
  res.status(upstreamRes.status);
  res.setHeader('cache-control', cache);
  if (method === 'GET') res.setHeader('access-control-allow-origin', '*');
  const ct = upstreamRes.headers.get('content-type');
  res.setHeader('content-type', ct ?? 'application/json');
  res.end(text);
}
