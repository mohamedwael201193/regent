import { useEffect, useRef, useState } from 'react';
import { GUARANTEE_IDS, GUARANTEE_TITLES, provenCount, runGuarantees, type Guarantee, type GuaranteeId } from '../lib/guarantees';
import { fetchLatestHeight } from '../lib/chain';

const LOG_URL = import.meta.env.VITE_REGENT_LOG_URL as string | undefined;

/** Seven guarantees, each read from QoreChain when this panel opens and judged in the browser. */
export function LiveGuarantees({ compact = false, onSummary }: { compact?: boolean; onSummary?: (s: { proven: number; total: number; checking: boolean }) => void }) {
  const [results, setResults] = useState<Partial<Record<GuaranteeId, Guarantee>>>({});
  const [height, setHeight] = useState<number | null>(null);
  const [run, setRun] = useState(0);
  const [expanded, setExpanded] = useState(!compact);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    setResults({});
    fetchLatestHeight().then((h) => live.current && setHeight(h), () => {});
    void runGuarantees(LOG_URL, (g) => { if (live.current) setResults((r) => ({ ...r, [g.id]: g })); });
    return () => { live.current = false; };
  }, [run]);

  const done = Object.values(results) as Guarantee[];
  const proven = provenCount(done);
  const total = GUARANTEE_IDS.length;
  const checking = done.length < total;

  useEffect(() => {
    onSummary?.({ proven, total, checking });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proven, total, checking]);

  return (
    <section aria-label="Guarantees checked against the chain" className="rg-card rg-guar" style={{ padding: compact ? 18 : 22 }}>
      <div className="rg-guar__head">
        <div>
          <p className="rg-guar__eyebrow">Checked against the chain when this page opened</p>
          <h2 className="rg-guar__title">
            <span className="rg-guar__count" aria-live="polite">{proven}</span> of {total} guarantees proven
          </h2>
          <p className="rg-guar__sub">
            Your browser reads each one from QoreChain{height ? <> at block {height.toLocaleString('en-US')}</> : null} and judges it here, not on our server.
            A read that fails counts as not proven.
          </p>
        </div>
        <div className="rg-guar__actions">
          {compact && (
            <button className="rg-btn rg-btn--ghost rg-btn--sm" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
              {expanded ? 'Hide details' : 'Show details'}
            </button>
          )}
          <button className="rg-btn rg-btn--ghost rg-btn--sm" onClick={() => setRun((n) => n + 1)} disabled={checking}>
            {checking ? 'Checking…' : 'Check again'}
          </button>
        </div>
      </div>
      <div className="rg-guar__bar" aria-hidden><span style={{ width: `${(done.length / total) * 100}%` }} className={proven === total ? 'is-all' : ''} /></div>
      <ol className={`rg-guar__list${expanded ? '' : ' is-brief'}`}>
        {GUARANTEE_IDS.map((id, i) => {
          const g = results[id];
          const state = g?.status ?? 'checking';
          return (
            <li key={`${id}-${run}`} className={`rg-guar__row is-${state}`} style={{ animationDelay: `${i * 60}ms` }}>
              <span className={`rg-guar__mark is-${state}`} aria-hidden>{state === 'proven' ? '✓' : state === 'failed' ? '✕' : state === 'unknown' ? '?' : ''}</span>
              <div style={{ minWidth: 0 }}>
                <p className="rg-guar__claim">
                  {GUARANTEE_TITLES[id]}
                  {!expanded && <span className={`rg-guar__pill is-${state}`}>{state === 'checking' ? 'Reading…' : state === 'proven' ? 'Proven' : state === 'failed' ? 'Not proven' : 'Unknown'}</span>}
                </p>
                <p className="rg-guar__detail" hidden={!expanded}>
                  <span className="rg-guar__state">{state === 'checking' ? 'Reading the chain…' : state === 'proven' ? 'Proven.' : state === 'failed' ? 'Not proven.' : 'Unknown.'}</span>{' '}
                  {g?.detail}
                  {g && g.source.startsWith('https://') && !compact && (
                    <> <a href={g.source} target="_blank" rel="noreferrer" className="rg-guar__src">Raw read ↗</a></>
                  )}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
