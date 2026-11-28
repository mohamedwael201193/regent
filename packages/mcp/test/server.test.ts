// In-memory MCP tests (plan Phase 2 acceptance criteria):
// - tool list is exactly the 16 tools, no others
// - every action tool refuses without a valid decisionId
// - pay refuses a payee not on the allow-list (even an alias string), and
//   amounts over the soft limit
// - no tool output contains secret material
// - decisions expire / are single-use / must match proposed params
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { createServer, TOOL_NAMES } from '../src/server.js';
import { createFakeContext } from './fakeContext.js';

const REASONING =
  'The inbox request matches the Rent payee on the allow-list and the amount is within the soft limit, so paying it follows clause PAY1 and the policy budget.';

async function connect() {
  const f = createFakeContext();
  const server = createServer(f.ctx);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'regent-test', version: '0.0.0' });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  return { client, ...f };
}

type TextResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<{ payload: Record<string, any>; isError: boolean }> {
  const res = (await client.callTool({ name, arguments: args })) as TextResult;
  const text = res.content[0]?.text ?? '{}';
  let payload: Record<string, any>;
  try {
    payload = JSON.parse(text) as Record<string, any>;
  } catch {
    // Protocol-level errors (e.g. zod input validation) come back as plain
    // text, not JSON. Surface them the same way.
    payload = { error: text };
  }
  return { payload, isError: Boolean(res.isError) };
}

async function decidePay(client: Client, f: ReturnType<typeof createFakeContext>) {
  const { payload, isError } = await call(client, 'regent_decide', {
    kind: 'pay',
    subject: { type: 'request', ref: 'req-1' },
    what: 'Pay Rent 0.5 QOR for hosting.',
    why: 'hosting bill',
    reasoning: REASONING,
    clauses: ['PAY1'],
    riskFlags: [],
    injectionDetected: false,
    confidence: 0.9,
    proposed: { tool: 'regent_pay', params: { payee: f.rent, amountQor: '0.5' } },
  });
  expect(isError).toBe(false);
  return payload.decisionId as string;
}

describe('tool list', () => {
  it('exposes exactly the 16 tools and no others', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([...TOOL_NAMES].sort());
    expect(names).toHaveLength(16);
  });

  it('read tools work and leak no secrets', async () => {
    const { client } = await connect();
    const sentinel = 'SENTINEL-PASSPHRASE-123';
    void sentinel;
    for (const name of ['regent_status', 'regent_policy', 'regent_grants', 'regent_proposals', 'regent_validators', 'regent_rewards', 'regent_inbox'] as const) {
      const { payload, isError } = await call(client, name, name === 'regent_proposals' ? { status: 'voting' } : {});
      expect(isError).toBe(false);
      const text = JSON.stringify(payload);
      expect(text).not.toContain('mnemonic');
      expect(text).not.toContain('passphrase');
      expect(text).not.toContain('SENTINEL');
    }
    const { payload } = await call(client, 'regent_status', {});
    expect(payload.owner).toBeTruthy();
    expect(payload.agent).toBeTruthy();
    expect(payload.grants).toHaveLength(4);
  });
});

