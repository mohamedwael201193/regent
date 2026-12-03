import { isChunkLoadError, RELOAD_TO_VERIFY } from '../lib/chunkError';
import { useEffect, useState } from 'react';
import { fetchRegisteredKey } from '../lib/chain';
import { TxLink } from './TxLink';

const WINDOW_TX = 'EAD8426709D5A5CF5F226EB46DB7340F34B4FAD98CD3045D3DCD6F824C47DD49';
const OLD_WINDOW_TX = '3844339BE0F9F7DD49B97BAA11533C066A26E6DB435020CC41FC940D2EE19000';
const OWNER = 'qor1wfn3fmdjpnkp4z9lp0u6gc7d0gsg328sqyvnj4';
interface Msg { signer: string; data: string; signature: string }
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const bytes = (data: string): Uint8Array => new TextEncoder().encode(`qorechain-msg-v1|qorechain-diana|${data}`);

export function OwnerMessages() {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [res, setRes] = useState<Record<number, string>>({});
  const [win, setWin] = useState('');
  useEffect(() => {
    fetch('/owner-commands.json').then((r) => r.json()).then((j: { messages: Msg[] }) => setMsgs(j.messages)).catch(() => setMsgs([]));
  }, []);
  const verify = async (i: number, tamper: boolean) => {
    const m = msgs[i];
    if (!m) return;
    setRes((r) => ({ ...r, [i]: 'Checking against the key on chain...' }));
    try {
      const key = await fetchRegisteredKey(m.signer);
      const data = tamper ? m.data.replace('"v":1', '"v":2') : m.data;
      const { pqcVerify } = await import('@qorechain/sdk');
      const ok = pqcVerify(unb64(key), bytes(data), unb64(m.signature));
      setRes((r) => ({ ...r, [i]: ok ? 'Valid: signed by the ML-DSA-87 key registered for identity 2\'s owner.' : 'Refused: the signature does not match this text.' }));
    } catch (e) {
      setRes((r) => ({ ...r, [i]: isChunkLoadError(e) ? RELOAD_TO_VERIFY : `Could not check: ${(e as Error).message}` }));
    }
  };
  const readWindow = async () => {
    setWin('Reading the window record from the chain...');
    try {
      const { fetchEvmWindow } = await import('@qorechain/sdk');
      const w = await fetchEvmWindow({ rest: `${location.origin}/api/rest`, address: OWNER });
      setWin(`Record: used ${String(w.usedTxs)} of ${String(w.maxTxs)} transactions, ${String(w.usedValue)} of ${String(w.maxValue)} uqor. Opened at ${String(w.openedHeight)}, expires at ${String(w.expiryHeight)}. Native transfers only. After that block the window is expired.`);
    } catch (e) {
      setWin(`Could not read it: ${(e as Error).message}`);
    }
  };
  return (
    <>
      <h2 style={{ fontSize: 20, fontWeight: 800, margin: '32px 0 12px' }}>Scoped EVM window and signed owner messages</h2>
      <p style={{ fontSize: 16, lineHeight: 1.6, opacity: 0.85 }}>
        Identity 2&apos;s owner (qor1wfn3...vyqnj4) opened a scoped EVM window at block 10999335 that expires at block 11016615 (17,280 blocks, about seven hours): 3 EVM transactions, 1 QOR in total, native transfers to one allowed address (Rent). The window transaction and the in-window transfer below are the proof. An earlier window (blocks 10997551 to 10997851) is kept as history. The owner key, run by the testnet operator (not signed personally by the owner), also signed two statements of those limits with its post-quantum key. They restate what is already on chain and carry no new approval. Check both yourself.
      </p>
      <p style={{ fontSize: 16 }}>Identity 3 (current, since 30 Nov 2026) has no EVM window and no signed owner statements yet. Everything on this page belongs to identity 2.</p>
      <p style={{ fontSize: 16 }}>Window transaction: <TxLink hash={WINDOW_TX} /> · earlier window: <TxLink hash={OLD_WINDOW_TX} /></p>
      <p style={{ fontSize: 16, wordBreak: 'break-all' }}>In-window EVM transfers of 0.01 QOR to Rent: <code>0xba237f073ede2ed968ff9f3fa19bd07221578f3b7a412db0acb9355288800cda</code> (current window), <code>0x871cd9a52bc300a864fb6967a7928481372967551fb17ca2478e6b0484231c0d</code> (earlier window)</p>
      <button type="button" onClick={readWindow} style={{ minHeight: 44, padding: '0 16px', cursor: 'pointer' }}>Read the window record from the chain</button>
      {win && <p role="status" style={{ fontSize: 16 }}>{win}</p>}
      {msgs.map((m, i) => {
        let text = '';
        try { text = (JSON.parse(m.data) as { text: string }).text; } catch { text = m.data; }
        return (
          <div key={i} style={{ margin: '14px 0', padding: 12, border: '1px solid rgba(255,255,255,0.15)', borderRadius: 10 }}>
            <div style={{ fontSize: 14 }}>{text}</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <button type="button" onClick={() => verify(i, false)} style={{ minHeight: 44, padding: '0 16px', cursor: 'pointer' }}>Verify signature</button>
              <button type="button" onClick={() => verify(i, true)} style={{ minHeight: 44, padding: '0 16px', cursor: 'pointer' }}>Change one character and verify</button>
            </div>
            {res[i] && <p role="status" style={{ fontSize: 16, margin: '8px 0 0' }}>{res[i]}</p>}
          </div>
        );
      })}
    </>
  );
}
