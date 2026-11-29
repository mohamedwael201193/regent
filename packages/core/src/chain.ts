// chain.ts — REST client for Diana testnet. No side effects at import.
// Asserts chainId === 'qorechain-diana' on first use.
import { fromBech32 } from '@cosmjs/encoding';

export const CHAIN_ID = 'qorechain-diana';
export const REST_URL = 'https://api-testnet.qore.host';
export const RPC_URL = 'https://rpc-testnet.qore.host';
export const EVM_URL = 'https://evm-testnet.qore.host';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Grant {
  granter: string;
  grantee: string;
  authorization: { '@type': string; [k: string]: unknown };
  expiration: string;
}

export interface Proposal {
  id: string;
  status: string;
  title?: string;
  summary?: string;
  metadata?: string;
  messages?: { '@type': string; [k: string]: unknown }[];
  proposer?: string;
  voting_start_time?: string;
  voting_end_time?: string;
  [k: string]: unknown;
}

export interface Validator {
  operator_address: string;
  status: string;
  jailed: boolean;
  tokens: string;
  description?: { moniker?: string };
  commission?: { commission_rates?: { rate?: string } };
  [k: string]: unknown;
}

export class Chain {
  readonly rest: string;
  readonly rpc: string;
  readonly evm: string;
  private readonly backoffBaseMs: number;
  private cache = new Map<string, { at: number; value: unknown }>();
  private inflight = new Map<string, Promise<unknown>>();
  private chainChecked = false;

  constructor(opts?: { rest?: string; rpc?: string; evm?: string; backoffBaseMs?: number }) {
    this.rest = opts?.rest ?? process.env.REGENT_REST_URL ?? REST_URL;
    this.rpc = opts?.rpc ?? process.env.REGENT_RPC_URL ?? RPC_URL;
    this.evm = opts?.evm ?? process.env.REGENT_EVM_RPC_URL ?? EVM_URL;
    // Backoff base delay (default 1000 ms). Tests pass a small value so the
    // retry-exhaustion path runs fast; production behaviour is unchanged.
    this.backoffBaseMs = opts?.backoffBaseMs ?? 1000;
  }

  async assertChainId(): Promise<void> {
    if (this.chainChecked) return;
    // NOTE: must use fetchWithBackoff directly — get() calls assertChainId(),
    // so routing through get() here would recurse forever.
    const info = await this.fetchWithBackoff<{ default_node_info?: { network?: string } }>('/cosmos/base/tendermint/v1beta1/node_info');
    const net = info?.default_node_info?.network;
    if (net !== CHAIN_ID) throw new Error(`refusing: chain id is ${net ?? 'unknown'}, expected ${CHAIN_ID}`);
    this.chainChecked = true;
  }

  async get<T>(path: string, o?: { ttlMs?: number }): Promise<T> {
    await this.assertChainId();
    const ttl = o?.ttlMs ?? 0;
    if (ttl > 0) {
      const hit = this.cache.get(path);
      if (hit && Date.now() - hit.at < ttl) return hit.value as T;
    }
    const pending = this.inflight.get(path);
    if (pending) return pending as Promise<T>;
    const p = this.fetchWithBackoff<T>(path);
    this.inflight.set(path, p);
    try {
      const v = await p;
      if (ttl > 0) this.cache.set(path, { at: Date.now(), value: v });
      return v;
    } finally {
      this.inflight.delete(path);
    }
  }

  private async fetchWithBackoff<T>(path: string): Promise<T> {
    let delay = this.backoffBaseMs;
    for (let attempt = 0; attempt < 6; attempt++) {
      let res: Response;
      try {
        res = await fetch(`${this.rest}${path}`, { headers: { accept: 'application/json' } });
      } catch (e) {
        if (attempt === 5) throw e;
        await sleep(delay + Math.random() * delay * 0.5);
        delay = Math.min(delay * 2, 30000);
        continue;
      }
      if (res.ok) return (await res.json()) as T;
      const body = await res.text().catch(() => '');
      if (res.status === 429 || body.includes('1015') || res.status >= 500) {
        if (attempt === 5) throw new Error(`GET ${path} -> HTTP ${res.status} after retries`);
        await sleep(delay + Math.random() * delay * 0.5);
        delay = Math.min(delay * 2, 30000);
        continue;
      }
      if (res.status === 404) throw Object.assign(new Error(`GET ${path} -> 404`), { status: 404 });
      throw new Error(`GET ${path} -> HTTP ${res.status}: ${body.slice(0, 200)}`);
    }
    throw new Error(`GET ${path} failed`);
  }

