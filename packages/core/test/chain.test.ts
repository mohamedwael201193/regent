import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { Chain } from '../src/chain.js';

// Mock REST server: canned routes + counters so caching/backoff are observable.
let server: Server;
let base: string;
const hits = new Map<string, number>();
const flakyCounts = new Map<string, number>();

function count(path: string): number {
  hits.set(path, (hits.get(path) ?? 0) + 1);
  return hits.get(path)!;
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const path = url.pathname + url.search;
  count(path);
  if (url.pathname === '/cosmos/base/tendermint/v1beta1/node_info') {
    return json(res, 200, { default_node_info: { network: 'qorechain-diana' } });
  }
  if (url.pathname === '/flaky') {
    const n = (flakyCounts.get('flaky') ?? 0) + 1;
    flakyCounts.set('flaky', n);
    if (n <= 2) return json(res, 429, { message: 'rate limited' });
    return json(res, 200, { ok: true, attempts: n });
  }
  if (url.pathname === '/always-404') return json(res, 404, { message: 'not found' });
  if (url.pathname === '/cosmos/auth/v1beta1/accounts/qor1exists0000000000000000000000000000aa') {
    return json(res, 200, { account: { account_number: '42', sequence: '7' } });
  }
  if (url.pathname === '/cosmos/auth/v1beta1/accounts/qor1base0000000000000000000000000000000bb') {
    return json(res, 200, { account: { base_account: { account_number: '9', sequence: '3' } } });
  }
  if (url.pathname.startsWith('/cosmos/auth/v1beta1/accounts/')) return json(res, 404, { message: 'not found' });
  if (url.pathname === '/cosmos/bank/v1beta1/balances/qor1exists0000000000000000000000000000aa') {
    return json(res, 200, { balances: [{ denom: 'uqor', amount: '1234567' }, { denom: 'fUSD', amount: '5' }] });
  }
  if (url.pathname.startsWith('/cosmos/bank/v1beta1/balances/')) return json(res, 200, { balances: [] });
  if (url.pathname.startsWith('/cosmos/authz/v1beta1/grants')) {
    return json(res, 200, { grants: [{ granter: 'g', grantee: 'e', authorization: { '@type': '/cosmos.bank.v1beta1.SendAuthorization' }, expiration: '2026-12-17T00:00:00Z' }] });
  }
  if (url.pathname === '/cosmos/gov/v1/proposals') {
    const key = url.searchParams.get('pagination.key');
    if (!key) return json(res, 200, { proposals: [{ id: '1', status: 'PROPOSAL_STATUS_VOTING_PERIOD' }], pagination: { next_key: 'abc' } });
    return json(res, 200, { proposals: [{ id: '2', status: 'PROPOSAL_STATUS_PASSED' }], pagination: { next_key: null } });
  }
  if (url.pathname === '/cosmos/gov/v1/proposals/5') {
    return json(res, 200, { proposal: { id: '5', status: 'PROPOSAL_STATUS_VOTING_PERIOD', title: 'T' } });
  }
  if (url.pathname === '/cosmos/gov/v1/proposals/6') return json(res, 404, { message: 'nope' });
  if (url.pathname === '/cosmos/gov/v1/proposals/5/votes/qor1voter00000000000000000000000000000cc') {
    return json(res, 200, { vote: { options: [{ option: 1 }], metadata: 'm' } });
  }
  if (url.pathname.startsWith('/cosmos/gov/v1/proposals/')) return json(res, 404, { message: 'not found' });
  if (url.pathname === '/cosmos/staking/v1beta1/validators') {
    return json(res, 200, { validators: [{ operator_address: 'qorvaloper1x', status: 'BOND_STATUS_BONDED', jailed: false }] });
  }
  if (url.pathname === '/cosmos/staking/v1beta1/delegations/qor1del0000000000000000000000000000000dd') {
    return json(res, 200, { delegation_responses: [{ delegation: { validator_address: 'qorvaloper1x' }, balance: { amount: '400000000' } }] });
  }
  if (url.pathname === '/cosmos/staking/v1beta1/pool') {
    return json(res, 200, { pool: { bonded_tokens: '338170844000000' } });
  }
  if (url.pathname === '/cosmos/distribution/v1beta1/delegators/qor1del0000000000000000000000000000000dd/rewards') {
    return json(res, 200, { rewards: [{ validator_address: 'qorvaloper1x', reward: [{ denom: 'uqor', amount: '1234.9' }] }], total: [] });
  }
  if (url.pathname === '/qorechain/pqc/v1/account/qor1exists0000000000000000000000000000aa') {
    return json(res, 200, { account: { registered: true, algorithm_id: 1, possession_proven: true, public_key: Buffer.from('abc').toString('base64') } });
  }
  if (url.pathname === '/cosmos/tx/v1beta1/txs/ABCDEF') {
    return json(res, 200, { tx: { body: { memo: 'regent1:x', messages: [] } }, tx_response: { code: 0, height: '100', raw_log: 'ok', events: [] } });
  }
  if (url.pathname.startsWith('/cosmos/tx/v1beta1/txs/')) return json(res, 404, { message: 'not found' });
  if (url.pathname === '/cosmos/tx/v1beta1/txs' && url.search.includes('message.sender')) {
    return json(res, 200, { tx_responses: [{ txhash: 'H1', code: 0 }], txs: [{ body: { memo: 'm1' } }] });
  }
  return json(res, 404, { message: `unmocked ${path}` });
}

