import { useEffect, useState } from 'react';
import type { TagKind } from './labels';
import { fetchBackendFeed } from './backend';
import bundledSnapshot from '../../public/snapshot.json';

export interface Snapshot {
  capturedAt: string;
  chain: { chainId: string; evmId: number; explorer: string; rest: string };
  claims: { hash: string; kind: string; label: string; code: number; memo?: string; rawLog?: string; recorded: string; verified?: boolean | null; height?: string | null; onChainCode?: number | null }[];
  grants: { kind: string; typeUrl: string; limitQor: number | null; remainingQor: number | null; allowList: string[]; expires: string; sentence: string }[];
  numbers: Record<string, number>;
  stats: Record<string, number>;
  source: string;
}

export interface LiveState {
  data: Snapshot | null;
  source: 'live' | 'snapshot';
  tag: TagKind;
  updatedAt: string;
}

const FALLBACK: Snapshot = {
  capturedAt: '2026-11-29T01:30:00Z',
  chain: { chainId: 'qorechain-diana', evmId: 9800, explorer: 'https://explore.qore.network/tx/', rest: 'https://api-testnet.qore.host' },
  claims: [],
  grants: [],
  numbers: { hybridSignatureBytes: 4629, validators: 4, bondedQor: 338170844, ownerStakeQor: 400 },
  stats: { claimsRecorded: 10, refusalsRecorded: 4, outsidePayees: 0, outsideAttackers: 0 },
  source: 'Built-in fallback. snapshot.json failed to load.',
};

/** Paint snapshot.json immediately (tagged Recorded snapshot), then upgrade
 *  to LIVE when the chain answers. Never shows 0 / NaN / spinner.
 *  The first paint already carries the bundled snapshot as its initial state,
 *  so data-dependent sections exist from the start instead of appearing when
 *  the fetch lands — that swap was the whole CLS budget (0.17–0.58). The
 *  fetch still refreshes it in place if the served file differs. */
export function useSnapshot(): LiveState {
  const [data, setData] = useState<Snapshot | null>(bundledSnapshot as Snapshot);
  const [live, setLive] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(new Date().toISOString());

  useEffect(() => {
    let alive = true;
    fetch('/snapshot.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('snapshot fetch failed'))))
      .then((json) => {
        if (alive) setData(json as Snapshot);
      })
      .catch(() => {
        if (alive) setData(FALLBACK);
      });
    // Upgrade to the live-verified feed from the keyless Render backend
    // (services/monitor-api): each claim re-checked against the chain
    // seconds ago. On any failure the page keeps the honestly-labelled
    // snapshot — the backend can never break the first paint.
    fetchBackendFeed().then((feed) => {
      if (!alive || !feed) return;
      setData((prev) =>
        prev
          ? {
              ...prev,
              claims: feed.claims.map((c) => ({
                hash: c.hash,
                kind: c.kind,
                label: c.label,
                code: c.code,
                memo: c.memo ?? '',
                rawLog: c.rawLog ?? '',
                recorded: c.recorded,
                verified: c.verified,
                height: c.height,
                onChainCode: c.onChainCode,
              })),
            }
          : prev,
      );
      setLive(true);
      setUpdatedAt(new Date().toISOString());
    });
    const poll = async () => {
      try {
        const res = await fetch('/api/rest/cosmos/base/tendermint/v1beta1/blocks/latest');
        if (!res.ok) return;
        const type = res.headers.get('content-type') ?? '';
        if (!type.includes('json')) return;
        const data = (await res.json()) as { block?: { header?: { height?: string } } };
        if (data.block?.header?.height && alive) {
          setLive(true);
          setUpdatedAt(new Date().toISOString());
        }
      } catch {
        /* keep snapshot, honestly labelled */
      }
    };
    poll();
    const id = setInterval(poll, 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  return { data, source: live ? 'live' : 'snapshot', tag: live ? 'LIVE' : 'SNAPSHOT', updatedAt };
}
