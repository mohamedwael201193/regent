// pr-meta.mjs — PR-META vote metadata and memo length limits.
// The design total is 72 + 1 + 4 + 1 + 150 = 228 chars, below the SDK default
// cap of 255. To MEASURE the live cap, this probe broadcasts a MsgExec(gov v1
// MsgVote) with metadata of 255 and then 256 chars on an OPEN proposal. An
// inactive proposal usually answers "inactive proposal" before the metadata
// is checked, so if no proposal is open (or both answer "inactive proposal")
// the measurement defers to the first open proposal. Until measured, never
// exceed 228. Requires a FUNDED + staked probe account with a vote grant.
import { recordProbe, loadTeamAccount, cosmosTx, bankUqor, restGet, recordSpend } from '../lib.mjs';

async function main() {
  const core = await import('@regent/core');
  const open = await restGet('/cosmos/gov/v1/proposals?proposal_status=2&pagination.limit=5');
  const proposals = open?.proposals ?? [];
  if (proposals.length === 0) {
    recordProbe({
      id: 'PR-META',
      question: 'Vote metadata live cap: 255 vs 256 chars on an open proposal',
      procedure: 'GET /cosmos/gov/v1/proposals?proposal_status=2',
      result: 'OPEN', txHashes: [],
      errorText: 'no proposal in voting period at probe time',
      decision: 'Deferred to the first open proposal. Until measured, MAX_VOTE_METADATA stays 228 (the design total) and no vote metadata exceeds it.',
      extra: { openProposals: 0 },
    });
    return;
  }
  const { acc, address } = await loadTeamAccount('probe');
  const balance = await bankUqor(address);
  const dels = await restGet(`/cosmos/staking/v1beta1/delegations/${address}`);
  const staked = (dels?.delegation_responses ?? []).length > 0;
  if (balance < 1_000_000n || !staked) {
    recordProbe({
      id: 'PR-META', question: 'Vote metadata live cap',
      procedure: 'funded + staked probe account required',
      result: 'BLOCKED', txHashes: [],
      errorText: `open proposal ${proposals[0].id} exists, but probe balance ${balance} uqor, staked=${staked}`,
      decision: 'BLOCKED on funding/stake; re-run after the faucet claim + PR7 delegation.',
      extra: { openProposalId: proposals[0].id, balanceUqor: balance.toString(), staked },
    });
    return;
  }
  const id = proposals[0].id;
  const g = await cosmosTx(acc, [core.grantMsg(address, address, core.genericAuth('/cosmos.gov.v1.MsgVote'), new Date('2026-12-17T00:00:00Z'))], { gas: 400_000n, memo: 'regent-prmeta-grant' });
  if (!g.admitted || g.code !== 0) throw new Error(`vote grant failed: ${JSON.stringify(g)}`);
  await new Promise((r) => setTimeout(r, 3000));
  const out = { proposalId: id };
  for (const len of [255, 256]) {
    const meta = 'x'.repeat(len);
    const vote = core.innerVote(address, BigInt(id), 'abstain', meta);
    const exec = core.execMsg(address, [vote]);
    const r = await cosmosTx(acc, [exec], { gas: 600_000n, memo: `regent-prmeta-${len}` });
    out[`len${len}`] = { admitted: r.admitted, code: r.code, hash: r.hash ?? null, error: r.error ?? null, rawLogHead: (r.rawLog ?? '').slice(0, 200) };
    if (r.admitted) recordSpend({ qor: 0.06, why: `PR-META vote metadata ${len} chars`, txHash: r.hash });
    await new Promise((r2) => setTimeout(r2, 3000));
  }
  console.log(JSON.stringify(out, null, 2));
  const ok255 = out.len255.admitted && out.len255.code === 0;
  const refused256 = !out.len256.admitted || out.len256.code !== 0;
  const inactive = JSON.stringify(out).includes('inactive proposal');
  recordProbe({
    id: 'PR-META',
    question: 'Vote metadata live cap: 255 vs 256 chars on an open proposal',
    procedure: `MsgExec(gov v1 MsgVote) with metadata 255 then 256 chars on open proposal ${id}`,
    result: ok255 && refused256 ? 'PASS' : inactive ? 'OPEN' : 'PARTIAL',
    txHashes: [out.len255.hash, out.len256.hash].filter(Boolean),
    errorText: ok255 && refused256 ? '' : JSON.stringify(out),
    decision: ok255 && refused256
      ? 'Live cap measured: 255 chars accepted, 256 refused. Set MAX_VOTE_METADATA to 255.'
      : inactive
        ? 'Both lengths answered "inactive proposal" — the cap was not revealed; defer to the next open proposal.'
        : 'Unexpected combination — see errorText; do not set MAX_VOTE_METADATA from this run.',
    extra: out,
  });
}
main().catch((e) => {
  recordProbe({ id: 'PR-META', question: 'Vote metadata live cap', procedure: 'open-proposal vote with 255/256-char metadata', result: 'FAIL', txHashes: [], errorText: String(e?.message ?? e), decision: 'Probe crashed; fix and re-run.' });
  process.exit(1);
});
