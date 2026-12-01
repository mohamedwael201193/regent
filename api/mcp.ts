// SYNC NOTE — this handler exists twice: api/mcp.ts and app/api/mcp.ts.
// Vercel collects Serverless Functions from <rootDirectory>/api/ only, and
// this project's rootDirectory is null (repo root), so the repo-root copy is
// the one that serves in production; app/api/ is the copy vitest runs
// (vitest include: api/**/*.test.ts). Keep both byte-identical:
// node scripts/check-api-sync.mjs
//
// Read-only QoreChain tools for AI agents, served by the official QoreChain MCP
// server (@qorechain/mcp): blocks, transactions, accounts, validators, staking
// tiers, hybrid-signature status, contract reads, fee estimates and simulation.
// It never signs, never holds a key and never broadcasts, so this endpoint
// cannot move funds even if an agent asks it to. Writes stay on Regent's own
// signed path (the agent's grants), which is the point of the separation.
import { createHttpHandler } from '@qorechain/mcp';

const PATH = '/api/mcp';

const handle = createHttpHandler({
  path: PATH,
  rateLimitPerMinute: 120,
  // Only Regent's own pages may call this from a browser. Server-side MCP
  // clients send no Origin header and are unaffected.
  allowedOrigins: [
    'https://regent-app-six.vercel.app',
    'http://localhost:5173',
  ],
});

type NodeRequest = {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  on: (event: string, cb: (chunk?: unknown) => void) => void;
};
type NodeResponse = {
  status: (code: number) => void;
  setHeader: (name: string, value: string) => void;
  end: (body?: unknown) => void;
};

function headerEntries(headers: NodeRequest['headers']): [string, string][] {
  const out: [string, string][] = [];
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const one of value) out.push([name, one]);
    else out.push([name, value]);
  }
  return out;
}

async function readBody(req: NodeRequest): Promise<Buffer | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk as Buffer)));
    req.on('end', () => resolve());
    req.on('error', (err) => reject(err));
  });
  return Buffer.concat(chunks);
}

export default async function handler(req: NodeRequest, res: NodeResponse): Promise<void> {
  const proto = String(req.headers['x-forwarded-proto'] ?? 'https');
  const host = String(req.headers.host ?? 'regent-app-six.vercel.app');
  const raw = req.url ?? PATH;
  const url = new URL(raw.startsWith('/') ? `${proto}://${host}${raw}` : raw);
  if (url.pathname === `${PATH}/healthz`) url.pathname = '/healthz';
  const body = await readBody(req);
  const init: RequestInit = { method: req.method ?? 'POST', headers: headerEntries(req.headers) };
  if (body && body.length > 0) init.body = body;
  let response: Response;
  try {
    response = await handle(new Request(url.toString(), init));
  } catch (err) {
    res.status(500);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: `mcp handler failed: ${err instanceof Error ? err.message : String(err)}` }));
    return;
  }
  res.status(response.status);
  response.headers.forEach((value, name) => res.setHeader(name, value));
  res.end(Buffer.from(await response.arrayBuffer()));
}
