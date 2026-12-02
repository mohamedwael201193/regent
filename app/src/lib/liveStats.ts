/**
 * /api/stats, read when the page opens: Regent's numbers computed from the
 * chain at request time (payments the chain paid or refused, owners, anchors,
 * hybrid signatures, the EVM window). A failed read stays null and the page
 * shows a dash, never a recorded figure dressed up as live.
 */
import { useEffect, useState } from 'react';

export interface LiveStats {
  chain: { id: string | null; height: number | null };
  readAt: string;
  agent: { address: string; floatQor: number | null; lastActionMinutesAgo: number | null; lastTx: { hash: string; height: number; kind: string; code: number } | null };
  owners: { withLiveGrant: number; liveGrants: number; everPaidThroughRegent: number; withPqMandateInMandateGate: number };
  payments: { paidByChain: number; qorPaid: number; refusedByChain: number; refusedByCode: Record<string, number> };
  agentTransactions: { total: number; cosmosTransactions: number | null; hybridSignatureVerified: number; decisionLogAnchors: number | null };
  evmWindow: { live: boolean; remainingTxs: number; maxTxs: number; remainingBlocks: number } | null;
}

export function ageText(min: number | null): string {
  if (min === null) return 'unknown';
  if (min < 1) return 'under a minute ago';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return `${h} h ${min % 60} min ago`;
}

export function useLiveStats(): { stats: LiveStats | null; failed: boolean } {
  const [s, setS] = useState<{ stats: LiveStats | null; failed: boolean }>({ stats: null, failed: false });
  useEffect(() => {
    let alive = true;
    fetch('/api/stats', { signal: AbortSignal.timeout(20_000) })
      .then(async (r) => {
        if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) throw new Error(String(r.status));
        const j = (await r.json()) as LiveStats;
        if (alive) setS({ stats: j, failed: false });
      })
      .catch(() => alive && setS({ stats: null, failed: true }));
    return () => { alive = false; };
  }, []);
  return s;
}
