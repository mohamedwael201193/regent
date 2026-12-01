// Real adapter: implements RegentContext against Diana testnet.
//
// Re-pointed at @regent/core (Builder 1's chain layer) — the single source
// of truth for: Chain REST client, sendTx, keystore format, policy parsing
// and hashing, memo grammar, decision/log hash-chain, message builders,
// grant compiler inputs. This file only adapts core to the RegentContext
// seam (server / watcher / detector / CLI do not change) and adds the
// MCP-side pieces core does not own: the PolicyInfo view, the consumed-set
// side file, anchor entries, and TxData mapping.
//
// Two deliberate divergences from the first version of this file:
// - Consumption is NO LONGER a marker line in the signed log: a marker has
//   no hash, so the next entry's `prev` would be undefined and the chain
//   would break. Consumed decision ids live in `consumed.json` (mode 0600)
//   under the home dir. The signed log stays pure (decisions, outcomes,
//   anchors) and core's verifyLogChain applies to it.
// - Log seq is 0-based (core convention): the first entry is seq 0.
//   `logHead()` maps core's empty-log {-1, zeros} to {0, zeros} so the head
//   memo `regent1:head:<seq>:<hash>` is always well-formed.
import { createHash, randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  appendDecision,
  appendOutcome,
  buildActionMemo as coreBuildActionMemo,
  canonicalJSON,
  Chain,
  entryHash,
  execMsg,
  innerClaim,
  innerDelegate,
  innerSend,
  innerVote,
  logHead as coreLogHead,
  logSignBytes,
  openKeystoreMnemonic,
  parseFrontMatter as coreParseFrontMatter,
  parseMemo as coreParseMemo,
  parsePolicy,
  parsePolicyAmount,
  policyHash,
  sendTx,
  type Decision as CoreDecision,
  type KeystoreFile as CoreKeystoreFile,
  type VoteOptionName,
} from '@regent/core';
import { deriveUnifiedAccount } from '@qorechain/sdk';
import type { UnifiedAccount } from '@qorechain/sdk';
import { mldsa } from '@qorechain/pqc';
import { buildMetaMaskExecuteCosmos, fetchAuthNonce } from '@qorechain/sdk';
import { signMessage as qoresignMessage } from '@qorechain/qoresign';
import { privateKeyToAccount } from 'viem/accounts';
import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, http, parseAbi } from 'viem';
import { fetchEvmWindow, fetchKemKey, msg as sdkMsg, openEvmWindowMsg } from '@qorechain/sdk';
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
  WindowKeeperResult,
} from './context.js';
import { CHAIN_ID } from './context.js';
import { withLock } from './lock.js';
import { listInbox } from './inbox.js';
import { readLocalLog } from './publish.js';
import { stripControl } from './untrusted.js';

export { canonicalJSON };
export type { CoreKeystoreFile as KeystoreFile };
export const parseFrontMatter = coreParseFrontMatter;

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

// ---------------------------------------------------------------------------
// Policy view (plan 2.5): core parses + hashes; this maps the front-matter
// to the PolicyInfo shape the server and CLI consume.
// ---------------------------------------------------------------------------

function policyFromFile(md: string): PolicyInfo {
  const parsed = parsePolicy(md);
  const hash = policyHash(parsed);
  const front = parsed.front;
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
    prose: parsed.prose,
    clauses: parsed.clauses,
    payees,
    budgetTotalUqor: parsePolicyAmount(String(payments.budget_total ?? '5 QOR')),
    softLimitPerPaymentUqor: parsePolicyAmount(
      String(payments.soft_limit_per_payment ?? '1 QOR'),
    ),
    validators: ((staking.validators ?? []) as unknown[]).map(String),
    maxTotalUqor: parsePolicyAmount(String(staking.max_total ?? '20 QOR')),
    restakeMinRewardUqor: parsePolicyAmount(String(restake.min_reward ?? '0.1 QOR')),
    restakeFeeRatio: Number(restake.fee_ratio ?? 20),
    allowOptions: ((governance.allow_options ?? ['yes', 'no', 'abstain']) as unknown[]).map(
      String,
    ) as PolicyInfo['allowOptions'],
    autoCategories: ((governance.auto_categories ?? []) as unknown[]).map(String),
  };
}

