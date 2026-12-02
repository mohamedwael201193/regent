import { useEffect, useState } from 'react';
import { attestationUrl, fetchReceipts, receiptUrl, type ModelReceipt } from '../lib/modelReceipts';

/** The hosted agent's latest model receipts, live, each with a link that re-checks it on NEAR AI. */
export function ModelReceipts({ limit = 3 }: { limit?: number }) {
  const [rows, setRows] = useState<ModelReceipt[] | null | undefined>(undefined);
  const [model, setModel] = useState('z-ai/glm-5.3-flash');
  useEffect(() => {
    let live = true;
    fetchReceipts()
      .then((r) => live && (setRows(r.receipts.slice(0, limit)), setModel(r.primary)))
      .catch(() => live && setRows(null));
    return () => {
      live = false;
    };
  }, [limit]);
  return (
    <div data-testid="model-receipts" style={{ marginTop: 12 }}>
      <p style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>Latest signed answers from the hosted agent’s model (live)</p>
      {rows === undefined && <p style={{ margin: 0, fontSize: 16, color: '#4b5563' }}>Reading the agent’s receipts…</p>}
      {rows === null && <p style={{ margin: 0, fontSize: 16, color: '#4b5563' }}>The agent did not answer just now; the recorded receipts are in evidence/runs/2026-12-02-model-hosted.json.</p>}
      {rows && rows.length === 0 && <p style={{ margin: 0, fontSize: 16, color: '#4b5563' }}>No model answers recorded yet.</p>}
      {rows && rows.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 20, fontSize: 16, lineHeight: 1.7 }}>
          {rows.map((r) => {
            const url = receiptUrl(r);
            return (
              <li key={r.completionId}>
                {new Date(r.verifiedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC · {r.model} ·{' '}
                {r.verified ? (
                  <span style={{ color: '#14663f' }}>
                    signature verified ({r.signingAlgo}, TCB {r.tcbStatus ?? '?'}{r.e2ee ? ', prompt end-to-end encrypted' : ''})
                  </span>
                ) : (
                  <span style={{ color: '#a92e26' }}>not verified{r.reason ? `: ${r.reason}` : ''}</span>
                )}{' '}
                {url && (
                  <a href={url} target="_blank" rel="noreferrer" style={{ color: '#4b2fe0' }}>
                    re-check on NEAR AI ↗
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p style={{ margin: '8px 0 0', fontSize: 16 }}>
        <a href={attestationUrl(model)} target="_blank" rel="noreferrer" style={{ color: '#4b2fe0' }}>
          The model’s hardware attestation (Intel TDX and NVIDIA GPU) on NEAR AI ↗
        </a>
      </p>
    </div>
  );
}
