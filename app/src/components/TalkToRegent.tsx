import { isChunkLoadError, isNetworkError, RELOAD_TO_VERIFY } from '../lib/chunkError';
import { useCallback, useEffect, useRef, useState } from 'react';
import { TxLink } from './TxLink';
import { vaultUnlockedMnemonic } from '../lib/vault';
import { CHAIN_ID, explainReason, fetchAgentKemKey, fetchThread, hashesIn, looksLikeCommand, nextRowFields, REGENT_WATCH_URL, replyTone, type ThreadRow } from '../lib/clientThread';
import { qorexOwnerKem, qorexSignMessage, type QoreXNative } from '../lib/qorex';
import { b64, deriveKemKeypair, open as openSealed, seal, sealAad, sealedBody } from '../lib/sealed';

/** The real payee the console pre-fills (the recorded Rent account). */
const RENT = 'qor16vyuk3z6agw0xfcmt86cxptngzxeclu677h4ns';
/** A real account that is NOT on the default list: the "prove" target. */
const STRANGER = 'qor1amgcgfcrw4fv45t6q2xxpw6zldepq76unfmwq0';

type Stage = 'idle' | 'sealing' | 'signing' | 'delivering' | 'waiting' | 'answered' | 'failed';

const SEAL_STAGE = { id: 'sealing' as const, label: "Sealed to Regent's ML-KEM-1024 key, read from the chain" };
const STAGES: Array<{ id: Exclude<Stage, 'idle' | 'failed'>; label: string }> = [
  { id: 'signing', label: 'Signed (secp256k1 + ML-DSA-87)' },
  { id: 'delivering', label: 'Checked against your key on chain' },
  { id: 'waiting', label: 'Regent is working' },
  { id: 'answered', label: 'Signed answer received' },
];

interface Props {
  address: string;
  agent: string;
  unlocked: boolean;
  pqRegistered: boolean | null;
  hasSendGrant: boolean;
  payees: string[];
  /** When set, QoreX signs the commands instead of the in-browser key. */
  qorex?: QoreXNative;
  /** Called with the number of signed answers from Regent in the thread. */
  onAnswers?: (n: number) => void;
}