  async account(addr: string): Promise<{ accountNumber: bigint; sequence: bigint; exists: boolean }> {
    try {
      const r = await this.get<{ account?: { account_number?: string; sequence?: string; base_account?: { account_number?: string; sequence?: string } } }>(`/cosmos/auth/v1beta1/accounts/${addr}`);
      const a = r.account?.base_account ?? r.account;
      if (!a?.account_number) return { accountNumber: 0n, sequence: 0n, exists: false };
      return { accountNumber: BigInt(a.account_number), sequence: BigInt(a.sequence ?? '0'), exists: true };
    } catch (e) {
      if ((e as { status?: number }).status === 404) return { accountNumber: 0n, sequence: 0n, exists: false };
      throw e;
    }
  }

  async balance(addr: string): Promise<bigint> {
    const r = await this.get<{ balances?: { denom: string; amount: string }[] }>(`/cosmos/bank/v1beta1/balances/${addr}`);
    const row = (r.balances ?? []).find((b) => b.denom === 'uqor');
    return row ? BigInt(row.amount) : 0n;
  }

  async grants(granter: string, grantee?: string): Promise<Grant[]> {
    const q = grantee
      ? `/cosmos/authz/v1beta1/grants?granter=${granter}&grantee=${grantee}`
      : `/cosmos/authz/v1beta1/grants/granter/${granter}`;
    const r = await this.get<{ grants?: Grant[] }>(q, { ttlMs: 5000 });
    return r.grants ?? [];
  }

  async proposals(status: 'voting' | 'deposit' | 'passed' | 'rejected' | 'all', limit = 20): Promise<Proposal[]> {
    const codeMap: Record<string, number> = { voting: 2, deposit: 1, passed: 3, rejected: 4 };
    const code = codeMap[status];
    const q = code ? `/cosmos/gov/v1/proposals?proposal_status=${code}&pagination.limit=${limit}` : `/cosmos/gov/v1/proposals?pagination.limit=${limit}`;
    const out: Proposal[] = [];
    let key: string | null = null;
    do {
      const page: { proposals?: Proposal[]; pagination?: { next_key?: string | null } } = await this.get(
        `${q}${key ? `&pagination.key=${encodeURIComponent(key)}` : ''}`,
        { ttlMs: 30000 },
      );
      out.push(...(page.proposals ?? []));
      key = page.pagination?.next_key ?? null;
    } while (key && out.length < limit);
    return out.slice(0, limit);
  }

  async proposal(id: number): Promise<Proposal> {
    const r = await this.get<{ proposal?: Proposal }>(`/cosmos/gov/v1/proposals/${id}`, { ttlMs: 30000 });
    if (!r.proposal) throw new Error(`proposal ${id} not found`);
    return r.proposal;
  }

  async vote(id: number, voter: string): Promise<{ option?: number; metadata?: string } | null> {
    try {
      const r = await this.get<{ vote?: { options?: { option?: number }[]; metadata?: string } }>(`/cosmos/gov/v1/proposals/${id}/votes/${voter}`);
      if (!r.vote) return null;
      return { option: r.vote.options?.[0]?.option, metadata: r.vote.metadata };
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    }
  }

  async validators(): Promise<Validator[]> {
    const r = await this.get<{ validators?: Validator[] }>('/cosmos/staking/v1beta1/validators?status=BOND_STATUS_BONDED&pagination.limit=100', { ttlMs: 60000 });
    return r.validators ?? [];
  }

  async delegations(delegator: string): Promise<{ validator: string; balanceUqor: bigint }[]> {
    const r = await this.get<{ delegation_responses?: { delegation?: { validator_address?: string }; balance?: { amount?: string } }[] }>(`/cosmos/staking/v1beta1/delegations/${delegator}`);
    return (r.delegation_responses ?? []).map((d) => ({
      validator: d.delegation?.validator_address ?? '',
      balanceUqor: BigInt(d.balance?.amount ?? '0'),
    }));
  }

