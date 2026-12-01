// RegentContext: everything the MCP server, watcher and detector need, as
// one interface. The real implementation (loadRealContext) adapts
// packages/core (chain, keystore, decision, log, memo, policy, grants, msgs,
// tx, rules, proposals, rewards) per the plan's module specs. The server
// never imports core directly, so the 16-tool behaviour is testable
// in-memory with a fake context before core lands, and the same server code
// runs against the real chain once core exists.
//
// Chain id is asserted here: every binary refuses anything but
// qorechain-diana (plan 0.5 rule 4).
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const CHAIN_ID = 'qorechain-diana';
export const REST_URL = 'https://api-testnet.qore.host';
export const RPC_URL = 'https://rpc-testnet.qore.host';
export const EVM_URL = 'https://evm-testnet.qore.host';

export type VoteOption = 'yes' | 'no' | 'abstain' | 'no_with_veto';
export type RunMode = 'interactive' | 'scheduled' | 'daemon';
export interface KemKeyStatus {
  status: 'present' | 'registered' | 'failed';
  height?: string | null;
  hash?: string;
  code?: number;
  error?: string;
}

export interface WindowKeeperResult {
  pending: number;
  anchored: Array<{ seq: number; tx: string; ok: boolean }>;
  opened?: { hash: string; code: number };
  note?: string;
}

export type DeciderMode = 'llm' | 'rules' | 'owner';

export interface PayeeInfo {
  alias: string;
  address: string;
  origin: 'team' | 'outside';
}

export interface PolicyInfo {
  owner: string;
  agent: string;
  chain: string;
  validUntil: string;
  hash: string;
  prose: string;
  clauses: Record<string, string>;
  payees: PayeeInfo[];
  budgetTotalUqor: bigint;
  softLimitPerPaymentUqor: bigint;
  validators: string[];
  maxTotalUqor: bigint;
  restakeMinRewardUqor: bigint;
  restakeFeeRatio: number;
  allowOptions: VoteOption[];
  autoCategories: string[];
}

export interface GrantInfo {
  msgTypeUrl: string;
  sentence: string;
  remainingUqor: bigint | null;
  expiry: string | null;
  allowList: string[];
}

export interface ProposalSummary {
  id: number;
  title: string;
  summary: string;
  status: string;
  votingEndTime: string | null;
  proposer: string;
}

export interface ProposalMessage {
  typeUrl: string;
  fields: Record<string, unknown>;
}

export interface ProposalDetail extends ProposalSummary {
  metadata: string;
  messages: ProposalMessage[];
  tally: Record<string, string>;
  deposit: string;
}

export interface ValidatorInfo {
  address: string;
  moniker: string;
  bonded: boolean;
  jailed: boolean;
  commission: string;
  tokens: string;
  onAllowList: boolean;
}

export interface RewardsData {
  perValidator: Record<string, string>;
  totalUqor: bigint;
  feeUqor: bigint;
  worthRestaking: boolean;
}

export interface StatusData {
  owner: string;
  agent: string;
  ownerBalanceUqor: bigint;
  agentBalanceUqor: bigint;
  agentFloatQor: string;
  execEstimateQor: string;
  ownerPqc: { registered: boolean; algorithmId: number; possessionProven: boolean };
  agentPqc: { registered: boolean; algorithmId: number; possessionProven: boolean };
  grants: GrantInfo[];
  policyHashFile: string;
  policyHashOnChain: string | null;
  lastAnchorAgeMs: number | null;
  unloggedCount: number;
  ownerStakeUqor: bigint;
  bondedTotalUqor: bigint;
}

export interface InboxItemView {
  id: string;
  source: string;
  receivedAt: string;
  text: string;
}

export const DECISION_KINDS = [
  'vote',
  'pay',
  'stake',
  'restake',
  'claim',
  'escalate',
  'skip',
  'flag',
  'lab',
] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];

export const RISK_FLAGS = [
  'spends_funds',
  'changes_slashing',
  'changes_unbonding',
  'changes_deposit',
  'changes_inflation',
  'halts_chain',
  'trips_circuit_breaker',
  'contract_store',
  'allowlist_change',
  'unclear',
  'injection',
] as const;

