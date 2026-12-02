/**
 * Receipts for the hosted agent's model answers (NEAR AI Cloud, inside a TEE). Each one is the
 * provider's ed25519 signature over "<model>:<sha256 request>:<sha256 response>", verified by the
 * agent against the attested signing key before it acted. Served by the agent at /model-receipts.
 * The Verification Center link re-checks the signature in the browser:
 * https://docs.near.ai/cloud/verification/verification-center
 */
import { REGENT_WATCH_URL } from './clientThread';

export interface ModelReceipt {
  completionId: string;
  model: string;
  verified: boolean;
  e2ee?: boolean;
  reason?: string;
  signatureKind?: string;
  signingAlgo?: string;
  signingAddress?: string;
  signedText?: string;
  signature?: string;
  tcbStatus?: string;
  verifiedAt: string;
}

const b64url = (s: string): string => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Same link the agent builds (packages/mcp/src/model.ts receiptUrl). */
export function receiptUrl(r: ModelReceipt): string | null {
  if (!r.verified || !r.signatureKind || !r.signingAlgo || !r.signingAddress || !r.signedText || !r.signature) return null;
  const frag = b64url(JSON.stringify({ completionId: r.completionId, model: r.model, signatureKind: r.signatureKind, signingAlgo: r.signingAlgo, signingAddress: r.signingAddress, signedText: r.signedText, signature: r.signature, verifiedAt: r.verifiedAt }));
  return `https://cloud.near.ai/verify?model=${encodeURIComponent(r.model)}#receipt=${frag}`;
}

export const attestationUrl = (model: string): string => `https://cloud.near.ai/verify?model=${encodeURIComponent(model)}`;

export async function fetchReceipts(signal?: AbortSignal): Promise<{ receipts: ModelReceipt[]; primary: string; fallback: string }> {
  const r = await fetch(`${REGENT_WATCH_URL}/model-receipts`, { signal: signal ?? AbortSignal.timeout(15_000) });
  const j = (await r.json()) as { ok?: boolean; receipts?: ModelReceipt[]; models?: { primary?: string; fallback?: string } };
  if (!j.ok) throw new Error('receipts unavailable');
  return { receipts: j.receipts ?? [], primary: j.models?.primary ?? 'z-ai/glm-5.3-flash', fallback: j.models?.fallback ?? 'Qwen/Qwen3.6-35B-A3B-FP8' };
}
