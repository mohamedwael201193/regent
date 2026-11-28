/** Owner key vault (plan §4): WebCrypto PBKDF2 + AES-GCM in IndexedDB.
 *  The mnemonic is held in memory for 15 minutes, then wiped. It is never
 *  written to localStorage, never logged, never put in any request body. */

const DB_NAME = 'regent';
const STORE = 'vault';
const AAD = 'regent-owner-v1';
const UNLOCK_MS = 15 * 60 * 1000;

export interface VaultRecord {
  v: 1;
  salt: string;
  iv: string;
  ct: string;
  address: string;
  createdAt: string;
}

let unlockedMnemonic: string | null = null;
let wipeTimer: ReturnType<typeof setTimeout> | null = null;

function b64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s);
}

function unb64(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(key: string, value: VaultRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGet(key: string): Promise<VaultRecord | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    req.onsuccess = () => resolve((req.result as VaultRecord | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbDelete(key: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: 600_000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function vaultExists(): Promise<boolean> {
  try {
    return (await idbGet('owner')) !== null;
  } catch {
    return false;
  }
}

export async function vaultMeta(): Promise<{ address: string; createdAt: string } | null> {
  const rec = await idbGet('owner');
  return rec ? { address: rec.address, createdAt: rec.createdAt } : null;
}

/** Store a mnemonic under a passphrase. The caller derives the address first. */
export async function vaultStore(mnemonic: string, passphrase: string, address: string): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: new TextEncoder().encode(AAD) },
    key,
    new TextEncoder().encode(mnemonic),
  );
  await idbPut('owner', { v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct), address, createdAt: new Date().toISOString() });
  armWipe(mnemonic);
}

export async function vaultUnlock(passphrase: string): Promise<{ address: string; mnemonic: string }> {
  const rec = await idbGet('owner');
  if (!rec) throw new Error('No vault in this browser yet.');
  const key = await deriveKey(passphrase, unb64(rec.salt));
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(rec.iv) as BufferSource, additionalData: new TextEncoder().encode(AAD) },
      key,
      unb64(rec.ct) as BufferSource,
    );
  } catch {
    throw new Error('Wrong passphrase.');
  }
  const mnemonic = new TextDecoder().decode(plain);
  armWipe(mnemonic);
  return { address: rec.address, mnemonic };
}

export function vaultLock(): void {
  unlockedMnemonic = null;
  if (wipeTimer) clearTimeout(wipeTimer);
  wipeTimer = null;
}

export function vaultUnlockedMnemonic(): string | null {
  return unlockedMnemonic;
}

export async function vaultDelete(): Promise<void> {
  vaultLock();
  await idbDelete('owner');
}

function armWipe(mnemonic: string): void {
  unlockedMnemonic = mnemonic;
  if (wipeTimer) clearTimeout(wipeTimer);
  wipeTimer = setTimeout(() => {
    unlockedMnemonic = null;
  }, UNLOCK_MS);
}
