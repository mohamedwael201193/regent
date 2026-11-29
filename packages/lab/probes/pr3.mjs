// pr3.mjs — PR3 live vote on a natural proposal.
// If no proposal is in its voting period, PR3 stays OPEN (per the plan it is
// closed by the first natural vote in Phase 6). If one is open, the probe
// account (playing owner) grants itself a vote GenericAuthorization, then
// MsgExec(gov v1 MsgVote with metadata) and reads the vote back.
// Requires a FUNDED probe account with stake.
import { recordProbe, loadTeamAccount, cosmosTx, bankUqor, restGet, recordSpend } from '../lib.mjs';

async function main() {
  const core = await import('@regent/core');
  const open = await restGet('/cosmos/gov/v1/proposals?proposal_status=2&pagination.limit=5');
  const proposals = open?.proposals ?? [];
  if (proposals.length === 0) {
    recordProbe({
      id: 'PR3',
      question: 'Live vote: MsgExec(gov v1 MsgVote with metadata) on a natural proposal, read back',
      procedure: 'GET /cosmos/gov/v1/proposals?proposal_status=2',
      result: 'OPEN', txHashes: [],
      errorText: 'no proposal in voting period at probe time',
      decision: 'PR3 stays OPEN per the plan: it is closed by the first natural vote in Phase 6. The vote path (v1 MsgVote + metadata) is already proven by dispatch evidence; this probe re-runs when a proposal opens.',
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
      id: 'PR3', question: 'Live vote on a natural proposal',
      procedure: 'funded + staked probe account required',
      result: 'BLOCKED', txHashes: [],
      errorText: `open proposal ${proposals[0].id} exists, but probe balance ${balance} uqor, staked=${staked}; need >= 1 QOR + a delegation`,
      decision: 'BLOCKED on funding/stake; re-run after the faucet claim + PR7 delegation.',
      extra: { openProposalId: proposals[0].id, balanceUqor: balance.toString(), staked },
    });
    return;
  }
  const id = proposals[0].id;
  // Self-grant the vote power (probe plays both owner and agent for the probe).
  const g = await cosmosTx(acc, [core.grantMsg(address, address, core.genericAuth('/cosmos.gov.v1.MsgVote'), new Date('2026-12-17T00:00:00Z'))], { gas: 400_000n, memo: 'regent-pr3-vote-grant' });
  if (!g.admitted || g.code !== 0) throw new Error(`vote grant failed: ${JSON.stringify(g)}`);
  await new Promise((r) => setTimeout(r, 3000));
  const why = 'PR3 live vote: agent votes as the owner on a natural proposal, reasoning in metadata.';
  const metadata = core.buildVoteMetadata ? core.buildVoteMetadata('a'.repeat(64), why) : `regent1:${'a'.repeat(64)}|vote|${why}`;
  const vote = core.innerVote(address, BigInt(id), 'yes', metadata);
  const exec = core.execMsg(address, [vote]);
  const r = await cosmosTx(acc, [exec], { gas: 600_000n, memo: 'regent-pr3-vote' });
  if (!r.admitted || r.code !== 0) throw new Error(`vote exec failed: ${JSON.stringify(r)}`);
  recordSpend({ qor: 0.06, why: `PR3 vote on proposal ${id}`, txHash: r.hash });
  await new Promise((r2) => setTimeout(r2, 3000));
  const back = await restGet(`/cosmos/gov/v1/proposals/${id}/votes/${address}`);
  const recorded = back?.vote?.options?.[0]?.option === 1;
  const txBack = await restGet(`/cosmos/tx/v1beta1/txs/${r.hash}`);
  const metadataBack = JSON.stringify(txBack?.tx?.body?.messages ?? []).includes(metadata.slice(0, 40));
  console.log(JSON.stringify({ proposalId: id, voteTx: r.hash, recorded, metadataBack }, null, 2));
  recordProbe({
    id: 'PR3',
    question: 'Live vote on a natural proposal',
    procedure: `self-grant vote GenericAuthorization; MsgExec(gov v1 MsgVote, metadata) on proposal ${id}; read back votes/${id}/${address}`,
    result: recorded ? 'PASS' : 'PARTIAL',
    txHashes: [g.hash, r.hash],
    errorText: recorded ? '' : `vote not read back: ${JSON.stringify(back)?.slice(0, 200)}`,
    decision: recorded
      ? `Vote recorded for the owner on natural proposal ${id}; metadata read back from the tx: ${metadataBack}.`
      : 'Vote tx mined but the vote was not read back — see errorText; re-check the read path before claiming.',
    extra: { proposalId: id, recorded, metadataBack },
  });
}
main().catch((e) => {
  recordProbe({ id: 'PR3', question: 'Live vote on a natural proposal', procedure: 'open-proposal check + funded probe vote', result: 'FAIL', txHashes: [], errorText: String(e?.message ?? e), decision: 'Probe crashed; fix and re-run.' });
  process.exit(1);
});