// ---------------------------------------------------------------------------
// Memo grammar (plan 3.3): core builds/parses; this maps core's ParsedMemo
// to the context's narrower shape (action | head | null).
// ---------------------------------------------------------------------------

export const buildActionMemo = coreBuildActionMemo;

export function parseMemo(
  memo: string,
): { hash: string; kind: string; why: string } | { head: true; seq: number; hash: string } | null {
  const parsed = coreParseMemo(memo.trim());
  if (parsed.type === 'action') {
    return { hash: parsed.hash, kind: parsed.kind, why: parsed.why };
  }
  if (parsed.type === 'head') {
    return { head: true, seq: parsed.seq, hash: parsed.hash };
  }
  return null;
}

export function buildVoteMetadata(hash: string, why: string): string {
  const clean = why.replace(/\|/g, ' ').replace(/[^\x20-\x7E]/g, '').slice(0, 150);
  const meta = `regent1:${hash}|vote|${clean}`;
  if (meta.length > 255) throw new Error('vote metadata exceeds 255 chars');
  return meta;
}

// ---------------------------------------------------------------------------
// Keystore (plan 2.6): core's format (scrypt N=2^17 + AES-256-GCM, HEX
// encodings). No keystores existed before this re-point, so there is no
// base64-format migration to do.
// ---------------------------------------------------------------------------

export async function openKeystoreFile(
  path: string,
  passphrase: string,
): Promise<UnifiedAccount> {
  const file = JSON.parse(await readFile(path, 'utf8')) as CoreKeystoreFile;
  const mnemonic = openKeystoreMnemonic(file, passphrase);
  const account = await deriveUnifiedAccount(mnemonic, 0);
  if (account.cosmos !== file.address) {
    throw new Error('keystore address does not match the derived account');
  }
  return account;
}

// ---------------------------------------------------------------------------
// Stored log entries: decisions (core LogEntry), outcomes (core
// OutcomeEntry), anchors (MCP-side signed entry). Consumed ids are NOT log
// lines; they live in consumed.json (see below).
// ---------------------------------------------------------------------------

