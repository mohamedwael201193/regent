import { isChunkLoadError, RELOAD_TO_VERIFY } from './chunkError';
/** In-browser ML-DSA log verification (plan §4, verifyLog.ts).
 *  Per entry: recompute sha256(canonicalJSON(entry minus hash,sig)), check the
 *  hash chain (prev), verify the ML-DSA-87 signature over
 *  `regent-log-v1|qorechain-diana|<hash>` with @qorechain/pqc.
 *  A card shows "verified in your browser" ONLY when every check passes. */

export interface LogEntry {
  v: number;
  id: string;
  ts: string;
  seq: number;
  agent: string;
  keyId: string;
  kind: string;
  what: string;
  why: string;
  reasoning: string;
  clauses: string[];
  riskFlags: string[];
  injectionDetected: boolean;
  decider: { mode: string; run: string; model?: string };
  policyHash: string;
  prev: string;
  hash: string;
  sig: string;
  txHash?: string;
  txCode?: number;
}

export type VerifyStatus = 'verified' | 'hash-mismatch' | 'chain-broken' | 'sig-invalid' | 'sig-unavailable';

export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`)
    .join(',')}}`;
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function entryWithoutHashSig(entry: LogEntry): Record<string, unknown> {
  const { hash: _h, sig: _s, ...rest } = entry as LogEntry & { hash: string; sig: string };
  return rest as Record<string, unknown>;
}

export async function recomputeHash(entry: LogEntry): Promise<string> {
  return sha256Hex(canonicalize(entryWithoutHashSig(entry)));
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Core stores ML-DSA-87 signatures base64 (4627 bytes); the fixture used hex
 *  before the alignment. Accept both: a 9258-char hex string is hex, anything
 *  else is base64. Same rule for the 2592-byte public key (5184 hex chars). */
function decodeBytes(s: string): Uint8Array {
  const isHex = /^[0-9a-fA-F]+$/.test(s) && s.length % 2 === 0 && (s.length === 9258 || s.length === 5184);
  if (isHex) return hexToBytes(s);
  const bin = atob(s.replace(/\s/g, ''));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Verify one entry against the previous hash. Returns the failing check, if any. */
export async function verifyEntry(
  entry: LogEntry,
  prevHash: string,
  agentPublicKeyHex: string,
  expectedSeq?: number,
): Promise<{ status: VerifyStatus; detail: string }> {
  const computed = await recomputeHash(entry);
  if (computed !== entry.hash) return { status: 'hash-mismatch', detail: `recomputed ${computed.slice(0, 12)}… ≠ stored ${entry.hash.slice(0, 12)}…` };
  if (entry.prev !== prevHash) return { status: 'chain-broken', detail: `prev ${entry.prev.slice(0, 12)}… ≠ previous hash ${prevHash.slice(0, 12)}…` };
  if (expectedSeq !== undefined && entry.seq !== expectedSeq) {
    return { status: 'chain-broken', detail: `seq ${entry.seq} ≠ expected ${expectedSeq}` };
  }
  try {
    const pqc = await import('@qorechain/pqc');
    const verify = (pqc as unknown as { mldsa87?: { verify?: (...a: unknown[]) => Promise<boolean> | boolean } }).mldsa87?.verify;
    if (typeof verify !== 'function') {
      return { status: 'sig-unavailable', detail: 'ML-DSA-87 verify not exported by the installed pqc package' };
    }
    const msg = new TextEncoder().encode(`regent-log-v1|qorechain-diana|${entry.hash}`);
    const ok = await verify(decodeBytes(agentPublicKeyHex), msg, decodeBytes(entry.sig));
    return ok
      ? { status: 'verified', detail: 'hash, chain link and ML-DSA-87 signature all check out' }
      : { status: 'sig-invalid', detail: 'ML-DSA-87 signature does not verify against the agent key' };
  } catch (err) {
    return { status: 'sig-unavailable', detail: isChunkLoadError(err) ? RELOAD_TO_VERIFY : `verifier failed to load: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Any hash-chained row: a decision, an anchor or an outcome. */
export interface ChainRow {
  seq: number;
  hash: string;
  prev: string;
  sig: string;
  type?: string;
  [k: string]: unknown;
}

function isRow(e: unknown): e is ChainRow {
  const x = e as Partial<ChainRow> | null;
  return !!x && typeof x === 'object' && typeof x.hash === 'string' && typeof x.prev === 'string' && typeof x.sig === 'string' && typeof x.seq === 'number';
}

/** A decision row is the only kind the feed renders as a card. */
export function isDecision(e: ChainRow): e is ChainRow & LogEntry {
  const x = e as Partial<LogEntry>;
  return typeof x.kind === 'string' && Array.isArray(x.riskFlags) && Array.isArray(x.clauses);
}

/** Every hash-chained row, in order. Accepts JSON-lines (the fixture) or the
 *  monitor backend's {"entries":[...]} envelope. Rows that are not chain rows are dropped. */
export function parseLogRows(text: string): ChainRow[] {
  const lines = text.trim().split('\n').map((l) => l.trim()).filter(Boolean);
  let rows: unknown[];
  const first = lines.length === 1 ? (JSON.parse(lines[0]!) as unknown) : null;
  if (first !== null && (Array.isArray(first) || (typeof first === 'object' && first !== null && 'entries' in first))) {
    rows = Array.isArray(first) ? first : ((first as { entries?: unknown[] }).entries ?? []);
  } else {
    rows = lines.map((l) => JSON.parse(l) as unknown);
  }
  return rows.filter(isRow);
}

/** Decision rows only (what the feed shows). */
export function parseLog(text: string): LogEntry[] {
  return parseLogRows(text).filter(isDecision);
}

/** Verify the WHOLE chain: hash, prev link, seq (the row's own seq must follow the previous row's) and signature, for every row. Results are keyed by row hash. */
export async function verifyChain(
  rows: ChainRow[],
  publicKey: string,
  onProgress?: (done: number) => void,
): Promise<Record<string, { status: VerifyStatus; detail: string }>> {
  const out: Record<string, { status: VerifyStatus; detail: string }> = {};
  let prev = '0'.repeat(64);
  let prevSeq = -1;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const base = { ...(r as object), hash: r.hash, sig: r.sig } as unknown as LogEntry;
    out[r.hash] = await verifyEntry(base, prev, publicKey, prevSeq + 1);
    prev = r.hash;
    prevSeq = r.seq;
    onProgress?.(i + 1);
  }
  return out;
}

/** Display only. The signed kind is never changed (hashes and memos use it). A lab drill whose
 *  reference names a stake action was recorded with kind "pay"; show it as the stake it was. */
export function shownKind(e: LogEntry): string {
  const subj = (e as unknown as { subject?: { type?: string; ref?: string } }).subject;
  if (subj?.type === 'lab' && /^stake/.test(subj.ref ?? '')) return 'stake';
  return e.kind;
}
