import { useEffect, useMemo, useState } from 'react';
import { DecisionCard, RefusedCard } from '../components/DecisionCard';
import { Tag } from '../components/bits';
import { fetchAgentPublicKey, fetchTx } from '../lib/chain';
import { LIVE_AGENT, feedAgent } from '../lib/liveAgent';
import { fetchAgentTxs, fetchSpendingRules, fetchLinkedKeys, type SpendingRule, type LinkedKey } from '../lib/chain';
import { FIXTURE_AGENT, FIXTURE_PUBLIC_KEY_HEX } from '../lib/fixtureKey';
import { isDecision, parseLogRows, verifyChain, verifyEntry, shownKind, type ChainRow, type LogEntry, type VerifyStatus } from '../lib/verifyLog';
import { readAnchors, DECISION_LOG_ADDRESS, type AnchorState } from '../lib/decisionLog';
import { useSnapshot } from '../lib/useSnapshot';
import { TxLink } from '../components/TxLink';
// The signed fixture is bundled as text and parsed synchronously for the
// first paint (J2-R3-B7): the feed used to mount empty, fetch the fixture
// over the network, and flash "These 0 decisions" + "Loading the signed
// log…" for ~2–8 s. Now all 24 cards exist on the first paint; the
// signatures still verify asynchronously in the browser, and the live log
// (when it lands) swaps in over the top.
import fixtureRaw from '../../public/log-fixture.jsonl?raw';

const LOG_URL = import.meta.env.VITE_REGENT_LOG_URL as string | undefined;
const OWNER = 'qor17svwqrwp4ctw2d3mlvmeewwvgye7p5pem802ec';

type Filter = 'all' | 'pay' | 'stake' | 'vote' | 'refused' | 'flagged';


interface AuthMessage {
  seq: number;
  from: string;
  to: string;
  issuedAt: string;
  body: string;
  signatureType: string | null;
  verified: boolean;
  possessionProven: boolean;
  reason: string | null;
}

/**
 * The owner/agent message thread: each message is signed with its author's
 * post-quantum key and checked by the API against the key that author has
 * registered on chain. A message that fails says so with the chain's reason;
 * a thread that cannot be read says that instead of showing nothing.
 */
function AuthenticatedMessages() {
  const [rows, setRows] = useState<AuthMessage[] | null>(null);
  const [error, setError] = useState('');
  const [checkedAt, setCheckedAt] = useState('');

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const res = await fetch('/api/messages');
        const body = (await res.json()) as {
          ok?: boolean;
          messages?: AuthMessage[];
          checkedAt?: string;
          error?: { code?: string; message?: string };
        };
        if (!live) return;
        if (!res.ok || !body.ok) {
          setError(`${body.error?.code ?? `HTTP${res.status}`}: ${body.error?.message ?? 'the thread could not be read'}`);
          return;
        }
        setRows(body.messages ?? []);
        setCheckedAt(body.checkedAt ?? '');
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  return (
    <div data-testid="agent-messages" style={{ border: '1px solid rgba(11,15,20,.15)', borderRadius: 12, padding: '12px 16px', marginTop: 14 }}>
      <div style={{ fontSize: 14, color: '#4b5563', marginBottom: 6 }}>
        Authenticated messages — signed by two accounts on chain, the owner account and the agent identity
        account, each from the CLI with the ML-DSA-87 key that account has registered. These are account
        signatures, not agent replies; the agent's own signed replies are under “Talk to Regent” on the Owner page.
        Every message is checked on this visit against the key its signer has registered on chain.
      </div>
      {error ? (
        <div style={{ fontSize: 14, color: '#b91c1c' }}>Thread read failed, not empty: {error}</div>
      ) : rows === null ? (
        <div style={{ fontSize: 14, color: '#4b5563' }}>Reading the thread and checking each signature…</div>
      ) : rows.length === 0 ? (
        <div style={{ fontSize: 14, color: '#4b5563' }}>The thread holds no messages yet.</div>
      ) : (
        <>
          <ul className="rg-mono" style={{ fontSize: 14, margin: 0, paddingLeft: 16 }}>
            {rows.map((m) => (
              <li key={m.seq} style={{ marginBottom: 8 }}>
                <span style={{ color: m.verified ? '#166534' : '#b91c1c' }}>
                  {m.verified ? `verified · ${m.signatureType ?? 'signature'} · possession ${m.possessionProven ? 'proven' : 'not proven'}` : `REFUSED · ${m.reason ?? 'not verified'}`}
                </span>
                {` · #${m.seq} ${m.from.slice(0, 12)}… → ${m.to.slice(0, 12)}… · ${m.issuedAt}`}
                <div style={{ color: '#0B0F14', fontFamily: 'inherit', marginTop: 2 }}>{m.body}</div>
              </li>
            ))}
          </ul>
          {checkedAt && <div style={{ fontSize: 14, color: '#4b5563', marginTop: 6 }}>Checked against Diana at {checkedAt}. Each message must carry the hash of the one before it, so an edited or removed message breaks the chain at the next one. A refusal here is the design working, not a missing feature.</div>}
        </>
      )}
    </div>
  );
}