beforeAll(async () => {
  server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

const EXISTS = 'qor1exists0000000000000000000000000000aa';

describe('Chain REST client (mock server)', () => {
  it('asserts the chain id and reads node_info', async () => {
    const c = new Chain({ rest: base });
    await c.assertChainId();
    await expect(c.assertChainId()).resolves.toBeUndefined(); // cached check
  });
  it('throws when the chain id is wrong', async () => {
    const bad = createServer((_req, res) => json(res, 200, { default_node_info: { network: 'qorechain-mainnet' } }));
    await new Promise<void>((r) => bad.listen(0, '127.0.0.1', r));
    const port = (bad.address() as { port: number }).port;
    const c = new Chain({ rest: `http://127.0.0.1:${port}` });
    await expect(c.assertChainId()).rejects.toThrow(/refusing/);
    await new Promise<void>((r) => bad.close(() => r()));
  });
  it('retries 429 then succeeds (backoff)', async () => {
    const c = new Chain({ rest: base });
    const v = await c.get<{ ok: boolean; attempts: number }>('/flaky');
    expect(v.ok).toBe(true);
    expect(v.attempts).toBe(3);
  });
  it('throws a 404 with status attached', async () => {
    const c = new Chain({ rest: base });
    await expect(c.get('/always-404')).rejects.toMatchObject({ status: 404 });
  });
  it('caches with TTL and dedupes in-flight requests', async () => {
    const c = new Chain({ rest: base });
    const before = hits.get('/cosmos/staking/v1beta1/validators?status=BOND_STATUS_BONDED&pagination.limit=100') ?? 0;
    const [a, b] = await Promise.all([c.validators(), c.validators()]);
    expect(a).toEqual(b);
    const after = hits.get('/cosmos/staking/v1beta1/validators?status=BOND_STATUS_BONDED&pagination.limit=100') ?? 0;
    expect(after - before).toBe(1); // one fetch for two concurrent callers (cache + dedupe)
  });
  it('account: direct, base_account fallback, missing -> exists false', async () => {
    const c = new Chain({ rest: base });
    expect(await c.account(EXISTS)).toEqual({ accountNumber: 42n, sequence: 7n, exists: true });
    expect(await c.account('qor1base0000000000000000000000000000000bb')).toEqual({ accountNumber: 9n, sequence: 3n, exists: true });
    expect(await c.account('qor1missing00000000000000000000000000000ee')).toEqual({ accountNumber: 0n, sequence: 0n, exists: false });
  });
  it('balance: uqor row, missing -> 0', async () => {
    const c = new Chain({ rest: base });
    expect(await c.balance(EXISTS)).toBe(1234567n);
    expect(await c.balance('qor1missing00000000000000000000000000000ee')).toBe(0n);
  });
  it('grants: granter path and grantee query', async () => {
    const c = new Chain({ rest: base });
    const g1 = await c.grants(EXISTS);
    expect(g1).toHaveLength(1);
    expect(g1[0].authorization['@type']).toBe('/cosmos.bank.v1beta1.SendAuthorization');
    const g2 = await c.grants(EXISTS, 'qor1other00000000000000000000000000000ff');
    expect(g2).toHaveLength(1);
  });
  it('proposals paginate and cap at limit', async () => {
    const c = new Chain({ rest: base });
    const all = await c.proposals('voting', 10);
    expect(all.map((p) => p.id)).toEqual(['1', '2']);
    const one = await c.proposals('voting', 1);
    expect(one).toHaveLength(1);
  });
  it('proposal found / not found; vote found / 404 -> null', async () => {
    const c = new Chain({ rest: base });
    expect((await c.proposal(5)).title).toBe('T');
    await expect(c.proposal(6)).rejects.toThrow();
    expect(await c.vote(5, 'qor1voter00000000000000000000000000000cc')).toEqual({ option: 1, metadata: 'm' });
    expect(await c.vote(5, 'qor1nobody00000000000000000000000000000gg')).toBeNull();
  });
  it('validators, delegations, rewards floor decimals, stakeShare', async () => {
    const c = new Chain({ rest: base });
    const vs = await c.validators();
    expect(vs[0].operator_address).toBe('qorvaloper1x');
    const dels = await c.delegations('qor1del0000000000000000000000000000000dd');
    expect(dels).toEqual([{ validator: 'qorvaloper1x', balanceUqor: 400000000n }]);
    const rw = await c.rewards('qor1del0000000000000000000000000000000dd');
    expect(rw.total).toBe(1234n); // 1234.9 floored
    expect(rw.perValidator['qorvaloper1x']).toBe(1234n);
    const share = await c.stakeShare('qor1del0000000000000000000000000000000dd');
    expect(share).toEqual({ owner: 400000000n, bonded: 338170844000000n });
  });
  it('pqcAccount decodes base64 public key; tx found / 404 -> null; txsBy', async () => {
    const c = new Chain({ rest: base });
    const p = await c.pqcAccount(EXISTS);
    expect(p.registered).toBe(true);
    expect(p.algorithmId).toBe(1);
    expect(p.possessionProven).toBe(true);
    expect(Buffer.from(p.publicKey).toString()).toBe('abc');
    const t = await c.tx('ABCDEF');
    expect(t?.code).toBe(0);
    expect(t?.memo).toBe('regent1:x');
    expect(await c.tx('UNKNOWN')).toBeNull();
    const list = await c.txsBy(EXISTS, 5);
    expect(list).toEqual([{ hash: 'H1', code: 0, memo: 'm1' }]);
  });
});
