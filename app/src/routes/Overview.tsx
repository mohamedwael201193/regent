import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Count, Tag } from '../components/bits';
import { TxLink } from '../components/TxLink';
import { useSnapshot } from '../lib/useSnapshot';

export function Overview() {
  const { data, tag } = useSnapshot();
  const [dismissed, setDismissed] = useState(() => localStorage.getItem('rg-starthere') === 'done');
  const claims = data?.claims ?? [];
  const last = claims[0];

  // Each step is done when the owner has actually visited that section —
  // AppShell records the visit in localStorage on navigation.
  const steps = [
    { done: localStorage.getItem('rg-visited-owner') === '1', title: 'Write the mandate', text: 'Open the owner console and read what Regent may do — in sentences, not code.', cta: 'Open the owner console', to: '/owner' },
    { done: localStorage.getItem('rg-visited-agent') === '1', title: 'See the agent work', text: 'The latest decisions the agent made (duplicates hidden), each signature checked in your browser against the agent key.', cta: 'Open the agent feed', to: '/agent' },
    { done: localStorage.getItem('rg-visited-lab') === '1', title: 'Try to steal it', text: 'Fire a forbidden transfer in the lab and watch the chain refuse it.', cta: 'Open the lab', to: '/lab' },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const nextIdx = steps.findIndex((s) => !s.done);

  return (
    <div>
      <h1 style={{ fontSize: 32, fontWeight: 800, margin: '0 0 6px' }}>Overview</h1>
      <p style={{ color: '#3d434c', fontSize: 17, lineHeight: 1.6, maxWidth: 640 }}>
        Regent pays, stakes and votes for you — inside grants the chain enforces.
      </p>

      {!dismissed && (
        <section aria-label="Start here" className="rg-card rg-card--regent" style={{ padding: 24, marginTop: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 700, letterSpacing: '0.04em' }}>START HERE · {doneCount} OF 3 DONE</p>
            <button
              onClick={() => {
                localStorage.setItem('rg-starthere', 'done');
                setDismissed(true);
              }}
              aria-label="Dismiss the start-here card"
              style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', minHeight: 44, minWidth: 44 }}
            >
              ×
            </button>
          </div>
          <h2 style={{ fontSize: 24, fontWeight: 800, margin: '8px 0 4px' }}>Three steps, about two minutes</h2>
          <div style={{ height: 6, borderRadius: 999, background: 'rgba(11,15,20,.1)', margin: '14px 0 20px', overflow: 'hidden' }}>
            <div style={{ width: `${(doneCount / 3) * 100}%`, height: '100%', background: '#5B3DF5', transition: 'width .5s cubic-bezier(.16,1,.3,1)' }} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }} className="rg-steps">
            {steps.map((s, i) => (
              <div key={s.title} className="rg-step" style={{ border: '1px solid rgba(11,15,20,.12)', borderRadius: 16, padding: 18, background: '#fff' }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <span
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: '50%',
                      background: s.done ? '#1F9D6B' : '#F6F4EF',
                      color: s.done ? '#fff' : '#0B0F14',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 700,
                      fontSize: 14,
                    }}
                  >
                    {s.done ? '✓' : i + 1}
                  </span>
                  <strong>{s.title}</strong>
                </div>
                <p className="rg-step__text" style={{ color: '#3d434c', lineHeight: 1.6, margin: '10px 0 14px' }}>{s.text}</p>
                <Link className={`rg-btn rg-btn--sm ${i === nextIdx ? 'rg-btn--accent' : 'rg-btn--ghost'}`} to={s.to}>
                  {i === nextIdx ? `Start: ${s.cta}` : s.cta} →
                </Link>
              </div>
            ))}
          </div>
        </section>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16, marginTop: 24 }}>
        <section className="rg-card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>The mandate</h2>
            <Tag kind={tag} />
          </div>
          <p className="rg-nums" style={{ fontSize: 40, fontWeight: 800, margin: '14px 0 4px' }}>
            <Count to={5} /> QOR
          </p>
          <p style={{ margin: 0, color: '#3d434c', lineHeight: 1.6 }}>
            Total payment budget to listed payees. Staking up to 20 QOR with Graviton.
            Four grants, expiring 17 Dec 2026 — the mandate as written. All four are on chain, signed with the identity 3 owner key on 30 Nov 2026, created and run by the team on the testnet rather than signed personally by a person.
          </p>
          <Link className="rg-btn rg-btn--ghost rg-btn--sm" to="/owner" style={{ marginTop: 14 }}>
            Open the owner console →
          </Link>
        </section>
        <section className="rg-card rg-card--ok" style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>Quantum safety</h2>
            <Tag kind="RECORDED" />
          </div>
          <p className="rg-nums" style={{ fontSize: 40, fontWeight: 800, margin: '14px 0 4px' }}>
            <Count to={4627} /> B
          </p>
          <p style={{ margin: 0, color: '#3d434c', lineHeight: 1.6 }}>
            ML-DSA-87 signature on every agent action (hybrid-signed with
            secp256k1), verified by consensus. A classical-only key signs nothing from a registered account.
          </p>
          <Link className="rg-btn rg-btn--ghost rg-btn--sm" to="/agent" style={{ marginTop: 14 }}>
            Verify a signature →
          </Link>
        </section>
        <section className="rg-card rg-card--refused" style={{ padding: 20, background: '#fdf3f2' }}>
          <h2 style={{ margin: 0, fontSize: 18, color: '#a92e26' }}>Refused by the chain</h2>
          <p className="rg-nums" style={{ fontSize: 40, fontWeight: 800, margin: '14px 0 4px' }}>
            <Count to={4} />
          </p>
          <p style={{ margin: 0, color: '#3d434c', lineHeight: 1.6 }}>
            Recorded refusals: stranger payment, over-limit payment, wrong validator,
            acting after revoke. Each one a mined transaction.
          </p>
          <Link className="rg-btn rg-btn--ghost rg-btn--sm" to="/lab" style={{ marginTop: 14 }}>
            Try it in the lab →
          </Link>
        </section>
      </div>

      <section className="rg-card" style={{ padding: 20, marginTop: 16 }}>
        <h2 style={{ margin: '0 0 10px', fontSize: 18 }}>Latest recorded action</h2>
        {last ? (
          <>
            <p style={{ margin: '0 0 8px', lineHeight: 1.6 }}>{last.label}</p>
            <TxLink hash={last.hash} />
          </>
        ) : (
          <p style={{ margin: 0, color: '#6b7280' }}>Snapshot loading…</p>
        )}
      </section>
    </div>
  );
}