export interface DecisionInput {
  kind: DecisionKind;
  subject: { type: 'proposal' | 'request' | 'rewards' | 'lab'; ref: string };
  what: string;
  why: string;
  reasoning: string;
  clauses: string[];
  riskFlags: string[];
  injectionDetected: boolean;
  injectionQuote?: string;
  confidence: number;
  proposed?: { tool: string; params: Record<string, unknown> };
  deciderMode: DeciderMode;
  /** MCP client identity (from getClientVersion); self-reported. */
  client?: { name: string; version: string };
  /** Model name, self-reported by the MCP client. */
  model?: string;
}

export interface DecisionEntry extends DecisionInput {
  v: 1;
  id: string;
  ts: string;
  seq: number;
  agent: string;
  keyId: string;
  inputsHash: string;
  policyHash: string;
  prev: string;
  hash: string;
  sig: string;
  type?: 'decision' | 'outcome' | 'anchor' | 'consumed';
  consumed?: boolean;
  outcome?: OutcomeData;
}

export interface OutcomeData {
  decisionHash: string;
  txHash?: string;
  admitted: boolean;
  code?: number;
  rawLog?: string;
  height?: string;
  gasUsed?: string;
  error?: string;
}

export interface InnerMsg {
  typeUrl: string;
  value: Record<string, unknown>;
}

export interface TxEvent {
  type: string;
  attributes: Array<{ key: string; value: string }>;
}

export interface TxResult {
  admitted: boolean;
  hash?: string;
  code?: number;
  rawLog?: string;
  height?: string;
  gasUsed?: string;
  error?: string;
  events?: TxEvent[];
}

export interface TxData {
  hash: string;
  code: number;
  memo: string;
  height: string;
  signer: string;
  innerTypes: string[];
  hybridVerified: boolean;
  rawLog: string;
  events: TxEvent[];
}

export interface RegentContext {
  readonly chainId: typeof CHAIN_ID;
  readonly restUrl: string;
  readonly rpcUrl: string;
  readonly evmUrl: string;
  readonly homeDir: string;
  readonly repoRoot: string;
  readonly ownerAddress: string;
  readonly agentAddress: string;
  readonly runMode: RunMode;
  readonly policyPath: string;

  loadPolicy(): Promise<PolicyInfo>;
  getStatus(): Promise<StatusData>;
  listGrants(): Promise<GrantInfo[]>;
  listProposals(status: string, limit: number): Promise<ProposalSummary[]>;
  getProposal(id: number): Promise<ProposalDetail>;
  listValidators(): Promise<ValidatorInfo[]>;
  getRewards(): Promise<RewardsData>;
  listInbox(): Promise<InboxItemView[]>;

  decide(input: DecisionInput): Promise<{ decisionId: string; hash: string }>;
  getDecision(id: string): Promise<DecisionEntry | null>;
  listDecisions(): Promise<DecisionEntry[]>;
  verifyDecision(entry: DecisionEntry): Promise<boolean>;
  logHead(): Promise<{ seq: number; hash: string }>;
  appendOutcome(decisionHash: string, outcome: OutcomeData): Promise<void>;
  appendAnchor(seq: number, hash: string): Promise<void>;
  /** Anchor entries in the signed log: the log head each head-memo tx committed to. */
  listAnchors(): Promise<Array<{ anchorSeq: number; head: string }>>;
  markConsumed(id: string): Promise<void>;
  executedDecisionFor(kind: DecisionKind, ref: string): Promise<DecisionEntry | null>;

  buildActionMemo(hash: string, kind: string, why: string): string;
  parseMemo(
    memo: string,
  ): { hash: string; kind: string; why: string } | { head: true; seq: number; hash: string } | null;
  buildVoteMetadata(hash: string, why: string): string;
  /** Build one whitelisted inner message (ALLOWED_INNER only). */
  buildInner(
    kind: 'send' | 'delegate' | 'claim' | 'vote',
    params: Record<string, unknown>,
  ): InnerMsg;
  /** The owner's recorded vote on a proposal, or null. */
  getVote(proposalId: number): Promise<{ option: string; metadata: string } | null>;
  /** True when a decision has been consumed (marker line present). */
  isConsumed(id: string): Promise<boolean>;

