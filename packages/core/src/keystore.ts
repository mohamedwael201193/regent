// keystore.ts — scrypt (N=2^17) + AES-256-GCM over the mnemonic.
// Format: { v, role, address, kdf: {name, N, r, p, salt}, cipher: {name, nonce, tag}, ct }
// NEVER logs the mnemonic or the passphrase. scrypt MUST pass maxmem:
// the default 32 MB throws "memory limit exceeded" for N=2^17.
import { randomBytes, scryptSync, createCipheriv, createDecipheriv } from 'node:crypto';
import { entropyToMnemonic, mnemonicToEntropy } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import type { UnifiedAccount } from '@qorechain/sdk';

export type KeystoreRole = 'owner' | 'agent' | 'drill' | 'camp' | 'probe';

export interface KeystoreFile {
  v: 1;
  role: KeystoreRole;
  address: string;
  kdf: { name: 'scrypt'; N: 131072; r: 8; p: 1; salt: string };
  cipher: { name: 'aes-256-gcm'; nonce: string; tag: string };
  ct: string;
}

const SCRYPT_OPTS = { N: 131072, r: 8, p: 1, maxmem: 268435456 } as const;

export function deriveKey(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, 32, SCRYPT_OPTS);
}

/** Create a keystore from a mnemonic. Address via deriveUnifiedAccount (lazy import keeps unit tests SDK-free where possible). */
export async function createKeystore(
  role: KeystoreRole,
  mnemonic: string,
  passphrase: string,
  derive: (mnemonic: string, index: number) => Promise<UnifiedAccount> | UnifiedAccount,
): Promise<KeystoreFile> {
  const acc = await derive(mnemonic, 0);
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const key = deriveKey(passphrase, salt);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ct = Buffer.concat([cipher.update(Buffer.from(mnemonic, 'utf8')), cipher.final()]);
  return {
    v: 1,
    role,
    address: acc.cosmos,
    kdf: { name: 'scrypt', N: 131072, r: 8, p: 1, salt: salt.toString('hex') },
    cipher: { name: 'aes-256-gcm', nonce: nonce.toString('hex'), tag: cipher.getAuthTag().toString('hex') },
    ct: ct.toString('hex'),
  };
}

/** Open a keystore; throws on a bad passphrase. Returns the mnemonic (caller wipes it). */
export function openKeystoreMnemonic(file: KeystoreFile, passphrase: string): string {
  if (file.v !== 1) throw new Error(`unsupported keystore version ${file.v}`);
  const key = deriveKey(passphrase, Buffer.from(file.kdf.salt, 'hex'));
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(file.cipher.nonce, 'hex'));
  decipher.setAuthTag(Buffer.from(file.cipher.tag, 'hex'));
  const pt = Buffer.concat([decipher.update(Buffer.from(file.ct, 'hex')), decipher.final()]);
  const mnemonic = pt.toString('utf8');
  // Sanity: must be valid BIP39 words.
  mnemonicToEntropy(mnemonic, wordlist);
  return mnemonic;
}

/** Fresh 24-word mnemonic from 32 random bytes. */
export function newMnemonic(): string {
  return entropyToMnemonic(randomBytes(32), wordlist);
}
