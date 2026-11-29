// pr2.mjs — PR2 grant semantics. Requires a FUNDED probe account.
// - grant SendAuthorization twice with different limits: the second must
//   REPLACE the first (read back via REST grants/granter).
// - one tx with 4 grants; one tx with 4 revokes.
// - grant with expiry 29 days; grant without expiry (record what the chain does).
// All grants are probe->probe-stranger (probe-only, small limits).
import { recordProbe, loadTeamAccount, cosmosTx, bankUqor, restGet, recordSpend } from '../lib.mjs';
import { toBech32 } from '@cosmjs/encoding';
import { randomBytes } from 'node:crypto';

async function main() {
  const { acc, address } = await loadTeamAccount('probe');
  const core = await import('@regent/core');
  const balance = await bankUqor(address);
  if (balance < 1_000_000n) {
    recordProbe({
      id: 'PR2', question: 'Grant semantics: replace, multi-grant, multi-revoke, expiry',
      procedure: 'funded probe account required',
      result: 'BLOCKED', txHashes: [],
      errorText: `probe balance ${balance} uqor < 1 QOR needed; faucet claim pending for ${address}`,
      decision: 'BLOCKED on funding; re-run after the faucet claim.',
      extra: { address, balanceUqor: balance.toString() },
    });
    return;
  }
  const stranger = toBech32('qor', randomBytes(20));
  const expiry29 = new Date(Date.now() + 29 * 24 * 3600 * 1000);
  const expiryFar = new Date('2026-12-17T00:00:00Z');
  const hashes = [];
  const out = {};
  // 1. Grant twice, different limits.
  const g1 = await cosmosTx(acc, [core.grantMsg(address, stranger, core.sendAuth(1_000_000n, [stranger]), expiryFar)], { gas: 400_000n, memo: 'regent-pr2-g1' });
  if (g1.admitted) { hashes.push(g1.hash); recordSpend({ qor: 0.04, why: 'PR2 grant #1', txHash: g1.hash }); }
  const g2 = await cosmosTx(acc, [core.grantMsg(address, stranger, core.sendAuth(2_000_000n, [stranger]), expiryFar)], { gas: 400_000n, memo: 'regent-pr2-g2' });
  if (g2.admitted) { hashes.push(g2.hash); recordSpend({ qor: 0.04, why: 'PR2 grant #2 (replace)', txHash: g2.hash }); }
  await new Promise((r) => setTimeout(r, 3000));
  const grantsAfter = await restGet(`/cosmos/authz/v1beta1/grants/granter/${address}`);
  const sendGrants = (grantsAfter?.grants ?? []).filter((g) => g.authorization?.['@type'] === '/cosmos.bank.v1beta1.SendAuthorization');
  out.replaceCheck = { sendGrantCount: sendGrants.length, limit: sendGrants[0]?.authorization?.spend_limit?.[0]?.amount ?? null };
  out.replaced = sendGrants.length === 1 && sendGrants[0]?.authorization?.spend_limit?.[0]?.amount === '2000000';
  // 2. One tx with 4 grants (different grantees to avoid overwrite).
  const four = [];
  for (let i = 0; i < 4; i++) {
    const grantee = toBech32('qor', randomBytes(20));
    four.push(core.grantMsg(address, grantee, core.sendAuth(100_000n, [grantee]), expiryFar));
  }
  const g4 = await cosmosTx(acc, four, { gas: 900_000n, memo: 'regent-pr2-4grants' });
  out.fourGrantTx = { admitted: g4.admitted, code: g4.code, hash: g4.hash ?? null };
  if (g4.admitted) { hashes.push(g4.hash); recordSpend({ qor: 0.09, why: 'PR2 4-grant tx', txHash: g4.hash }); }
  // 3. One tx with 4 revokes (revoke the 4 grants just made — need their
  // grantees, re-derived from the mined tx body).
  const tx4 = await restGet(`/cosmos/tx/v1beta1/txs/${g4.hash}`);
  const grantees = (tx4?.tx?.body?.messages ?? []).map((m) => m.grantee).filter(Boolean);
  let revokeRes = null;
  if (grantees.length === 4) {
    revokeRes = await cosmosTx(acc, grantees.map((g) => core.revokeMsg(address, g, '/cosmos.bank.v1beta1.SendAuthorization')), { gas: 900_000n, memo: 'regent-pr2-4revokes' });
    out.fourRevokeTx = { admitted: revokeRes.admitted, code: revokeRes.code, hash: revokeRes.hash ?? null };
    if (revokeRes.admitted) { hashes.push(revokeRes.hash); recordSpend({ qor: 0.09, why: 'PR2 4-revoke tx', txHash: revokeRes.hash }); }
  } else {
    out.fourRevokeTx = { skipped: `could not read 4 grantees back (got ${grantees.length})` };
  }
  // 4. Grant with 29-day expiry.
  const g29 = await cosmosTx(acc, [core.grantMsg(address, stranger, core.sendAuth(100_000n, [stranger]), expiry29)], { gas: 400_000n, memo: 'regent-pr2-29d' });
  out.expiry29d = { admitted: g29.admitted, code: g29.code, hash: g29.hash ?? null };
  if (g29.admitted) { hashes.push(g29.hash); recordSpend({ qor: 0.04, why: 'PR2 29-day grant', txHash: g29.hash }); }
  // 5. Grant WITHOUT expiry: MsgGrant with expiration unset.
  const { MsgGrant } = await import('cosmjs-types/cosmos/authz/v1beta1/tx');
  const noExpiry = {
    typeUrl: '/cosmos.authz.v1beta1.MsgGrant',
    value: MsgGrant.encode(MsgGrant.fromPartial({ granter: address, grantee: stranger, grant: { authorization: core.sendAuth(100_000n, [stranger]) } })).finish(),
  };
  const gNoExp = await cosmosTx(acc, [noExpiry], { gas: 400_000n, memo: 'regent-pr2-noexpiry' });
  out.noExpiry = { admitted: gNoExp.admitted, code: gNoExp.code, hash: gNoExp.hash ?? null, error: gNoExp.error ?? null };
  if (gNoExp.admitted && gNoExp.code === 0) { hashes.push(gNoExp.hash); recordSpend({ qor: 0.04, why: 'PR2 no-expiry grant (accepted)', txHash: gNoExp.hash }); }
  console.log(JSON.stringify(out, null, 2));
  const pass = out.replaced && out.fourGrantTx.code === 0 && (revokeRes?.code === 0 ?? false) && out.expiry29d.code === 0;
  recordProbe({
    id: 'PR2',
    question: 'Grant semantics: replace, multi-grant, multi-revoke, 29-day expiry, no expiry',
    procedure: 'grant SendAuth twice (1M then 2M uqor); 4-grant tx; 4-revoke tx; 29-day grant; no-expiry grant; read back via grants/granter',
    result: pass ? 'PASS' : 'PARTIAL',
    txHashes: hashes,
    errorText: pass ? '' : JSON.stringify(out),
    decision: pass
      ? 'Second grant replaces the first (single grant, 2,000,000 limit read back); 4-grant and 4-revoke txs mine; 29-day expiry accepted.'
      : 'Partial PR2 — see errorText for the failing leg; no-expiry behaviour is recorded as found (accepted or refused, whichever the chain did).',
    extra: out,
  });
}
main().catch((e) => {
  recordProbe({ id: 'PR2', question: 'Grant semantics', procedure: 'funded probe account', result: 'FAIL', txHashes: [], errorText: String(e?.message ?? e), decision: 'Probe crashed; fix and re-run.' });
  process.exit(1);
});
