import { useCallback, useEffect, useState } from 'react';
import { TxLink } from './TxLink';
import { vaultUnlockedMnemonic } from '../lib/vault';
import { CHAIN_ID, REGENT_WATCH_URL } from '../lib/clientThread';
import { MANDATE_GATE, readOwnerGate, type OwnerGate } from '../lib/mandateGate';
import { qorexSignMessage, type QoreXNative } from '../lib/qorex';

/**
 * Post-quantum limits for any owner: bind this account to its ML-DSA-87 key in MandateGate,
 * then sign a payee list, a per-payment cap and a daily cap with that key. The contract checks
 * each signature with the pqcVerify precompile; Regent's host only relays (it pays the gas and
 * cannot change a byte without breaking the signature). Regent then refuses any payment outside
 * these limits, and refuses everything if it cannot read them (fail closed).
 */
interface Props {
  address: string;
  canSign: boolean;
  qorex?: QoreXNative;
  pqRegistered: boolean | null;
  payees: string[];
}

type Read = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ok'; gate: OwnerGate; payees: string[] };
interface Step { what: string; tx?: string; error?: string }

const QOR = 1_000_000n;
const toUqor = (q: string): bigint | null => {
  if (!/^\d+(\.\d{1,6})?$/.test(q.trim())) return null;
  const [w, f = ''] = q.trim().split('.');
  return BigInt(w) * QOR + BigInt((f + '000000').slice(0, 6));
};
const fmt = (u: bigint): string => {
  const w = u / QOR;
  const f = (u % QOR).toString().padStart(6, '0').replace(/0+$/, '');
  return f ? `${w}.${f}` : `${w}`;
};

