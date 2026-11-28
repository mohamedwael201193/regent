import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { toBech32 } from '@cosmjs/encoding';
import { randomBytes } from 'node:crypto';
import { Chain } from '../src/chain.js';
import { parsePolicy, parseFrontMatter } from '../src/policy.js';
import { compilePolicy, describeGrant } from '../src/grants.js';
import { buildHeadMemo, buildApproveMemo } from '../src/memo.js';
import { openKeystoreMnemonic, type KeystoreFile } from '../src/keystore.js';
import { decodeProposalMessages, riskFlagsFor } from '../src/proposals.js';
import { verifyLogChain, entryHash } from '../src/log.js';
import { validateClauses } from '../src/decision.js';
import type { Proposal } from '../src/chain.js';

const addr = (prefix: 'qor' | 'qorvaloper') => toBech32(prefix, randomBytes(20));

// ---------- grants: remaining validation branches ----------
const OWNER = addr('qor');
const AGENT = addr('qor');
const RENT = addr('qor');
const VAL = addr('qorvaloper');
const HASH = 'f'.repeat(64);

function policyMd(over: Partial<{ payees: string; validators: string; maxTotal: string; budget: string; options: string; owner: string }> = {}): string {
  return `---
regent_policy: 1
owner: ${over.owner ?? OWNER}
agent: ${AGENT}
chain: qorechain-diana
valid_until: 2026-12-17T00:00:00Z
payments:
  payees:
${over.payees ?? `    - { alias: Rent, address: ${RENT}, origin: team }`}
  budget_total: "${over.budget ?? '5 QOR'}"
  soft_limit_per_payment: "1 QOR"
staking:
  validators: ${over.validators ?? `[ ${VAL} ]`}
  max_total: "${over.maxTotal ?? '20 QOR'}"
  restake: { enabled: true, min_reward: "0.1 QOR", fee_ratio: 20 }
governance:
  vote: true
  allow_options: ${over.options ?? '[yes, no, abstain]'}
  auto_categories: [testnet_ratelimit_only]
---
# My mandate
PAY1. Pay only the listed payees.
G4. Never vote NO_WITH_VETO.
`;
}
const chainState = {
  ownerBalanceUqor: 50_000_000n,
  ownerStakeUqor: 0n,
  validators: [{ operator_address: VAL, status: 'BOND_STATUS_BONDED', jailed: false }],
  now: new Date('2026-11-29T00:00:00Z'),
};

describe('grants validation branches', () => {
  it('rejects: zero payees, >8 payees, zero validators, >4 validators, zero max_total, bad option, owner==agent', () => {
    const noPayees = policyMd({ payees: '' }).replace('  payees:\n', '  payees: []\n');
    expect(() => compilePolicy(parsePolicy(noPayees), chainState, HASH)).toThrow(/at least one payee/);
    const many = Array.from({ length: 9 }, (_, i) => `    - { alias: P${i}, address: ${addr('qor')}, origin: team }`).join('\n');
    expect(() => compilePolicy(parsePolicy(policyMd({ payees: many })), chainState, HASH)).toThrow(/at most 8/);
    expect(() => compilePolicy(parsePolicy(policyMd({ validators: '[]' })), chainState, HASH)).toThrow(/1-4 validators/);
    const five = `[ ${[0, 1, 2, 3, 4].map(() => addr('qorvaloper')).join(', ')} ]`;
    expect(() => compilePolicy(parsePolicy(policyMd({ validators: five })), chainState, HASH)).toThrow(/1-4 validators/);
    expect(() => compilePolicy(parsePolicy(policyMd({ maxTotal: '0 QOR' })), chainState, HASH)).toThrow(/> 0/);
    expect(() => compilePolicy(parsePolicy(policyMd({ options: '[yes, maybe]' })), chainState, HASH)).toThrow(/bad vote option/);
    expect(() => compilePolicy(parsePolicy(policyMd({ owner: AGENT })), chainState, HASH)).toThrow(/must differ/);
  });
  it('allows no_with_veto when the policy has the explicit owner line (G4)', () => {
    const plan = compilePolicy(parsePolicy(policyMd({ options: '[yes, no, abstain, no_with_veto]' })), chainState, HASH);
    expect(plan.allowOptions).toContain('no_with_veto');
  });
  it('describeGrant handles missing limits without throwing', () => {
    const base = { granter: OWNER, grantee: AGENT, expiration: '2026-12-17T00:00:00Z' };
    expect(describeGrant({ ...base, authorization: { '@type': '/cosmos.bank.v1beta1.SendAuthorization' } })).toMatch(/limit unreadable/);
    expect(describeGrant({ ...base, authorization: { '@type': '/cosmos.staking.v1beta1.StakeAuthorization' } })).toMatch(/limit unreadable/);
  });
});

