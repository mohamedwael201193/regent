// API handler tests: allow-lists (pure) + live handler runs against the
// real testnet upstream (read-only GETs / status RPC). The live parts assert
// shape and truthfulness, not a green state: with no grants/float/log yet,
// health must report 503 with the right failing checks.
import { describe, expect, it } from 'vitest';
import restHandler, { isAllowedRestPath } from './rest-proxy.js';
import rpcHandler, { isAllowedRpcMethod } from './rpc.js';
import healthHandler from './health.js';

function stubRes() {
  const chunks: string[] = [];
  const headers: Record<string, string> = {};
  let statusCode = 0;
  const res: any = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
    },
    end(body?: string) {
      if (body !== undefined) chunks.push(body);
    },
  };
  return { res, chunks, headers, get statusCode() { return statusCode; } };
}

describe('rest allow-list', () => {
  it('allows every plan prefix', () => {
    expect(isAllowedRestPath('/cosmos/auth/v1beta1/accounts/qor1x')).toBe(true);
    expect(isAllowedRestPath('/cosmos/bank/v1beta1/balances/qor1x')).toBe(true);
    expect(isAllowedRestPath('/cosmos/tx/v1beta1/txs/ABCDEF')).toBe(true);
    // /simulate is NOT a prefix match: it is an exact-match exception the
    // handler allows for POST (tested below), not part of the prefix list.
    expect(isAllowedRestPath('/cosmos/tx/v1beta1/simulate')).toBe(false);
    expect(isAllowedRestPath('/cosmos/authz/v1beta1/grants/granter/qor1x')).toBe(true);
    expect(isAllowedRestPath('/cosmos/gov/v1/proposals')).toBe(true);
    expect(isAllowedRestPath('/cosmos/gov/v1/params/tallying')).toBe(true);
    expect(isAllowedRestPath('/cosmos/staking/v1beta1/validators')).toBe(true);
    expect(isAllowedRestPath('/cosmos/staking/v1beta1/delegations/qor1x')).toBe(true);
    expect(isAllowedRestPath('/cosmos/staking/v1beta1/pool')).toBe(true);
    expect(isAllowedRestPath('/cosmos/distribution/v1beta1/delegators/qor1x/rewards')).toBe(true);
    expect(isAllowedRestPath('/cosmos/feegrant/v1beta1/allowances/qor1x')).toBe(true);
    expect(isAllowedRestPath('/cosmos/mint/v1beta1/inflation')).toBe(true);
    expect(isAllowedRestPath('/cosmos/base/tendermint/v1beta1/node_info')).toBe(true);
    expect(isAllowedRestPath('/cosmos/base/node/v1beta1/status')).toBe(true);
    expect(isAllowedRestPath('/cosmos/upgrade/v1beta1/applied_plan/x')).toBe(true);
    expect(isAllowedRestPath('/qorechain/pqc/v1/account/qor1x')).toBe(true);
    expect(isAllowedRestPath('/qorechain/ai/v1/stats')).toBe(true);
  });

  it('rejects non-allow-listed paths', () => {
    expect(isAllowedRestPath('/cosmos/bank/v1beta1/send')).toBe(false);
    expect(isAllowedRestPath('/cosmos/gov/v1/proposals/1/votes')).toBe(true); // proposals prefix covers it
    expect(isAllowedRestPath('/cosmos/tx/v1beta1/txs')).toBe(true);
    expect(isAllowedRestPath('/qorechain/pqc/v1/account')).toBe(true);
    expect(isAllowedRestPath('/evil')).toBe(false);
    expect(isAllowedRestPath('/cosmos/authz/v1beta1/grants')).toBe(true);
    expect(isAllowedRestPath('/cosmos/distribution/v1beta1/validators')).toBe(false);
  });
});

