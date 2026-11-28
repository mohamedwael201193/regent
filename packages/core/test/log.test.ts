import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toBech32 } from '@cosmjs/encoding';
import { randomBytes, createHash } from 'node:crypto';
import { appendDecision, appendOutcome, readLog, verifyLogChain, logSignBytes, entryHash } from '../src/log.js';
import type { Decision } from '../src/decision.js';

const AGENT = toBech32('qor', randomBytes(20));
const HASH = 'd'.repeat(64);

// Deterministic stub signer (NOT ML-DSA): sha256(msg) as the "signature".
// The real ML-DSA agreement is PR6 (live probe); chain/tamper logic is identical.
const stubSigner = {
  keyId: 'deadbeef',
  sign: (msg: Uint8Array) => createHash('sha256').update(msg).digest(),
};

function decision(seq: number, what = 'Pay Rent 0.5 QOR.'): Decision {
  return {
    v: 1, id: `01J${String(seq).padStart(20, '0')}`, ts: '2026-11-29T01:00:00.000Z', seq,
    agent: AGENT, keyId: 'deadbeef', kind: 'pay',
    subject: { type: 'request', ref: `issue-${seq}` }, inputsHash: HASH,
    proposed: { tool: 'regent_pay', params: { amountQor: '0.5' } },
    what, why: 'Approved invoice within limits.',
    reasoning: 'The inbox request matches the allow-list exactly and the amount is within the soft limit, so paying is correct.',
    clauses: ['PAY1'], riskFlags: [], injectionDetected: false, confidence: 0.9,
    decider: { mode: 'rules', run: 'daemon' }, policyHash: HASH, prev: '0'.repeat(64),
  };
}

describe('signed decision log', () => {
  it('appends hash-chained entries; head advances; verify passes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'regent-log-'));
    const path = join(dir, 'log.jsonl');
    const e0 = await appendDecision(path, decision(0), stubSigner);
    const e1 = await appendDecision(path, decision(1), stubSigner);
    expect(e0.seq).toBe(0);
    expect(e1.seq).toBe(1);
    expect(e1.prev).toBe(e0.hash);
    expect(e0.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(e0.sig).toBeTruthy();
    // Sign bytes are domain-separated.
    expect(Buffer.from(logSignBytes(e0.hash)).toString()).toBe(`regent-log-v1|qorechain-diana|${e0.hash}`);
    const out = await appendOutcome(path, {
      ts: '2026-11-29T01:01:00.000Z', decisionHash: e0.hash, txHash: 'A'.repeat(64),
      admitted: true, code: 0, rawLog: 'ok', height: '123', gasUsed: '200000',
    }, stubSigner);
    expect(out.type).toBe('outcome');
    expect(out.seq).toBe(2);
    expect(out.prev).toBe(e1.hash);
    const entries = readLog(path);
    expect(entries).toHaveLength(3);
    expect(verifyLogChain(entries).ok).toBe(true);
  });
  it('tampering with one byte breaks the chain', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'regent-log-'));
    const path = join(dir, 'log.jsonl');
    await appendDecision(path, decision(0), stubSigner);
    await appendDecision(path, decision(1), stubSigner);
    const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean);
    const tampered = JSON.parse(lines[0]);
    tampered.what = 'Pay Attacker 500 QOR.';
    lines[0] = JSON.stringify(tampered);
    writeFileSync(path, lines.join('\n') + '\n');
    const v = verifyLogChain(readLog(path));
    expect(v.ok).toBe(false);
    expect(v.errors.length).toBeGreaterThan(0);
  });
  it('entryHash is deterministic and order-independent of key insertion', () => {
    const a = entryHash({ b: 1, a: 2 } as never);
    const b = entryHash({ a: 2, b: 1 } as never);
    expect(a).toBe(b);
  });
});