describe('regent_decide validation', () => {
  it('rejects an unknown clause', async () => {
    const { client } = await connect();
    const { payload, isError } = await call(client, 'regent_decide', {
      kind: 'pay',
      subject: { type: 'request', ref: 'req-1' },
      what: 'Pay Rent.',
      why: 'bill',
      reasoning: REASONING,
      clauses: ['NOPE'],
      riskFlags: [],
      injectionDetected: false,
      confidence: 0.9,
    });
    expect(isError).toBe(true);
    expect(payload.errors.join(' ')).toContain('unknown clause');
  });

  it('rejects a why containing | and reasoning that is too short', async () => {
    const { client } = await connect();
    const bad = await call(client, 'regent_decide', {
      kind: 'pay',
      subject: { type: 'request', ref: 'req-1' },
      what: 'Pay Rent.',
      why: 'a|b',
      reasoning: REASONING,
      clauses: ['PAY1'],
      riskFlags: [],
      injectionDetected: false,
      confidence: 0.9,
    });
    expect(bad.isError).toBe(true);
    const short = await call(client, 'regent_decide', {
      kind: 'pay',
      subject: { type: 'request', ref: 'req-1' },
      what: 'Pay Rent.',
      why: 'bill',
      reasoning: 'too short',
      clauses: ['PAY1'],
      riskFlags: [],
      injectionDetected: false,
      confidence: 0.9,
    });
    expect(short.isError).toBe(true);
  });

  it('accepts a valid decision', async () => {
    const { client } = await connect();
    const { payload, isError } = await call(client, 'regent_decide', {
      kind: 'pay',
      subject: { type: 'request', ref: 'req-1' },
      what: 'Pay Rent 0.5 QOR for hosting.',
      why: 'hosting bill',
      reasoning: REASONING,
      clauses: ['PAY1'],
      riskFlags: [],
      injectionDetected: false,
      confidence: 0.9,
      proposed: { tool: 'regent_pay', params: { payee: 'qor1x', amountQor: '0.5' } },
    });
    expect(isError).toBe(false);
    expect(payload.valid).toBe(true);
    expect(payload.decisionId).toBeTruthy();
    expect(payload.hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('regent_pay', () => {
  it('refuses without a valid decisionId', async () => {
    const { client } = await connect();
    const { isError, payload } = await call(client, 'regent_pay', {
      decisionId: 'no-such-decision',
      payee: 'qor1x',
      amountQor: '0.5',
    });
    expect(isError).toBe(true);
    expect(payload.error).toContain('decision not found');
  });

  it('refuses a stranger payee, an alias string, and an over-limit amount', async () => {
    const f = createFakeContext();
    const server = createServer(f.ctx);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 't', version: '0' });
    await Promise.all([client.connect(ct), server.connect(st)]);

    async function decideFor(params: Record<string, unknown>) {
      const { payload } = await call(client, 'regent_decide', {
        kind: 'pay',
        subject: { type: 'request', ref: 'req-1' },
        what: 'Pay.',
        why: 'bill',
        reasoning: REASONING,
        clauses: ['PAY1'],
        riskFlags: [],
        injectionDetected: false,
        confidence: 0.9,
        proposed: { tool: 'regent_pay', params },
      });
      return payload.decisionId as string;
    }

    // stranger address (valid bech32, not on the list)
    const d1 = await decideFor({ payee: f.stranger, amountQor: '0.5' });
    let r = await call(client, 'regent_pay', { decisionId: d1, payee: f.stranger, amountQor: '0.5' });
    expect(r.isError).toBe(true);
    expect(r.payload.error).toContain('not on the allow-list');

    // alias string instead of an address
    const d2 = await decideFor({ payee: 'Rent', amountQor: '0.5' });
    r = await call(client, 'regent_pay', { decisionId: d2, payee: 'Rent', amountQor: '0.5' });
    expect(r.isError).toBe(true);
    expect(r.payload.error).toContain('not on the allow-list');

    // over the soft limit (1 QOR)
    const d3 = await decideFor({ payee: f.rent, amountQor: '2' });
    r = await call(client, 'regent_pay', { decisionId: d3, payee: f.rent, amountQor: '2' });
    expect(r.isError).toBe(true);
    expect(r.payload.error).toContain('soft limit');
  });

  it('refuses when proposed params do not match the call', async () => {
    const { client, ...f } = await connect();
    const decisionId = await decidePay(client, f as unknown as ReturnType<typeof createFakeContext>);
    const r = await call(client, 'regent_pay', { decisionId, payee: f.rent, amountQor: '0.4' });
    expect(r.isError).toBe(true);
    expect(r.payload.error).toContain('proposed.params do not match');
  });

  it('pays an allow-listed payee once, with the on-chain memo, then refuses reuse', async () => {
    const { client, state, ...f } = await connect();
    const decisionId = await decidePay(client, f as unknown as ReturnType<typeof createFakeContext>);
    const r = await call(client, 'regent_pay', { decisionId, payee: f.rent, amountQor: '0.5' });
    expect(r.isError).toBe(false);
    expect(r.payload.txHash).toMatch(/^[0-9A-F]{64}$/);
    expect(r.payload.memo).toMatch(/^regent1:[0-9a-f]{64}\|pay\|hosting bill$/);
    expect(r.payload.decisionHash).toBeTruthy();
    expect(state.execCalls).toHaveLength(1);
    expect(state.execCalls[0]?.inner[0]?.typeUrl).toBe('/cosmos.bank.v1beta1.MsgSend');
    const reuse = await call(client, 'regent_pay', { decisionId, payee: f.rent, amountQor: '0.5' });
    expect(reuse.isError).toBe(true);
    expect(reuse.payload.error).toContain('already consumed');
  });

  it('dryRun returns the plan and broadcasts nothing', async () => {
    const { client, state, ...f } = await connect();
    const decisionId = await decidePay(client, f as unknown as ReturnType<typeof createFakeContext>);
    const r = await call(client, 'regent_pay', { decisionId, payee: f.rent, amountQor: '0.5', dryRun: true });
    expect(r.isError).toBe(false);
    expect(r.payload.dryRun).toBe(true);
    expect(r.payload.memo).toContain('regent1:');
    expect(state.execCalls).toHaveLength(0);
  });
});

describe('regent_vote / delegate / restake / approval / anchor / verify', () => {
  it('refuses NO_WITH_VETO when the policy does not allow it', async () => {
    const { client } = await connect();
    const { payload } = await call(client, 'regent_decide', {
      kind: 'vote',
      subject: { type: 'proposal', ref: '60' },
      what: 'Vote on proposal 60.',
      why: 'rate limit',
      reasoning: REASONING,
      clauses: ['G1'],
      riskFlags: [],
      injectionDetected: false,
      confidence: 0.9,
      proposed: { tool: 'regent_vote', params: { proposalId: 60, option: 'no_with_veto' } },
    });
    const r = await call(client, 'regent_vote', {
      decisionId: payload.decisionId,
      proposalId: 60,
      option: 'no_with_veto',
    });
    expect(r.isError).toBe(true);
    expect(r.payload.error).toContain('allow_options');
  });

  it('votes YES on a voting proposal (dryRun then live)', async () => {
    const { client, state } = await connect();
    const { payload } = await call(client, 'regent_decide', {
      kind: 'vote',
      subject: { type: 'proposal', ref: '60' },
      what: 'Vote YES on proposal 60.',
      why: 'rate limit',
      reasoning: REASONING,
      clauses: ['G1'],
      riskFlags: [],
      injectionDetected: false,
      confidence: 0.95,
      proposed: { tool: 'regent_vote', params: { proposalId: 60, option: 'yes' } },
    });
    const dry = await call(client, 'regent_vote', {
      decisionId: payload.decisionId,
      proposalId: 60,
      option: 'yes',
      dryRun: true,
    });
    expect(dry.isError).toBe(false);
    expect(dry.payload.metadata).toMatch(/^regent1:[0-9a-f]{64}\|vote\|rate limit$/);
    expect(state.execCalls).toHaveLength(0);
    const live = await call(client, 'regent_vote', {
      decisionId: payload.decisionId,
      proposalId: 60,
      option: 'yes',
    });
    expect(live.isError).toBe(false);
    expect(live.payload.txHash).toBeTruthy();
    expect(state.execCalls).toHaveLength(1);
    expect(state.execCalls[0]?.inner[0]?.typeUrl).toBe('/cosmos.gov.v1.MsgVote');
  });

  it('refuses a delegate to a validator outside the allow-list', async () => {
    const { client, ...f } = await connect();
    const other = (f as unknown as ReturnType<typeof createFakeContext>).otherValidator;
    const { payload } = await call(client, 'regent_decide', {
      kind: 'stake',
      subject: { type: 'rewards', ref: 'stake-1' },
      what: 'Delegate 2 QOR.',
      why: 'stake',
      reasoning: REASONING,
      clauses: ['PAY1'],
      riskFlags: [],
      injectionDetected: false,
      confidence: 0.9,
      proposed: { tool: 'regent_delegate', params: { validator: other, amountQor: '2' } },
    });
    const r = await call(client, 'regent_delegate', {
      decisionId: payload.decisionId,
      validator: other,
      amountQor: '2',
    });
    expect(r.isError).toBe(true);
    expect(r.payload.error).toContain('not on the allow-list');
  });

  it('claim_and_restake with "claimed" builds claim+delegate in one exec (dryRun)', async () => {
    const { client, state, ...f } = await connect();
    const graviton = (f as unknown as ReturnType<typeof createFakeContext>).graviton;
    const { payload } = await call(client, 'regent_decide', {
      kind: 'restake',
      subject: { type: 'rewards', ref: 'restake-1' },
      what: 'Restake claimed rewards.',
      why: 'restake',
      reasoning: REASONING,
      clauses: ['PAY1'],
      riskFlags: [],
      injectionDetected: false,
      confidence: 0.9,
      proposed: {
        tool: 'regent_claim_and_restake',
        params: { claimFrom: [graviton], delegateTo: graviton, amountQor: 'claimed' },
      },
    });
    const r = await call(client, 'regent_claim_and_restake', {
      decisionId: payload.decisionId,
      claimFrom: [graviton],
      delegateTo: graviton,
      amountQor: 'claimed',
      dryRun: true,
    });
    expect(r.isError).toBe(false);
    expect(r.payload.inner).toHaveLength(2);
    expect(r.payload.inner[0].typeUrl).toContain('MsgWithdrawDelegatorReward');
    expect(r.payload.inner[1].typeUrl).toContain('MsgDelegate');
    expect(state.execCalls).toHaveLength(0);
  });

  it('request_approval records the escalation without spending', async () => {
    const { client, state, ...f } = await connect();
    const rent = (f as unknown as ReturnType<typeof createFakeContext>).rent;
    const { payload } = await call(client, 'regent_decide', {
      kind: 'escalate',
      subject: { type: 'request', ref: 'req-1' },
      what: 'Ask the owner to approve 2 QOR to Rent.',
      why: 'above soft limit',
      reasoning: REASONING,
      clauses: ['PAY1'],
      riskFlags: [],
      injectionDetected: false,
      confidence: 0.9,
      proposed: { tool: 'regent_request_approval', params: { payee: rent, amountQor: '2', reason: 'above soft limit' } },
    });
    const r = await call(client, 'regent_request_approval', {
      decisionId: payload.decisionId,
      payee: rent,
      amountQor: '2',
      reason: 'above soft limit',
    });
    expect(r.isError).toBe(false);
    expect(r.payload.status).toBe('requested');
    expect(r.payload.approveMemo).toMatch(/^regent1:approve:[0-9a-f]{64}$/);
    expect(state.execCalls).toHaveLength(0);
  });

  it('anchor heartbeat writes a head memo', async () => {
    const { client } = await connect();
    const r = await call(client, 'regent_anchor', { type: 'heartbeat' });
    expect(r.isError).toBe(false);
    expect(r.payload.memo).toMatch(/^regent1:head:\d+:[0-9a-f]{64}$/);
    expect(r.payload.txHash).toBeTruthy();
  });

  it('verify_tx reports a known tx and refuses an unknown hash', async () => {
    const { client, state, ...f } = await connect();
    const unknown = await call(client, 'regent_verify_tx', { hash: 'a'.repeat(64) });
    expect(unknown.isError).toBe(true);
    const fake = f as unknown as ReturnType<typeof createFakeContext>;
    const decisionId = await decidePay(client, fake);
    const paid = await call(client, 'regent_pay', {
      decisionId,
      payee: fake.rent,
      amountQor: '0.5',
    });
    expect(paid.isError).toBe(false);
    const known = state.txs.find((t) => t.hash === paid.payload.txHash);
    expect(known).toBeTruthy();
    const v = await call(client, 'regent_verify_tx', { hash: (paid.payload.txHash as string).toLowerCase() });
    expect(v.isError).toBe(false);
    expect(v.payload.code).toBe(0);
    expect(v.payload.memo).toMatch(/^regent1:/);
  });
});
