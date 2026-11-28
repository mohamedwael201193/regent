// Real adapter: implements RegentContext against Diana testnet using the
// pinned SDKs directly, following the plan's specs (chain.ts, tx.ts,
// msgs.ts, memo.ts, policy.ts, decision.ts, log.ts, keystore.ts, rules.ts).
//
// NOTE ON OWNERSHIP: packages/core is owned by Builder 1 and had not landed
// when this adapter was written, so the adapter implements the live path
// here, inside packages/mcp (Builder 2 scope), from the fully-specified
// pieces in the plan. RegentContext is the seam: when core lands, this file
// is re-pointed module by module (Chain, keystore, msgs, sendTx, policy,
// grants, memo, decision/log, rules) behind the same interface and the
// server / watcher / detector / CLI do not change. Nothing in this file
// invents behaviour: every format below is quoted from the plan.
import { createHash, randomBytes, scryptSync, createDecipheriv } from 'node:crypto';
import { readFile, appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fromBech32 } from '@cosmjs/encoding';
import { StargateClient } from '@cosmjs/stargate';
import {
  authz as authzBuilders,
  bank,
  deriveUnifiedAccount,
  distribution,
  EthNativeSigner,
  getNetwork,
  gov,
  staking,
} from '@qorechain/sdk';
import type { UnifiedAccount } from '@qorechain/sdk';
import { mldsa } from '@qorechain/pqc';
import { formatQor, minFee, parseQor } from './amounts.js';
import type {
  DecisionEntry,
  DecisionInput,
  EnvConfig,
  GrantInfo,
  InnerMsg,
  OutcomeData,
  PolicyInfo,
  ProposalDetail,
  ProposalSummary,
  RegentContext,
  RewardsData,
  StatusData,
  TxData,
  TxResult,
  ValidatorInfo,
} from './context.js';
import { CHAIN_ID } from './context.js';
import { withLock } from './lock.js';
import { listInbox } from './inbox.js';
import { readLocalLog } from './publish.js';
import { stripControl } from './untrusted.js';

// ---------------------------------------------------------------------------
// Small utilities: canonical JSON, sha256, ULID, bech32 equality
// ---------------------------------------------------------------------------

export function canonicalJSON(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJSON(obj[k])}`).join(',')}}`;
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

const ULID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function newUlid(): string {
  const time = Date.now();
  let out = '';
  let t = time;
  const timeChars = new Array<string>(10);
  for (let i = 9; i >= 0; i--) {
    timeChars[i] = ULID_ALPHABET[t % 32] as string;
    t = Math.floor(t / 32);
  }
  out = timeChars.join('');
  const rand = randomBytes(10);
  for (let i = 0; i < 10; i++) {
    out += ULID_ALPHABET[(rand[i] as number) % 32];
  }
  return out;
}

export function sameAddress(a: string, b: string): boolean {
  try {
    const da = fromBech32(a);
    const db = fromBech32(b);
    return da.prefix === db.prefix && Buffer.from(da.data).equals(Buffer.from(db.data));
  } catch {
    return a === b;
  }
}

// ---------------------------------------------------------------------------
// REST client with backoff (plan chain.ts): retry 429 / body containing
// 1015 / 5xx, delays 1s, 2s, 4s... capped 30s with jitter, max 6 tries.
// ---------------------------------------------------------------------------

class Rest {
  private cache = new Map<string, { at: number; ttl: number; data: unknown }>();
  private inflight = new Map<string, Promise<unknown>>();
  constructor(
    readonly base: string,
    readonly rpc: string,
  ) {}

  async get<T>(path: string, ttlMs = 0): Promise<T> {
    const key = path;
    const now = Date.now();
    const hit = this.cache.get(key);
    if (hit && now - hit.at < hit.ttl) return hit.data as T;
    const pending = this.inflight.get(key);
    if (pending) return pending as Promise<T>;
    const p = this.fetchWithBackoff<T>(path);
    this.inflight.set(key, p);
    try {
      const data = await p;
      if (ttlMs > 0) this.cache.set(key, { at: Date.now(), ttl: ttlMs, data });
      return data;
    } finally {
      this.inflight.delete(key);
    }
  }

