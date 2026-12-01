/** Read-only chain access through the same-origin proxy (/api/rest). Never direct. */

export interface TxRead {
  hash: string;
  code: number;
  height: string;
  memo: string;
  rawLog: string;
  messages: string[];
  hybridVerified: boolean;
}

async function restJson(path: string): Promise<unknown> {
  // No explicit Accept header: with one, vite preview skips its SPA fallback
  // and answers 404 for /api/*; without one it serves index.html, which the
  // content-type guard below rejects so callers fall back to the snapshot.
  // 15 s timeout: a hung upstream used to hang the caller forever (harsh
  // review R1 — the /judges first-visit hang had a fetch with no timeout).
  const res = await fetch(`/api/rest${path}`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`REST ${res.status} for ${path}`);
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('json')) throw new Error(`REST ${path} returned ${type || 'non-JSON'}`);
  return res.json();
}

export async function fetchTx(hash: string): Promise<TxRead> {
  const data = (await restJson(`/cosmos/tx/v1beta1/txs/${hash}`)) as {
    tx_response?: { code?: number; height?: string; raw_log?: string; tx?: { body?: { memo?: string; messages?: { '@type'?: string }[] } } };
    tx?: { body?: { memo?: string; messages?: { '@type'?: string }[] } };
  };
  const resp = data.tx_response ?? {};
  const body = resp.tx?.body ?? data.tx?.body ?? {};
  const rawLog = resp.raw_log ?? '';
  return {
    hash,
    code: resp.code ?? -1,
    height: resp.height ?? '',
    memo: body.memo ?? '',
    rawLog,
    messages: (body.messages ?? []).map((m) => m['@type'] ?? ''),
    hybridVerified: rawLog.includes('pqc_hybrid_verify') && rawLog.includes('verified'),
  };
}

export async function fetchGrants(granter: string, grantee: string): Promise<unknown> {
  return restJson(`/cosmos/authz/v1beta1/grants/granter/${granter}/grantee/${grantee}`);
}

export async function fetchBalance(address: string): Promise<number> {
  const data = (await restJson(`/cosmos/bank/v1beta1/balances/${address}`)) as {
    balances?: { denom: string; amount: string }[];
  };
  const uqor = data.balances?.find((b) => b.denom === 'uqor');
  return uqor ? Number(uqor.amount) / 1_000_000 : 0;
}

export async function fetchLatestHeight(): Promise<number> {
  const data = (await restJson('/cosmos/base/tendermint/v1beta1/blocks/latest')) as {
    block?: { header?: { height?: string } };
  };
  return Number(data.block?.header?.height ?? 0);
}

/** The agent's chain-registered ML-DSA-87 public key (base64), the key its live log is signed with. */
export async function fetchAgentPublicKey(address: string): Promise<string> {
  const data = (await restJson(`/qorechain/pqc/v1/account/${address}`)) as { found?: boolean; account?: { public_key?: string } };
  const key = data.account?.public_key;
  if (!data.found || !key) throw new Error('no registered PQC key for the agent');
  return key;
}

/** The ML-DSA-87 public key (base64) the chain holds for an address. */
export async function fetchRegisteredKey(address: string): Promise<string> {
  const j = (await restJson(`/qorechain/pqc/v1/account/${address}`)) as { found?: boolean; account?: { public_key?: string } };
  if (!j.found || !j.account?.public_key) throw new Error('no ML-DSA key registered for this address');
  return j.account.public_key;
}

/** The agent's own transactions, newest first, straight from the chain index. */
export async function fetchAgentTxs(address: string, limit = 8): Promise<{ hash: string; code: number; height: string; memo: string }[]> {
  const q = encodeURIComponent(`message.sender='${address}'`);
  const data = (await restJson(`/cosmos/tx/v1beta1/txs?query=${q}&pagination.limit=${limit}&order_by=ORDER_BY_DESC`)) as {
    tx_responses?: { txhash: string; code?: number; height?: string; tx?: { body?: { memo?: string } } }[];
  };
  // A successful response without tx_responses is not "no transactions": the
  // index answered something we cannot read. Throw so the caller says
  // unavailable instead of claiming the agent has never transacted.
  if (!Array.isArray(data.tx_responses)) throw new Error('tx index returned no tx_responses');
  return data.tx_responses.map((t) => ({ hash: t.txhash, code: Number(t.code ?? 0), height: String(t.height ?? ''), memo: t.tx?.body?.memo ?? '' }));
}

export interface SpendingRule {
  dailyLimit: string | null;
  perTxLimit: string | null;
  allowedDenoms: string[];
  enabled: boolean;
  allowedEvmCalls: string[];
}

export interface LinkedKey {
  scheme: string;
  pubkeyHex: string;
  permissions: string[];
  expiryUnix: string | null;
  label: string;
  revoked: boolean;
}

/** The owner account's spending rules, as the chain stores them (abstract-account module). */
export async function fetchSpendingRules(address: string): Promise<SpendingRule[]> {
  const data = (await restJson(`/qorechain/abstractaccount/v1/accounts/${address}/spending_rules`)) as {
    rules?: { daily_limit?: string; per_tx_limit?: string; allowed_denoms?: string[]; enabled?: boolean; allowed_evm_calls?: string[] }[];
  };
  if (!Array.isArray(data.rules)) throw new Error('spending rules unreadable');
  return data.rules.map((r) => ({
    // A field the chain did not return is unknown, never zero.
    dailyLimit: r.daily_limit === undefined ? null : String(r.daily_limit),
    perTxLimit: r.per_tx_limit === undefined ? null : String(r.per_tx_limit),
    allowedDenoms: r.allowed_denoms ?? [],
    enabled: Boolean(r.enabled),
    allowedEvmCalls: r.allowed_evm_calls ?? [],
  }));
}

/** Keys linked to the owner account, with the permissions the chain will honour. */
export async function fetchLinkedKeys(address: string): Promise<LinkedKey[]> {
  const data = (await restJson(`/qorechain/abstractaccount/v1/accounts/${address}/authenticators`)) as {
    authenticators?: { scheme?: string; pubkey_hex?: string; permissions?: string[]; expiry_unix?: string; label?: string; revoked?: boolean }[];
  };
  if (!Array.isArray(data.authenticators)) throw new Error('linked keys unreadable');
  return data.authenticators.map((a) => ({
    scheme: String(a.scheme ?? ''),
    pubkeyHex: String(a.pubkey_hex ?? ''),
    permissions: a.permissions ?? [],
    expiryUnix: a.expiry_unix === undefined ? null : String(a.expiry_unix),
    label: String(a.label ?? ''),
    revoked: Boolean(a.revoked),
  }));
}
