/** Progress of one owner transaction: waiting for the signature, sent, then confirmed (or refused) by a block. */
import { fetchTx, type TxRead } from './chain';

export type TxPhase = 'signing' | 'sent' | 'confirmed' | 'refused' | 'failed';
export interface TxProgress {
  label: string;
  signer: 'qorex' | 'browser';
  phase: TxPhase;
  hash?: string;
  height?: string;
  code?: number;
  hybrid?: boolean;
  error?: string;
}

/** Poll the chain until the tx is in a block. Null when it is not indexed in time (the caller then says so, it never assumes success). */
export async function waitForInclusion(hash: string, ms = 30_000, every = 1500): Promise<TxRead | null> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      const tx = await fetchTx(hash);
      if (tx.height && tx.code >= 0) return tx;
    } catch {
      /* not indexed yet */
    }
    await new Promise((r) => setTimeout(r, every));
  }
  return null;
}

/** Index of the step reached (0 sign, 1 sent, 2 in a block). */
export function stepIndex(p: TxPhase): number {
  return p === 'signing' ? 0 : p === 'sent' ? 1 : p === 'failed' ? 0 : 2;
}