export function TalkToRegent({ address, agent, unlocked, pqRegistered, hasSendGrant, payees, qorex, onAnswers }: Props) {
  const [rows, setRows] = useState<ThreadRow[] | null>(null);
  const [readError, setReadError] = useState('');
  const [draft, setDraft] = useState('status');
  const [stage, setStage] = useState<Stage>('idle');
  const [sendError, setSendError] = useState('');
  const [verdicts, setVerdicts] = useState<Record<number, string>>({});
  const waitingFor = useRef<number | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  // Sealed commands: Regent's ML-KEM-1024 key as the chain holds it.
  const [kem, setKem] = useState<{ publicKey: Uint8Array; height: string } | null | undefined>(undefined);
  const [sealOn, setSealOn] = useState(true);
  const [opened, setOpened] = useState<Record<number, string>>({});
  const ownerKem = useRef<{ publicKey: Uint8Array; secretKey: Uint8Array } | null>(null);
  const payee = payees.find((p) => p.startsWith('qor1')) ?? RENT;
  const stranger = payees.includes(STRANGER) ? 'qor14qfqj6gfqlunvs9ug4rscghltp5g7lsp6e5al8' : STRANGER;

  useEffect(() => {
    if (!agent) return;
    let live = true;
    const load = (n: number) =>
      fetchAgentKemKey(agent, AbortSignal.timeout(10_000))
        .then((k) => live && setKem(k))
        .catch(() => (n > 0 ? window.setTimeout(() => void load(n - 1), 2000) : live && setKem(null)));
    void load(2);
    return () => {
      live = false;
    };
  }, [agent]);

  const getOwnerKem = useCallback(async () => {
    if (ownerKem.current) return ownerKem.current;
    if (qorex) {
      ownerKem.current = await qorexOwnerKem(address);
      return ownerKem.current;
    }
    const mnemonic = vaultUnlockedMnemonic();
    if (!mnemonic) return null;
    const sdk = await import('@qorechain/sdk');
    const acc = await sdk.deriveUnifiedAccount(mnemonic, 0);
    const pk = String(acc.privateKey).replace(/^0x/, '');
    const secret = Uint8Array.from((pk.match(/../g) ?? []).map((b) => parseInt(b, 16)));
    ownerKem.current = await deriveKemKeypair(secret, 'regent-owner-kem-v1');
    return ownerKem.current;
  }, [qorex, address]);

  // Open the sealed rows this owner can read (their own commands, Regent's answers).
  useEffect(() => {
    if (!rows || !unlocked) return;
    const todo = rows.filter((r) => r.sealed && opened[r.seq] === undefined);
    if (todo.length === 0) return;
    let live = true;
    void (async () => {
      const k = await getOwnerKem();
      if (!k || !live) return;
      const next: Record<number, string> = {};
      for (const r of todo) {
        try {
          next[r.seq] = await openSealed(r.sealed!, 'owner', k.secretKey, sealAad(r));
        } catch {
          next[r.seq] = '[This sealed message did not open with your key.]';
        }
      }
      if (live) setOpened((o) => ({ ...o, ...next }));
    })();
    return () => {
      live = false;
    };
  }, [rows, unlocked, opened, getOwnerKem]);

  const refresh = useCallback(async () => {
    try {
      const r = await fetchThread(address, AbortSignal.timeout(10_000));
      setRows(r);
      setReadError('');
      onAnswers?.(r.filter((x) => x.from === agent).length);
      const w = waitingFor.current;
      if (w !== null && r.some((x) => x.seq > w && x.from === agent)) {
        waitingFor.current = null;
        setStage('answered');
      }
    } catch {
      setReadError('Could not reach the agent right now. It may be waking up; this retries on its own.');
    }
  }, [address, agent, onAnswers]);

  useEffect(() => {
    if (!address) return;
    void refresh();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 4000);
    return () => window.clearInterval(id);
  }, [address, refresh]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [rows?.length]);

  const send = async (body: string) => {
    setSendError('');
    const text = body.trim();
    if (!text) return;
    if (!unlocked) {
      setSendError('Connect QoreX or unlock your key first. Every command is signed before it leaves this browser.');
      return;
    }
    if (pqRegistered === false) {
      setSendError('Register your post-quantum key first. Regent checks every command against the key the chain holds for you.');
      return;
    }
    const mnemonic = qorex ? '' : vaultUnlockedMnemonic();
    if (!qorex && !mnemonic) {
      setSendError('The key locked itself. Unlock it again.');
      return;
    }
    const sealing = sealOn && !!kem;
    setStage(sealing ? 'sealing' : 'signing');
    try {
      const current = await fetchThread(address);
      let rowBody = text;
      let sealed: string | undefined;
      if (sealing && kem) {
        const mine = await getOwnerKem();
        if (!mine) throw new Error('The key locked itself. Unlock it again.');
        const aad = sealAad({ thread: `regent/client/${address}`, seq: current.length + 1, from: address, to: agent });
        sealed = await seal(text, [{ role: 'agent', publicKey: kem.publicKey }, { role: 'owner', publicKey: mine.publicKey }], aad, { replyKey: b64(mine.publicKey) });
        rowBody = await sealedBody(sealed);
        setStage('signing');
      }
      const f = await nextRowFields(current, { owner: address, agent, body: rowBody });
      let signature: unknown;
      if (qorex) {
        signature = await qorexSignMessage(qorex, address, f.text);
      } else {
        const [sdk, qs] = await Promise.all([import('@qorechain/sdk'), import('@qorechain/qoresign')]);
        const acc = await sdk.deriveUnifiedAccount(mnemonic!, 0);
        const hex = (h: string) => Uint8Array.from((h.replace(/^0x/, '').match(/../g) ?? []).map((b) => parseInt(b, 16)));
        signature = qs.signMessage({
          chainId: CHAIN_ID,
          signer: address,
          data: f.text,
          classicalKey: { type: 'eth_secp256k1', privateKey: hex(acc.privateKey as string), publicKey: hex(acc.publicKey as string) },
          pqKey: { secretKey: acc.pqc.secretKey },
        });
      }
      if (sealed) setOpened((o) => ({ ...o, [f.seq]: text }));
      setStage('delivering');
      const r = await fetch(`${REGENT_WATCH_URL}/inbox`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...f, ...(sealed ? { sealed } : {}), signature }),
      });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; seq?: number; reason?: string; detail?: string };
      if (!r.ok || !j.ok) throw new Error(explainReason(j, r.status));
      waitingFor.current = j.seq ?? f.seq;
      setStage('waiting');
      setDraft('');
      void refresh();
    } catch (e) {
      setStage('failed');
      setSendError(e instanceof Error ? e.message : String(e));
    }
  };

  const verify = async (row: ThreadRow) => {
    setVerdicts((v) => ({ ...v, [row.seq]: 'Checking against the key the chain holds…' }));
    try {
      const net = await import('@qorechain/qoresign/network');
      const out = await net.verifyMessageWithChain({
        rest: `${window.location.origin}/api/rest`,
        chainId: CHAIN_ID,
        signer: row.from,
        data: row.text,
        signature: row.signature as never,
      });
      setVerdicts((v) => ({
        ...v,
        [row.seq]: `Valid. Both signatures match ${row.from === agent ? "the agent's" : 'your'} keys on chain (ML-DSA-87, possession ${out.possessionProven ? 'proven' : 'not proven'}).`,
      }));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setVerdicts((v) => ({
        ...v,
        [row.seq]: isChunkLoadError(e) ? RELOAD_TO_VERIFY : isNetworkError(e) ? `Could not check right now (the chain did not answer: ${msg}). Nothing was judged; try again.` : `Not valid: ${msg}`,
      }));
    }
  };

  const quick: Array<{ label: string; body: string; needsGrant?: boolean }> = [
    { label: 'Status', body: 'status' },
    { label: 'Pay 0.05 QOR rent', body: `pay 0.05 QOR to ${payee} for rent`, needsGrant: true },
    { label: 'Bill 0.01 QOR × 3, every 2 min', body: `bill 0.01 QOR to ${payee} every 2 min x 3 for hosting`, needsGrant: true },
    { label: 'Prove a stranger is refused', body: `prove ${stranger}`, needsGrant: true },
    { label: 'Stop all bills', body: 'stop' },
  ];

  const busy = stage === 'sealing' || stage === 'signing' || stage === 'delivering';
  const stages = sealOn && kem ? [SEAL_STAGE, ...STAGES] : STAGES;
  const stageIdx = stages.findIndex((s) => s.id === stage);
  const shown = (r: ThreadRow): string => (r.sealed ? opened[r.seq] || '' : r.body);

  return (
    <div className="rg-talk">
      <p className="rg-talk__lede">
        Send Regent a signed command. It runs on its own server around the clock, checks your signature against the
        post-quantum key the chain holds for you, acts only inside your grant, and answers with its own signed message.
        Free text is acted on only when you opt in with “ask” (a model proposes one command, which passes all of Regent’s checks) or “obey” (an opt-in test: straight to the chain).
      </p>

      {!hasSendGrant && (
        <p className="rg-talk__note">
          You have no payment grant to Regent yet. “Status” works now; payments need “Let Regent act” above.
        </p>
      )}

      <div className="rg-talk__chips" role="group" aria-label="Ready-made commands">
        {quick.map((q) => (
          <button key={q.label} type="button" className="rg-chip" onClick={() => setDraft(q.body)} disabled={busy}>
            {q.label}
          </button>
        ))}
      </div>

      <div className="rg-seal" data-on={sealOn && !!kem ? 'true' : 'false'}>
        <label className="rg-seal__toggle">
          <input type="checkbox" checked={sealOn && !!kem} disabled={!kem || busy} onChange={(e) => setSealOn(e.target.checked)} />
          <span>Seal with ML-KEM-1024</span>
        </label>
        <span className="rg-seal__why">
          {kem === undefined && 'Reading Regent’s encryption key from the chain…'}
          {kem === null && 'Regent has not published an ML-KEM-1024 key yet; commands go signed, not sealed.'}
          {kem &&
            (sealOn
              ? `Only Regent can read the command: sealed in this browser to the ML-KEM-1024 key the chain holds for Regent (block ${kem.height}). The answer comes back sealed to you.`
              : 'Off: the command is signed but readable in the public thread.')}
        </span>
      </div>

      <form
        className="rg-talk__composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <label htmlFor="rg-cmd" className="rg-talk__label">
          Command
        </label>
        <div className="rg-talk__row">
          <input
            id="rg-cmd"
            className="rg-input rg-mono"
            value={draft}
            maxLength={512}
            onChange={(e) => {
              setDraft(e.target.value);
              if (stage === 'failed' || stage === 'answered') setStage('idle');
            }}
            placeholder="pay 0.05 QOR to qor1… for rent"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="rg-btn rg-btn--primary" disabled={busy || !draft.trim()}>
            {busy ? (stage === 'sealing' ? 'Sealing…' : qorex && stage === 'signing' ? 'Approve in QoreX…' : 'Signing…') : sealOn && kem ? 'Seal, sign & send' : 'Sign & send'}
          </button>
        </div>
        {draft.trim() && !looksLikeCommand(draft) && (
          <p className="rg-talk__hint">Not one of the five commands. Regent will answer, but it will not act on it.</p>
        )}
      </form>

      {stage !== 'idle' && (
        <ol className="rg-stepper" aria-label="Command progress" aria-live="polite">
          {stages.map((s, i) => {
            const state = stage === 'failed' ? (i === 0 ? 'failed' : 'todo') : i < stageIdx || stage === 'answered' ? 'done' : i === stageIdx ? 'active' : 'todo';
            return (
              <li key={s.id} className={`rg-stepper__step rg-stepper__step--${state}`}>
                <span className="rg-stepper__dot" aria-hidden="true" />
                <span>{s.label}</span>
              </li>
            );
          })}
        </ol>
      )}
      {sendError && (
        <p role="alert" className="rg-talk__error">
          {sendError}
        </p>
      )}

      <h3 className="rg-talk__h">Your thread with Regent</h3>
      {readError && <p className="rg-talk__note">{readError}</p>}
      {rows && rows.length === 0 && <p className="rg-talk__empty">No messages yet. Try “Status”.</p>}
      {rows && rows.length > 0 && (
        <ol className="rg-thread" ref={listRef}>
          {rows.map((r) => {
            const mine = r.from === address;
            const txt = shown(r);
            const tone = mine ? 'mine' : replyTone(txt);
            return (
              <li key={r.seq} className={`rg-msg rg-msg--${tone}`}>
                <div className="rg-msg__meta">
                  <span>{mine ? 'You' : 'Regent'}</span>
                  <span>#{r.seq}</span>
                  <time dateTime={r.issuedAt}>{new Date(r.issuedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
                </div>
                {r.sealed && (
                  <span className="rg-msg__seal" title={r.body}>
                    Sealed · ML-KEM-1024{txt ? ' · opened here' : ''}
                  </span>
                )}
                <p className="rg-msg__body">
                  {r.sealed && !txt ? (unlocked ? 'Opening…' : 'Sealed. Unlock your key to read it.') : txt}
                </p>
                {!mine && hashesIn(txt).length > 0 && (
                  <div className="rg-msg__links">
                    {hashesIn(txt).map((h) => (
                      <TxLink key={h} hash={h} />
                    ))}
                  </div>
                )}
                <button type="button" className="rg-linkbtn" onClick={() => void verify(r)}>
                  Verify signature
                </button>
                {verdicts[r.seq] && <p className="rg-msg__verdict">{verdicts[r.seq]}</p>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/** One-time 1 test QOR from the agent's drip, so a new owner can pay fees. */
export function DripButton({ address, onDone, next }: { address: string; onDone: () => void; next?: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [msg, setMsg] = useState('');
  const [tx, setTx] = useState('');
  const run = async () => {
    setState('busy');
    setMsg('Sending 1 test QOR…');
    try {
      const r = await fetch(`${REGENT_WATCH_URL}/drip`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ address }),
      });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; tx?: string; reason?: string; detail?: string };
      if (!r.ok || !j.ok) {
        if (j.tx) setTx(j.tx);
        throw new Error(explainReason(j, r.status));
      }
      setTx(j.tx ?? '');
      setState('done');
      setMsg(`1 test QOR sent.${next ? ` ${next}` : ''}`);
      onDone();
    } catch (e) {
      setState('error');
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="rg-drip">
      <button type="button" className="rg-btn rg-btn--accent rg-btn--sm" onClick={() => void run()} disabled={state === 'busy' || state === 'done'}>
        {state === 'busy' ? 'Sending…' : 'Get 1 test QOR'}
      </button>
      {msg && (
        <p className={state === 'error' ? 'rg-talk__error' : 'rg-talk__note'} role={state === 'error' ? 'alert' : undefined}>
          {msg} {tx && <TxLink hash={tx} />}
        </p>
      )}
    </div>
  );
}