  private async fetchWithBackoff<T>(path: string): Promise<T> {
    let delay = 1000;
    for (let attempt = 0; attempt < 6; attempt++) {
      let res: Response;
      try {
        res = await fetch(`${this.base}${path}`, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(20_000),
        });
      } catch (err) {
        if (attempt === 5) throw err;
        await sleep(delay);
        delay = Math.min(delay * 2, 30_000);
        continue;
      }
      const text = await res.text();
      if (res.ok) return JSON.parse(text) as T;
      const retryable =
        res.status === 429 || res.status >= 500 || text.includes('1015');
      if (!retryable || attempt === 5) {
        const err = new Error(`REST ${res.status} ${path}: ${text.slice(0, 300)}`) as Error & {
          status: number;
        };
        err.status = res.status;
        throw err;
      }
      await sleep(delay * (0.75 + Math.random() * 0.5));
      delay = Math.min(delay * 2, 30_000);
    }
    throw new Error(`REST ${path}: exhausted retries`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ---------------------------------------------------------------------------
// Policy parsing (plan 2.5). Front-matter subset parser for the documented
// shape: scalar keys, nested maps, lists of scalars and lists of maps.
// Clause IDs are lines matching ^([A-Z]+\d+)\. in the prose.
// policyHash = sha256(canonicalJSON({front, prose})).
// ---------------------------------------------------------------------------

function parseFrontMatter(md: string): { front: Record<string, unknown>; prose: string } {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(md.replace(/\r\n/g, '\n'));
  if (!m) throw new Error('policy file has no YAML front-matter block');
  const lines = (m[1] as string).split('\n');
  const front = parseYamlBlock(lines, 0).value as Record<string, unknown>;
  const prose = (m[2] as string).replace(/\s+$/, '');
  return { front, prose };
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function parseScalar(raw: string): unknown {
  const s = raw.trim();
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+$/.test(s)) return Number(s);
  if (/^-?\d+\.\d+$/.test(s)) return Number(s);
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function parseYamlBlock(
  lines: string[],
  start: number,
  parentIndent = 0,
): { value: unknown; next: number } {
  let i = start;
  while (i < lines.length && (lines[i] as string).trim() === '') i++;
  if (i >= lines.length) return { value: {}, next: i };
  const first = lines[i] as string;
  if (first.trimStart().startsWith('- ')) {
    // list
    const listIndent = indentOf(first);
    const items: unknown[] = [];
    while (i < lines.length) {
      const line = lines[i] as string;
      if (line.trim() === '') { i++; continue; }
      if (indentOf(line) !== listIndent || !line.trimStart().startsWith('- ')) break;
      const itemText = line.trimStart().slice(2);
      if (itemText.includes(':') && !itemText.startsWith('{')) {
        // map item: "- key: value" possibly with more keys on following lines
        const sub = [`${' '.repeat(listIndent + 2)}${itemText}`];
        i++;
        while (i < lines.length) {
          const l = lines[i] as string;
          if (l.trim() === '') { i++; continue; }
          if (indentOf(l) <= listIndent) break;
          sub.push(l);
          i++;
        }
        items.push(parseYamlBlock(sub, 0, listIndent + 2).value);
      } else if (itemText.startsWith('{')) {
        items.push(parseInlineMap(itemText));
        i++;
      } else {
        items.push(parseScalar(itemText));
        i++;
      }
    }
    return { value: items, next: i };
  }
  const map: Record<string, unknown> = {};
  while (i < lines.length) {
    const line = lines[i] as string;
    if (line.trim() === '') { i++; continue; }
    const ind = indentOf(line);
    if (ind < parentIndent) break;
    if (ind > parentIndent && Object.keys(map).length === 0) break;
    const kv = /^([^:#]+):\s*(.*)$/.exec(line.trim());
    if (!kv) break;
    const key = (kv[1] as string).trim();
    const rest = (kv[2] as string).trim();
    if (rest === '') {
      // nested block or list
      const sub = parseYamlBlock(lines, i + 1, ind + 1);
      map[key] = sub.value;
      i = sub.next;
    } else if (rest.startsWith('{')) {
      map[key] = parseInlineMap(rest);
      i++;
    } else if (rest.startsWith('[')) {
      map[key] = rest
        .slice(1, -1)
        .split(',')
        .map((s) => parseScalar(s))
        .filter((s) => String(s).length > 0);
      i++;
    } else {
      map[key] = parseScalar(rest);
      i++;
    }
  }
  return { value: map, next: i };
}

function parseInlineMap(text: string): Record<string, unknown> {
  const inner = text.trim().replace(/^\{/, '').replace(/\}$/, '');
  const out: Record<string, unknown> = {};
  for (const part of inner.split(',')) {
    const kv = /^([^:]+):\s*(.*)$/.exec(part.trim());
    if (kv) out[(kv[1] as string).trim()] = parseScalar(kv[2] as string);
  }
  return out;
}

function extractClauses(prose: string): Record<string, string> {
  const clauses: Record<string, string> = {};
  for (const line of prose.split('\n')) {
    const m = /^([A-Z]+\d+)\.\s+(.*)$/.exec(line.trim());
    if (m) clauses[m[1] as string] = m[2] as string;
  }
  return clauses;
}

function policyFromFile(md: string): PolicyInfo {
  const { front, prose } = parseFrontMatter(md);
  const hash = sha256Hex(canonicalJSON({ front, prose }));
  const payments = (front.payments ?? {}) as Record<string, unknown>;
  const staking = (front.staking ?? {}) as Record<string, unknown>;
  const governance = (front.governance ?? {}) as Record<string, unknown>;
  const restake = (staking.restake ?? {}) as Record<string, unknown>;
  const payees = ((payments.payees ?? []) as Array<Record<string, unknown>>).map((p) => ({
    alias: String(p.alias ?? ''),
    address: String(p.address ?? ''),
    origin: (p.origin === 'outside' ? 'outside' : 'team') as 'team' | 'outside',
  }));
  return {
    owner: String(front.owner ?? ''),
    agent: String(front.agent ?? ''),
    chain: String(front.chain ?? CHAIN_ID),
    validUntil: String(front.valid_until ?? ''),
    hash,
    prose,
    clauses: extractClauses(prose),
    payees,
    budgetTotalUqor: parseQor(String(payments.budget_total ?? '5 QOR').replace(/\s*QOR\s*$/, '')),
    softLimitPerPaymentUqor: parseQor(
      String(payments.soft_limit_per_payment ?? '1 QOR').replace(/\s*QOR\s*$/, ''),
    ),
    validators: ((staking.validators ?? []) as unknown[]).map(String),
    maxTotalUqor: parseQor(String(staking.max_total ?? '20 QOR').replace(/\s*QOR\s*$/, '')),
    restakeMinRewardUqor: parseQor(
      String(restake.min_reward ?? '0.1 QOR').replace(/\s*QOR\s*$/, ''),
    ),
    restakeFeeRatio: Number(restake.fee_ratio ?? 20),
    allowOptions: ((governance.allow_options ?? ['yes', 'no', 'abstain']) as unknown[]).map(
      String,
    ) as PolicyInfo['allowOptions'],
    autoCategories: ((governance.auto_categories ?? []) as unknown[]).map(String),
  };
}

// ---------------------------------------------------------------------------
// Memo grammar (plan 3.3)
// ---------------------------------------------------------------------------

export function buildActionMemo(hash: string, kind: string, why: string): string {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('decision hash must be 64 hex chars');
  const clean = why.replace(/\|/g, ' ').replace(/[^\x20-\x7E]/g, '').slice(0, 110);
  const memo = `regent1:${hash}|${kind}|${clean}`;
  if (new TextEncoder().encode(memo).length > 256) throw new Error('memo exceeds 256 bytes');
  return memo;
}

export function parseMemo(
  memo: string,
): { hash: string; kind: string; why: string } | { head: true; seq: number; hash: string } | null {
  const head = /^regent1:head:(\d+):([0-9a-f]{64})$/.exec(memo.trim());
  if (head) return { head: true, seq: Number(head[1]), hash: head[2] as string };
  const m = /^regent1:([0-9a-f]{64})\|([a-z]+)\|(.*)$/.exec(memo.trim());
  if (!m) return null;
  return { hash: m[1] as string, kind: m[2] as string, why: m[3] as string };
}

export function buildVoteMetadata(hash: string, why: string): string {
  const clean = why.replace(/\|/g, ' ').replace(/[^\x20-\x7E]/g, '').slice(0, 150);
  const meta = `regent1:${hash}|vote|${clean}`;
  if (meta.length > 255) throw new Error('vote metadata exceeds 255 chars');
  return meta;
}

// ---------------------------------------------------------------------------
// Keystore (plan 2.6): scrypt N=2^17, r=8, p=1 (maxmem 256 MB) + AES-256-GCM
// over the mnemonic. JSON {v, role, address, kdf, salt, nonce, ct, tag}.
// ---------------------------------------------------------------------------

export interface KeystoreFile {
  v: 1;
  role: string;
  address: string;
  kdf: { name: 'scrypt'; N: number; r: number; p: number; salt: string };
  cipher: { name: 'aes-256-gcm'; nonce: string; tag: string };
  ct: string;
}

export async function openKeystoreFile(
  path: string,
  passphrase: string,
): Promise<UnifiedAccount> {
  const file = JSON.parse(await readFile(path, 'utf8')) as KeystoreFile;
  if (file.v !== 1 || file.cipher?.name !== 'aes-256-gcm') {
    throw new Error(`unsupported keystore format in ${path}`);
  }
  const key = scryptSync(passphrase, Buffer.from(file.kdf.salt, 'base64'), 32, {
    N: file.kdf.N,
    r: file.kdf.r,
    p: file.kdf.p,
    maxmem: 268_435_456,
  });
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(file.cipher.nonce, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(file.cipher.tag, 'base64'));
  const mnemonic = Buffer.concat([
    decipher.update(Buffer.from(file.ct, 'base64')),
    decipher.final(),
  ]).toString('utf8');
  const account = await deriveUnifiedAccount(mnemonic, 0);
  if (account.cosmos !== file.address) {
    throw new Error('keystore address does not match the derived account');
  }
  return account;
}

// ---------------------------------------------------------------------------
// The context
// ---------------------------------------------------------------------------

const LOG_SIGN_TEXT = `regent-log-v1|${CHAIN_ID}|`;

export async function createRealContext(env: EnvConfig): Promise<RegentContext> {
  const network = getNetwork('testnet');
  if (network.chainId !== CHAIN_ID) {
    throw new Error(`network chainId is ${network.chainId}, expected ${CHAIN_ID}`);
  }
  const rest = new Rest(env.restUrl, env.rpcUrl);
  const policyPath = env.policyPath;
  const homeDir = env.homeDir;

  const agentPassphrase = process.env.REGENT_AGENT_PASSPHRASE;
  if (!agentPassphrase) {
    throw new Error(
      'REGENT_AGENT_PASSPHRASE is not set; the MCP server cannot open the agent keystore',
    );
  }
  const agentAccount = await openKeystoreFile(
    process.env.REGENT_AGENT_KEYSTORE ?? join(homeDir, 'agent.keystore.json'),
    agentPassphrase,
  );
  const policy = await loadPolicy();
  if (policy.agent && policy.agent !== agentAccount.cosmos) {
    throw new Error(
      `agent keystore address ${agentAccount.cosmos} does not match policy agent ${policy.agent}`,
    );
  }
  const ownerAddress = env.ownerAddress || policy.owner;
  if (!ownerAddress) throw new Error('owner address is not set (REGENT_OWNER_ADDRESS or policy)');
  if (policy.chain && policy.chain !== CHAIN_ID) {
    throw new Error(`policy chain is ${policy.chain}, expected ${CHAIN_ID}`);
  }

  const logPath = join(homeDir, 'log.jsonl');

  async function loadPolicy(): Promise<PolicyInfo> {
    const md = await readFile(policyPath, 'utf8');
    return policyFromFile(md);
  }

  async function readLogEntries(): Promise<DecisionEntry[]> {
    const lines = await readLocalLog(homeDir);
    const entries: DecisionEntry[] = [];
    for (const line of lines) {
      try {
        entries.push(JSON.parse(line) as DecisionEntry);
      } catch {
        // skip corrupt lines; verify-log reports them
      }
    }
    return entries;
  }

  // Plain append; callers hold the 'log' lock across read+compute+append
  // so seq/prev stay consistent under concurrency.
  async function appendLogLine(entry: Record<string, unknown>): Promise<void> {
    await mkdir(homeDir, { recursive: true });
    await appendFile(logPath, `${canonicalJSON(entry)}\n`, { mode: 0o600 });
  }

  async function chainAccount(addr: string): Promise<{ accountNumber: bigint; sequence: bigint }> {
    const data = await rest.get<{ account?: Record<string, unknown> }>(
      `/cosmos/auth/v1beta1/accounts/${addr}`,
      0,
    );
    const acc = (data.account ?? {}) as Record<string, unknown>;
    const base = (acc.base_account ?? acc) as Record<string, unknown>;
    return {
      accountNumber: BigInt(String(base.account_number ?? '0')),
      sequence: BigInt(String(base.sequence ?? '0')),
    };
  }

  async function sendAgentTx(
    msgs: Array<{ typeUrl: string; value: Record<string, unknown> }>,
    opts: { gas: bigint; memo?: string; feeGranter?: string },
  ): Promise<TxResult> {
    return withLock(homeDir, agentAccount.cosmos, async () => {
      const { accountNumber, sequence } = await chainAccount(agentAccount.cosmos);
      const signer = new EthNativeSigner(agentAccount, {
        signMode: 'hybrid',
        rest: env.restUrl,
      });
      const client = await StargateClient.connect(env.rpcUrl);
      try {
        const fee = {
          amount: [{ denom: 'uqor', amount: String(minFee(opts.gas)) }],
          gas: String(opts.gas),
          ...(opts.feeGranter ? { granter: opts.feeGranter } : {}),
        };
        let result;
        try {
          result = await signer.signAndBroadcast(client, {
            chainId: CHAIN_ID,
            accountNumber,
            sequence,
            fee,
            messages: msgs as never,
            memo: opts.memo,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/account sequence mismatch/i.test(msg)) {
            const fresh = await chainAccount(agentAccount.cosmos);
            result = await signer.signAndBroadcast(client, {
              chainId: CHAIN_ID,
              accountNumber: fresh.accountNumber,
              sequence: fresh.sequence,
              fee,
              messages: msgs as never,
              memo: opts.memo,
            });
          } else {
            return { admitted: false, error: msg };
          }
        }
        const hash = (result.transactionHash as string).toUpperCase();
        // Poll for the mined tx (up to 45 s).
        for (let i = 0; i < 30; i++) {
          await sleep(1500);
          const tx = await getTx(hash).catch(() => null);
          if (tx) {
            return {
              admitted: true,
              hash,
              code: tx.code,
              rawLog: tx.rawLog,
              height: tx.height,
              gasUsed: undefined,
              events: tx.events,
            };
          }
        }
        return { admitted: true, hash, code: result.code };
      } finally {
        client.disconnect();
      }
    });
  }

  async function getTx(hash: string): Promise<TxData | null> {
    let data: {
      tx?: { body?: { messages?: Array<Record<string, unknown>>; memo?: string } };
      tx_response?: {
        height?: string;
        code?: number;
        raw_log?: string;
        events?: Array<{ type?: string; attributes?: Array<{ key?: string; value?: string }> }>;
        logs?: Array<{ events?: Array<{ type?: string; attributes?: Array<{ key?: string; value?: string }> }> }>;
      };
    };
    try {
      data = await rest.get(`/cosmos/tx/v1beta1/txs/${hash}`, 0);
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.status === 404) return null;
      throw err;
    }
    const resp = data.tx_response ?? {};
    const body = data.tx?.body ?? {};
    const rawMessages = (body.messages ?? []) as Array<Record<string, unknown>>;
    const innerTypes: string[] = [];
    for (const m of rawMessages) {
      const t = String(m['@type'] ?? m.typeUrl ?? '');
      innerTypes.push(t);
      if (t === '/cosmos.authz.v1beta1.MsgExec') {
        const inner = (m.msgs ?? []) as Array<Record<string, unknown>>;
        for (const im of inner) innerTypes.push(String(im['@type'] ?? im.typeUrl ?? ''));
      }
    }
    const events: TxData['events'] = [];
    const rawEvents = resp.events ?? resp.logs?.flatMap((l) => l.events ?? []) ?? [];
    for (const ev of rawEvents) {
      events.push({
        type: String(ev.type ?? ''),
        attributes: (ev.attributes ?? []).map((a) => ({
          key: String(a.key ?? ''),
          value: String(a.value ?? ''),
        })),
      });
    }
    const hybridVerified = events.some(
      (e) =>
        e.type === 'pqc_hybrid_verify' &&
        e.attributes.some((a) => a.value === 'verified'),
    );
    return {
      hash: hash.toUpperCase(),
      code: Number(resp.code ?? 0),
      memo: String(body.memo ?? ''),
      height: String(resp.height ?? ''),
      signer: agentAccount.cosmos,
      innerTypes,
      hybridVerified,
      rawLog: String(resp.raw_log ?? ''),
      events,
    };
  }

  async function listAgentTxs(limit: number): Promise<TxData[]> {
    const data = await rest.get<{
      txs?: Array<{ body?: { memo?: string } }>;
      tx_responses?: Array<{
        txhash?: string;
        height?: string;
        code?: number;
        raw_log?: string;
      }>;
    }>(
      `/cosmos/tx/v1beta1/txs?query=${encodeURIComponent(`message.sender='${agentAccount.cosmos}'`)}&limit=${limit}&order_by=ORDER_BY_DESC`,
      0,
    );
    const out: TxData[] = [];
    const responses = data.tx_responses ?? [];
    const txs = data.txs ?? [];
    for (let i = 0; i < responses.length; i++) {
      const r = responses[i] as { txhash?: string; height?: string; code?: number; raw_log?: string };
      const full = await getTx(String(r.txhash ?? '')).catch(() => null);
      if (full) out.push(full);
      else if (r.txhash) {
        out.push({
          hash: String(r.txhash).toUpperCase(),
          code: Number(r.code ?? 0),
          memo: String((txs[i] as { body?: { memo?: string } })?.body?.memo ?? ''),
          height: String(r.height ?? ''),
          signer: agentAccount.cosmos,
          innerTypes: [],
          hybridVerified: false,
          rawLog: String(r.raw_log ?? ''),
          events: [],
        });
      }
    }
    return out;
  }

  const ctx: RegentContext = {
    chainId: CHAIN_ID,
    restUrl: env.restUrl,
    rpcUrl: env.rpcUrl,
    evmUrl: env.evmUrl,
    homeDir,
    repoRoot: env.repoRoot,
    ownerAddress,
    agentAddress: agentAccount.cosmos,
    runMode: env.runMode,
    policyPath,

    loadPolicy,

    async getStatus(): Promise<StatusData> {
      const pol = await loadPolicy();
      const [ownerBal, agentBal, ownerPqc, agentPqc, grants] = await Promise.all([
        balanceOf(ownerAddress),
        balanceOf(agentAccount.cosmos),
        pqcStatus(ownerAddress),
        pqcStatus(agentAccount.cosmos),
        ctx.listGrants(),
      ]);
      const unlogged = await ctx.unloggedCount();
      const stake = await stakeShare(ownerAddress);
      // The grant memo read-back (policy hash on chain) belongs to
      // `verify-policy`, which scans the owner's grant txs; status reports
      // null until that check runs.
      const policyHashOnChain: string | null = null;
      const entries = await readLogEntries();
      const lastAnchor = [...entries].reverse().find((e) => e.type === 'anchor');
      const lastAnchorAgeMs = lastAnchor
        ? Date.now() - Date.parse(lastAnchor.ts)
        : null;
      return {
        owner: ownerAddress,
        agent: agentAccount.cosmos,
        ownerBalanceUqor: ownerBal,
        agentBalanceUqor: agentBal,
        agentFloatQor: formatQor(agentBal),
        execEstimateQor: formatQor(minFee(400_000n)),
        ownerPqc,
        agentPqc,
        grants,
        policyHashFile: pol.hash,
        policyHashOnChain,
        lastAnchorAgeMs,
        unloggedCount: unlogged,
        ownerStakeUqor: stake.owner,
        bondedTotalUqor: stake.bonded,
      };
    },

    async listGrants(): Promise<GrantInfo[]> {
      const data = await rest.get<{
        grants?: Array<{
          authorization?: Record<string, unknown>;
          expiration?: string;
        }>;
      }>(`/cosmos/authz/v1beta1/grants/granter/${ownerAddress}`, 5000);
      const out: GrantInfo[] = [];
      for (const g of data.grants ?? []) {
        const auth = (g.authorization ?? {}) as Record<string, unknown>;
        const type = String(auth['@type'] ?? '');
        if (type === '/cosmos.bank.v1beta1.SendAuthorization') {
          const limit = (auth.spend_limit as Array<{ denom: string; amount: string }>) ?? [];
          const amt = limit.find((c) => c.denom === 'uqor');
          out.push({
            msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
            sentence: `Regent may send up to ${formatQor(BigInt(amt?.amount ?? '0'))} QOR in total to ${(auth.allow_list as string[] ?? []).join(', ')}.`,
            remainingUqor: amt ? BigInt(amt.amount) : null,
            expiry: g.expiration ?? null,
            allowList: (auth.allow_list as string[]) ?? [],
          });
        } else if (type === '/cosmos.staking.v1beta1.StakeAuthorization') {
          const max = (auth.max_tokens as { denom: string; amount: string } | undefined);
          const allow = ((auth.allow_list as { address?: string[] } | undefined)?.address ?? []) as string[];
          out.push({
            msgTypeUrl: '/cosmos.staking.v1beta1.MsgDelegate',
            sentence: `Regent may stake up to ${formatQor(BigInt(max?.amount ?? '0'))} QOR with ${allow.join(', ')}.`,
            remainingUqor: max ? BigInt(max.amount) : null,
            expiry: g.expiration ?? null,
            allowList: allow,
          });
        } else if (type === '/cosmos.authz.v1beta1.GenericAuthorization') {
          out.push({
            msgTypeUrl: String(auth.msg ?? ''),
            sentence: `Regent may execute ${String(auth.msg ?? '')} as you.`,
            remainingUqor: null,
            expiry: g.expiration ?? null,
            allowList: [],
          });
        }
      }
      return out;
    },

    async listProposals(status: string, limit: number): Promise<ProposalSummary[]> {
      const statusCode =
        status === 'voting' ? 2 : status === 'deposit' ? 1 : status === 'passed' ? 3 : status === 'rejected' ? 4 : undefined;
      const q = statusCode !== undefined ? `?proposal_status=${statusCode}&pagination.limit=${limit}` : `?pagination.limit=${limit}`;
      const data = await rest.get<{
        proposals?: Array<Record<string, unknown>>;
      }>(`/cosmos/gov/v1/proposals${q}`, 30_000);
      return (data.proposals ?? []).map((p) => ({
        id: Number(p.id ?? 0),
        title: String(p.title ?? ''),
        summary: String(p.summary ?? ''),
        status: String(p.status ?? ''),
        votingEndTime: (p.voting_end_time as string | undefined) ?? null,
        proposer: String(p.proposer ?? ''),
      }));
    },

    async getProposal(id: number): Promise<ProposalDetail> {
      const data = await rest.get<{ proposal?: Record<string, unknown> }>(
        `/cosmos/gov/v1/proposals/${id}`,
        30_000,
      );
      const p = (data.proposal ?? {}) as Record<string, unknown>;
      const messages = ((p.messages ?? []) as Array<Record<string, unknown>>).map((m) => ({
        typeUrl: String(m['@type'] ?? ''),
        fields: m as Record<string, unknown>,
      }));
      const tallyData = await rest
        .get<{ tally?: Record<string, string> }>(`/cosmos/gov/v1/proposals/${id}/tally`, 30_000)
        .catch(() => ({ tally: {} }));
      return {
        id,
        title: String(p.title ?? ''),
        summary: String(p.summary ?? ''),
        status: String(p.status ?? ''),
        votingEndTime: (p.voting_end_time as string | undefined) ?? null,
        proposer: String(p.proposer ?? ''),
        metadata: stripControl(String(p.metadata ?? '')),
        messages,
        tally: (tallyData.tally ?? {}) as Record<string, string>,
        deposit: String(p.total_deposit ?? ''),
      };
    },

    async listValidators(): Promise<ValidatorInfo[]> {
      const pol = await loadPolicy();
      const data = await rest.get<{
        validators?: Array<Record<string, unknown>>;
      }>(`/cosmos/staking/v1beta1/validators?status=BOND_STATUS_BONDED&pagination.limit=100`, 60_000);
      return (data.validators ?? []).map((v) => {
        const desc = (v.description ?? {}) as Record<string, unknown>;
        const commission = (v.commission ?? {}) as Record<string, unknown>;
        const rates = (commission.commission_rates ?? {}) as Record<string, unknown>;
        return {
          address: String(v.operator_address ?? ''),
          moniker: stripControl(String(desc.moniker ?? '')),
          bonded: String(v.status ?? '') === 'BOND_STATUS_BONDED',
          jailed: Boolean(v.jailed),
          commission: String(rates.rate ?? ''),
          tokens: String(v.tokens ?? ''),
          onAllowList: pol.validators.includes(String(v.operator_address ?? '')),
        };
      });
    },

    async getRewards(): Promise<RewardsData> {
      const pol = await loadPolicy();
      const data = await rest.get<{
        rewards?: Array<{ validator_address?: string; reward?: Array<{ denom: string; amount: string }> }>;
        total?: Array<{ denom: string; amount: string }>;
      }>(`/cosmos/distribution/v1beta1/delegators/${ownerAddress}/rewards`, 30_000);
      const perValidator: Record<string, string> = {};
      let total = 0n;
      for (const r of data.rewards ?? []) {
        let sum = 0n;
        for (const c of r.reward ?? []) {
          if (c.denom === 'uqor') sum += BigInt(String(c.amount).split('.')[0] ?? '0');
        }
        perValidator[String(r.validator_address ?? '')] = formatQor(sum);
        total += sum;
      }
      const fee = minFee(600_000n);
      return {
        perValidator,
        totalUqor: total,
        feeUqor: fee,
        worthRestaking:
          total >= pol.restakeMinRewardUqor && total >= fee * BigInt(pol.restakeFeeRatio),
      };
    },

    async listInbox() {
      return listInbox(homeDir);
    },

    async decide(input: DecisionInput): Promise<{ decisionId: string; hash: string }> {
      return withLock(homeDir, 'log', async () => {
        const pol = await loadPolicy();
        const entries = await readLogEntries();
        const prev = entries.length > 0 ? (entries[entries.length - 1] as DecisionEntry).hash : '0'.repeat(64);
        const seq = entries.length + 1;
        const keyId = sha256Hex(agentAccount.pqc.publicKey).slice(0, 8);
        const inputsHash = sha256Hex(
          canonicalJSON({
            kind: input.kind,
            subject: input.subject,
            proposed: input.proposed ?? null,
            policyHash: pol.hash,
          }),
        );
        const entry: Record<string, unknown> = {
          v: 1,
          id: newUlid(),
          ts: new Date().toISOString(),
          seq,
          agent: agentAccount.cosmos,
          keyId,
          kind: input.kind,
          subject: input.subject,
          inputsHash,
          proposed: input.proposed ?? null,
          what: input.what,
          why: input.why,
          reasoning: input.reasoning,
          clauses: input.clauses,
          riskFlags: input.riskFlags,
          injectionDetected: input.injectionDetected,
          ...(input.injectionQuote ? { injectionQuote: input.injectionQuote } : {}),
          confidence: input.confidence,
          decider: {
            mode: input.deciderMode,
            run: env.runMode,
            ...(input.client ? { client: input.client } : {}),
            ...(input.model ? { model: input.model } : {}),
          },
          policyHash: pol.hash,
          prev,
        };
        const hash = sha256Hex(canonicalJSON(entry));
        const sigBytes = mldsa.sign(
          agentAccount.pqc.secretKey,
          new TextEncoder().encode(`${LOG_SIGN_TEXT}${hash}`),
        );
        const signed = { ...entry, hash, sig: Buffer.from(sigBytes).toString('base64') };
        await appendLogLine(signed);
        return { decisionId: String(entry.id), hash };
      });
    },

    async getDecision(id: string): Promise<DecisionEntry | null> {
      const entries = await readLogEntries();
      return entries.find((e) => e.id === id) ?? null;
    },

    async listDecisions(): Promise<DecisionEntry[]> {
      return readLogEntries();
    },

    async verifyDecision(entry: DecisionEntry): Promise<boolean> {
      const { hash, sig, ...rest } = entry as DecisionEntry & { hash: string; sig: string };
      const recomputed = sha256Hex(canonicalJSON(rest));
      if (recomputed !== hash) return false;
      const pqc = await pqcStatus(agentAccount.cosmos);
      if (!pqc.publicKey) return false;
      try {
        return mldsa.verify(
          pqc.publicKey,
          new TextEncoder().encode(`${LOG_SIGN_TEXT}${hash}`),
          Buffer.from(sig, 'base64'),
        );
      } catch {
        return false;
      }
    },

    async logHead(): Promise<{ seq: number; hash: string }> {
      const entries = await readLogEntries();
      if (entries.length === 0) return { seq: 0, hash: '0'.repeat(64) };
      const last = entries[entries.length - 1] as DecisionEntry;
      return { seq: last.seq, hash: last.hash };
    },

    async appendOutcome(decisionHash: string, outcome: OutcomeData): Promise<void> {
      await withLock(homeDir, 'log', async () => {
        const entries = await readLogEntries();
        const prev = entries.length > 0 ? (entries[entries.length - 1] as DecisionEntry).hash : '0'.repeat(64);
        const entry: Record<string, unknown> = {
          v: 1,
          id: newUlid(),
          ts: new Date().toISOString(),
          seq: entries.length + 1,
          agent: agentAccount.cosmos,
          type: 'outcome',
          decisionHash,
          txHash: outcome.txHash ?? null,
          admitted: outcome.admitted,
          code: outcome.code ?? null,
          rawLog: outcome.rawLog ?? null,
          height: outcome.height ?? null,
          gasUsed: outcome.gasUsed ?? null,
          error: outcome.error ?? null,
          prev,
        };
        const hash = sha256Hex(canonicalJSON(entry));
        const sigBytes = mldsa.sign(
          agentAccount.pqc.secretKey,
          new TextEncoder().encode(`${LOG_SIGN_TEXT}${hash}`),
        );
        await appendLogLine({ ...entry, hash, sig: Buffer.from(sigBytes).toString('base64') });
      });
    },

    async appendAnchor(seq: number, hash: string): Promise<void> {
      await withLock(homeDir, 'log', async () => {
        const entries = await readLogEntries();
        const prev = entries.length > 0 ? (entries[entries.length - 1] as DecisionEntry).hash : '0'.repeat(64);
        const entry: Record<string, unknown> = {
          v: 1,
          id: newUlid(),
          ts: new Date().toISOString(),
          seq: entries.length + 1,
          agent: agentAccount.cosmos,
          type: 'anchor',
          anchorSeq: seq,
          head: hash,
          prev,
        };
        const entryHash = sha256Hex(canonicalJSON(entry));
        const sigBytes = mldsa.sign(
          agentAccount.pqc.secretKey,
          new TextEncoder().encode(`${LOG_SIGN_TEXT}${entryHash}`),
        );
        await appendLogLine({ ...entry, hash: entryHash, sig: Buffer.from(sigBytes).toString('base64') });
      });
    },

    async markConsumed(id: string): Promise<void> {
      // Consumption is tracked by a marker line; the decision entry itself
      // is immutable (hash-chained). executedDecisionFor reads the markers.
      await withLock(homeDir, 'log', async () => {
        const entries = await readLogEntries();
        const prev = entries.length > 0 ? (entries[entries.length - 1] as DecisionEntry).hash : '0'.repeat(64);
        await appendLogLine({
          v: 1,
          id: newUlid(),
          ts: new Date().toISOString(),
          seq: entries.length + 1,
          agent: agentAccount.cosmos,
          type: 'consumed',
          decisionId: id,
          prev,
        });
      });
    },

    async executedDecisionFor(kind, ref): Promise<DecisionEntry | null> {
      const entries = await readLogEntries();
      const consumedIds = new Set(
        entries.filter((e) => e.type === 'consumed').map((e) => String((e as unknown as { decisionId: string }).decisionId)),
      );
      const outcomeHashes = new Set(
        entries
          .filter(
            (e) =>
              e.type === 'outcome' &&
              (e as unknown as { txHash?: string | null }).txHash,
          )
          .map((e) => String((e as unknown as { decisionHash: string }).decisionHash)),
      );
      for (const e of entries) {
        if (e.kind !== kind || e.subject?.ref !== ref) continue;
        if (e.type === 'outcome' || e.type === 'anchor' || e.type === 'consumed') continue;
        if (consumedIds.has(e.id) || outcomeHashes.has(e.hash)) return e;
      }
      return null;
    },

    buildActionMemo,
    parseMemo,
    buildVoteMetadata,

    buildInner(kind, params): InnerMsg {
      switch (kind) {
        case 'send': {
          const built = bank.send({
            fromAddress: String(params.from),
            toAddress: String(params.to),
            amount: [{ denom: 'uqor', amount: String(params.amountUqor) }],
          });
          return { typeUrl: built.typeUrl, value: built.value as unknown as Record<string, unknown> };
        }
        case 'delegate': {
          const built = staking.delegate({
            delegatorAddress: String(params.delegator),
            validatorAddress: String(params.validator),
            amount: { denom: 'uqor', amount: String(params.amountUqor) },
          });
          return { typeUrl: built.typeUrl, value: built.value as unknown as Record<string, unknown> };
        }
        case 'claim': {
          const built = distribution.withdrawDelegatorReward({
            delegatorAddress: String(params.delegator),
            validatorAddress: String(params.validator),
          });
          return { typeUrl: built.typeUrl, value: built.value as unknown as Record<string, unknown> };
        }
        case 'vote': {
          const optionMap: Record<string, number> = { yes: 1, abstain: 2, no: 3, no_with_veto: 4 };
          const built = gov.vote({
            proposalId: params.proposalId as bigint,
            voter: String(params.voter),
            option: optionMap[String(params.option)] ?? 1,
            metadata: String(params.metadata ?? ''),
          });
          return { typeUrl: built.typeUrl, value: built.value as unknown as Record<string, unknown> };
        }
        default:
          throw new Error(`buildInner: unsupported kind ${String(kind)}`);
      }
    },

    async sendAgentExec(inner, opts): Promise<TxResult> {
      const exec = authzBuilders.exec({
        grantee: agentAccount.cosmos,
        msgs: inner as never,
      });
      return sendAgentTx([exec as unknown as InnerMsg], opts);
    },

    async sendAgentSelfSend(amountUqor, memo): Promise<TxResult> {
      const send = bank.send({
        fromAddress: agentAccount.cosmos,
        toAddress: agentAccount.cosmos,
        amount: [{ denom: 'uqor', amount: String(amountUqor) }],
      });
      return sendAgentTx([send as unknown as InnerMsg], { gas: 300_000n, memo });
    },

    getTx,
    listAgentTxs,

    async getVote(proposalId: number): Promise<{ option: string; metadata: string } | null> {
      try {
        const data = await rest.get<{ vote?: { options?: Array<{ option?: string }>; metadata?: string } }>(
          `/cosmos/gov/v1/proposals/${proposalId}/votes/${ownerAddress}`,
          0,
        );
        const v = data.vote;
        if (!v) return null;
        const opt = v.options?.[0]?.option ?? '';
        return { option: opt, metadata: String(v.metadata ?? '') };
      } catch (err) {
        const e = err as Error & { status?: number };
        if (e.status === 404) return null;
        throw err;
      }
    },

    async isConsumed(id: string): Promise<boolean> {
      const entries = await readLogEntries();
      return entries.some(
        (e) =>
          e.type === 'consumed' &&
          String((e as unknown as { decisionId?: string }).decisionId) === id,
      );
    },

    async classifyProposal(p: ProposalDetail): Promise<{ category: string; auto: boolean }> {
      const pol = await loadPolicy();
      const types = p.messages.map((m) => m.typeUrl);
      const allRateLimit =
        types.length > 0 && types.every((t) => /ratelimit/i.test(t));
      const category = allRateLimit ? 'testnet_ratelimit_only' : 'other';
      return { category, auto: pol.autoCategories.includes(category) };
    },

    async remainingSendLimit(): Promise<bigint> {
      const grants = await ctx.listGrants();
      const g = grants.find((x) => x.msgTypeUrl === '/cosmos.bank.v1beta1.MsgSend');
      return g?.remainingUqor ?? 0n;
    },

    async remainingStakeLimit(): Promise<bigint> {
      const grants = await ctx.listGrants();
      const g = grants.find((x) => x.msgTypeUrl === '/cosmos.staking.v1beta1.MsgDelegate');
      return g?.remainingUqor ?? 0n;
    },

    async agentFloat(): Promise<bigint> {
      return balanceOf(agentAccount.cosmos);
    },

    async acknowledgedTxHashes(): Promise<Set<string>> {
      try {
        const raw = await readFile(join(env.repoRoot, 'ops', 'acknowledged-txs.json'), 'utf8');
        const parsed = JSON.parse(raw) as { acknowledged?: Array<{ hash?: string }> };
        return new Set((parsed.acknowledged ?? []).map((a) => String(a.hash ?? '').toUpperCase()));
      } catch {
        return new Set();
      }
    },

    async unloggedCount(): Promise<number> {
      const txs = await listAgentTxs(50).catch(() => [] as TxData[]);
      const decisions = await readLogEntries();
      const hashes = new Set(decisions.map((d) => d.hash));
      const ack = await ctx.acknowledgedTxHashes();
      let n = 0;
      for (const tx of txs) {
        if (ack.has(tx.hash)) continue;
        const parsed = parseMemo(tx.memo);
        if (!parsed) { n++; continue; }
        if ('head' in parsed) continue;
        if (!hashes.has(parsed.hash)) n++;
      }
      return n;
    },
  };

  async function balanceOf(addr: string): Promise<bigint> {
    const data = await rest.get<{
      balances?: Array<{ denom: string; amount: string }>;
    }>(`/cosmos/bank/v1beta1/balances/${addr}`, 5000);
    const row = (data.balances ?? []).find((b) => b.denom === 'uqor');
    return row ? BigInt(row.amount) : 0n;
  }

  async function pqcStatus(
    addr: string,
  ): Promise<{ registered: boolean; algorithmId: number; possessionProven: boolean; publicKey?: Uint8Array }> {
    const data = await rest
      .get<{ account?: Record<string, unknown> }>(`/qorechain/pqc/v1/account/${addr}`, 60_000)
      .catch(() => ({ account: undefined }));
    const acc = (data.account ?? {}) as Record<string, unknown>;
    const pkB64 = String(acc.public_key ?? acc.publicKey ?? '');
    return {
      registered: Boolean(acc.registered ?? (pkB64.length > 0)),
      algorithmId: Number(acc.algorithm_id ?? acc.algorithmId ?? 0),
      possessionProven: Boolean(acc.possession_proven ?? acc.possessionProven ?? false),
      publicKey: pkB64 ? Buffer.from(pkB64, 'base64') : undefined,
    };
  }

  async function stakeShare(addr: string): Promise<{ owner: bigint; bonded: bigint }> {
    const [dels, pool] = await Promise.all([
      rest
        .get<{ delegation_responses?: Array<{ delegation?: { shares?: string }; balance?: { amount?: string } }> }>(
          `/cosmos/staking/v1beta1/delegations/${addr}`,
          30_000,
        )
        .catch(() => ({ delegation_responses: [] })),
      rest
        .get<{ pool?: { bonded_tokens?: string } }>(`/cosmos/staking/v1beta1/pool`, 60_000)
        .catch(() => ({ pool: { bonded_tokens: '0' } })),
    ]);
    let owner = 0n;
    for (const d of dels.delegation_responses ?? []) {
      owner += BigInt(d.balance?.amount ?? '0');
    }
    return { owner, bonded: BigInt(pool.pool?.bonded_tokens ?? '0') };
  }

  return ctx;
}

// Re-export for tests / CLI helpers.
export const _internals = { parseFrontMatter, policyFromFile, canonicalJSON, sha256Hex };