  async rewards(delegator: string): Promise<{ perValidator: Record<string, bigint>; total: bigint }> {
    const r = await this.get<{ rewards?: { validator_address?: string; reward?: { denom: string; amount: string }[] }[]; total?: { denom: string; amount: string }[] }>(`/cosmos/distribution/v1beta1/delegators/${delegator}/rewards`);
    const perValidator: Record<string, bigint> = {};
    let total = 0n;
    for (const row of r.rewards ?? []) {
      const amt = (row.reward ?? []).find((x) => x.denom === 'uqor');
      if (!amt) continue;
      const floored = BigInt(amt.amount.split('.')[0] || '0');
      perValidator[row.validator_address ?? ''] = floored;
      total += floored;
    }
    return { perValidator, total };
  }

  async pqcAccount(addr: string): Promise<{ registered: boolean; algorithmId: number; possessionProven: boolean; publicKey: Uint8Array }> {
    const r = await this.get<{ account?: { address?: string; registered?: boolean; algorithm_id?: number; possession_proven?: boolean; public_key?: string } }>(`/qorechain/pqc/v1/account/${addr}`);
    const a = r.account ?? {};
    return {
      // The live route has no `registered` field: a record with an address is a registered key.
      registered: !!a.registered || !!a.address,
      algorithmId: a.algorithm_id ?? 0,
      possessionProven: !!a.possession_proven,
      publicKey: a.public_key ? Uint8Array.from(Buffer.from(a.public_key, 'base64')) : new Uint8Array(0),
    };
  }

  async tx(hash: string): Promise<{ code: number; height: string; rawLog: string; memo: string; events: unknown[]; messages: unknown[] } | null> {
    try {
      const r = await this.get<{ tx?: { body?: { memo?: string; messages?: unknown[] } }; tx_response?: { code?: number; height?: string; raw_log?: string; events?: unknown[] } }>(`/cosmos/tx/v1beta1/txs/${hash}`);
      if (!r.tx_response) return null;
      return {
        code: Number(r.tx_response.code ?? 0),
        height: r.tx_response.height ?? '',
        rawLog: r.tx_response.raw_log ?? '',
        memo: r.tx?.body?.memo ?? '',
        events: (r.tx_response.events ?? []) as unknown[],
        messages: (r.tx?.body?.messages ?? []) as unknown[],
      };
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    }
  }

  async txsBy(addr: string, limit = 20): Promise<{ hash: string; code: number; memo: string }[]> {
    const r = await this.get<{ tx_responses?: { txhash?: string; code?: number }[]; txs?: { body?: { memo?: string } }[] }>(
      `/cosmos/tx/v1beta1/txs?query=message.sender%3D%27${addr}%27&limit=${limit}&order_by=ORDER_BY_DESC`,
    );
    return (r.tx_responses ?? []).map((t, i) => ({
      hash: t.txhash ?? '',
      code: Number(t.code ?? 0),
      memo: r.txs?.[i]?.body?.memo ?? '',
    }));
  }

  async stakeShare(addr: string): Promise<{ owner: bigint; bonded: bigint }> {
    const dels = await this.delegations(addr);
    const owner = dels.reduce((s, d) => s + d.balanceUqor, 0n);
    const pool = await this.get<{ pool?: { bonded_tokens?: string } }>('/cosmos/staking/v1beta1/pool', { ttlMs: 60000 });
    return { owner, bonded: BigInt(pool.pool?.bonded_tokens ?? '0') };
  }
}

export function isValidQorAddress(addr: string): boolean {
  try {
    // cosmjs 0.39 defaults fromBech32's limit to Infinity, which @scure/base
    // rejects ("expected safe integer"); pass the BIP-173 max explicitly.
    const { prefix } = fromBech32(addr, 90);
    return prefix === 'qor';
  } catch {
    return false;
  }
}

export function isValidValidatorAddress(addr: string): boolean {
  try {
    const { prefix } = fromBech32(addr, 90);
    return prefix === 'qorvaloper';
  } catch {
    return false;
  }
}
