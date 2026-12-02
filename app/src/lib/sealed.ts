// sealed.ts — browser copy of packages/lab/sealed.mjs (same bytes on the
// wire; app/src/lib/sealed.test.ts opens what each side sealed with the other).
// See that file for the construction.
import { mlkem1024 } from '@qorechain/pqc';

export const SEAL_VERSION = 1;
export const SEAL_ALG = 'ML-KEM-1024+HKDF-SHA256+AES-256-GCM';
export const SEAL_PREFIX = 'sealed ml-kem-1024 ';
export const SEAL_MAX_ENVELOPE = 16_000;
export const KEM_PUBLIC_KEY_BYTES = 1568;
export const KEM_CIPHERTEXT_BYTES = 1568;

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return btoa(s);
}
export function unb64(text: string): Uint8Array {
  const s = atob(String(text));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(text: string): Promise<string> {
  return hex(new Uint8Array(await subtle.digest('SHA-256', enc.encode(text))));
}

export const sealAad = ({ thread, seq, from, to }: { thread: string; seq: number; from: string; to: string }): string => `regent-sealed-v1|${thread}|${seq}|${from}|${to}`;

async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: string, bytes: number): Promise<Uint8Array> {
  const base = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(info) }, base, bytes * 8);
  return new Uint8Array(bits);
}
async function gcm(keyBytes: Uint8Array, mode: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  return subtle.importKey('raw', keyBytes, 'AES-GCM', false, [mode]);
}

/**
 * An ML-KEM-1024 key pair derived from a wallet secret (deterministic: the
 * same wallet always gets the same key, so nothing extra is stored).
 * label: "regent-agent-kem-v1" or "regent-owner-kem-v1".
 */
export async function deriveKemKeypair(secret: Uint8Array, label: string): Promise<{ publicKey: Uint8Array; secretKey: Uint8Array }> {
  const seed = await hkdf(secret, enc.encode('regent'), label, 64);
  return mlkem1024.keygen(seed);
}

/** Seal `plaintext` to every recipient { role, publicKey }. Returns the envelope string. */
export async function seal(
  plaintext: string,
  recipients: Array<{ role: string; publicKey: Uint8Array }>,
  aad: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const ad = enc.encode(aad);
  const K = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: ad }, await gcm(K, 'encrypt'), enc.encode(plaintext)));
  const wraps: Array<{ role: string; kemCt: string; iv: string; key: string }> = [];
  for (const r of recipients) {
    if (!(r.publicKey instanceof Uint8Array) || r.publicKey.length !== KEM_PUBLIC_KEY_BYTES) throw new Error(`${r.role}: not an ML-KEM-1024 key`);
    const { cipherText, sharedSecret } = mlkem1024.encapsulate(r.publicKey);
    const salt = new Uint8Array(await subtle.digest('SHA-256', cipherText));
    const wk = await hkdf(sharedSecret, salt, `regent-seal-v1|${r.role}|${aad}`, 32);
    const wiv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const wrapped = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: wiv, additionalData: ad }, await gcm(wk, 'encrypt'), K));
    wraps.push({ role: r.role, kemCt: b64(cipherText), iv: b64(wiv), key: b64(wrapped) });
  }
  return JSON.stringify({ v: SEAL_VERSION, alg: SEAL_ALG, ...extra, recipients: wraps, iv: b64(iv), ct: b64(ct) });
}

export interface Envelope {
  v: number;
  alg: string;
  replyKey?: string;
  recipients: Array<{ role: string; kemCt: string; iv: string; key: string }>;
  iv: string;
  ct: string;
}

export function parseEnvelope(text: unknown): Envelope {
  if (typeof text !== 'string' || text.length > SEAL_MAX_ENVELOPE) throw new Error('envelope missing or too large');
  const e = JSON.parse(text) as Envelope;
  if (e?.v !== SEAL_VERSION || e.alg !== SEAL_ALG || !Array.isArray(e.recipients) || typeof e.ct !== 'string' || typeof e.iv !== 'string') {
    throw new Error('envelope malformed');
  }
  return e;
}

/** Open an envelope as `role` with that recipient's ML-KEM-1024 secret key. */
export async function openWithKey(text: string, role: string, secretKey: Uint8Array, aad: string): Promise<{ plaintext: string; contentKey: Uint8Array }> {
  const e = parseEnvelope(text);
  const w = e.recipients.find((r) => r.role === role);
  if (!w) throw new Error(`not sealed to ${role}`);
  const ad = enc.encode(aad);
  const kemCt = unb64(w.kemCt);
  if (kemCt.length !== KEM_CIPHERTEXT_BYTES) throw new Error('KEM ciphertext has the wrong size');
  const ss = mlkem1024.decapsulate(secretKey, kemCt);
  const salt = new Uint8Array(await subtle.digest('SHA-256', kemCt));
  const wk = await hkdf(ss, salt, `regent-seal-v1|${role}|${aad}`, 32);
  let K: Uint8Array;
  try {
    K = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(w.iv), additionalData: ad }, await gcm(wk, 'decrypt'), unb64(w.key)));
  } catch {
    throw new Error('the seal did not open: wrong key, or the envelope was moved to another row');
  }
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(e.iv), additionalData: ad }, await gcm(K, 'decrypt'), unb64(e.ct));
  return { plaintext: dec.decode(pt), contentKey: K };
}

/** Open an envelope as `role`; returns the plaintext. */
export async function open(text: string, role: string, secretKey: Uint8Array, aad: string): Promise<string> {
  return (await openWithKey(text, role, secretKey, aad)).plaintext;
}

/**
 * The commitment to the plaintext command that goes into the agent's decision
 * (and so on chain in DecisionLog): HMAC-SHA256 keyed with the envelope's
 * content key. Anyone who can open the envelope (the owner, the agent) can
 * recompute it; nobody else can test guesses of a short command against it.
 */
export async function commandCommitment(contentKey: Uint8Array, plaintext: string): Promise<string> {
  const k = await subtle.importKey('raw', contentKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(new Uint8Array(await subtle.sign('HMAC', k, enc.encode(`regent-cmd-v1|${plaintext}`))));
}

/** The row body that commits to the envelope: "sealed ml-kem-1024 <sha256>". */
export async function sealedBody(envelope: string): Promise<string> {
  return `${SEAL_PREFIX}${await sha256Hex(envelope)}`;
}

/** The envelope hash a body commits to, or null when the body is not sealed. */
export function sealedHashOf(body: unknown): string | null {
  const s = String(body ?? '');
  if (!s.startsWith(SEAL_PREFIX)) return null;
  const h = s.slice(SEAL_PREFIX.length);
  return /^[0-9a-f]{64}$/.test(h) ? h : null;
}

/** Check that `row.sealed` is the envelope `row.body` commits to. Returns null or a reason code. */
export async function checkSealedRow(row: { body?: unknown; sealed?: unknown } | null | undefined): Promise<string | null> {
  const h = sealedHashOf(row?.body);
  if (h === null) return row?.sealed === undefined ? null : 'SealedWithoutSealedBody';
  if (!row || typeof row.sealed !== 'string') return 'SealedEnvelopeMissing';
  if (row.sealed.length > SEAL_MAX_ENVELOPE) return 'SealedEnvelopeTooLarge';
  try {
    parseEnvelope(row.sealed);
  } catch {
    return 'SealedEnvelopeMalformed';
  }
  if ((await sha256Hex(row.sealed)) !== h) return 'SealedHashMismatch';
  return null;
}
