import { describe, it, expect } from 'vitest';
import { createKeystore, openKeystoreMnemonic, newMnemonic, type KeystoreFile } from '../src/keystore.js';

const stubDerive = async () => ({ cosmos: 'qor1stub0000000000000000000000000000000zz' }) as never;

describe('keystore', () => {
  it('round-trips: create -> open with the right passphrase', async () => {
    const mnemonic = newMnemonic();
    expect(mnemonic.split(' ')).toHaveLength(24);
    const ks = await createKeystore('agent', mnemonic, 'correct horse battery staple', stubDerive);
    expect(ks.v).toBe(1);
    expect(ks.role).toBe('agent');
    expect(ks.kdf.N).toBe(131072);
    expect(ks.cipher.name).toBe('aes-256-gcm');
    expect(openKeystoreMnemonic(ks, 'correct horse battery staple')).toBe(mnemonic);
  });
  it('wrong passphrase fails (auth tag mismatch)', async () => {
    const ks = await createKeystore('owner', newMnemonic(), 'right-pass', stubDerive);
    expect(() => openKeystoreMnemonic(ks, 'wrong-pass')).toThrow();
  });
  it('different passphrases give different ciphertexts; tampered ct fails', async () => {
    const m = newMnemonic();
    const a = await createKeystore('probe', m, 'pass-one', stubDerive);
    const b = await createKeystore('probe', m, 'pass-two', stubDerive);
    expect(a.ct).not.toBe(b.ct);
    const tampered: KeystoreFile = { ...a, ct: a.ct.slice(0, -2) + '00' };
    expect(() => openKeystoreMnemonic(tampered, 'pass-one')).toThrow();
  });
  it('rejects an invalid mnemonic on open', async () => {
    const ks = await createKeystore('probe', newMnemonic(), 'p', stubDerive);
    // Corrupt the ciphertext so decryption yields garbage words.
    const bad: KeystoreFile = { ...ks, ct: '00'.repeat(48) };
    expect(() => openKeystoreMnemonic(bad, 'p')).toThrow();
  });
});