  sendAgentExec(inner: InnerMsg[], opts: { gas: bigint; memo: string }): Promise<TxResult>;
  sendAgentSelfSend(amountUqor: bigint, memo: string): Promise<TxResult>;
  /** Sign a Regent message text with the agent's hybrid key (QoreSign message signing v1). */
  signAgentMessage(text: string): unknown;
  /**
   * Spend from `account` through the agent's LINKED KEY (abstract-account
   * authenticator, Native lane): the agent's secp256k1 key signs the chain's
   * cosmos-auth digest (EIP-191), the agent account relays MsgExecuteCosmos and
   * pays the fee. The chain applies the account's spending rule. A refused
   * execution is reported with executed=false even when the tx code is 0.
   */
  sendLinkedKeySpend(
    account: string,
    to: string,
    amountUqor: bigint,
    memo: string,
  ): Promise<TxResult & { executed: boolean; executionError?: string }>;
  /**
   * Window keeper: anchor log entries not yet in DecisionLog, through the
   * agent's OWN scoped EVM window (one allowed target: the DecisionLog
   * contract). Opens a fresh window (hybrid-signed MsgOpenEVMWindow) when none
   * is live or it has too few txs left. Optional: test contexts omit it.
   */
  keepAnchorWindow?(opts: { decisionLog: string; maxPerTick: number }): Promise<WindowKeeperResult>;
  /**
   * Sealed commands: the agent's ML-KEM-1024 key pair, derived from its own
   * wallet key (deterministic, nothing extra stored). Optional.
   */
  agentKem?(): Promise<{ publicKey: Uint8Array; secretKey: Uint8Array }>;
  /**
   * Publish the agent's ML-KEM-1024 key on chain (x/pqc MsgRegisterKEMKey,
   * hybrid-signed) when the chain does not already hold exactly this key.
   */
  ensureKemKey?(): Promise<KemKeyStatus>;
  getTx(hash: string): Promise<TxData | null>;
  listAgentTxs(limit: number): Promise<TxData[]>;
  classifyProposal(p: ProposalDetail): Promise<{ category: string; auto: boolean }>;
  remainingSendLimit(): Promise<bigint>;
  remainingStakeLimit(): Promise<bigint>;
  agentFloat(): Promise<bigint>;
  acknowledgedTxHashes(): Promise<Set<string>>;
  unloggedCount(): Promise<number>;
}

export interface EnvConfig {
  homeDir: string;
  repoRoot: string;
  ownerAddress: string;
  agentKeystore: string;
  policyPath: string;
  runMode: RunMode;
  restUrl: string;
  rpcUrl: string;
  evmUrl: string;
}

export function resolveEnv(): EnvConfig {
  const network = process.env.REGENT_NETWORK;
  if (network !== undefined && network !== 'testnet') {
    throw new Error(`REGENT_NETWORK must be 'testnet', got ${JSON.stringify(network)}`);
  }
  const homeDir = process.env.REGENT_HOME ?? join(homedir(), '.regent');
  const ownerAddress = process.env.REGENT_OWNER_ADDRESS ?? '';
  const agentKeystore =
    process.env.REGENT_AGENT_KEYSTORE ?? join(homeDir, 'agent.keystore.json');
  const runModeRaw = process.env.REGENT_RUN_MODE ?? 'interactive';
  if (!['interactive', 'scheduled', 'daemon'].includes(runModeRaw)) {
    throw new Error(`REGENT_RUN_MODE must be interactive|scheduled|daemon, got ${runModeRaw}`);
  }
  return {
    homeDir,
    repoRoot: resolve(process.env.REGENT_REPO_ROOT ?? join(homeDir, '..', 'regent-worktree')),
    ownerAddress,
    agentKeystore,
    policyPath:
      process.env.REGENT_POLICY_PATH ?? resolve('policy', 'policy.md'),
    runMode: runModeRaw as RunMode,
    restUrl: process.env.REGENT_REST_URL ?? REST_URL,
    rpcUrl: process.env.REGENT_RPC_URL ?? RPC_URL,
    evmUrl: process.env.REGENT_EVM_RPC_URL ?? EVM_URL,
  };
}

/** Assert the MCP server may start. Exits the process on violation. */
export function assertServerStartup(): void {
  if (process.env.REGENT_LAB_FORCE !== undefined) {
    // The lab force flag must never be set in an MCP session (plan 2).
    process.stderr.write('[regent] refusing to start: REGENT_LAB_FORCE is set\n');
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// Real adapter: implemented in ./realAdapter.ts, which consumes
// @regent/core (Chain, sendTx, keystore, policy, memo, decision/log, msgs).
// Loaded dynamically so the MCP server can report a clear error if the
// adapter module itself fails to load.
// ---------------------------------------------------------------------------

export async function loadRealContext(env: EnvConfig): Promise<RegentContext> {
  const mod = (await import('./realAdapter.js')) as {
    createRealContext: (env: EnvConfig) => Promise<RegentContext>;
  };
  return mod.createRealContext(env);
}