interface StoredOutcome {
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

interface StoredAnchor {
  v: 1;
  id: string;
  ts: string;
  seq: number;
  agent: string;
  type: 'anchor';
  anchorSeq: number;
  head: string;
  prev: string;
  hash: string;
  sig: string;
}

type StoredEntry = DecisionEntry | StoredOutcome | StoredAnchor;

function isDecisionEntry(e: StoredEntry): e is DecisionEntry {
  return !('type' in e);
}

// ---------------------------------------------------------------------------
// The context
// ---------------------------------------------------------------------------

export async function createRealContext(env: EnvConfig): Promise<RegentContext> {
  // Fail fast on the missing passphrase before any network call.
  const agentPassphrase = process.env.REGENT_AGENT_PASSPHRASE;
  if (!agentPassphrase) {
    throw new Error(
      'REGENT_AGENT_PASSPHRASE is not set; the MCP server cannot open the agent keystore',
    );
  }
  const chain = new Chain({ rest: env.restUrl, rpc: env.rpcUrl, evm: env.evmUrl });
  await chain.assertChainId();
  const policyPath = env.policyPath;
  const homeDir = env.homeDir;

  const agentAccount = await openKeystoreFile(
    process.env.REGENT_AGENT_KEYSTORE ?? join(homeDir, 'agent.keystore.json'),
    agentPassphrase,
  );
  // Sealed commands: an ML-KEM-1024 key derived from the agent's own wallet key.
  let kemPair: Promise<{ publicKey: Uint8Array; secretKey: Uint8Array }> | null = null;
  const getKem = (): Promise<{ publicKey: Uint8Array; secretKey: Uint8Array }> =>
    (kemPair ??= (async () => {
      const S = (await import(new URL('../../lab/sealed.mjs', import.meta.url).href)) as {
        deriveKemKeypair: (secret: Uint8Array, label: string) => Promise<{ publicKey: Uint8Array; secretKey: Uint8Array }>;
      };
      return S.deriveKemKeypair(Uint8Array.from(Buffer.from(agentAccount.privateKey.replace(/^0x/, ''), 'hex')), 'regent-agent-kem-v1');
    })());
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
  const consumedPath = join(homeDir, 'consumed.json');
  const signer = {
    sign: (msg: Uint8Array): Uint8Array =>
      mldsa.sign(agentAccount.pqc.secretKey, msg),
    keyId: sha256Hex(agentAccount.pqc.publicKey).slice(0, 8),
  };

  async function loadPolicy(): Promise<PolicyInfo> {
    const md = await readFile(policyPath, 'utf8');
    return policyFromFile(md);
  }

  async function readLogEntries(): Promise<StoredEntry[]> {
    const lines = await readLocalLog(homeDir);
    const entries: StoredEntry[] = [];
    for (const line of lines) {
      try {
        entries.push(JSON.parse(line) as StoredEntry);
      } catch {
        // skip corrupt lines; verify-log reports them
      }
    }
    return entries;
  }

  // Plain append for anchor entries; callers hold the 'log' lock across
  // read+compute+append so seq/prev stay consistent under concurrency.
  async function appendLogLine(entry: Record<string, unknown>): Promise<void> {
    await mkdir(homeDir, { recursive: true });
    await appendFile(logPath, `${canonicalJSON(entry)}\n`, { mode: 0o600 });
  }

  async function readConsumed(): Promise<Set<string>> {
    try {
      const raw = await readFile(consumedPath, 'utf8');
      const parsed = JSON.parse(raw) as { consumed?: string[] };
      return new Set(parsed.consumed ?? []);
    } catch {
      return new Set();
    }
  }

  async function writeConsumed(ids: Set<string>): Promise<void> {
    await mkdir(homeDir, { recursive: true });
    await writeFile(
      consumedPath,
      `${JSON.stringify({ consumed: [...ids].sort() }, null, 2)}\n`,
      { mode: 0o600 },
    );
  }

  async function getTx(hash: string): Promise<TxData | null> {
    const tx = await chain.tx(hash);
    if (!tx) return null;
    const innerTypes: string[] = [];
    for (const m of tx.messages as Array<Record<string, unknown>>) {
      const t = String(m['@type'] ?? m.typeUrl ?? '');
      innerTypes.push(t);
      if (t === '/cosmos.authz.v1beta1.MsgExec') {
        const inner = (m.msgs ?? []) as Array<Record<string, unknown>>;
        for (const im of inner) innerTypes.push(String(im['@type'] ?? im.typeUrl ?? ''));
      }
    }
    const events: TxData['events'] = [];
    for (const ev of tx.events as Array<Record<string, unknown>>) {
      events.push({
        type: String(ev.type ?? ''),
        attributes: ((ev.attributes ?? []) as Array<Record<string, unknown>>).map((a) => ({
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
      code: tx.code,
      memo: tx.memo,
      height: tx.height,
      signer: agentAccount.cosmos,
      innerTypes,
      hybridVerified,
      rawLog: tx.rawLog,
      events,
    };
  }

  async function listAgentTxs(limit: number): Promise<TxData[]> {
    const rows = await chain.txsBy(agentAccount.cosmos, limit);
    const out: TxData[] = [];
    for (const r of rows) {
      const full = await getTx(r.hash).catch(() => null);
      if (full) out.push(full);
      else if (r.hash) {
        out.push({
          hash: r.hash.toUpperCase(),
          code: r.code,
          memo: r.memo,
          height: '',
          signer: agentAccount.cosmos,
          innerTypes: [],
          hybridVerified: false,
          rawLog: '',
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
        chain.balance(ownerAddress),
        chain.balance(agentAccount.cosmos),
        chain.pqcAccount(ownerAddress),
        chain.pqcAccount(agentAccount.cosmos),
        ctx.listGrants(),
      ]);
      const unlogged = await ctx.unloggedCount();
      const stake = await chain.stakeShare(ownerAddress);
      // The grant memo read-back (policy hash on chain) belongs to
      // `verify-policy`, which scans the owner's grant txs; status reports
      // null until that check runs.
      const policyHashOnChain: string | null = null;
      const entries = await readLogEntries();
      const lastAnchor = [...entries]
        .reverse()
        .find((e) => 'type' in e && e.type === 'anchor') as StoredAnchor | undefined;
      const lastAnchorAgeMs = lastAnchor ? Date.now() - Date.parse(lastAnchor.ts) : null;
      return {
        owner: ownerAddress,
        agent: agentAccount.cosmos,
        ownerBalanceUqor: ownerBal,
        agentBalanceUqor: agentBal,
        agentFloatQor: formatQor(agentBal),
        execEstimateQor: formatQor(minFee(400_000n)),
        ownerPqc: {
          registered: ownerPqc.registered,
          algorithmId: ownerPqc.algorithmId,
          possessionProven: ownerPqc.possessionProven,
        },
        agentPqc: {
          registered: agentPqc.registered,
          algorithmId: agentPqc.algorithmId,
          possessionProven: agentPqc.possessionProven,
        },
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
      const grants = await chain.grants(ownerAddress);
      const out: GrantInfo[] = [];
      for (const g of grants) {
        const auth = g.authorization as Record<string, unknown>;
        const type = String(auth['@type'] ?? '');
        if (type === '/cosmos.bank.v1beta1.SendAuthorization') {
          const limit = (auth.spend_limit as Array<{ denom: string; amount: string }>) ?? [];
          const amt = limit.find((c) => c.denom === 'uqor');
          out.push({
            msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
            sentence: `Regent may send up to ${formatQor(BigInt(amt?.amount ?? '0'))} QOR in total to ${((auth.allow_list as string[]) ?? []).join(', ')}.`,
            remainingUqor: amt ? BigInt(amt.amount) : null,
            expiry: g.expiration ?? null,
            allowList: (auth.allow_list as string[]) ?? [],
          });
        } else if (type === '/cosmos.staking.v1beta1.StakeAuthorization') {
          const max = auth.max_tokens as { denom: string; amount: string } | undefined;
          const allow = ((auth.allow_list as { address?: string[] } | undefined)?.address ??
            []) as string[];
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
      const s =
        status === 'voting' || status === 'deposit' || status === 'passed' || status === 'rejected'
          ? status
          : 'all';
      const list = await chain.proposals(s, limit);
      return list.map((p) => ({
        id: Number(p.id ?? 0),
        title: String(p.title ?? ''),
        summary: String(p.summary ?? ''),
        // The REST API returns PROPOSAL_STATUS_VOTING_PERIOD; the tools use the short form.
        status: String(p.status ?? '').replace(/^PROPOSAL_STATUS_/, ''),
        votingEndTime: (p.voting_end_time as string | undefined) ?? null,
        proposer: String(p.proposer ?? ''),
      }));
    },

    async getProposal(id: number): Promise<ProposalDetail> {
      const p = await chain.proposal(id);
      const tallyData = await chain
        .get<{ tally?: Record<string, string> }>(`/cosmos/gov/v1/proposals/${id}/tally`, {
          ttlMs: 30_000,
        })
        .catch(() => ({ tally: {} }));
      const messages = ((p.messages ?? []) as Array<Record<string, unknown>>).map((m) => ({
        typeUrl: String(m['@type'] ?? ''),
        fields: m as Record<string, unknown>,
      }));
      return {
        id,
        title: String(p.title ?? ''),
        summary: String(p.summary ?? ''),
        status: String(p.status ?? '').replace(/^PROPOSAL_STATUS_/, ''),
        votingEndTime: (p.voting_end_time as string | undefined) ?? null,
        proposer: String(p.proposer ?? ''),
        metadata: stripControl(String(p.metadata ?? '')),
        messages,
        tally: (tallyData.tally ?? {}) as Record<string, string>,
        deposit: String((p as Record<string, unknown>).total_deposit ?? ''),
      };
    },

    async listValidators(): Promise<ValidatorInfo[]> {
      const pol = await loadPolicy();
      const vs = await chain.validators();
      return vs.map((v) => ({
        address: String(v.operator_address ?? ''),
        moniker: stripControl(String(v.description?.moniker ?? '')),
        bonded: String(v.status ?? '') === 'BOND_STATUS_BONDED',
        jailed: Boolean(v.jailed),
        commission: String(v.commission?.commission_rates?.rate ?? ''),
        tokens: String(v.tokens ?? ''),
        onAllowList: pol.validators.includes(String(v.operator_address ?? '')),
      }));
    },

    async getRewards(): Promise<RewardsData> {
      const pol = await loadPolicy();
      const r = await chain.rewards(ownerAddress);
      const perValidator: Record<string, string> = {};
      for (const [v, amt] of Object.entries(r.perValidator)) {
        perValidator[v] = formatQor(amt);
      }
      const fee = minFee(600_000n);
      return {
        perValidator,
        totalUqor: r.total,
        feeUqor: fee,
        worthRestaking:
          r.total >= pol.restakeMinRewardUqor && r.total >= fee * BigInt(pol.restakeFeeRatio),
      };
    },

    async listInbox() {
      return listInbox(homeDir);
    },

    async decide(input: DecisionInput): Promise<{ decisionId: string; hash: string }> {
      return withLock(homeDir, 'log', async () => {
        const pol = await loadPolicy();
        const inputsHash = sha256Hex(
          canonicalJSON({
            kind: input.kind,
            subject: input.subject,
            proposed: input.proposed ?? null,
            policyHash: pol.hash,
          }),
        );
        // prev/seq/v are overwritten by core's appendDecision from the log
        // head; placeholders here satisfy the Decision type.
        const decision: CoreDecision = {
          v: 1,
          id: newUlid(),
          ts: new Date().toISOString(),
          seq: 0,
          agent: agentAccount.cosmos,
          keyId: signer.keyId,
          kind: input.kind,
          subject: input.subject,
          inputsHash,
          proposed: input.proposed ?? null,
          what: input.what,
          why: input.why,
          reasoning: input.reasoning,
          clauses: input.clauses,
          riskFlags: input.riskFlags as CoreDecision['riskFlags'],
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
          prev: '0'.repeat(64),
        };
        const entry = await appendDecision(logPath, decision, signer);
        return { decisionId: entry.id, hash: entry.hash };
      });
    },

    async getDecision(id: string): Promise<DecisionEntry | null> {
      const entries = await readLogEntries();
      return entries.find((e): e is DecisionEntry => isDecisionEntry(e) && e.id === id) ?? null;
    },

    async listDecisions(): Promise<DecisionEntry[]> {
      const entries = await readLogEntries();
      return entries.filter(isDecisionEntry);
    },

    async verifyDecision(entry: DecisionEntry): Promise<boolean> {
      const { hash, sig, ...rest } = entry as DecisionEntry & { hash: string; sig: string };
      const recomputed = entryHash(rest as never);
      if (recomputed !== hash) return false;
      const pqc = await chain.pqcAccount(agentAccount.cosmos);
      if (!pqc.publicKey || pqc.publicKey.length === 0) return false;
      try {
        return mldsa.verify(
          pqc.publicKey,
          logSignBytes(hash),
          Buffer.from(sig, 'base64'),
        );
      } catch {
        return false;
      }
    },

    async logHead(): Promise<{ seq: number; hash: string }> {
      const h = coreLogHead(logPath);
      // Core returns seq -1 for an empty log; the head memo needs a
      // well-formed non-negative seq, so an empty log reports seq 0.
      return h.seq < 0 ? { seq: 0, hash: h.hash } : h;
    },

    async appendOutcome(decisionHash: string, outcome: OutcomeData): Promise<void> {
      await withLock(homeDir, 'log', async () => {
        // Omit undefined fields: canonicalJSON cannot hash them.
        const o: Record<string, unknown> = {
          ts: new Date().toISOString(),
          decisionHash,
          admitted: outcome.admitted,
        };
        if (outcome.txHash) o.txHash = outcome.txHash;
        if (outcome.code !== undefined) o.code = outcome.code;
        if (outcome.rawLog) o.rawLog = outcome.rawLog;
        if (outcome.height) o.height = outcome.height;
        if (outcome.gasUsed) o.gasUsed = outcome.gasUsed;
        if (outcome.error) o.error = outcome.error;
        await appendOutcome(
          logPath,
          o as unknown as Parameters<typeof appendOutcome>[1],
          signer,
        );
      });
    },

    async listAnchors(): Promise<Array<{ anchorSeq: number; head: string }>> {
      const entries = await readLogEntries();
      return entries
        .filter((e): e is StoredAnchor => 'type' in e && e.type === 'anchor')
        .map((a) => ({ anchorSeq: a.anchorSeq, head: a.head }));
    },

    async appendAnchor(seq: number, hash: string): Promise<void> {
      await withLock(homeDir, 'log', async () => {
        const head = coreLogHead(logPath);
        const entry: Record<string, unknown> = {
          v: 1,
          id: newUlid(),
          ts: new Date().toISOString(),
          seq: head.seq + 1,
          agent: agentAccount.cosmos,
          type: 'anchor',
          anchorSeq: seq,
          head: hash,
          prev: head.hash,
        };
        const entryHashValue = entryHash(entry as never);
        const sigBytes = mldsa.sign(
          agentAccount.pqc.secretKey,
          logSignBytes(entryHashValue),
        );
        await appendLogLine({
          ...entry,
          hash: entryHashValue,
          sig: Buffer.from(sigBytes).toString('base64'),
        });
      });
    },

    async markConsumed(id: string): Promise<void> {
      await withLock(homeDir, 'consumed', async () => {
        const ids = await readConsumed();
        ids.add(id);
        await writeConsumed(ids);
      });
    },

    async executedDecisionFor(kind, ref): Promise<DecisionEntry | null> {
      const entries = await readLogEntries();
      const consumedIds = await readConsumed();
      const outcomeHashes = new Set(
        entries
          .filter(
            (e) =>
              'type' in e &&
              e.type === 'outcome' &&
              (e as StoredOutcome).txHash,
          )
          .map((e) => String((e as StoredOutcome).decisionHash)),
      );
      for (const e of entries) {
        if (!isDecisionEntry(e)) continue;
        if (e.kind !== kind || e.subject?.ref !== ref) continue;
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
          const built = innerSend(
            String(params.from),
            String(params.to),
            BigInt(String(params.amountUqor)),
          );
          return { typeUrl: built.typeUrl, value: built.value as unknown as Record<string, unknown> };
        }
        case 'delegate': {
          const built = innerDelegate(
            String(params.delegator),
            String(params.validator),
            BigInt(String(params.amountUqor)),
          );
          return { typeUrl: built.typeUrl, value: built.value as unknown as Record<string, unknown> };
        }
        case 'claim': {
          const built = innerClaim(String(params.delegator), String(params.validator));
          return { typeUrl: built.typeUrl, value: built.value as unknown as Record<string, unknown> };
        }
        case 'vote': {
          const built = innerVote(
            String(params.voter),
            BigInt(String(params.proposalId)),
            String(params.option) as VoteOptionName,
            String(params.metadata ?? ''),
          );
          return { typeUrl: built.typeUrl, value: built.value as unknown as Record<string, unknown> };
        }
        default:
          throw new Error(`buildInner: unsupported kind ${String(kind)}`);
      }
    },

    async sendAgentExec(inner, opts): Promise<TxResult> {
      const exec = execMsg(
        agentAccount.cosmos,
        inner as unknown as Array<{ typeUrl: string; value: Uint8Array }>,
      );
      const res = await sendTx(chain, agentAccount, [exec], {
        gas: opts.gas,
        memo: opts.memo,
      });
      return {
        admitted: res.admitted,
        hash: res.hash,
        code: res.code,
        rawLog: res.rawLog,
        height: res.height,
        gasUsed: res.gasUsed,
        error: res.error,
      };
    },

    async sendAgentSelfSend(amountUqor, memo): Promise<TxResult> {
      const send = innerSend(agentAccount.cosmos, agentAccount.cosmos, amountUqor);
      const res = await sendTx(chain, agentAccount, [send], { gas: 300_000n, memo });
      return {
        admitted: res.admitted,
        hash: res.hash,
        code: res.code,
        rawLog: res.rawLog,
        height: res.height,
        gasUsed: res.gasUsed,
        error: res.error,
      };
    },

    signAgentMessage(text: string): unknown {
      const hex = (h: string) => Uint8Array.from(Buffer.from(h.replace(/^0x/, ''), 'hex'));
      return qoresignMessage({
        chainId: CHAIN_ID,
        signer: agentAccount.cosmos,
        data: text,
        classicalKey: { type: 'eth_secp256k1', privateKey: hex(agentAccount.privateKey), publicKey: hex(agentAccount.publicKey) },
        pqKey: { secretKey: agentAccount.pqc.secretKey },
      });
    },

    agentKem: getKem,

    async ensureKemKey() {
      const kp = await getKem();
      const cur = await fetchKemKey({ rest: env.restUrl, address: agentAccount.cosmos });
      if (cur.found && cur.key && Buffer.from(cur.key.publicKey).equals(Buffer.from(kp.publicKey))) {
        return { status: 'present' as const, height: cur.key.registeredHeight.toString() };
      }
      const m = sdkMsg.pqc.registerKemKey({ sender: agentAccount.cosmos, algorithmId: 2, publicKey: kp.publicKey });
      const r = await sendTx(chain, agentAccount, [m as never], { gas: 600_000n, memo: 'regent: publish the agent ML-KEM-1024 key for sealed owner commands' });
      if (!r.hash || r.code !== 0) return { status: 'failed' as const, hash: r.hash, code: r.code, error: String(r.error ?? r.rawLog ?? '').slice(0, 200) };
      return { status: 'registered' as const, hash: r.hash, code: r.code, height: r.height ? String(r.height) : null };
    },

    async keepAnchorWindow({ decisionLog, maxPerTick }) {
      const dl = decisionLog as `0x${string}`;
      const evmChain = defineChain({ id: 9800, name: 'qorechain-diana', nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 }, rpcUrls: { default: { http: [env.evmUrl] } } });
      const evmAccount = privateKeyToAccount(agentAccount.privateKey as `0x${string}`);
      const pub = createPublicClient({ chain: evmChain, transport: http(env.evmUrl) });
      const abi = parseAbi(['function record(uint64 seq, bytes32 prev, bytes32 hash)', 'function countOf(address) view returns (uint64)']);
      const isHex64 = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
      const entries = (await readLogEntries())
        .map((e) => e as unknown as { seq?: unknown; prev?: unknown; hash?: unknown })
        .filter((e) => typeof e.seq === 'number' && isHex64(e.prev) && isHex64(e.hash))
        .sort((a, b) => (a.seq as number) - (b.seq as number));
      const count = Number(await pub.readContract({ address: dl, abi, functionName: 'countOf', args: [evmAccount.address] }));
      const todo = entries.filter((e) => (e.seq as number) >= count).slice(0, maxPerTick);
      const result: WindowKeeperResult = { pending: entries.filter((e) => (e.seq as number) >= count).length, anchored: [] };
      if (todo.length === 0) return result;
      if (todo[0]!.seq !== count) return { ...result, note: `log seq ${String(todo[0]!.seq)} does not follow on-chain count ${count}` };
      const GAS = 150_000n;
      const gp = await pub.getGasPrice();
      let w = await fetchEvmWindow({ rest: env.restUrl, address: agentAccount.cosmos });
      const scoped = w.found && w.allowedTargets.length === 1 && w.allowedTargets[0]!.toLowerCase() === dl.toLowerCase();
      if (!w.live || !scoped || w.remainingTxs < BigInt(todo.length) || w.remainingBlocks < 20n) {
        const maxTxs = 60n;
        const open = openEvmWindowMsg({ sender: agentAccount.cosmos, blocks: 3000n, maxTxs, maxValue: gp * GAS * maxTxs, allowedTargets: [dl] });
        const r = await sendTx(chain, agentAccount, [open as never], { gas: 800_000n, memo: 'regent window keeper: scoped EVM window, DecisionLog only' });
        result.opened = { hash: r.hash ?? '', code: r.code ?? -1 };
        if (r.code !== 0) return { ...result, note: `window open failed: ${String(r.rawLog ?? r.error ?? '').slice(0, 160)}` };
        for (let i = 0; i < 10; i++) {
          await new Promise((res) => setTimeout(res, 3000));
          w = await fetchEvmWindow({ rest: env.restUrl, address: agentAccount.cosmos });
          if (w.live) break;
        }
      }
      const wal = createWalletClient({ account: evmAccount, chain: evmChain, transport: http(env.evmUrl) });
      for (const e of todo) {
        try {
          const h = await wal.sendTransaction({ to: dl, data: encodeFunctionData({ abi, functionName: 'record', args: [BigInt(e.seq as number), `0x${e.prev as string}`, `0x${e.hash as string}`] }), gas: GAS, gasPrice: gp });
          const rc = await pub.waitForTransactionReceipt({ hash: h, timeout: 60_000 });
          result.anchored.push({ seq: e.seq as number, tx: h, ok: rc.status === 'success' });
          if (rc.status !== 'success') break;
        } catch (err) {
          result.note = `anchor seq ${String(e.seq)} failed: ${(err instanceof Error ? err.message : String(err)).slice(0, 160)}`;
          break;
        }
      }
      return result;
    },

    async sendLinkedKeySpend(account, to, amountUqor, memo) {
      const evm = privateKeyToAccount(agentAccount.privateKey as `0x${string}`);
      const address = evm.address.toLowerCase();
      const { nonce } = await fetchAuthNonce({ rest: env.restUrl, address: account, pubkey: address });
      // A local EIP-1193 signer for the agent's own key: personal_sign only.
      const provider = {
        async request(args: { method: string; params: unknown[] }): Promise<string> {
          if (args.method !== 'personal_sign') throw new Error(`unsupported method ${args.method}`);
          const raw = String(args.params[0]);
          return evm.signMessage({ message: { raw: raw as `0x${string}` } });
        },
      };
      const msg = await buildMetaMaskExecuteCosmos({
        provider,
        address,
        relayer: agentAccount.cosmos,
        chainId: CHAIN_ID,
        account,
        to,
        amount: `${amountUqor}uqor`,
        nonce,
      });
      const res = await sendTx(chain, agentAccount, [msg as never], { gas: 400_000n, memo });
      let executed = res.code === 0;
      let executionError: string | undefined;
      if (res.hash && res.code === 0) {
        // v3.2.8+: a refused execution still lands in a code-0 tx; read the
        // execution result from the tx events instead of trusting the code.
        try {
          const r = await fetch(`${env.restUrl}/cosmos/tx/v1beta1/txs/${res.hash}`);
          const j = (await r.json()) as { tx_response?: { events?: Array<{ type: string; attributes: Array<{ key: string; value: string }> }> } };
          // Chain v3.2.8: a refused, authorised execution emits
          // abstractaccount_execution_failed (account, lane, nonce, reason).
          for (const ev of j.tx_response?.events ?? []) {
            if (ev.type !== 'abstractaccount_execution_failed') continue;
            const kv = Object.fromEntries(ev.attributes.map((a) => [a.key, a.value]));
            executed = false;
            executionError = String(kv.reason ?? 'execution refused');
          }
        } catch {
          /* leave executed as the tx code says */
        }
      }
      return { ...res, executed, ...(executionError ? { executionError } : {}) };
    },

    getTx,
    listAgentTxs,

    async getVote(proposalId: number): Promise<{ option: string; metadata: string } | null> {
      const v = await chain.vote(proposalId, ownerAddress);
      if (!v || v.option === undefined) return null;
      const opt = v.option;
      let name: string;
      if (typeof opt === 'number') {
        name = ['', 'yes', 'abstain', 'no', 'no_with_veto'][opt] ?? String(opt);
      } else {
        name = String(opt).replace(/^VOTE_OPTION_/, '').toLowerCase();
      }
      return { option: name, metadata: String(v.metadata ?? '') };
    },

    async isConsumed(id: string): Promise<boolean> {
      return (await readConsumed()).has(id);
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
      return chain.balance(agentAccount.cosmos);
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
      const hashes = new Set(decisions.filter(isDecisionEntry).map((d) => d.hash));
      const ack = await ctx.acknowledgedTxHashes();
      let n = 0;
      for (const tx of txs) {
        if (ack.has(tx.hash)) continue;
        const parsed = parseMemo(tx.memo);
        if (!parsed) {
          n++;
          continue;
        }
        if ('head' in parsed) continue;
        if (!hashes.has(parsed.hash)) n++;
      }
      return n;
    },
  };

  return ctx;
}

// Re-export for tests / CLI helpers.
export const _internals = { policyFromFile, canonicalJSON, sha256Hex };