async function post(path: string, body: unknown): Promise<{ status: number; j: Record<string, unknown> }> {
  const r = await fetch(`${REGENT_WATCH_URL}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(70_000) });
  return { status: r.status, j: ((await r.json().catch(() => ({}))) as Record<string, unknown>) ?? {} };
}

export function PqMandate({ address, canSign, qorex, pqRegistered, payees }: Props) {
  const [read, setRead] = useState<Read>({ state: 'loading' });
  const [perTx, setPerTx] = useState('0.05');
  const [daily, setDaily] = useState('0.2');
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);

  const load = useCallback(async () => {
    setRead({ state: 'loading' });
    try {
      const sdk = await import('@qorechain/sdk');
      const evm = sdk.qorToEvm(address);
      const acct = (await fetch(`/api/rest/qorechain/pqc/v1/account/${address}`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.json())) as { account?: { public_key?: string } };
      const gate = await readOwnerGate(evm, acct.account?.public_key ?? null);
      setRead({ state: 'ok', gate, payees: gate.payeesEvm.map((p) => sdk.evmToQor(p)) });
      // Start the form from the limits in force, so signing again changes only what the owner edits.
      if (gate.nonce > 0) {
        if (gate.perTxUqor > 0n) setPerTx(String(Number(gate.perTxUqor) / 1e6));
        if (gate.dailyUqor > 0n) setDaily(String(Number(gate.dailyUqor) / 1e6));
      }
    } catch (e) {
      setRead({ state: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, [address]);
  useEffect(() => void load(), [load]);

  async function sign(data: string): Promise<string> {
    if (qorex) {
      const s = await qorexSignMessage(qorex, address, data);
      return String(s.pq?.signature ?? '');
    }
    const mnemonic = vaultUnlockedMnemonic();
    if (!mnemonic) throw new Error('Unlock your key first.');
    const [sdk, qs] = await Promise.all([import('@qorechain/sdk'), import('@qorechain/qoresign')]);
    const acc = await sdk.deriveUnifiedAccount(mnemonic, 0);
    const hex = (h: string) => Uint8Array.from((h.replace(/^0x/, '').match(/../g) ?? []).map((b) => parseInt(b, 16)));
    const s = qs.signMessage({ chainId: CHAIN_ID, signer: address, data, classicalKey: { type: 'eth_secp256k1', privateKey: hex(acc.privateKey as string), publicKey: hex(acc.publicKey as string) }, pqKey: { secretKey: acc.pqc.secretKey } });
    return s.pq?.signature ?? '';
  }

  async function one(action: 'bind' | 'policy', extra: Record<string, unknown>, what: string): Promise<boolean> {
    const req = { owner: address, action, ...extra };
    const p = await post('/gate/prepare', req);
    if (p.status !== 200 || !p.j.ok) {
      setSteps((s) => [...s, { what, error: String(p.j.detail ?? p.j.reason ?? `HTTP ${p.status}`) }]);
      return false;
    }
    const sig = await sign(String(p.j.data));
    const r = await post('/gate/relay', { ...req, sig });
    if (!r.j.ok) {
      setSteps((s) => [...s, { what, error: String(r.j.detail ?? r.j.reason ?? `HTTP ${r.status}`), tx: r.j.tx ? String(r.j.tx) : undefined }]);
      return false;
    }
    setSteps((s) => [...s, { what, tx: String(r.j.tx) }]);
    return true;
  }

  async function run() {
    const pt = toUqor(perTx);
    const dl = toUqor(daily);
    if (!pt || !dl || pt <= 0n || dl < pt) {
      setSteps([{ what: 'Check the limits', error: 'Give a per-payment cap above 0 and a daily cap at least as large (QOR, up to 6 decimals).' }]);
      return;
    }
    if (payees.length === 0) {
      setSteps([{ what: 'Check the payees', error: 'Add at least one payee address in the box above.' }]);
      return;
    }
    setBusy(true);
    setSteps([]);
    try {
      if (read.state === 'ok' && !read.gate.bound) {
        if (!(await one('bind', {}, 'Bind this account to its ML-DSA-87 key (proof of possession)'))) return;
      }
      await one('policy', { payees, perTxUqor: pt.toString(), dailyUqor: dl.toString() }, `Sign ${payees.length} payee${payees.length === 1 ? '' : 's'}, ${fmt(pt)} QOR a payment, ${fmt(dl)} QOR a day`);
    } catch (e) {
      setSteps((s) => [...s, { what: 'Signing', error: e instanceof Error ? e.message : String(e) }]);
    } finally {
      setBusy(false);
      void load();
    }
  }

  const ready = (canSign || !!qorex) && pqRegistered === true;
  return (
    <div className="rg-card" data-testid="pq-mandate" style={{ padding: 20, marginTop: 20 }}>
      <h3 style={{ fontSize: 18, fontWeight: 800, margin: 0 }}>Post-quantum limits (MandateGate)</h3>
      <p style={{ margin: '6px 0 0', fontSize: 16, lineHeight: 1.55, color: '#3d434c', maxWidth: 680 }}>
        Optional, on top of the grant. Your ML-DSA-87 key signs the payee list and two caps into a contract on Diana; the contract checks the
        signature with QoreChain’s pqcVerify precompile. A classical key alone cannot change them. Regent refuses any payment outside these
        limits, and pays nothing at all if it cannot read them.
      </p>
      <div style={{ marginTop: 12, fontSize: 16, overflowWrap: 'anywhere' }} role="status" data-testid="pq-mandate-state">
        {read.state === 'loading' && 'Reading your mandate from MandateGate…'}
        {read.state === 'error' && <span style={{ color: '#a92e26' }}>Could not read MandateGate ({read.message}). Regent fails closed: it pays nothing for you until it can read it.</span>}
        {read.state === 'ok' && !read.gate.bound && 'Not bound yet: today the grant alone sets your limits.'}
        {read.state === 'ok' && read.gate.bound && read.gate.nonce === 0 && 'Bound to your ML-DSA-87 key; no limits signed yet.'}
        {read.state === 'ok' && read.gate.bound && read.gate.nonce > 0 && (
          <span>
            In force (change #{read.gate.nonce}{read.gate.keyMatchesChain ? ', bound to the key x/pqc holds for you' : ', but bound to a key that is not your current one, so Regent ignores it'}):{' '}
            <strong>{fmt(read.gate.perTxUqor)} QOR a payment, {fmt(read.gate.dailyUqor)} QOR a day</strong>, to {read.payees.join(', ')}.
          </span>
        )}
      </div>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 14, alignItems: 'flex-end' }}>
        <label style={{ fontSize: 16, fontWeight: 600 }}>
          Per payment (QOR)
          <input className="rg-input rg-input--mono" style={{ display: 'block', marginTop: 6, width: 150 }} value={perTx} onChange={(e) => setPerTx(e.target.value)} inputMode="decimal" aria-label="Per-payment cap in QOR" />
        </label>
        <label style={{ fontSize: 16, fontWeight: 600 }}>
          Per day (QOR)
          <input className="rg-input rg-input--mono" style={{ display: 'block', marginTop: 6, width: 150 }} value={daily} onChange={(e) => setDaily(e.target.value)} inputMode="decimal" aria-label="Daily cap in QOR" />
        </label>
        <button className="rg-btn rg-btn--accent" onClick={() => void run()} disabled={busy || !ready || read.state === 'loading'} data-testid="pq-mandate-sign">
          {busy ? 'Signing and relaying…' : read.state === 'ok' && !read.gate.bound ? 'Bind key and sign limits' : 'Sign these limits'}
        </button>
      </div>
      <p style={{ margin: '10px 0 0', fontSize: 16, color: '#4b5563' }}>
        Payees: the list in the box above. {!ready && (pqRegistered === false ? 'Register your post-quantum key first (step 1).' : 'Unlock your key or connect QoreX first.')}{' '}
        Contract <span className="rg-mono" style={{ fontSize: 14 }}>{MANDATE_GATE.slice(0, 10)}…</span>; Regent’s relayer pays the gas.
      </p>
      {steps.length > 0 && (
        <ol style={{ margin: '12px 0 0', paddingLeft: 20, fontSize: 16, lineHeight: 1.6, overflowWrap: 'anywhere' }} data-testid="pq-mandate-steps">
          {steps.map((s, i) => (
            <li key={i}>
              {s.what}: {s.tx ? <TxLink hash={s.tx} /> : null} {s.error ? <span style={{ color: '#a92e26' }}>{s.error}</span> : s.tx ? <span style={{ color: '#1f7a4d' }}>done on chain</span> : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
