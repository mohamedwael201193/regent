import { describe, expect, it } from 'vitest';
import { generatePqcKeypair } from '@qorechain/sdk';
import { signOwnerCommand, verifyOwnerCommand } from '../src/authmsg.js';

const kp = generatePqcKeypair();
const pkB64 = Buffer.from(kp.publicKey).toString('base64');
const cmd = { kind: 'note', text: 'hello', nonce: '1', issuedAt: '2026-11-30T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z' };

describe('owner command', () => {
  it('verifies against the registered key', () => {
    const s = signOwnerCommand('qor1owner', kp.secretKey, cmd);
    expect(verifyOwnerCommand(s, pkB64, { expectedSigner: 'qor1owner' }).ok).toBe(true);
  });
  it('rejects a changed command, another signer and an expired command', () => {
    const s = signOwnerCommand('qor1owner', kp.secretKey, cmd);
    expect(verifyOwnerCommand({ ...s, data: s.data.replace('hello', 'pay all') }, pkB64, { expectedSigner: 'qor1owner' }).ok).toBe(false);
    expect(verifyOwnerCommand(s, pkB64, { expectedSigner: 'qor1other' }).ok).toBe(false);
    const old = signOwnerCommand('qor1owner', kp.secretKey, { ...cmd, expiresAt: '2000-01-01T00:00:00Z' });
    expect(verifyOwnerCommand(old, pkB64, { expectedSigner: 'qor1owner' }).reason).toBe('command expired');
  });
});
