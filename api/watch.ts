// SYNC NOTE — this handler exists twice: api/watch.ts and app/api/watch.ts.
// Keep both byte-identical: node scripts/check-api-sync.mjs
//
// Same-origin pass-through to the always-on agent service (regent-watch on
// Render), so the browser never makes a cross-origin call that fails with a
// CORS error while the service restarts. Only four routes pass, nothing is
// stored, no credential is attached. A down or restarting agent answers a
// clean JSON 503 instead of an HTML page.
const UPSTREAM = (process.env.REGENT_WATCH_UPSTREAM ?? 'https://regent-watch.onrender.com').replace(/\/$/, '');
const MAX_BODY_BYTES = 64 * 1024;

/** The routes that may pass. Exported for tests. */
export function allowedWatchRoute(method: string, path: string): boolean {
  if (method === 'GET') return /^\/thread\/qor1[02-9ac-hj-np-z]{38,58}$/.test(path) || path === '/kem' || path === '/health' || path === '/clients' || path === '/model-receipts';
  if (method === 'POST') return path === '/inbox' || path === '/drip' || path === '/gate/prepare' || path === '/gate/relay';
  return false;
}

function json(res: any, status: number, body: unknown): void {
  res.status(status);
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readBody(req: any): Promise<string> {
  if (typeof req.body === 'string') return req.body;
  if (req.body && typeof req.body === 'object') return JSON.stringify(req.body);
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks).toString('utf8');
}

export const config = { maxDuration: 60 };

export default async function handler(req: any, res: any): Promise<void> {
  const method = String(req.method ?? 'GET').toUpperCase();
  const raw = String(req.query?.path ?? '');
  const path = raw.startsWith('/') ? raw : `/${raw}`;
  if (!allowedWatchRoute(method, path)) {
    json(res, 403, { ok: false, reason: 'RouteNotAllowed' });
    return;
  }
  let body: string | undefined;
  if (method === 'POST') {
    body = await readBody(req);
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
      json(res, 413, { ok: false, reason: 'TooLarge' });
      return;
    }
  }
  try {
    const up = await fetch(`${UPSTREAM}${path}`, {
      method,
      headers: method === 'POST' ? { 'content-type': 'application/json' } : undefined,
      body,
      // A MandateGate relay opens an EVM window and waits for the block: give it longer.
      signal: AbortSignal.timeout(path === '/gate/relay' ? 55_000 : 25_000),
    });
    const type = up.headers.get('content-type') ?? '';
    if (!type.includes('json')) {
      json(res, 503, { ok: false, reason: 'AgentUnavailable', detail: 'The agent service is restarting or unreachable. Try again in a minute.' });
      return;
    }
    const text = await up.text();
    res.status(up.status);
    res.setHeader('content-type', 'application/json');
    res.setHeader('cache-control', 'no-store');
    res.end(text);
  } catch {
    json(res, 503, { ok: false, reason: 'AgentUnavailable', detail: 'The agent service did not answer in time. Try again in a minute.' });
  }
}
