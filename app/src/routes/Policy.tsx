import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { GrantCard } from '../components/GrantCard';
import { Tag } from '../components/bits';
import { TxLink } from '../components/TxLink';
import { buildPolicyMemo } from '../lib/memo';
import { parsePolicy, policyHash } from '../lib/policy';
import { POLICY_MD } from '../lib/policyText';
import { useSnapshot } from '../lib/useSnapshot';



export function Policy() {
  const { data } = useSnapshot();
  const [hash, setHash] = useState('');
  const [edited, setEdited] = useState(POLICY_MD);
  const [editedHash, setEditedHash] = useState('');
  const parsed = parsePolicy(POLICY_MD);

  useEffect(() => {
    policyHash(parsed).then(setHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    policyHash(parsePolicy(edited)).then(setEditedHash);
  }, [edited]);

  const grantTx = data?.claims.find((c) => c.kind === 'grant');
  const memoMatches = grantTx?.memo?.startsWith('regent-policy:v1:') ?? false;

  return (
    <div>
      <h1 style={{ fontSize: 32, fontWeight: 800, margin: '0 0 6px' }}>Policy</h1>
      <p style={{ color: '#3d434c', fontSize: 17, lineHeight: 1.6, maxWidth: 680 }}>
        The mandate, in words the owner writes and the agent reads. The front-matter
        compiles into grants; the whole document hashes to one line that new grants
        signed from this console carry in the memo of the owner's hybrid-signed grant
        transaction. The recorded grant carried no memo, so nothing is anchored on
        chain yet.
      </p>

      <div className="rg-card" style={{ padding: 20, marginTop: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <h2 style={{ fontSize: 18, fontWeight: 800, margin: 0 }}>policy.md · version 1</h2>
          <Tag kind="RECORDED" title="The policy as recorded in the repo" />
        </div>
        <pre className="rg-mono" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 13, lineHeight: 1.7, background: '#F6F4EF', padding: 16, borderRadius: 12, marginTop: 14 }}>
          {POLICY_MD}
        </pre>
        <p className="rg-mono" style={{ fontSize: 13, overflowWrap: 'anywhere', margin: '14px 0 0' }}>
          policyHash: {hash || 'computing…'}
          <br />
          memo: {hash ? buildPolicyMemo(hash) : '…'}
        </p>
        {grantTx && (
          <p style={{ margin: '12px 0 0' }}>
            Recorded grant: <TxLink hash={grantTx.hash} /> · memo prefix{' '}
            {memoMatches ? (
              <strong style={{ color: '#1F9D6B' }}>matches the grant transaction</strong>
            ) : (
              'the recorded grant carried no memo — so this grant does not anchor the policy hash on chain'
            )}
            <br />
            <span style={{ color: '#6b7280', fontSize: 13 }}>
              Grants signed from this console carry <span className="rg-mono">regent-policy:v1:&lt;hash&gt;</span> in the memo.
              Anyone recomputes the hash from policy.md and compares.
            </span>
          </p>
        )}
      </div>

      <h2 style={{ fontSize: 20, fontWeight: 800, margin: '32px 0 4px' }}>Compiled grants</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16, marginTop: 12 }}>
        {(data?.grants ?? []).map((g) => (
          <GrantCard key={g.kind} title={g.kind === 'send' ? 'Pay' : g.kind === 'stake' ? 'Stake' : g.kind === 'claim' ? 'Claim rewards' : 'Vote'} sentence={g.sentence} tag="RECORDED" tone="ok" />
        ))}
      </div>

      <h2 style={{ fontSize: 20, fontWeight: 800, margin: '32px 0 4px' }}>Edit and recompile</h2>
      <p style={{ color: '#3d434c', margin: '0 0 12px' }}>
        Change a clause, any other line of the prose, or a front-matter value and watch the hash change. A changed hash
        means a different mandate — the owner must sign a new grant transaction before
        it takes effect. Comments in the front-matter and trailing blank lines are ignored before hashing, so they don't move it.
        Signing here needs the owner key unlocked in{' '}
        <Link to="/owner">the owner console</Link>.
      </p>
      <textarea
        className="rg-input rg-input--mono"
        rows={14}
        value={edited}
        onChange={(e) => setEdited(e.target.value)}
        aria-label="Edit the policy"
      />
      <p className="rg-mono" style={{ fontSize: 13, overflowWrap: 'anywhere', marginTop: 10 }}>
        edited policyHash: {editedHash || 'computing…'}
        {editedHash && hash && editedHash !== hash && (
          <span style={{ color: '#C98A12' }}> · differs from the recorded mandate — re-grant to apply</span>
        )}
        {editedHash && hash && editedHash === hash && <span style={{ color: '#1F9D6B' }}> · matches the recorded mandate</span>}
      </p>

      <h2 style={{ fontSize: 20, fontWeight: 800, margin: '32px 0 4px' }}>Version history</h2>
      <p style={{ color: '#3d434c', lineHeight: 1.7 }}>
        Version 1 — 28 Nov 2026. The first mandate: 5 QOR payment budget, 20 QOR stake
        cap, one validator (Graviton), expiry 17 Dec 2026. No earlier version exists;
        the history is short on purpose.
      </p>
    </div>
  );
}
