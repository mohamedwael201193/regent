// SYNC NOTE — this handler exists twice: api/stats.ts and app/api/stats.ts
// (see api/health.ts for why). Keep both byte-identical:
// node scripts/check-api-sync.mjs
//
// GET /api/stats — Regent in one read, straight from QoreChain testnet
// (qorechain-diana, EVM 9800). No keys, no signing, nothing recorded by us:
// every number below is computed from the chain's REST and EVM JSON-RPC at
// request time, and each block names the query it came from so anyone can
// repeat it. Cached for 30 s at the edge.
const REST_DEFAULT = 'https://api-testnet.qore.host';
const EVM_DEFAULT = 'https://evm-testnet.qore.host';
export const AGENT = 'qor1tgrjesskedfhrxlycm8mwawsnwyyk6gmpysxq2';
export const AGENT_EVM = '0x5a072cc216cb53719be4c6cfb775d09b884b691b';
export const DECISION_LOG = '0x05b978b827050c1127ecb04e49f95b7bd364aa40';
export const MANDATE_GATE = '0xdca4dc458f27cc4ca332ff7bdc5e6f80089a6a4f';
const SEL_COUNT_OF = '0xf8977e96'; // countOf(address)
const SEL_MANDATE_OF = '0x3304fb83'; // mandateOf(address)
const TIMEOUT_MS = 9_000;
const PAGE = 100;
const MAX_PAGES = 8;

type Json = Record<string, any>;

async function getJson(url: string): Promise<Json | null> {
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return null;
    return (await res.json()) as Json;
  } catch {
    return null;
  }
}

async function ethCall(evm: string, to: string, data: string): Promise<string | null> {
  try {
    const res = await fetch(evm, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const j = (await res.json()) as Json;
    return typeof j.result === 'string' ? j.result : null;
  } catch {
    return null;
  }
}

// bech32 (BIP-173) decode to the 20-byte account, enough to read an owner's
// MandateGate entry. Returns null on any checksum or length problem.
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function polymod(values: number[]): number {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >> i) & 1) chk ^= G[i];
  }
  return chk;
}
export function bech32ToHex(addr: string): string | null {
  const s = addr.toLowerCase();
  const pos = s.lastIndexOf('1');
  if (pos < 1 || pos + 7 > s.length) return null;
  const hrp = s.slice(0, pos);
  const data: number[] = [];
  for (const c of s.slice(pos + 1)) {
    const d = CHARSET.indexOf(c);
    if (d < 0) return null;
    data.push(d);
  }
  const expand = [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];
  if (polymod([...expand, ...data]) !== 1) return null;
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const v of data.slice(0, -6)) {
    acc = (acc << 5) | v;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  if (out.length !== 20) return null;
  return '0x' + out.map((b) => b.toString(16).padStart(2, '0')).join('');
}

const short = (t: string) => t.split('.').pop() ?? t;

export interface AgentTxSummary {
  scanned: number;
  total: number;
  payments: { paid: number; refusedByChain: number; refusedByCode: Record<string, number>; uqorPaid: number };
  owners: string[];
  hybridVerified: number;
  windowOpens: number;
  anchorsEvm: number;
  logHeads: number;
  lastTx: { hash: string; height: number; time: string; kind: string; code: number } | null;
}

export function summarizeAgentTxs(txs: Json[], total: number): AgentTxSummary {
  const out: AgentTxSummary = {
    scanned: txs.length,
    total,
    payments: { paid: 0, refusedByChain: 0, refusedByCode: {}, uqorPaid: 0 },
    owners: [],
    hybridVerified: 0,
    windowOpens: 0,
    anchorsEvm: 0,
    logHeads: 0,
    lastTx: null,
  };
  const owners = new Set<string>();
  for (const r of txs) {
    const msgs: Json[] = r?.tx?.body?.messages ?? [];
    const code = Number(r?.code ?? 0);
    const kinds = msgs.map((m) => short(String(m['@type'] ?? '')));
    if (!out.lastTx) out.lastTx = { hash: String(r.txhash), height: Number(r.height), time: String(r.timestamp), kind: kinds.join('+'), code };
    if ((r?.events ?? []).some((e: Json) => e.type === 'pqc_hybrid_verify' && (e.attributes ?? []).some((a: Json) => a.key === 'status' && a.value === 'verified'))) out.hybridVerified++;
    for (const m of msgs) {
      const k = short(String(m['@type'] ?? ''));
      if (k === 'MsgOpenEVMWindow') out.windowOpens++;
      else if (k === 'MsgEthereumTx') out.anchorsEvm++;
      else if (k === 'MsgSend' && String(r?.tx?.body?.memo ?? '').startsWith('regent1:head:')) out.logHeads++;
      else if (k === 'MsgExec') {
        const inner: Json[] = m.msgs ?? [];
        const sends = inner.filter((x) => short(String(x['@type'] ?? '')) === 'MsgSend');
        if (!sends.length) continue;
        for (const s of sends) if (s.from_address) owners.add(String(s.from_address));
        if (code === 0) {
          out.payments.paid++;
          for (const s of sends) for (const a of s.amount ?? []) if (a.denom === 'uqor') out.payments.uqorPaid += Number(a.amount);
        } else {
          out.payments.refusedByChain++;
          out.payments.refusedByCode[String(code)] = (out.payments.refusedByCode[String(code)] ?? 0) + 1;
        }
      }
    }
  }
  out.owners = [...owners];
  return out;
}

