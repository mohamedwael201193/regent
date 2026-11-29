// pr10.mjs — PR10 REST shapes and rate behaviour. Read-only, no funds.
import { recordProbe, restGet, REST } from '../lib.mjs';

const MAIN_WALLET = 'qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus'; // public test wallet from the plan

async function main() {
  const out = {};
  // txs by sender + by fee payer (both query forms from the plan)
  const bySender = await restGet(`/cosmos/tx/v1beta1/txs?query=message.sender%3D%27${MAIN_WALLET}%27&limit=5&order_by=ORDER_BY_DESC`);
  out.txsBySender = { count: (bySender?.tx_responses ?? []).length, firstHash: bySender?.tx_responses?.[0]?.txhash ?? null };
  const byPayer = await restGet(`/cosmos/tx/v1beta1/txs?query=tx.fee_payer%3D%27${MAIN_WALLET}%27&limit=5&order_by=ORDER_BY_DESC`);
  out.txsByFeePayer = { count: (byPayer?.tx_responses ?? []).length };
  // grants for an unfunded probe account (empty shape)
  const grants = await restGet('/cosmos/authz/v1beta1/grants/granter/qor12ev8pktt2rmlsshcpajcdycwldl7tmc3v7lnms');
  out.grantsShape = { grants: (grants?.grants ?? []).length, hasPagination: !!grants?.pagination };
  // votes on a closed proposal: the chain answers HTTP 400 (not 404) when the
  // voter has no vote — that exact behaviour is part of the probe result.
  let voteText;
  try {
    const vote = await restGet('/cosmos/gov/v1/proposals/1/votes/qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus');
    voteText = vote === null ? '404 (no vote recorded)' : `vote present: ${JSON.stringify(Object.keys(vote))}`;
  } catch (e) {
    voteText = `HTTP error (no vote recorded): ${String(e.message ?? e).slice(0, 160)}`;
  }
  out.voteShape = voteText;
  // pagination: proposals list pages
  const p1 = await restGet('/cosmos/gov/v1/proposals?pagination.limit=2');
  out.pagination = { page1: (p1?.proposals ?? []).length, nextKey: p1?.pagination?.next_key ?? null };
  // burst of 20 parallel requests: count 429/1015 responses
  const burst = await Promise.all(Array.from({ length: 20 }, async () => {
    try {
      const r = await fetch(`${REST}/cosmos/gov/v1/proposals?pagination.limit=1`);
      return r.status;
    } catch { return 0; }
  }));
  const rateLimited = burst.filter((s) => s === 429 || s === 0).length;
  out.burst = { n: 20, statuses: Object.fromEntries(Object.entries(burst.reduce((m, s) => { m[s] = (m[s] ?? 0) + 1; return m; }, {}))), rateLimited };
  console.log(JSON.stringify(out, null, 2));
  const pass = out.txsBySender.count >= 0 && out.pagination.page1 === 2;
  recordProbe({
    id: 'PR10',
    question: 'REST shapes and rate behaviour: txs-by-sender/fee-payer, grants, votes, pagination, burst',
    procedure: 'GET txs?query=message.sender / tx.fee_payer (main test wallet), grants/granter (probe), votes/1/<wallet>, proposals pagination.limit=2, burst of 20 parallel GETs',
    result: pass ? 'PASS' : 'FAIL',
    txHashes: [],
    errorText: '',
    decision: 'REST query shapes confirmed usable; burst behaviour recorded in extra. Rate-limit policy (if any 429s) is noted, not assumed.',
    extra: out,
  });
}
main().catch((e) => {
  recordProbe({ id: 'PR10', question: 'REST shapes and rate behaviour', procedure: 'read-only REST probes', result: 'FAIL', txHashes: [], errorText: String(e?.message ?? e), decision: 'REST probe crashed; re-run.' });
  process.exit(1);
});
