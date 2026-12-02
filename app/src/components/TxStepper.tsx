import { TxLink } from './TxLink';
import { stepIndex, type TxProgress } from '../lib/txProgress';

/** Three real steps for every owner transaction: signed, sent, confirmed in a block. */
export function TxStepper({ p }: { p: TxProgress }) {
  const at = stepIndex(p.phase);
  const failedAtSign = p.phase === 'failed' && !p.hash;
  const steps = [
    {
      title: p.signer === 'qorex' ? 'Approve in QoreX' : 'Sign in this browser',
      done: at > 0 || (p.phase === 'failed' && !!p.hash),
      text: p.phase === 'signing' ? (p.signer === 'qorex' ? 'Waiting for your approval in the QoreX window. If QoreX asks, tap again to approve.' : 'Signing with your key (secp256k1 + ML-DSA-87)…') : failedAtSign ? 'Not signed.' : 'Signed.',
    },
    {
      title: 'Sent to QoreChain',
      done: at > 1,
      text: p.hash ? 'The node accepted it. Waiting for a block…' : 'Not sent yet.',
    },
    {
      title: p.phase === 'refused' ? 'Refused by the chain' : 'Confirmed in a block',
      done: p.phase === 'confirmed',
      text:
        p.phase === 'confirmed'
          ? `Block ${p.height}${p.hybrid ? ' · hybrid signature verified by the chain' : ''}.`
          : p.phase === 'refused'
            ? `Block ${p.height ?? '?'}, code ${p.code}. Nothing changed.`
            : p.phase === 'failed' && p.hash
              ? 'Not seen in a block yet. Check the transaction link.'
              : 'Pending.',
    },
  ];
  return (
    <div className={`rg-txs is-${p.phase}`} role="status" aria-live="polite" data-testid="tx-stepper">
      <p className="rg-txs__label">{p.label}</p>
      <ol className="rg-txs__list">
        {steps.map((s, i) => {
          const active = i === at && (p.phase === 'signing' || p.phase === 'sent');
          const bad = (i === 2 && p.phase === 'refused') || (p.phase === 'failed' && i === (p.hash ? 2 : 0));
          return (
            <li key={s.title} className={`rg-txs__step${s.done ? ' is-done' : ''}${active ? ' is-active' : ''}${bad ? ' is-bad' : ''}`}>
              <span className="rg-txs__dot" aria-hidden>{s.done ? '✓' : bad ? '✕' : i + 1}</span>
              <div>
                <p className="rg-txs__title">{s.title}</p>
                <p className="rg-txs__text">{s.text}</p>
              </div>
            </li>
          );
        })}
      </ol>
      {p.hash && (
        <p className="rg-txs__hash">
          Transaction <TxLink hash={p.hash} />
        </p>
      )}
      {p.error && <p className="rg-txs__err">{p.error}</p>}
    </div>
  );
}
