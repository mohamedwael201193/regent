// Adapter tests: policy view, keystore round-trip, memo grammar, and the
// fail-fast passphrase check. No live chain use except through the real
// adapter's own read paths (none here); the passphrase test must not touch
// the network.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createKeystore, hashPolicyMarkdown, newMnemonic } from '@regent/core';
import { deriveUnifiedAccount } from '@qorechain/sdk';
import {
  _internals,
  buildActionMemo,
  openKeystoreFile,
  parseMemo,
} from '../src/realAdapter.js';
import { createRealContext } from '../src/realAdapter.js';

const POLICY_MD = `---
owner: qor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq2rq73s
agent: qor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqsgwmnn
chain: qorechain-diana
valid_until: 2026-12-29T00:00:00Z
payments:
  payees:
    - { alias: Rent, address: qor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqv8zpfx, origin: team }
  budget_total: 5 QOR
  soft_limit_per_payment: 1 QOR
staking:
  validators:
    - qorvaloper1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq0x9z5h
  max_total: 20 QOR
  restake:
    min_reward: 0.1 QOR
    fee_ratio: 20
governance:
  vote: true
  allow_options: [yes, no, abstain]
  auto_categories: [testnet_ratelimit_only]
---
PAY1. The agent may pay the listed payees for hosting costs.
G1. The agent may vote yes/no/abstain on governance proposals.
`;

describe('policyFromFile (core parse + hash)', () => {
  it('maps the front-matter to PolicyInfo and matches core policyHash', () => {
    const policy = _internals.policyFromFile(POLICY_MD);
    expect(policy.hash).toBe(hashPolicyMarkdown(POLICY_MD));
    expect(policy.owner).toBe('qor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq2rq73s');
    expect(policy.agent).toBe('qor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqsgwmnn');
    expect(policy.budgetTotalUqor).toBe(5_000_000n);
    expect(policy.softLimitPerPaymentUqor).toBe(1_000_000n);
    expect(policy.maxTotalUqor).toBe(20_000_000n);
    expect(policy.restakeMinRewardUqor).toBe(100_000n);
    expect(policy.payees).toHaveLength(1);
    expect(policy.payees[0]?.alias).toBe('Rent');
    expect(policy.clauses.PAY1).toContain('hosting costs');
    expect(policy.allowOptions).toEqual(['yes', 'no', 'abstain']);
    expect(policy.autoCategories).toEqual(['testnet_ratelimit_only']);
  });
});

describe('keystore round-trip (core format)', () => {
  it('opens a keystore created by core with the same passphrase', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'regent-ks-'));
    const mnemonic = newMnemonic();
    const file = await createKeystore('agent', mnemonic, 'test-passphrase-123', deriveUnifiedAccount);
    const path = join(dir, 'agent.keystore.json');
    await writeFile(path, JSON.stringify(file), { mode: 0o600 });
    const account = await openKeystoreFile(path, 'test-passphrase-123');
    expect(account.cosmos).toBe(file.address);
    await expect(openKeystoreFile(path, 'wrong-passphrase')).rejects.toThrow();
  });
});

describe('memo grammar (core)', () => {
  it('round-trips an action memo', () => {
    const hash = 'a'.repeat(64);
    const memo = buildActionMemo(hash, 'pay', 'hosting bill');
    expect(memo).toBe(`regent1:${hash}|pay|hosting bill`);
    expect(parseMemo(memo)).toEqual({ hash, kind: 'pay', why: 'hosting bill' });
  });

  it('returns null for a non-Regent memo', () => {
    expect(parseMemo('hello world')).toBeNull();
  });
});

describe('createRealContext fail-fast', () => {
  it('throws for a missing agent passphrase without touching the network', async () => {
    const saved = process.env.REGENT_AGENT_PASSPHRASE;
    delete process.env.REGENT_AGENT_PASSPHRASE;
    try {
      await expect(
        createRealContext({
          homeDir: '/tmp/regent-no-home',
          repoRoot: '/tmp/regent-no-repo',
          policyPath: '/tmp/regent-no-policy.md',
          restUrl: 'https://api-testnet.qore.host',
          rpcUrl: 'https://rpc-testnet.qore.host',
          evmUrl: 'https://evm-testnet.qore.host',
          runMode: 'interactive',
        }),
      ).rejects.toThrow('REGENT_AGENT_PASSPHRASE is not set');
    } finally {
      if (saved !== undefined) process.env.REGENT_AGENT_PASSPHRASE = saved;
    }
  });
});