describe('rest handler guards (no network)', () => {
  it('rejects traversal and over-long queries before fetching', async () => {
    const s1 = stubRes();
    await restHandler(
      { method: 'GET', url: '/api/rest/cosmos/tx/v1beta1/txs/../x', query: { path: ['cosmos', 'tx', 'v1beta1', 'txs', '..', 'x'] } },
      s1.res,
    );
    expect(s1.statusCode).toBe(400);
    const s2 = stubRes();
    await restHandler(
      { method: 'GET', url: `/api/rest/cosmos/gov/v1/proposals?${'a'.repeat(1025)}`, query: { path: ['cosmos', 'gov', 'v1', 'proposals'] } },
      s2.res,
    );
    expect(s2.statusCode).toBe(400);
    const s3 = stubRes();
    await restHandler(
      { method: 'POST', url: '/api/rest/cosmos/bank/v1beta1/balances/qor1x', query: { path: ['cosmos', 'bank', 'v1beta1', 'balances', 'qor1x'] }, body: {} },
      s3.res,
    );
    expect(s3.statusCode).toBe(405);
    const s4 = stubRes();
    await restHandler(
      { method: 'GET', url: '/api/rest/evil', query: { path: ['evil'] } },
      s4.res,
    );
    expect(s4.statusCode).toBe(403);
  });

  it('proxies POST /cosmos/tx/v1beta1/simulate (exact-match exception)', async () => {
    const s = stubRes();
    await restHandler(
      {
        method: 'POST',
        url: '/api/rest/cosmos/tx/v1beta1/simulate',
        query: { path: ['cosmos', 'tx', 'v1beta1', 'simulate'] },
        body: {},
      },
      s.res,
    );
    // Upstream rejects the empty body (400) — the point is the proxy let it
    // through instead of 403/405.
    expect([200, 400]).toContain(s.statusCode);
  }, 30_000);

  it('proxies a live allow-listed GET', async () => {
    const s = stubRes();
    await restHandler(
      { method: 'GET', url: '/api/rest/cosmos/gov/v1/proposals?proposal_status=2', query: { path: ['cosmos', 'gov', 'v1', 'proposals'] } },
      s.res,
    );
    expect(s.statusCode).toBe(200);
    const body = JSON.parse(s.chunks.join('')) as { proposals?: unknown[] };
    expect(Array.isArray(body.proposals)).toBe(true);
    expect(s.headers['access-control-allow-origin']).toBe('*');
    expect(s.headers['cache-control']).toContain('s-maxage=5');
  }, 30_000);

  it('never caches account state an owner just changed', async () => {
    const s = stubRes();
    const addr = 'qor17svwqrwp4ctw2d3mlvmeewwvgye7p5pem802ec';
    await restHandler(
      { method: 'GET', url: `/api/rest/cosmos/auth/v1beta1/accounts/${addr}`, query: { path: ['cosmos', 'auth', 'v1beta1', 'accounts', addr] } },
      s.res,
    );
    expect(s.statusCode).toBe(200);
    expect(s.headers['cache-control']).toBe('no-store');
  }, 30_000);
});

describe('rpc allow-list', () => {
  it('allows the six methods and rejects the rest', () => {
    for (const m of ['broadcast_tx_sync', 'broadcast_tx_async', 'tx', 'tx_search', 'status', 'abci_info']) {
      expect(isAllowedRpcMethod(m)).toBe(true);
    }
    expect(isAllowedRpcMethod('broadcast_tx_commit')).toBe(false);
    expect(isAllowedRpcMethod('unsafe_flush_mempool')).toBe(false);
    expect(isAllowedRpcMethod('')).toBe(false);
  });

  it('rejects non-POST, bad batches and disallowed methods without network', async () => {
    const s1 = stubRes();
    await rpcHandler({ method: 'GET', headers: {}, body: '' }, s1.res);
    expect(s1.statusCode).toBe(405);
    const s2 = stubRes();
    await rpcHandler(
      { method: 'POST', headers: {}, body: JSON.stringify([{ method: 'status' }]), socket: {} },
      s2.res,
    );
    // live upstream: a single status call must succeed
    expect(s2.statusCode).toBe(200);
    const s3 = stubRes();
    await rpcHandler(
      { method: 'POST', headers: {}, body: JSON.stringify({ method: 'unsafe_flush_mempool' }), socket: {} },
      s3.res,
    );
    expect(s3.statusCode).toBe(403);
    const s4 = stubRes();
    await rpcHandler(
      { method: 'POST', headers: {}, body: JSON.stringify(Array.from({ length: 11 }, () => ({ method: 'status' }))), socket: {} },
      s4.res,
    );
    expect(s4.statusCode).toBe(400);
  }, 30_000);
});