export function Agent() {
  const { data } = useSnapshot();
  // Paint the fixture FIRST, synchronously — never an empty feed.
  const [rows, setRows] = useState<ChainRow[]>(() => {
    try {
      return parseLogRows(fixtureRaw);
    } catch {
      return [];
    }
  });
  // The feed shows decision rows; anchors and outcomes stay in `rows` because the hash chain links all of them.
  // Display only: the log is append-only, so a repeated decision (same kind, subject and action) shows once, the first.
  const entries = useMemo<LogEntry[]>(() => {
    const seen = new Set<string>();
    // Outcome rows hold the chain result of each decision (code and hash); attach it for the filters and the cards.
    const outcome = new Map<string, { code?: number; txHash?: string }>();
    for (const r of rows) {
      const o = r as { decisionHash?: string; code?: number; txHash?: string };
      if (typeof o.decisionHash === 'string') outcome.set(o.decisionHash, { code: o.code, txHash: o.txHash });
    }
    return rows.filter(isDecision).map((e) => {
      const o = outcome.get(e.hash);
      return o ? { ...e, txCode: e.txCode ?? o.code, txHash: e.txHash ?? o.txHash } : e;
    }).filter((e) => {
      const k = `${e.kind}|${String((e.subject as { ref?: string } | undefined)?.ref ?? '')}|${e.what}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [rows]);
  const [liveKey, setLiveKey] = useState<string | null>(null);
  const [liveKeyFailed, setLiveKeyFailed] = useState(false);
  const [statuses, setStatuses] = useState<Record<string, { status: VerifyStatus; detail: string }>>({});
  const [memos, setMemos] = useState<Record<string, { memo: string | null; matches: boolean | null }>>({});
  const [filter, setFilter] = useState<Filter>('all');
  const [tampered, setTampered] = useState(false);
  const [tamperStatus, setTamperStatus] = useState<{ status: VerifyStatus; detail: string } | null>(null);
  const [logSource, setLogSource] = useState<'live' | 'fixture'>('fixture');
  // The agent's own transactions, read from the chain on this visit. Kept
  // separate from the signed decision log: this is what the chain recorded,
  // not a signed claim, and it is labelled that way.
  // undefined = still reading, null = the read failed twice, [] = no transactions.
  const [chainTxs, setChainTxs] = useState<{ hash: string; code: number; height: string; memo: string }[] | null | undefined>(undefined);
  const [rules, setRules] = useState<SpendingRule[] | null>(null);
  const [keys, setKeys] = useState<LinkedKey[] | null>(null);
  const [authorityFailed, setAuthorityFailed] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifiedSoFar, setVerifiedSoFar] = useState(0);

  const toggleTamper = async () => {
    if (tampered) {
      setTampered(false);
      setTamperStatus(null);
      return;
    }
    // Re-verify the tampered copy: one byte changed, so the hash must fail.
    const target = entries[3];
    if (target) {
      const copy = { ...target, why: `${target.why} (tampered)` };
      const key = logSource === 'live' ? liveKey : FIXTURE_PUBLIC_KEY_HEX;
      if (key) setTamperStatus(await verifyEntry(copy, target.prev, key, target.seq));
    }
    setTampered(true);
  };

  // Fetch the log URL (live when configured, else the same fixture file).
  // The fixture is already painted; swap only when the fetched log
  // actually differs — the live log, when it lands, replaces the feed.
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const url = LOG_URL ?? '/log-fixture.jsonl';
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error('log fetch failed');
        const text = await res.text();
        if (!alive) return;
        setLogSource(LOG_URL ? 'live' : 'fixture');
        if (text.trim() !== fixtureRaw.trim()) {
          setRows(parseLogRows(text));
        }
      } catch {
        // Keep the synchronously-painted fixture.
      }
    };
    load();
    return () => {
      alive = false;
    };
  }, []);

  // Verify in the browser, entry by entry, with a live count — over
  // whatever entries are currently painted (fixture first, live later).
  // The live log is signed by the live agent's chain-registered key; the fixture by the fixture key.
  useEffect(() => {
    if (logSource !== 'live') return;
    let alive = true;
    fetchAgentPublicKey(LIVE_AGENT)
      .then((k) => alive && setLiveKey(k))
      .catch(() => alive && setLiveKeyFailed(true));
    return () => {
      alive = false;
    };
  }, [logSource]);

  useEffect(() => {
    let alive = true;
    fetchAgentTxs(LIVE_AGENT, 12)
      .catch(() => new Promise<Awaited<ReturnType<typeof fetchAgentTxs>>>((res, rej) => setTimeout(() => fetchAgentTxs(LIVE_AGENT, 12).then(res, rej), 1500)))
      .then((r) => alive && setChainTxs(r))
      .catch(() => alive && setChainTxs(null));
    return () => { alive = false; };
  }, []);

  // The authority the chain actually enforces for this account: the spending
  // rule and the linked keys, read from the abstract-account module on this visit.
  useEffect(() => {
    let live = true;
    void (async () => {
      const [r, k] = await Promise.allSettled([fetchSpendingRules(OWNER), fetchLinkedKeys(OWNER)]);
      if (!live) return;
      const failed = r.status === 'rejected' || k.status === 'rejected';
      setAuthorityFailed(failed);
      setRules(r.status === 'fulfilled' ? r.value : null);
      setKeys(k.status === 'fulfilled' ? k.value : null);
    })();
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const key = logSource === 'live' ? liveKey : FIXTURE_PUBLIC_KEY_HEX;
    if (!key) {
      if (logSource === 'live' && liveKeyFailed) {
        const none: Record<string, { status: VerifyStatus; detail: string }> = {};
        for (const e of entries) none[e.id] = { status: 'sig-unavailable', detail: 'could not read the agent key from the chain' };
        setStatuses(none);
      }
      return;
    }
    let alive = true;
    setVerifying(true);
    setVerifiedSoFar(0);
    verifyChain(rows, key, (n) => alive && setVerifiedSoFar(n)).then((byHash) => {
      if (!alive) return;
      const next: Record<string, { status: VerifyStatus; detail: string }> = {};
      for (const e of entries) next[e.id] = byHash[e.hash]!;
      setStatuses(next);
      setVerifying(false);
    });
    return () => {
      alive = false;
    };
  }, [rows, entries, logSource, liveKey, liveKeyFailed]);

  // Compare each live entry with the hash the agent anchored in the DecisionLog contract.
  const [anchors, setAnchors] = useState<{ count: number; states: Record<number, AnchorState> } | null>(null);
  const [anchorError, setAnchorError] = useState(false);
  useEffect(() => {
    if (logSource !== 'live' || entries.length === 0) return;
    let alive = true;
    readAnchors(entries.map((e) => ({ seq: e.seq, hash: e.hash })))
      .then((a) => alive && (setAnchors(a), setAnchorError(false)))
      .catch(() => alive && (setAnchors(null), setAnchorError(true)));
    return () => { alive = false; };
  }, [entries, logSource]);

  // read the on-chain memo back for entries with a tx hash
  useEffect(() => {
    let alive = true;
    const readMemos = async () => {
      const next: Record<string, { memo: string | null; matches: boolean | null }> = {};
      for (const e of entries) {
        if (!e.txHash) continue;
        try {
          const tx = await fetchTx(e.txHash);
          const expected = `regent1:${e.hash}|${e.kind}|`;
          next[e.id] = { memo: tx.memo, matches: tx.memo ? tx.memo.startsWith(expected) : null };
        } catch {
          // Read-back failed — null, not '': an unread memo must not
          // render as the empty memo the recorded txs actually carry.
          next[e.id] = { memo: null, matches: null };
        }
        if (!alive) return;
      }
      if (alive) setMemos(next);
    };
    readMemos();
    return () => {
      alive = false;
    };
  }, [entries]);

  const visible = useMemo(() => {
    const list = tampered
      ? entries.map((e, i) => (i === 3 ? { ...e, why: `${e.why} (tampered)` } : e))
      : entries;
    switch (filter) {
      case 'pay':
        return list.filter((e) => shownKind(e) === 'pay');
      case 'stake':
        return list.filter((e) => ['stake', 'restake', 'claim'].includes(shownKind(e)));
      case 'vote':
        return list.filter((e) => e.kind === 'vote');
      case 'refused':
        return list.filter((e) => (e.txCode !== undefined && e.txCode !== 0) || e.kind === 'lab');
      case 'flagged':
        return list.filter((e) => e.kind === 'flag' || e.injectionDetected || e.riskFlags.length > 0);
      default:
        return list;
    }
  }, [entries, filter, tampered]);

  // D6 fix-back R2: the tampered card shows hash-mismatch, so the header
  // count must drop with it — it used to keep reading "24 of 24 verified"
  // while card #3 showed the mismatch.
  const tamperedCardWasVerified = tampered && entries[3] !== undefined && statuses[entries[3].id]?.status === 'verified';
  const verifiedCount = Object.values(statuses).filter((s) => s.status === 'verified').length - (tamperedCardWasVerified ? 1 : 0);
  const refusedClaims = (data?.claims ?? []).filter((c) => c.kind === 'refused');

  return (
    <div>
      <h1 style={{ fontSize: 32, fontWeight: 800, margin: '0 0 6px' }}>Agent feed</h1>
      <p style={{ color: '#3d434c', fontSize: 17, lineHeight: 1.6, maxWidth: 680 }}>
        {logSource === 'live'
          ? 'The latest decisions the agent made (duplicates hidden), signed with its ML-DSA-87 key and verified in your browser — not by a server. Each decision\u2019s hash rides in the memo of the transaction that carries it.'
          : 'A signed fixture of the agent\u2019s decisions — real ML-DSA-87 signatures under a throwaway key, verified in your browser, not by a server. The live agent log replaces this feed automatically when it is reachable.'}
      </p>
      <div className="rg-agent-status" style={{ display: 'flex', gap: 8, flexWrap: 'nowrap', alignItems: 'center', marginTop: 16 }}>
        <Tag kind={logSource === 'live' ? 'LIVE' : 'ILLUSTRATION'} title={logSource === 'live' ? 'Live signed log' : 'Signed fixture log — throwaway key, not the live agent'} />
        <span style={{ fontSize: 14, color: '#3d434c', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: '1 1 auto' }}>
          {entries.length === 0
            ? 'No decisions in the log yet.'
            : verifying
              ? `Verifying signatures… ${verifiedSoFar} of ${entries.length}`
              : `${verifiedCount} of ${entries.length} signatures verified${tampered ? ' — 1 tampered' : ''}`}
        </span>
      </div>
      <div className="rg-mono" style={{ fontSize: 14, color: '#4b5563', marginTop: 6 }}>
        agent {feedAgent(logSource, FIXTURE_AGENT).slice(0, 14)}… · verified in this browser, not by a server
      </div>
      {logSource === 'live' && entries.length > 0 && (
        <div className="rg-mono" style={{ fontSize: 14, color: anchorError ? '#a92e26' : '#4b5563', marginTop: 4 }} data-testid="anchor-summary">
          {anchorError
            ? 'Could not read the on-chain anchors just now (EVM endpoint unreachable). Nothing is claimed about them.'
            : anchors
              ? `${Object.values(anchors.states).filter((x) => x === 'anchored').length} of ${entries.length} entries anchored on chain in DecisionLog ${DECISION_LOG_ADDRESS.slice(0, 10)}… · written through an EVM window scoped to that one contract (the window has a fixed tx budget; entries newer than the last anchor show as not anchored yet)`
              : 'Reading on-chain anchors…'}
        </div>
      )}
      {logSource === 'fixture' && entries.length > 0 && (
        <div style={{ background: '#fdf6e3', border: '1px solid rgba(201,138,18,.5)', borderRadius: 12, padding: '12px 16px', marginTop: 14, lineHeight: 1.6 }}>
          These {entries.length} decisions are a signed fixture: real ML-DSA-87 signatures under a
          throwaway key, so the verification pipeline can be checked end to end. The live
          agent log replaces this feed automatically when it is reachable.
        </div>
      )}
      <div data-testid="agent-chain-activity" style={{ border: '1px solid rgba(11,15,20,.15)', borderRadius: 12, padding: '12px 16px', marginTop: 14 }}>
        <div style={{ fontSize: 14, color: '#4b5563', marginBottom: 6 }}>
          Live chain activity — the agent's own transactions, read from Diana on this visit. This is what the chain recorded, not the signed decision log above.
        </div>
        <div style={{ fontSize: 14, color: '#4b5563', marginBottom: 8 }}>
          Read for agent <code className="rg-mono">qor1tgrjesskedfhrxlycm8mwawsnwyyk6gmpysxq2</code> — identity 3's testnet agent (the grantee of the identity 3 owner grants above). This is the agent's own key, not an owner address.
        </div>
        {chainTxs === undefined
          ? <div style={{ fontSize: 14, color: '#4b5563' }}>Reading the agent's transactions from Diana…</div>
          : chainTxs === null
          ? <div style={{ fontSize: 14, color: '#4b5563' }}>Chain read unavailable right now (tried twice). Reload to try again.</div>
          : chainTxs.length === 0
            ? <div style={{ fontSize: 14, color: '#4b5563' }}>No transactions from this agent on chain yet.</div>
            : <ul style={{ listStyle: 'none', fontSize: 15, margin: 0, padding: 0, display: 'grid', gap: 6 }}>
                {chainTxs.map((t) => {
                  const m = describeMemo(t.memo);
                  return (
                    <li key={t.hash} className="rg-cv-row" style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', alignItems: 'baseline', padding: '6px 0', borderTop: '1px solid rgba(11,15,20,.08)' }}>
                      <span style={{ fontWeight: 700, color: t.code === 0 ? '#11643f' : '#a12620', minWidth: 88 }}>{t.code === 0 ? m.kind : 'Refused'}</span>
                      <span style={{ flex: '1 1 220px', minWidth: 0, color: '#3d434c' }}>{m.why}</span>
                      <span className="rg-mono" style={{ fontSize: 14, color: '#4b5563' }}>block {t.height}</span>
                      <TxLink hash={t.hash} />
                    </li>
                  );
                })}
              </ul>}
      </div>
      <div data-testid="agent-authority" style={{ border: '1px solid rgba(11,15,20,.15)', borderRadius: 12, padding: '12px 16px', marginTop: 14 }}>
        <div style={{ fontSize: 14, color: '#4b5563', marginBottom: 6 }}>
          The authority the chain enforces — the owner&rsquo;s spending rule and the keys linked to it, read from the abstract-account module on this visit.
        </div>
        {authorityFailed
          ? <div style={{ fontSize: 14, color: '#b91c1c' }}>Chain read failed, not zero: this block could not read the abstract-account module, so nothing here is a reading of the account.</div>
          : rules === null || keys === null
          ? <div style={{ fontSize: 14, color: '#4b5563' }}>Reading the chain…</div>
          : rules.length === 0 && keys.length === 0
            ? <div style={{ fontSize: 14, color: '#4b5563' }}>The chain answered with no rule and no linked key for this account.</div>
            : <ul className="rg-mono" style={{ fontSize: 14, margin: 0, paddingLeft: 16 }}>
                {rules.map((r, i) => (
                  <li key={`r${i}`}>
                    spending rule {r.enabled ? 'enabled' : 'disabled'}: {r.perTxLimit === null ? 'per-transaction limit unknown' : `${Number(r.perTxLimit) / 1e6} QOR per transaction`}, {r.dailyLimit === null ? 'daily limit unknown' : `${Number(r.dailyLimit) / 1e6} QOR per day`}, denoms {r.allowedDenoms.join(', ') || 'none'}
                  </li>
                ))}
                {keys.map((k, i) => (
                  <li key={`k${i}`}>
                    linked key {k.scheme} {k.pubkeyHex.slice(0, 12)}… permissions {k.permissions.join(', ') || 'none'} · {k.revoked ? 'revoked' : k.expiryUnix === null ? 'expiry unknown' : `expires ${new Date(Number(k.expiryUnix) * 1000).toISOString().slice(0, 10)}`}{k.label ? ` · ${k.label}` : ''}
                  </li>
                ))}
              </ul>}
      </div>
      <AuthenticatedMessages />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 20 }} role="group" aria-label="Filter decisions">
        {(['all', 'pay', 'stake', 'vote', 'refused', 'flagged'] as Filter[]).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            aria-pressed={filter === f}
            className="rg-btn rg-btn--sm"
            style={{
              background: filter === f ? '#0B0F14' : '#fff',
              color: filter === f ? '#fff' : '#0B0F14',
              border: '1px solid rgba(11,15,20,.25)',
            }}
          >
            {f === 'all' ? 'All' : f === 'refused' ? 'Refused or failed' : f[0].toUpperCase() + f.slice(1)}
          </button>
        ))}
        <button
          className="rg-btn rg-btn--sm"
          style={{ border: '1px solid rgba(214,69,61,.6)', color: '#a92e26', background: '#fff' }}
          onClick={() => void toggleTamper()}
          data-testid="tamper-toggle"
        >
          {tampered ? 'Restore the original log' : 'Tamper one byte (test)'}
        </button>
      </div>
      {tampered && (
        <p role="alert" style={{ color: '#a92e26', marginTop: 12 }}>
          One byte of decision #4 was changed in this local copy. Its card must turn red —
          the hash no longer matches, and the signature no longer verifies.
        </p>
      )}

      <div className="rg-cv-list" style={{ display: 'grid', gap: 16, marginTop: 20 }}>
        {visible.map((e, vi) => (
          <DecisionCard
            key={e.id}
            entry={e}
            status={tampered && vi === 3 ? (tamperStatus?.status ?? null) : (statuses[e.id]?.status ?? null)}
            detail={tampered && vi === 3 ? tamperStatus?.detail : statuses[e.id]?.detail}
            refused={e.txCode !== undefined && e.txCode !== 0}
            memoText={e.txHash ? (memos[e.id]?.memo ?? null) : undefined}
            memoMatches={memos[e.id]?.matches ?? null}
            anchor={logSource === 'live' ? anchors?.states[e.seq] ?? null : null}
          />
        ))}
        {visible.length === 0 && entries.length > 0 && <p style={{ color: '#4b5563' }}>No decisions match this filter yet.</p>}
      </div>

      {entries.length > 0 && (
        <>
          <h2 style={{ fontSize: 22, fontWeight: 800, margin: '36px 0 4px' }}>Refused attempts — the chain said no</h2>
          <p style={{ color: '#3d434c', margin: '0 0 16px' }}>
            These are mined refusal transactions. A refusal is a success of the design, not a failure.
          </p>
          <div style={{ display: 'grid', gap: 16 }}>
            {refusedClaims.map((c) => (
              <RefusedCard key={c.hash} label={c.label} rawLog={c.rawLog ?? ''} hash={c.hash} />
            ))}
          </div>
          <p style={{ marginTop: 16, color: '#4b5563', fontSize: 16 }}>
            Vote weight: the owner stakes 1 QOR against 338,170,844 QOR bonded across 4
            validators — a few billionths of the vote. The claim is never missing a window
            and signing the rationale, not moving an outcome. <Tag kind="RECORDED" />
          </p>
        </>
      )}
    </div>
  );
}

/** Plain words for an agent memo: `regent1:<decision>|<kind>|<why>` or a log-head anchor. */
function describeMemo(memo: string): { kind: string; why: string } {
  if (!memo) return { kind: 'Tx', why: 'no memo' };
  const head = /^regent1:head:(\d+):/.exec(memo);
  if (head) return { kind: 'Anchor', why: `signed log head #${head[1]} written on chain` };
  const m = /^regent1:([0-9a-f]{64})\|([a-z]+)\|(.*)$/.exec(memo);
  if (m) {
    const kinds: Record<string, string> = { pay: 'Pay', lab: 'Test', vote: 'Vote', stake: 'Stake', claim: 'Claim', restake: 'Restake', approve: 'Approve' };
    return { kind: kinds[m[2]!] ?? m[2]!, why: `${m[3]} · decision ${m[1]!.slice(0, 10)}…` };
  }
  return { kind: 'Tx', why: memo.slice(0, 80) };
}
