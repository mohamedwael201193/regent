import { Count, Tag } from './bits';
import { TxLink } from './TxLink';
import { ageText, useLiveStats } from '../lib/liveStats';

/** "Live on Diana now": four numbers a judge can read in ten seconds, each from the chain via /api/stats. */
export function LiveStrip() {
  const { stats: s, failed } = useLiveStats();
  const refused = s?.payments.refusedByCode ?? {};
  const cells = [
    {
      n: s?.payments.paidByChain,
      label: s ? `payments the chain executed for owners, ${s.payments.qorPaid.toLocaleString('en-US')} QOR in total` : 'payments the chain executed for owners',
    },
    {
      n: s?.payments.refusedByChain,
      label: s ? `payments the chain refused: ${refused['4'] ?? 0} payee not on the list (code 4), ${refused['5'] ?? 0} over the cap (code 5), ${refused['2'] ?? 0} with no grant (code 2)` : 'payments the chain refused',
    },
    {
      n: s?.owners.withLiveGrant,
      label: s ? `owners with a live grant to Regent now; ${s.owners.everPaidThroughRegent} have been paid through it, ${s.owners.withPqMandateInMandateGate} also signed limits with ML-DSA-87 in MandateGate` : 'owners with a live grant to Regent now',
    },
    {
      n: s?.agentTransactions.decisionLogAnchors ?? undefined,
      label: 'signed decisions anchored in DecisionLog before the agent acted',
    },
  ];
  return (
    <section aria-labelledby="live-now" style={{ borderTop: '1px solid rgba(11,15,20,.12)', borderBottom: '1px solid rgba(11,15,20,.12)' }}>
      <div style={{ maxWidth: 1200, margin: '0 auto', padding: '22px var(--rg-gut) 6px', display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h2 id="live-now" style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.01em' }}>Live on Diana now</h2>
        <Tag kind="LIVE" title="Computed from the chain when this page opened" />
        <span style={{ fontSize: 16, color: '#3d434c' }}>
          {s ? `block ${s.chain.height?.toLocaleString('en-US') ?? '?'} · agent's last action ${ageText(s.agent.lastActionMinutesAgo)}` : failed ? 'The chain could not be read just now. Nothing below is filled in from a recording.' : 'reading the chain…'}
        </span>
      </div>
      <div style={{ maxWidth: 1200, margin: '0 auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 1, background: 'rgba(11,15,20,.12)' }}>
        {cells.map((c) => (
          <div key={c.label.slice(0, 24)} style={{ background: '#F6F4EF', padding: '24px 24px' }}>
            <div className="rg-nums" style={{ fontSize: 44, fontWeight: 800, letterSpacing: '-0.02em', minHeight: 54 }}>
              {typeof c.n === 'number' ? <Count to={c.n} /> : '—'}
            </div>
            <p style={{ margin: '8px 0 0', fontSize: 16, lineHeight: 1.5, color: '#3d434c' }}>{c.label}</p>
          </div>
        ))}
      </div>
      <p style={{ maxWidth: 1200, margin: '0 auto', padding: '14px var(--rg-gut)', fontSize: 16, lineHeight: 1.6, color: '#3d434c' }}>
        {s ? (
          <>
            {s.agentTransactions.cosmosTransactions !== null ? `${s.agentTransactions.hybridSignatureVerified} of the agent's ${s.agentTransactions.cosmosTransactions} Cosmos transactions carry an ML-DSA-87 signature the chain verified (the one other is its key registration, signed classically as the chain requires). ` : ''}
            {s.evmWindow ? `Its scoped EVM window is ${s.evmWindow.live ? 'open' : 'closed'}: ${s.evmWindow.remainingTxs} of ${s.evmWindow.maxTxs} transactions and ${s.evmWindow.remainingBlocks.toLocaleString('en-US')} blocks left, one target. ` : ''}
            {s.agent.lastTx ? <>Last agent transaction: <TxLink hash={s.agent.lastTx.hash} /> ({s.agent.lastTx.kind}, code {s.agent.lastTx.code}). </> : null}
          </>
        ) : null}
        Every number comes from <a href="/api/stats">/api/stats</a>, which names the chain query behind each one.
      </p>
    </section>
  );
}
