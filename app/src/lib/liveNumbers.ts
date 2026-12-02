/**
 * Live numbers, read when the page opens: the app's own health checks, how many
 * owners hold a live grant to Regent, how many owner threads the agent serves,
 * and the chain height. Nothing here is a recorded figure.
 */
import { useEffect, useState } from 'react';
import { LIVE_AGENT } from './liveAgent';

export interface HealthCheck { name: string; ok: boolean; detail: string }
export interface LiveNumbers {
  health: { ok: boolean; checks: HealthCheck[] } | null;
  grantOwners: number | null;
  threads: number | null;
  height: number | null;
  readAt: string | null;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) throw new Error(String(res.status));
  return res.json() as Promise<T>;
}

export const HEALTH_LABELS: Record<string, string> = {
  rest_reachable_chain_id: 'Chain reachable',
  grants: 'Owner grants',
  agent_float: 'Agent float',
  last_anchor: 'Last anchor',
  log_head_age: 'Signed log',
  unlogged: 'Unlogged actions',
};

export function useLiveNumbers(): LiveNumbers {
  const [n, setN] = useState<LiveNumbers>({ health: null, grantOwners: null, threads: null, height: null, readAt: null });
  useEffect(() => {
    let alive = true;
    const set = (p: Partial<LiveNumbers>) => alive && setN((x) => ({ ...x, ...p, readAt: new Date().toISOString() }));
    getJson<{ ok: boolean; checks: HealthCheck[] }>('/api/health').then((h) => set({ health: h }), () => undefined);
    getJson<{ grants?: Array<{ granter?: string }> }>(`/api/rest/cosmos/authz/v1beta1/grants/grantee/${LIVE_AGENT}?pagination.limit=200`)
      .then((j) => set({ grantOwners: new Set((j.grants ?? []).map((g) => g.granter)).size }), () => undefined);
    getJson<{ clients?: unknown[] }>('/api/watch/clients').then((j) => set({ threads: Array.isArray(j.clients) ? j.clients.length : null }), () => undefined);
    getJson<{ block?: { header?: { height?: string } } }>('/api/rest/cosmos/base/tendermint/v1beta1/blocks/latest')
      .then((j) => set({ height: Number(j.block?.header?.height ?? 0) || null }), () => undefined);
    return () => { alive = false; };
  }, []);
  return n;
}
