/** Public backend config — the keyless Render monitor-api.
 *  This URL is public (not a secret): the service serves only public
 *  proofs/claims, the decision-log mirror and health, with no signer
 *  and no credentials. See services/monitor-api/README.md. */
export const REGENT_BACKEND_URL = 'https://regent-monitor-api.onrender.com';

export interface VerifiedClaim {
  hash: string;
  kind: string;
  label: string;
  code: number;
  memo?: string;
  rawLog?: string;
  recorded: string;
  identity?: 'current' | 'earlier' | 'first' | null;
  /** Live on-chain verdict: true = tx exists with the recorded code,
   *  false = code mismatch / not found, null = testnet REST unreachable. */
  verified: boolean | null;
  height: string | null;
  onChainCode: number | null;
  onChainRawLog: string | null;
}

export interface BackendFeed {
  capturedAt: string;
  claims: VerifiedClaim[];
  verifiedAt: string;
}

/** Fetch the live-verified claims feed. Returns null on any failure —
 *  callers keep the bundled snapshot (honestly labelled) instead. */
export async function fetchBackendFeed(): Promise<BackendFeed | null> {
  try {
    const res = await fetch(`${REGENT_BACKEND_URL}/feed`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') ?? '';
    if (!type.includes('json')) return null;
    const json = (await res.json()) as BackendFeed;
    if (!Array.isArray(json?.claims) || json.claims.length === 0) return null;
    return json;
  } catch {
    return null;
  }
}