// ---------- policy parser branches ----------
describe('policy parser branches', () => {
  it('throws when front-matter is a list, not a mapping', () => {
    expect(() => parseFrontMatter('- a\n- b')).toThrow(/must be a mapping/);
  });
  it('throws on a line with no colon', () => {
    expect(() => parseFrontMatter('notakeyvalue')).toThrow(/bad front-matter line/);
  });
  it('parses empty inline list/map and quoted scalars with colons', () => {
    const f = parseFrontMatter('a: []\nb: {}\nc: "hello: world"\nd: \'single: quoted\'\ne: 3.5');
    expect(f.a).toEqual([]);
    expect(f.b).toEqual({});
    expect(f.c).toBe('hello: world');
    expect(f.d).toBe('single: quoted');
    expect(f.e).toBe(3.5);
  });
  it('block list continuation without a colon stops the map', () => {
    const f = parseFrontMatter('items:\n  - key: v1\n    strayline\n  - key: v2');
    expect((f.items as { key: string }[]).map((x) => x.key)).toEqual(['v1', 'v2']);
  });
});

// ---------- memo / keystore / decision / log branches ----------
describe('small branches', () => {
  it('head/approve memos reject bad hashes', () => {
    expect(() => buildHeadMemo(1, 'xyz')).toThrow();
    expect(() => buildApproveMemo('XYZ')).toThrow();
  });
  it('keystore rejects an unsupported version', async () => {
    const { createKeystore, newMnemonic } = await import('../src/keystore.js');
    const ks = await createKeystore('probe', newMnemonic(), 'p', async () => ({ cosmos: 'qor1x' }) as never);
    const bad = { ...ks, v: 2 } as unknown as KeystoreFile;
    expect(() => openKeystoreMnemonic(bad, 'p')).toThrow(/unsupported keystore version/);
  });
  it('validateClauses tolerates a decision without clauses', () => {
    expect(validateClauses({ clauses: undefined } as never, new Set(['PAY1']))).toEqual([]);
  });
  it('verifyLogChain reports prev and seq mismatches separately', () => {
    const base = {
      v: 1, id: '01J1', ts: '2026-11-29T01:00:00.000Z', agent: 'qor1agent0000000000000000000000000000000bb',
      keyId: 'deadbeef', kind: 'skip', subject: { type: 'lab', ref: 'x' }, inputsHash: 'a'.repeat(64),
      proposed: null, what: 'Skip.', why: 'Nothing to do.',
      reasoning: 'There is nothing to do right now, so this entry records a skipped tick.',
      clauses: [], riskFlags: [], injectionDetected: false, confidence: 1,
      decider: { mode: 'rules', run: 'daemon' }, policyHash: 'b'.repeat(64),
    } as never;
    const e0 = { ...base, seq: 0, prev: '0'.repeat(64) };
    const h0 = entryHash(e0);
    const e1 = { ...base, seq: 5, prev: 'f'.repeat(64) }; // wrong seq + wrong prev
    const v = verifyLogChain([
      { ...e0, hash: h0, sig: '' },
      { ...e1, hash: entryHash(e1), sig: '' },
    ] as never);
    expect(v.ok).toBe(false);
    expect(v.errors.some((e) => e.includes('prev mismatch'))).toBe(true);
    expect(v.errors.some((e) => e.includes('seq 5'))).toBe(true);
  });
});

// ---------- proposals: every message summary + risk branch ----------
describe('proposal decoding branches', () => {
  const mk = (messages: { '@type': string }[], title = 'T'): Proposal =>
    ({ id: '1', status: 'PROPOSAL_STATUS_VOTING_PERIOD', title, summary: '', metadata: '', messages }) as Proposal;
  it('summarizes every known message type', () => {
    const types = [
      '/qorechain.ratelimit.v1.MsgAddRateLimit',
      '/cosmos.gov.v1.MsgUpdateParams',
      '/cosmos.wasm.v1.MsgStoreCode',
      '/qorechain.erc20.v1.MsgRegisterERC20',
      '/qorechain.circuit.v1.MsgTripCircuitBreaker',
      '/cosmos.gov.v1.MsgSubmitProposal',
      '/cosmos.bank.v1beta1.MsgSend',
      '/cosmos.distribution.v1.MsgCommunityPoolSpend',
      '/cosmos.upgrade.v1beta1.MsgSoftwareUpgrade',
      '/unknown.v1.MsgMystery',
    ];
    for (const t of types) {
      const d = decodeProposalMessages(mk([{ '@type': t }]));
      expect(d[0].typeUrl).toBe(t);
      expect(d[0].summary.length).toBeGreaterThan(0);
    }
  });
  it('risk flags: slashing/unbonding/deposit/inflation via MsgUpdateParams JSON, halt via upgrade, unclear when empty', () => {
    const upd = (params: string) => mk([{ '@type': '/cosmos.gov.v1.MsgUpdateParams', params } as never]);
    expect(riskFlagsFor(upd('slash'), decodeProposalMessages(upd('slash')))).toContain('changes_slashing');
    expect(riskFlagsFor(upd('unbond'), decodeProposalMessages(upd('unbond')))).toContain('changes_unbonding');
    expect(riskFlagsFor(upd('deposit'), decodeProposalMessages(upd('deposit')))).toContain('changes_deposit');
    expect(riskFlagsFor(upd('inflation'), decodeProposalMessages(upd('inflation')))).toContain('changes_inflation');
    const up = mk([{ '@type': '/cosmos.upgrade.v1beta1.MsgSoftwareUpgrade' }]);
    expect(riskFlagsFor(up, decodeProposalMessages(up))).toContain('halts_chain');
    const empty = mk([]);
    expect(riskFlagsFor(empty, [])).toContain('unclear');
  });
});

