// SYNC NOTE — this handler exists twice: api/rpc.ts and app/api/rpc.ts.
// Vercel collects Serverless Functions from <rootDirectory>/api/ only, and
// this project's rootDirectory is null (repo root), so the repo-root copy is
// the one that serves in production; app/api/ is the copy vitest runs
// (vitest include: api/**/*.test.ts). Keep both byte-identical:
// node scripts/check-api-sync.mjs
// JSON-RPC proxy to the QoreChain testnet RPC endpoint (plan 4).
// Allow-listed methods only; body <= 256 KB; batch <= 10. Broadcasts are
// rate-limited best-effort in memory: 3 per IP per hour (the limit protects
// the shared per-IP upstream rate limit, not funds). No credentials attached.
const ALLOW_METHODS = [
  'broadcast_tx_sync',
  'broadcast_tx_async',
  'tx',
  'tx_search',
  'status',
  'abci_info',
] as const;

const BROADCAST_METHODS = new Set(['broadcast_tx_sync', 'broadcast_tx_async']);
const MAX_BODY_BYTES = 256 * 1024;
const MAX_BATCH = 10;
const BROADCAST_PER_IP_PER_HOUR = 3;

/** True when the JSON-RPC method may be proxied. Exported for tests. */
export function isAllowedRpcMethod(method: string): boolean {
  return (ALLOW_METHODS as readonly string[]).includes(method);
}

interface Bucket {
  count: number;
  resetAt: number;
}
const broadcastBuckets = new Map<string, Bucket>();

function clientIp(req: any): string {
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0]?.trim() ?? 'unknown';
  }
  return req.socket?.remoteAddress ?? 'unknown';
}

function broadcastAllowed(ip: string): boolean {
  const now = Date.now();
  const bucket = broadcastBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    broadcastBuckets.set(ip, { count: 1, resetAt: now + 3_600_000 });
    return true;
  }
  if (bucket.count >= BROADCAST_PER_IP_PER_HOUR) return false;
  bucket.count += 1;
  return true;
}

function json(res: any, status: number, body: unknown): void {
  res.status(status);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
}

export default async function handler(req: any, res: any): Promise<void> {
  if (String(req.method ?? '').toUpperCase() !== 'POST') {
    json(res, 405, { error: 'only POST is allowed' });
    return;
  }
  const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? '');
  if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
    json(res, 413, { error: 'body over 256 KB' });
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    json(res, 400, { error: 'body is not valid JSON' });
    return;
  }
  const calls = Array.isArray(parsed) ? parsed : [parsed];
  if (calls.length === 0 || calls.length > MAX_BATCH) {
    json(res, 400, { error: 'batch must have 1..10 calls' });
    return;
  }
  for (const call of calls) {
    const method = (call as { method?: unknown })?.method;
    if (typeof method !== 'string' || !isAllowedRpcMethod(method)) {
      json(res, 403, { error: `method not on the allow-list: ${String(method ?? '')}` });
      return;
    }
  }
  if (calls.some((c) => BROADCAST_METHODS.has(String((c as { method?: unknown })?.method ?? '')))) {
    if (!broadcastAllowed(clientIp(req))) {
      json(res, 429, { error: 'broadcast limit: 3 per IP per hour' });
      return;
    }
  }
  const upstream = (process.env.UPSTREAM_RPC_URL ?? 'https://rpc-testnet.qore.host').replace(
    /\/$/,
    '',
  );
  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(upstream, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: rawBody,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    json(res, 502, { error: `upstream unreachable: ${err instanceof Error ? err.message : String(err)}` });
    return;
  }
  const text = await upstreamRes.text();
  res.status(upstreamRes.status);
  res.setHeader('content-type', upstreamRes.headers.get('content-type') ?? 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(text);
}
