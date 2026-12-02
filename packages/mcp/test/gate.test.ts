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
  it('refuses above the signed per-payment cap', () => expect(gateVerdict(m, payee, 50_001n).ok).toBe(false));
  it('ignores a binding to a key that is not the one x/pqc holds', () => expect(gateVerdict({ ...m, keyMatchesChain: false }, 'qor1amgcgfcrw4fv45t6q2xxpw6zldepq76unfmwq0', 1n).ok).toBe(true));
  it('no mandate: the grant alone governs', () => expect(gateVerdict(null, payee, 1n).ok).toBe(true));
  it('refuses a payment that would pass the signed daily cap', () => {
    expect(gateVerdict(m, payee, 50_000n, 150_000n).ok).toBe(true);
    const v = gateVerdict(m, payee, 50_000n, 160_000n);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toMatch(/daily cap/);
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
