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

  return (
    <div className="rg-ov">
      <header className="rg-ov__head">
        <p className="rg-ov__eyebrow">Agents propose · you hold signing and limits · the chain enforces</p>
        <h1 className="rg-ov__title">Your agent, on a mandate</h1>
        <p className="rg-ov__lead">Regent pays listed payees, stakes and votes for you, only inside grants QoreChain enforces. Four steps, about three minutes.</p>
      </header>

      <section aria-label="Your progress" className="rg-card rg-path">
        <div className="rg-path__top">
          <p className="rg-path__count">{me.addr ? `${doneCount} of 3 done for ${me.addr.slice(0, 10)}…${me.addr.slice(-4)}` : 'Start with step 1'}</p>
          <div className="rg-path__bar" aria-hidden><span style={{ width: `${(Math.min(doneCount, 3) / 3) * 100}%` }} /></div>
        </div>
        <ol className="rg-path__list">
          {steps.map((s, i) => (
            <li key={s.title} className={`rg-path__step is-${s.state}`} style={{ animationDelay: `${i * 70}ms` }}>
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

      <div style={{ marginTop: 20 }}><LiveGuarantees compact /></div>

      <div className="rg-ov__stats">
        <section className="rg-card rg-stat">
          <div className="rg-stat__head"><h2>The recorded mandate</h2><Tag kind={tag} /></div>
          <p className="rg-nums rg-stat__num"><Count to={5} /> QOR</p>
          <p className="rg-stat__text">Payment budget to listed payees, 20 QOR of staking with one validator, until 17 Dec 2026.</p>
        </section>
        <section className="rg-card rg-stat rg-card--ok">
          <div className="rg-stat__head"><h2>Post-quantum signature</h2><Tag kind="RECORDED" /></div>
          <p className="rg-nums rg-stat__num"><Count to={4627} /> B</p>
          <p className="rg-stat__text">ML-DSA-87 on every agent action, beside secp256k1, verified by the chain.</p>
        </section>
        <section className="rg-card rg-stat rg-card--refused">
          <div className="rg-stat__head"><h2>Refused by the chain</h2><Tag kind="RECORDED" /></div>
          <p className="rg-nums rg-stat__num"><Count to={4} /></p>
          <p className="rg-stat__text">Stranger payee, over the cap, wrong validator, after revoke. Each a mined transaction.</p>
          <Link className="rg-btn rg-btn--ghost rg-btn--sm" to="/lab">Try it in the lab →</Link>
        </section>
      </div>

      <section className="rg-card" style={{ padding: 20, marginTop: 16 }}>
        <h2 style={{ margin: '0 0 10px', fontSize: 18 }}>Latest recorded action</h2>
        {last ? (
          <>
            <p style={{ margin: '0 0 8px', lineHeight: 1.6, fontSize: 16 }}>{last.label}</p>
            <TxLink hash={last.hash} />
          </>
        ) : (
          <p style={{ margin: 0, color: '#3d434c' }}>Loading…</p>
        )}
      </section>
    </div>
  );
}
