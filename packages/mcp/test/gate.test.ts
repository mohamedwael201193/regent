import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addSpent, gateVerdict, qorToHex, spentToday, type GateMandate } from '../src/gate.js';

const payee = 'qor16vyuk3z6agw0xfcmt86cxptngzxeclu677h4ns';
const m: GateMandate = { pkHash: '0xab', nonce: 1, perTxUqor: 50_000n, dailyUqor: 200_000n, payees: [qorToHex(payee)], keyMatchesChain: true };

describe('MandateGate verdict', () => {
  it('maps the qor1 payee to the 20-byte address the gate stores', () => {
    expect(qorToHex(payee)).toBe('0xd309cb445aea1cf3271b59f5830573408d9c7f9a');
  });
  it('allows a listed payee within the signed cap', () => expect(gateVerdict(m, payee, 50_000n).ok).toBe(true));
  it('refuses a payee the owner did not sign', () => expect(gateVerdict(m, 'qor1amgcgfcrw4fv45t6q2xxpw6zldepq76unfmwq0', 1n).ok).toBe(false));
  it('refuses above the signed per-payment cap, in QOR', () => {
    const v = gateVerdict(m, payee, 50_001n);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toMatch(/0\.05 QOR per-payment cap/);
  });
  it('ignores a binding to a key that is not the one x/pqc holds', () => expect(gateVerdict({ ...m, keyMatchesChain: false }, 'qor1amgcgfcrw4fv45t6q2xxpw6zldepq76unfmwq0', 1n).ok).toBe(true));
  it('no mandate: the grant alone governs', () => expect(gateVerdict(null, payee, 1n).ok).toBe(true));
  it('refuses a payment that would pass the signed daily cap', () => {
    expect(gateVerdict(m, payee, 50_000n, 150_000n).ok).toBe(true);
    const v = gateVerdict(m, payee, 50_000n, 160_000n);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toMatch(/0\.2 QOR daily cap .*0\.16 QOR already paid/);
  });
});

describe('daily spend ledger', () => {
  it('adds up what was paid today for each owner', () => {
    const home = mkdtempSync(join(tmpdir(), 'gate-'));
    try {
      expect(spentToday(home, 'qor1a')).toBe(0n);
      addSpent(home, 'qor1a', 40_000n);
      addSpent(home, 'qor1a', 10_000n);
      addSpent(home, 'qor1b', 5n);
      expect(spentToday(home, 'qor1a')).toBe(50_000n);
      expect(spentToday(home, 'qor1b')).toBe(5n);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('fail closed', () => {
  it('refuses to pay when MandateGate cannot be read', async () => {
    const { gateCheck } = await import('../src/clients.js');
    const before = process.env.REGENT_EVM_RPC_URL;
    process.env.REGENT_EVM_RPC_URL = 'http://127.0.0.1:9'; // nothing listens here
    const home = mkdtempSync(join(tmpdir(), 'gate-'));
    try {
      const ctx = { restUrl: 'http://127.0.0.1:9', homeDir: home } as unknown as Parameters<typeof gateCheck>[0];
      const text = await gateCheck(ctx, 'qor1dd2ztcpjl0c4yak0aww62wdg4gu8pcy4y734kc', payee, 1n);
      expect(text).toMatch(/could not read your MandateGate policy.*signed nothing \(fail closed\)/);
    } finally {
      if (before === undefined) delete process.env.REGENT_EVM_RPC_URL;
      else process.env.REGENT_EVM_RPC_URL = before;
      rmSync(home, { recursive: true, force: true });
    }
  });
});
