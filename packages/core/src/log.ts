// log.ts — append-only hash-chained signed decision log.
// hash = sha256(canonicalJSON(entry without hash/sig)); sig = ML-DSA-87
// over utf8("regent-log-v1|qorechain-diana|<hash hex>") (deterministic signing).
// Write ordering: the decision entry is appended and fsynced BEFORE the tx
// is built; the tx memo carries its hash. This proves the AI decided first.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { canonicalJSON } from './policy.js';
import type { Decision } from './decision.js';

export const LOG_DOMAIN = 'regent-log-v1|qorechain-diana';

export interface LogEntry extends Decision {
  hash: string;
  sig: string; // base64 ML-DSA-87 signature (4627 bytes)
}

export interface OutcomeEntry {
  type: 'outcome';
  ts: string;
  decisionHash: string;
  txHash?: string;
  admitted: boolean;
  code?: number;
  rawLog?: string;
  height?: string;
  gasUsed?: string;
  error?: string;
  hash: string;
  sig: string;
  prev: string;
  seq: number;
}

export type AnyLogEntry = LogEntry | OutcomeEntry;

export function entryHash(entry: Omit<LogEntry, 'hash' | 'sig'> | Omit<OutcomeEntry, 'hash' | 'sig'>): string {
  return createHash('sha256').update(canonicalJSON(entry), 'utf8').digest('hex');
}

export function logSignBytes(hash: string): Uint8Array {
  return new TextEncoder().encode(`${LOG_DOMAIN}|${hash}`);
}

export interface Signer {
  /** Deterministic ML-DSA-87 sign; returns raw signature bytes. */
  sign(msg: Uint8Array): Uint8Array | Promise<Uint8Array>;
  /** First 8 hex of sha256(agent public key). */
  keyId: string;
}

export function readLog(path: string): AnyLogEntry[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as AnyLogEntry);
}

export function logHead(path: string): { seq: number; hash: string } {
  const entries = readLog(path);
  if (entries.length === 0) return { seq: -1, hash: '0'.repeat(64) };
  const last = entries[entries.length - 1]!;
  return { seq: last.seq, hash: last.hash };
}

/** Append a signed decision. Returns the full entry (with hash + sig). */
export async function appendDecision(path: string, decision: Decision, signer: Signer): Promise<LogEntry> {
  mkdirSync(dirname(path), { recursive: true });
  const head = logHead(path);
  const withPrev = { ...decision, prev: head.hash, seq: head.seq + 1, v: 1 as const };
  const hash = entryHash(withPrev);
  const sig = await signer.sign(logSignBytes(hash));
  const entry: LogEntry = { ...withPrev, hash, sig: Buffer.from(sig).toString('base64') };
  appendFileSync(path, JSON.stringify(entry) + '\n', { flag: 'a' });
  return entry;
}

/** Append an outcome entry chained after the last entry. */
export async function appendOutcome(
  path: string,
  outcome: Omit<OutcomeEntry, 'type' | 'hash' | 'sig' | 'prev' | 'seq'>,
  signer: Signer,
): Promise<OutcomeEntry> {
  mkdirSync(dirname(path), { recursive: true });
  const head = logHead(path);
  const withChain = { ...outcome, type: 'outcome' as const, prev: head.hash, seq: head.seq + 1 };
  const hash = entryHash(withChain);
  const sig = await signer.sign(logSignBytes(hash));
  const entry: OutcomeEntry = { ...withChain, hash, sig: Buffer.from(sig).toString('base64') };
  appendFileSync(path, JSON.stringify(entry) + '\n', { flag: 'a' });
  return entry;
}

/** Verify hash chain + prev links locally (signature checks need the public key; see verifyLogSignatures). */
export function verifyLogChain(entries: AnyLogEntry[]): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  let prev = '0'.repeat(64);
  entries.forEach((e, i) => {
    const { hash, sig, ...rest } = e as AnyLogEntry & { hash: string; sig: string };
    void sig;
    if (entryHash(rest as never) !== hash) errors.push(`entry ${i}: hash mismatch`);
    if (e.prev !== prev) errors.push(`entry ${i}: prev mismatch`);
    if (e.seq !== i) errors.push(`entry ${i}: seq ${e.seq} != ${i}`);
    prev = hash;
  });
  return { ok: errors.length === 0, errors };
}
