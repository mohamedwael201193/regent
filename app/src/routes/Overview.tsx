import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Count, Tag } from '../components/bits';
import { TxLink } from '../components/TxLink';
import { LiveGuarantees } from '../components/LiveGuarantees';
import { useSnapshot } from '../lib/useSnapshot';
import { fetchGrants, fetchRegisteredKey } from '../lib/chain';
import { fetchThread } from '../lib/clientThread';
import { LIVE_AGENT } from '../lib/liveAgent';

type StepState = 'done' | 'next' | 'todo' | 'checking';

/** The owner's own progress, read from the chain and the agent's thread for the address this browser last used. */
function useOwnerProgress() {
  const [addr] = useState(() => localStorage.getItem('rg-owner-addr') ?? '');
  const [state, setState] = useState<{ key: boolean | null; grants: boolean | null; talked: boolean | null }>({ key: null, grants: null, talked: null });
  useEffect(() => {
    if (!addr) return;
    let live = true;
    fetchRegisteredKey(addr).then(() => live && setState((s) => ({ ...s, key: true })), () => live && setState((s) => ({ ...s, key: false })));
    fetchGrants(addr, LIVE_AGENT).then(
      (j) => live && setState((s) => ({ ...s, grants: ((j as { grants?: unknown[] }).grants?.length ?? 0) > 0 })),
      () => live && setState((s) => ({ ...s, grants: false })),
    );
    fetchThread(addr).then(
      (rows) => live && setState((s) => ({ ...s, talked: rows.some((r) => r.from === addr) })),
      () => live && setState((s) => ({ ...s, talked: false })),
    );
    return () => { live = false; };
  }, [addr]);
  return { addr, ...state };
}

