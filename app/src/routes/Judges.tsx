import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Tag } from '../components/bits';
import { TxLink } from '../components/TxLink';
import { fetchBackendFeed } from '../lib/backend';
import { fetchTx } from '../lib/chain';
import { useSnapshot } from '../lib/useSnapshot';
import { OwnerMessages } from '../components/OwnerMessages';

interface Recheck {
  state: 'idle' | 'checking' | 'pass' | 'fail';
  detail: string;
}

// Measured on chain: 239,997 uqor in fees over 7 agent executions on 29 Nov 2026.
const MEASURED_FEE_QOR = 0.034;

export function Judges() {
  const { data, tag } = useSnapshot();
  const [checks, setChecks] = useState<Record<string, Recheck>>({});
  const [mcp, setMcp] = useState<Recheck>({ state: 'idle', detail: '' });

  // Re-check a claim against the chain. Primary path: the Render monitor
  // feed (https://regent-monitor-api.onrender.com/feed), which re-verifies
  // every claim live against the testnet REST and returns the on-chain code
  // + height + verbatim raw log per claim. The old path — fetchTx through
  // the Vercel /api/rest proxy — 404s in production (platform NOT_FOUND),
  // so all three re-checks failed live with "REST 404" even though the
  // explorer proves the transactions exist. Fallback: fetchTx (works once
  // the /api/rest-proxy routing lands, and in local dev against the chain).
  const recheck = async (hash: string, expectedCode: number) => {
    setChecks((c) => ({ ...c, [hash]: { state: 'checking', detail: 'Re-verifying the transaction against the chain…' } }));
    // Primary path: ask the chain's REST (through the app's proxy) directly.
    try {
      const tx = await fetchTx(hash);
      const memo = tx.memo ? ` · memo “${tx.memo.slice(0, 60)}${tx.memo.length > 60 ? '…' : ''}”` : '';
      if (tx.code === expectedCode) {
        setChecks((c) => ({ ...c, [hash]: { state: 'pass', detail: `code ${tx.code} as claimed · height ${tx.height} · read from the chain just now${memo}` } }));
      } else {
        setChecks((c) => ({ ...c, [hash]: { state: 'fail', detail: `chain says code ${tx.code}, claim says ${expectedCode} — mismatch` } }));
      }
      return;
    } catch {
      // fall back to the monitor feed below
    }
    const feed = await fetchBackendFeed();
    const claim = feed?.claims.find((c) => c.hash.toUpperCase() === hash.toUpperCase());
    if (claim && claim.onChainCode !== null) {
      const memo = claim.memo ? ` · memo “${claim.memo.slice(0, 60)}${claim.memo.length > 60 ? '…' : ''}”` : '';
      if (claim.onChainCode === expectedCode) {
        setChecks((c) => ({
          ...c,
          [hash]: { state: 'pass', detail: `code ${claim.onChainCode} as claimed · height ${claim.height ?? '—'} · re-verified by the monitor feed (the app could not reach the chain directly)${memo}` },
        }));
      } else {
        setChecks((c) => ({
          ...c,
          [hash]: { state: 'fail', detail: `chain says code ${claim.onChainCode}, claim says ${expectedCode} — mismatch` },
        }));
      }
      return;
    }
    try {
      const tx = await fetchTx(hash);
      if (tx.code === expectedCode) {
        setChecks((c) => ({
          ...c,
          [hash]: { state: 'pass', detail: `code ${tx.code} as claimed · height ${tx.height} · memo “${tx.memo.slice(0, 60)}${tx.memo.length > 60 ? '…' : ''}”` },
        }));
      } else {
        setChecks((c) => ({
          ...c,
          [hash]: { state: 'fail', detail: `chain says code ${tx.code}, claim says ${expectedCode} — mismatch` },
        }));
      }
    } catch (e) {
      setChecks((c) => ({ ...c, [hash]: { state: 'fail', detail: `Could not fetch the transaction: ${e instanceof Error ? e.message : String(e)}` } }));
    }
  };

  const claims = data?.claims ?? [];
  const stats = data?.stats;
  const ids = data?.identity;

  return (
    <div>
      <h1 style={{ fontSize: 32, fontWeight: 800, margin: '0 0 6px' }}>Proof</h1>
      <p style={{ color: '#3d434c', fontSize: 17, lineHeight: 1.6, maxWidth: 680 }}>
        Everything below is checkable. Each Re-check button asks the chain's REST
        endpoint for that transaction and compares its result code with the claim.
      </p>

      <h2 style={{ fontSize: 20, fontWeight: 800, margin: '28px 0 12px' }}>Recorded health, re-checked against the chain</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
        {[
          ['Agent float', `${data?.numbers.agentFloatQor ?? 3} QOR (about ${Math.floor((data?.numbers.agentFloatQor ?? 3) / MEASURED_FEE_QOR)} executions at the measured fee of about ${MEASURED_FEE_QOR} QOR)`, 'RECORDED'],
          ['Grants present', 'Identity 3 owner: 4 of 4 powers, one hybrid-signed tx (30 Nov 2026), expiring 17 Dec 2026', 'RECORDED'],
          ['Last heartbeat', 'Identity 3 heartbeat anchors, 30 Nov 2026 (live check on /api/health)', 'RECORDED'],
          ['Outside activity', `${stats?.outsidePayees ?? 0} outside payees · ${stats?.outsideAttackers ?? 0} outside attackers`, 'RECORDED'],
        ].map(([label, value, t]) => (
          <div key={label} className="rg-card" style={{ padding: 16 }}>
            <p style={{ margin: '0 0 4px', fontSize: 13, color: '#6b7280' }}>{label}</p>
            <p style={{ margin: 0, fontWeight: 700, fontSize: 15, lineHeight: 1.5 }}>{value}</p>
            <div style={{ marginTop: 8 }}>
              <Tag kind={t as 'RECORDED'} />
            </div>
          </div>
        ))}
      </div>
      <p style={{ color: '#6b7280', fontSize: 14, marginTop: 10 }}>
        <Tag kind={tag} /> These are recorded figures from the 30 Nov 2026 snapshot.
        The claim proofs below come from the monitor feed, a recorded snapshot
        (the landing page shows when it was last re-checked); this page does not
        re-query the chain by itself. If the feed is unreachable the recorded
        values stay, honestly labelled. Outside activity is zero right now and
        is printed as zero — it is not hidden.
      </p>

      <h2 style={{ fontSize: 20, fontWeight: 800, margin: '32px 0 12px' }}>Claim to transaction</h2>
      <p style={{ margin: '0 0 12px', fontSize: 13, color: '#6b7280', lineHeight: 1.6 }}>
        Each transaction link opens the explorer on Mainnet by default; click Testnet once in the explorer header and it
        stays for that browser.
      </p>
      <div style={{ display: 'grid', gap: 12 }}>
        {claims.map((c) => {
          const check = checks[c.hash];
          return (
            <article key={c.hash} className={`rg-card ${c.kind === 'refused' ? 'rg-card--refused' : ''}`} style={{ padding: 18 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                <div style={{ flex: '1 1 320px' }}>
                  <p style={{ margin: '0 0 4px', fontWeight: 700, lineHeight: 1.5 }}>{c.label}</p>
                  <p className="rg-mono" style={{ margin: '0 0 8px', fontSize: 12, color: '#6b7280' }}>
                    {c.identity === 'first' ? 'identity 1 (history) · ' : c.identity === 'earlier' ? 'identity 2 (history) · ' : c.identity === 'current' ? 'identity 3 (current) · ' : ''}
                    expected code {c.code} · recorded {c.recorded}
                    {c.memo ? ` · memo “${c.memo}”` : ''}
                  </p>
                  <TxLink hash={c.hash} />
                  {c.kind === 'grant' && !c.memo && c.identity !== 'current' && (
                    <p style={{ margin: '8px 0 0', fontSize: 13, color: '#6b7280', lineHeight: 1.6 }}>
                      The recorded grant carried no memo. New grants signed from this console carry the policy hash in the
                      memo — the hash is computed on the <Link to="/policy" style={{ display: 'inline-block', minHeight: 44, lineHeight: '44px' }}>Policy page</Link>.
                    </p>
                  )}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end' }}>
                  <Tag kind="RECORDED" title="Mined transaction, re-checkable" />
                  <button
                    className="rg-btn rg-btn--ghost rg-btn--sm"
                    onClick={() => void recheck(c.hash, c.code)}
                    disabled={check?.state === 'checking'}
                    data-testid={`recheck-${c.hash.slice(0, 8)}`}
                  >
                    {check?.state === 'checking' ? 'Checking…' : 'Re-check now'}
                  </button>
                </div>
              </div>
              {check && check.state !== 'idle' && (
                <p
                  role="status"
                  style={{
                    margin: '12px 0 0',
                    fontSize: 14,
                    color: check.state === 'pass' ? '#14663f' : check.state === 'fail' ? '#a92e26' : '#3d434c',
                  }}
                >
                  {check.state === 'pass' ? '✓ Matches the claim. ' : check.state === 'fail' ? '✗ Does not match. ' : ''}
                  {check.detail}
                </p>
              )}
            </article>
          );
        })}
      </div>

      <OwnerMessages />

      <h2 style={{ fontSize: 20, fontWeight: 800, margin: '32px 0 12px' }}>What it does, in five lines</h2>
      <ol style={{ lineHeight: 1.9, paddingLeft: 22 }}>
        <li>An AI agent with its own ML-DSA-87 key does the owner's on-chain chores.</li>
        <li>The owner grants it four native authz powers as written, capped and expiring. All four are on chain today, in one transaction signed with the identity 3 owner key, which the team created and ran on the testnet (30 Nov 2026), expiring 17 Dec 2026. Identity 2's grants and identity 1's single 0.1 QOR send-only grant stay below as history.</li>
        <li>Every decision is signed and hash-chained. The identity 3 owner's grant transaction carries the policy hash in its memo, so anyone can recompute it from the policy text and compare. Identity 1's grant carried no memo.</li>
        <li>A stolen key or an injected instruction is refused by the chain, on chain, with a hash.</li>
        <li>There is no contract, no vault, no relayer in the trust path.</li>
      </ol>

      <h2 style={{ fontSize: 20, fontWeight: 800, margin: '28px 0 12px' }}>Checklist against the asks</h2>
      <ul style={{ lineHeight: 1.9, paddingLeft: 22 }}>
        <li style={{ overflowWrap: 'anywhere' }}>
          Testnet addresses, identity 3 (current, since 30 Nov 2026): owner{' '}
          <code className="rg-mono">{ids?.current.owner ?? 'qor17svwqrwp4ctw2d3mlvmeewwvgye7p5pem802ec'}</code> · agent{' '}
          <code className="rg-mono">{ids?.current.agent ?? 'qor1tgrjesskedfhrxlycm8mwawsnwyyk6gmpysxq2'}</code>
        </li>
        <li style={{ overflowWrap: 'anywhere' }}>
          Identity 2, history only (29 to 30 Nov 2026; its keys were not available on any machine we had): owner{' '}
          <code className="rg-mono">{ids?.earlier.owner ?? 'qor1wfn3fmdjpnkp4z9lp0u6gc7d0gsg328sqyvnj4'}</code> · agent{' '}
          <code className="rg-mono">{ids?.earlier.agent ?? 'qor1t4sruezfzpwt569tc6xwk8yc6es6ly4qel6gc9'}</code>. Every claim marked
          “identity 2” below was signed by it. Identity 1 (owner <code className="rg-mono">{ids?.first?.owner ?? 'qor1wkgs47fhavnr7kewyspj3vlx8yx34kq40guwle'}</code>) is older history, marked “identity 1”.
        </li>
      </ul>

      <h2 style={{ fontSize: 20, fontWeight: 800, margin: '32px 0 12px' }}>Agent tools (MCP), the official QoreChain kit</h2>
      <p style={{ lineHeight: 1.7, color: '#3d434c', marginTop: 0 }}>
        The chain&rsquo;s read tools are also served, read-only, by the official{' '}
        <code className="rg-mono">@qorechain/mcp</code> 0.1.1 server at <code className="rg-mono">/api/mcp</code>: twelve
        working tools — blocks, transactions, accounts, validators, staking tiers, hybrid-signature status, contract reads,
        fee estimates, simulation, search, prepare_transfer — plus two honest not-available stubs, and transfers come back
        unsigned. It cannot sign, hold a key or broadcast. Every write goes through Regent&rsquo;s own grants, so the chain,
        not the model, decides what is allowed.
      </p>
      <div className="rg-card" style={{ padding: 16 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            className="rg-btn"
            onClick={async () => {
              setMcp({ state: 'checking', detail: '' });
              try {
                const res = await fetch('/api/mcp/healthz', { headers: { accept: 'application/json' } });
                const body = (await res.json()) as { status?: string };
                setMcp({ state: res.ok ? 'pass' : 'fail', detail: `${res.status} ${body.status ?? ''}`.trim() });
              } catch (err) {
                setMcp({ state: 'fail', detail: err instanceof Error ? err.message : String(err) });
              }
            }}
            disabled={mcp.state === 'checking'}
          >
            {mcp.state === 'checking' ? 'Checking…' : 'Check the endpoint'}
          </button>
          <code className="rg-mono" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>
            curl -s https://regent-app-six.vercel.app/api/mcp/healthz
          </code>
          {mcp.state === 'pass' && <span style={{ color: '#15803d', fontSize: 13 }}>live: {mcp.detail}</span>}
          {mcp.state === 'fail' && <span style={{ color: '#b91c1c', fontSize: 13 }}>not answering: {mcp.detail}</span>}
        </div>
        <p style={{ margin: '10px 0 0', fontSize: 13, color: '#6b7280', lineHeight: 1.6 }}>
          Tools: get_chain_info, get_block, get_transaction, get_address_info, get_pq_status, get_validators,
          get_staking_tiers, search, read_contract, estimate_fee, simulate_tx, prepare_transfer (returns an unsigned
          transfer), plus get_token_holders and request_faucet, which answer &ldquo;not available&rdquo; honestly rather
          than guessing. Connect a client with{' '}
          <code className="rg-mono">{'{"mcpServers":{"qorechain":{"url":"https://regent-app-six.vercel.app/api/mcp"}}}'}</code>.
        </p>
      </div>

      <h2 style={{ fontSize: 20, fontWeight: 800, margin: '28px 0 12px' }}>Outside activity</h2>
      <p style={{ lineHeight: 1.7, color: '#3d434c' }}>
        Outside payees paid: <strong>{stats?.outsidePayees ?? 0}</strong> · outside attackers
        enrolled: <strong>{stats?.outsideAttackers ?? 0}</strong> · natural votes on
        chain-team proposals: recorded in the agent feed · outside granters:{' '}
        <strong>0</strong>. Zero is printed as zero. No outside agents are enrolled.
      </p>
    </div>
  );
}
