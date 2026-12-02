import { useEffect, useRef, useState, type ReactNode } from 'react';

export interface ReviewRow {
  key: string;
  value: string;
  highlight?: boolean;
}

/** Review-before-sign sheet: plain-English rows + collapsed raw payload.
 *  Escape / scrim cancels; focus starts on the confirm button. */
export function SignReview({
  title,
  rows,
  rawPayload,
  confirmLabel,
  busyLabel,
  progress,
  busy: busyProp,
  onConfirm,
  onCancel,
}: {
  title: string;
  rows: ReviewRow[];
  rawPayload: string;
  confirmLabel: string;
  /** Shown on the confirm button while the work runs, e.g. "Signing… 4 s". */
  busyLabel?: string;
  /** Live progress of the transaction, shown while busy. */
  progress?: ReactNode;
  /** Parent-owned busy state. When given, the sheet shows it, so a slow
   *  signing run reads as progress instead of looking like a dead button;
   *  when omitted the sheet keeps its own click-guard. */
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const [localBusy, setLocalBusy] = useState(false);
  const busy = busyProp ?? localBusy;
  useEffect(() => {
    confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      style={{ position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(11,15,20,.55)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
      onClick={onCancel}
    >
      <div
        style={{ background: '#fff', borderRadius: '24px 24px 0 0', width: 'min(640px, 100%)', padding: 24, maxHeight: '88vh', overflowY: 'auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={{ fontSize: 22, fontWeight: 800, margin: '0 0 4px' }}>{title}</h2>
        <p style={{ margin: '0 0 18px', color: '#3d434c' }}>
          Check what you are signing. Nothing is broadcast until you confirm.
        </p>
        <dl style={{ margin: 0, display: 'grid', gap: 10 }}>
          {rows.map((r) => (
            <div
              key={r.key}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 16,
                padding: '10px 12px',
                borderRadius: 10,
                background: r.highlight ? '#f3f0ff' : '#F6F4EF',
              }}
            >
              <dt style={{ color: '#4b5563', fontSize: 14 }}>{r.key}</dt>
              <dd className="rg-mono" style={{ margin: 0, fontSize: 14, textAlign: 'right', overflowWrap: 'anywhere' }}>
                {r.value}
              </dd>
            </div>
          ))}
        </dl>
        <details style={{ marginTop: 14 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, minHeight: 44, display: 'flex', alignItems: 'center' }}>
            Exact payload (what the chain will verify)
          </summary>
          <pre
            className="rg-mono"
            style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 14, background: '#0B0F14', color: '#F6F4EF', padding: 14, borderRadius: 12, marginTop: 8 }}
          >
            {rawPayload}
          </pre>
        </details>
        {busy && (progress ?? (
          <p role="status" style={{ margin: '14px 0 0', color: '#3d434c', fontSize: 16 }}>
            Signing, then sending to the chain. The result appears here when the chain answers.
          </p>
        ))}
        <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
          <button className="rg-btn rg-btn--ghost" style={{ flex: 1 }} onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            ref={confirmRef}
            className="rg-btn rg-btn--accent"
            style={{ flex: 1 }}
            data-testid="confirm-approve"
            disabled={busy}
            onClick={() => {
              setLocalBusy(true);
              onConfirm();
            }}
          >
            {busy ? (busyLabel ?? confirmLabel) : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