export function Overview() {
  const { data, tag } = useSnapshot();
  const claims = data?.claims ?? [];
  const last = claims[0];
  const me = useOwnerProgress();

  const raw: { title: string; text: string; done: boolean | null; cta: string; to: string }[] = [
    { title: 'Connect a signer', text: 'QoreX, or a key kept in this browser. Your key never leaves it.', done: me.addr ? true : false, cta: 'Connect', to: '/owner' },
    { title: 'Give Regent limits', text: 'Payees, a cap and an expiry, signed once. The chain enforces them.', done: me.addr ? me.grants : false, cta: 'Set limits', to: '/owner#mandate' },
    { title: 'Send a sealed command', text: 'Signed with ML-DSA-87, sealed with ML-KEM-1024. Regent answers, signed.', done: me.addr ? me.talked : false, cta: 'Talk to Regent', to: '/owner#talk' },
    { title: 'Revoke at any time', text: 'One transaction. From the next block the chain refuses Regent.', done: false, cta: 'Open controls', to: '/owner#mandate' },
  ];
  const firstOpen = raw.findIndex((s) => s.done === false);
  const steps = raw.map((s, i) => ({ ...s, state: (s.done === null ? 'checking' : s.done ? 'done' : i === firstOpen ? 'next' : 'todo') as StepState }));
  const doneCount = steps.filter((s) => s.state === 'done').length;

  const [g, setG] = useState({ proven: 0, total: 8, checking: true });

  return (
    <div className="rg-ov">
      <header className="rg-ov__head rg-enter">
        <div>
          <h1 className="rg-ov__title">Your agent, on a mandate</h1>
          <p className="rg-ov__lead">Regent acts for you only inside limits you sign and QoreChain enforces.</p>
        </div>
        <span className="rg-ov__chip"><i className="rg-dot" aria-hidden /> Diana testnet</span>
      </header>

      <section aria-label="Key numbers" className="rg-kpis">
        <article className={`rg-card rg-kpi rg-enter ${g.checking ? '' : g.proven === g.total ? 'rg-card--ok' : 'rg-card--warn'}`} style={{ '--i': 1 } as React.CSSProperties}>
          <p className="rg-kpi__label">Guarantees proven <Tag kind="LIVE" title="Read from the chain when this page opened" /></p>
          <p className="rg-nums rg-kpi__num">{g.checking && g.proven === 0 ? '…' : g.proven}<span className="rg-kpi__of"> / {g.total}</span></p>
          <p className="rg-kpi__text">Checked by your browser, from the chain.</p>
        </article>
        <article className="rg-card rg-kpi rg-enter" style={{ '--i': 2 } as React.CSSProperties}>
          <p className="rg-kpi__label">Recorded mandate <Tag kind={tag} /></p>
          <p className="rg-nums rg-kpi__num"><Count to={5} /> <span className="rg-kpi__of">QOR</span></p>
          <p className="rg-kpi__text">Payments to listed payees, until 17 Dec 2026.</p>
        </article>
        <article className="rg-card rg-kpi rg-card--ok rg-enter" style={{ '--i': 3 } as React.CSSProperties}>
          <p className="rg-kpi__label">Post-quantum signature <Tag kind="RECORDED" /></p>
          <p className="rg-nums rg-kpi__num"><Count to={4627} /> <span className="rg-kpi__of">B</span></p>
          <p className="rg-kpi__text">ML-DSA-87 on every agent action.</p>
        </article>
        <article className="rg-card rg-kpi rg-card--refused rg-enter" style={{ '--i': 4 } as React.CSSProperties}>
          <p className="rg-kpi__label">Refused by the chain <Tag kind="RECORDED" /></p>
          <p className="rg-nums rg-kpi__num"><Count to={4} /></p>
          <p className="rg-kpi__text">Each a mined transaction. <Link to="/lab" className="rg-kpi__link">Try it in the lab →</Link></p>
        </article>
      </section>

      <section aria-label="Your progress" className="rg-sec">
        <div className="rg-sec__head">
          <h2 className="rg-sec__title">Get started</h2>
          <p className="rg-sec__sub">{me.addr ? `${doneCount} of 3 done for ${me.addr.slice(0, 10)}…${me.addr.slice(-4)}` : 'Four steps, about three minutes.'}</p>
          <div className="rg-path__bar" aria-hidden><span style={{ width: `${(Math.min(doneCount, 3) / 3) * 100}%` }} /></div>
        </div>
        <ol className="rg-path__list">
          {steps.map((s, i) => (
            <li key={s.title} className={`rg-card rg-path__step rg-enter is-${s.state}`} style={{ '--i': i + 5 } as React.CSSProperties}>
              <span className="rg-path__dot" aria-hidden>{s.state === 'done' ? '✓' : i + 1}</span>
              <div className="rg-path__body">
                <p className="rg-path__title">{s.title}</p>
                <p className="rg-path__text">{s.text}</p>
                <Link className={`rg-btn rg-btn--sm ${s.state === 'next' ? 'rg-btn--accent' : 'rg-btn--ghost'}`} to={s.to}>
                  {s.state === 'done' ? 'Done · open' : s.cta} →
                </Link>
              </div>
            </li>
          ))}
        </ol>
        {me.addr && <p className="rg-path__note">Read from QoreChain and Regent’s thread for this address just now.</p>}
      </section>

      <section aria-label="Proof" className="rg-sec">
        <div className="rg-sec__head">
          <h2 className="rg-sec__title">Live proof</h2>
          <p className="rg-sec__sub">Each guarantee is read from the chain and judged in your browser.</p>
        </div>
        <LiveGuarantees compact onSummary={setG} />
      </section>

      <section aria-label="Latest recorded action" className="rg-sec">
        <div className="rg-sec__head">
          <h2 className="rg-sec__title">Latest recorded action</h2>
        </div>
        <div className="rg-card rg-last rg-enter" style={{ '--i': 9 } as React.CSSProperties}>
          {last ? (
            <>
              <p className="rg-last__label">{last.label}</p>
              <TxLink hash={last.hash} />
            </>
          ) : (
            <p className="rg-last__label">Loading…</p>
          )}
        </div>
      </section>
    </div>
  );
}