export default async function handler(req: any, res: any): Promise<void> {
  if (String(req.method ?? 'GET').toUpperCase() !== 'GET') {
    res.status(405);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: 'only GET is allowed' }));
    return;
  }
  const rest = (process.env.UPSTREAM_REST_URL ?? REST_DEFAULT).replace(/\/$/, '');
  const evm = (process.env.UPSTREAM_EVM_URL ?? EVM_DEFAULT).replace(/\/$/, '');
  const q = encodeURIComponent(`message.sender='${AGENT}'`);
  const txUrl = (page: number) => `${rest}/cosmos/tx/v1beta1/txs?query=${q}&order_by=ORDER_BY_DESC&limit=${PAGE}&page=${page}`;

  const [latest, bal, grants, kem, pqAcct, win, first, dlCount] = await Promise.all([
    getJson(`${rest}/cosmos/base/tendermint/v1beta1/blocks/latest`),
    getJson(`${rest}/cosmos/bank/v1beta1/balances/${AGENT}/by_denom?denom=uqor`),
    getJson(`${rest}/cosmos/authz/v1beta1/grants/grantee/${AGENT}?pagination.limit=500`),
    getJson(`${rest}/qorechain/pqc/v1/kem/${AGENT}`),
    getJson(`${rest}/qorechain/pqc/v1/account/${AGENT}`),
    getJson(`${rest}/qorechain/pqc/v1/evm_window/${AGENT}`),
    getJson(txUrl(1)),
    ethCall(evm, DECISION_LOG, SEL_COUNT_OF + AGENT_EVM.slice(2).padStart(64, '0')),
  ]);

  const total = Number(first?.total ?? 0);
  const pages = Math.min(MAX_PAGES, Math.ceil(total / PAGE));
  const rest_pages = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => getJson(txUrl(i + 2))));
  const txs = [first, ...rest_pages].flatMap((p) => (p?.tx_responses ?? []) as Json[]);
  const sum = summarizeAgentTxs(txs, total);

  const now = Date.now();
  const grantList: Json[] = grants?.grants ?? [];
  const liveGrants = grantList.filter((g) => !g.expiration || Date.parse(g.expiration) > now);
  const liveOwners = [...new Set(liveGrants.map((g) => String(g.granter)))];
  const allOwners = [...new Set([...liveOwners, ...sum.owners])];

  // MandateGate: which of these owners hold an ML-DSA-87-bound mandate.
  const gateReads = await Promise.all(
    allOwners.slice(0, 60).map(async (o) => {
      const hex = bech32ToHex(o);
      if (!hex) return false;
      const r = await ethCall(evm, MANDATE_GATE, SEL_MANDATE_OF + hex.slice(2).padStart(64, '0'));
      return !!r && r.length >= 66 && !/^0x0{64}/.test(r);
    }),
  );

  const height = Number(latest?.block?.header?.height ?? 0) || null;
  const lastAgeMin = sum.lastTx ? Math.round((now - Date.parse(sum.lastTx.time)) / 60_000) : null;
  const body = {
    chain: { id: latest?.block?.header?.chain_id ?? null, evmChainId: 9800, height, blockTime: latest?.block?.header?.time ?? null },
    readAt: new Date(now).toISOString(),
    agent: {
      address: AGENT,
      floatQor: bal?.balance?.amount != null ? Number(bal.balance.amount) / 1e6 : null,
      mlDsa87Registered: !!pqAcct?.found,
      mlKem1024Published: !!kem?.found,
      lastActionMinutesAgo: lastAgeMin,
      lastTx: sum.lastTx,
    },
    owners: {
      withLiveGrant: liveOwners.length,
      liveGrants: liveGrants.length,
      everPaidThroughRegent: sum.owners.length,
      withPqMandateInMandateGate: gateReads.filter(Boolean).length,
    },
    payments: {
      paidByChain: sum.payments.paid,
      qorPaid: Math.round(sum.payments.uqorPaid) / 1e6,
      refusedByChain: sum.payments.refusedByChain,
      refusedByCode: sum.payments.refusedByCode,
      codeMeaning: { '2': 'no grant from this owner (authorization not found)', '4': 'payee not on the owner\'s allow-list', '5': 'over the owner\'s spend cap' },
    },
    agentTransactions: {
      total: sum.total,
      scanned: sum.scanned,
      cosmosTransactions: sum.total === sum.scanned ? sum.scanned - sum.anchorsEvm : null,
      hybridSignatureVerified: sum.hybridVerified,
      decisionLogAnchors: dlCount && dlCount.length >= 66 ? Number(BigInt(dlCount.slice(0, 66))) : null,
      evmWindowOpens: sum.windowOpens,
      logHeadsOnChain: sum.logHeads,
    },
    evmWindow: win?.found
      ? { live: !!win.live, remainingTxs: Number(win.remaining_txs ?? 0), maxTxs: Number(win.max_txs ?? 0), remainingBlocks: Number(win.remaining_blocks ?? 0), targets: win.allowed_targets ?? [] }
      : null,
    sources: {
      payments: `${rest}/cosmos/tx/v1beta1/txs?query=message.sender='${AGENT}' (MsgExec: code 0 = paid, other codes = refused by the chain)`,
      owners: `${rest}/cosmos/authz/v1beta1/grants/grantee/${AGENT}`,
      decisionLog: `eth_call countOf(${AGENT_EVM}) on ${DECISION_LOG}`,
      mandateGate: `eth_call mandateOf(owner) on ${MANDATE_GATE}`,
      evmWindow: `${rest}/qorechain/pqc/v1/evm_window/${AGENT}`,
    },
    note: 'Agent identity 3 only (the one running now). Earlier identities from 28 to 30 Nov are listed on /judges, not counted here.',
  };
  res.status(height ? 200 : 503);
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'public, s-maxage=30, stale-while-revalidate=120');
  res.end(JSON.stringify(body));
}