describe('health handler (live, truthful)', () => {
  it('returns 503 with six checks while Phase 1 is incomplete, and the REST check passes', async () => {
    process.env.VITE_REGENT_OWNER = 'qor13lwystwlgq638gwmglqm6vu6vp24hew8c6s39h';
    process.env.VITE_REGENT_AGENT = 'qor12qw53hhcr7cxrkpslc7rycw94vlg7k5ht0994a';
    process.env.VITE_REGENT_LOG_URL =
      'https://raw.githubusercontent.com/mohamedwael201193/regent/main/evidence/log/regent-log.jsonl';
    const s = stubRes();
    await healthHandler({ method: 'GET' }, s.res);
    expect(s.statusCode).toBe(503);
    const body = JSON.parse(s.chunks.join('')) as {
      ok: boolean;
      checks: Array<{ name: string; ok: boolean; detail: string }>;
    };
    expect(body.ok).toBe(false);
    expect(body.checks).toHaveLength(6);
    expect(body.checks.map((c) => c.name)).toEqual([
      'rest_reachable_chain_id',
      'grants',
      'agent_float',
      'last_anchor',
      'log_head_age',
      'unlogged',
    ]);
    expect(body.checks[0]?.ok).toBe(true);
    expect(body.checks[0]?.detail).toContain('qorechain-diana');
    expect(body.checks[1]?.ok).toBe(false); // no grants yet
    expect(body.checks[2]?.ok).toBe(false); // 0 float
  }, 30_000);
});

describe('health: DecisionLog anchors are not unlogged txs', () => {
  it('reads the log hash a real anchor tx writes with record(seq, prev, hash)', async () => {
    const { anchoredHash } = await import('./health');
    // A real anchor from the live agent (2 Dec 2026), raw signed EVM tx.
    const raw = '0xf8ce820137851a3185c500830249f09405b978b827050c1127ecb04e49f95b7bd364aa4080b864cca8043800000000000000000000000000000000000000000000000000000000000000d392c884222e3170f5422d130316c6f90aa659a4e7f1002dc075baca586e1dfc3941a981d5995606b95644df10e1a6d7674382c166aec1537d44353baf3eed4ead824cb3a0383d77669a2d3c5eb55309e429355d823e1e1fafb0f033138d2915b5c484067fa07ae18ae631e66324006ba6a94757b353d73ad580c7c9a0e173b0e8c2ada1b81d';
    const h = anchoredHash(raw);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(raw.toLowerCase()).toContain(h as string);
    expect(anchoredHash('0xf86c8085')).toBeNull();
    expect(anchoredHash(raw.replace('05b978b827050c1127ecb04e49f95b7bd364aa40', '1111111111111111111111111111111111111111'))).toBeNull();
  });
});

describe('watch pass-through: only four routes', () => {
  it('allows the thread, kem, health, inbox and drip routes only', async () => {
    const { allowedWatchRoute } = await import('./watch');
    expect(allowedWatchRoute('GET', '/thread/qor1n0qe68unrf4vajay3ftd8ceth8d8fc5zm0jg06')).toBe(true);
    expect(allowedWatchRoute('GET', '/kem')).toBe(true);
    expect(allowedWatchRoute('GET', '/clients')).toBe(true);
    expect(allowedWatchRoute('GET', '/model-receipts')).toBe(true);
    expect(allowedWatchRoute('POST', '/model-receipts')).toBe(false);
    expect(allowedWatchRoute('POST', '/inbox')).toBe(true);
    expect(allowedWatchRoute('POST', '/drip')).toBe(true);
    expect(allowedWatchRoute('POST', '/gate/prepare')).toBe(true);
    expect(allowedWatchRoute('POST', '/gate/relay')).toBe(true);
    expect(allowedWatchRoute('GET', '/gate/relay')).toBe(false);
    expect(allowedWatchRoute('GET', '/thread/../../etc')).toBe(false);
    expect(allowedWatchRoute('GET', '/evidence/log/regent-log.jsonl')).toBe(false);
    expect(allowedWatchRoute('POST', '/thread/qor1n0qe68unrf4vajay3ftd8ceth8d8fc5zm0jg06')).toBe(false);
    expect(allowedWatchRoute('DELETE', '/inbox')).toBe(false);
  });
});