// ---------- chain retry/exhaustion branches (fast backoff) ----------
let server: Server;
let base: string;
const counts = new Map<string, number>();
function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const key = url.pathname;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (key === '/cosmos/base/tendermint/v1beta1/node_info') return json(res, 200, { default_node_info: { network: 'qorechain-diana' } });
    if (key === '/always-500') return json(res, 500, { message: 'boom' });
    if (key === '/error-1015') {
      if ((counts.get(key) ?? 0) <= 2) { res.writeHead(403, { 'content-type': 'text/plain' }); return res.end('error code: 1015'); }
      return json(res, 200, { ok: true });
    }
    if (key === '/cosmos/tx/v1beta1/txs/FAIL500') return json(res, 500, { message: 'boom' });
    if (key === '/cosmos/auth/v1beta1/accounts/qor1empty00000000000000000000000000000aa') return json(res, 200, { account: {} });
    if (key === '/qorechain/pqc/v1/account/qor1empty00000000000000000000000000000aa') return json(res, 200, {});
    if (key === '/cosmos/distribution/v1beta1/delegators/qor1empty00000000000000000000000000000aa/rewards') {
      return json(res, 200, { rewards: [{ validator_address: 'v', reward: [{ denom: 'fUSD', amount: '5' }] }] });
    }
    if (key === '/cosmos/tx/v1beta1/txs' && url.search.includes('message.sender')) {
      return json(res, 200, { tx_responses: [{ txhash: 'H9', code: 0 }], txs: [{}] });
    }
    return json(res, 404, { message: 'unmocked' });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

describe('chain retry branches', () => {
  it('exhausts retries on persistent 500 and throws', async () => {
    const c = new Chain({ rest: base, backoffBaseMs: 5 });
    await expect(c.get('/always-500')).rejects.toThrow(/after retries/);
    expect(counts.get('/always-500')).toBe(6);
  });
  it('retries a 403 whose body contains 1015, then succeeds', async () => {
    const c = new Chain({ rest: base, backoffBaseMs: 5 });
    const v = await c.get<{ ok: boolean }>('/error-1015');
    expect(v.ok).toBe(true);
    expect(counts.get('/error-1015')).toBe(3);
  });
  it('fetch throw (connection refused) retries then rethrows the original error', async () => {
    const c = new Chain({ rest: 'http://127.0.0.1:1', backoffBaseMs: 5 });
    await expect(c.assertChainId()).rejects.toThrow();
  });
  it('tx() rethrows non-404 errors; account without number -> not exists; pqc empty -> unregistered', async () => {
    const c = new Chain({ rest: base, backoffBaseMs: 5 });
    await expect(c.tx('FAIL500')).rejects.toThrow(/after retries/);
    expect(await c.account('qor1empty00000000000000000000000000000aa')).toEqual({ accountNumber: 0n, sequence: 0n, exists: false });
    const p = await c.pqcAccount('qor1empty00000000000000000000000000000aa');
    expect(p).toEqual({ registered: false, algorithmId: 0, possessionProven: false, publicKey: new Uint8Array(0) });
    const r = await c.rewards('qor1empty00000000000000000000000000000aa');
    expect(r).toEqual({ perValidator: {}, total: 0n });
    const list = await c.txsBy('qor1x', 5);
    expect(list).toEqual([{ hash: 'H9', code: 0, memo: '' }]);
  });
});

// ---------- tx timeout path ----------
// The mined-result timeout is tested in tx.test.ts (mocked signer, pollMs: 1,
// maxPolls: 3) — this file has no signer mock, so it does not duplicate it.
