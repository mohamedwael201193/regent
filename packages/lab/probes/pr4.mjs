// pr4.mjs — PR4 feegrant with a hybrid agent.
// Owner (probe account, playing owner) MsgGrantAllowance (BasicAllowance,
// spend_limit 1,000,000 uqor) to the AGENT account; the agent then sends a tx
// with fee granter=owner. PASS iff the agent's balance does not move for fees
// (owner pays) and the tx mines. Requires FUNDED probe + agent accounts.
import { recordProbe, loadTeamAccount, cosmosTx, bankUqor, recordSpend, restGet } from '../lib.mjs';

async function main() {
  const { acc: ownerAcc, address: owner } = await loadTeamAccount('probe');
  const { acc: agentAcc, address: agent } = await loadTeamAccount('agent');
  const core = await import('@regent/core');
  const { MsgGrantAllowance } = await import('cosmjs-types/cosmos/feegrant/v1beta1/tx');
  const { BasicAllowance } = await import('cosmjs-types/cosmos/feegrant/v1beta1/feegrant');
  const ownerBal = await bankUqor(owner);
  const agentBal = await bankUqor(agent);
  if (ownerBal < 2_000_000n || agentBal < 100_000n) {
    recordProbe({
      id: 'PR4', question: 'Feegrant with a hybrid agent: owner pays, agent pays 0',
      procedure: 'funded probe (owner) + agent accounts required',
      result: 'BLOCKED', txHashes: [],
      errorText: `owner ${ownerBal} uqor, agent ${agentBal} uqor; need owner >= 2 QOR and agent >= 0.1 QOR; faucet claims pending for ${owner} and ${agent}`,
      decision: 'BLOCKED on funding; re-run after the faucet claims.',
      extra: { owner, agent, ownerBalUqor: ownerBal.toString(), agentBalUqor: agentBal.toString() },
    });
    return;
  }
  const hashes = [];
  // 1. Owner grants the feegrant allowance.
  const allowance = {
    typeUrl: '/cosmos.feegrant.v1beta1.MsgGrantAllowance',
    value: MsgGrantAllowance.encode(MsgGrantAllowance.fromPartial({
      granter: owner,
      grantee: agent,
      allowance: {
        typeUrl: '/cosmos.feegrant.v1beta1.BasicAllowance',
        value: BasicAllowance.encode(BasicAllowance.fromPartial({
          spendLimit: [{ denom: 'uqor', amount: '1000000' }],
          expiration: { seconds: 1797465600n, nanos: 0 },
        })).finish(),
      },
    })).finish(),
  };
  const g = await cosmosTx(ownerAcc, [allowance], { gas: 400_000n, memo: 'regent-pr4-feegrant' });
  if (!g.admitted || g.code !== 0) throw new Error(`feegrant grant failed: ${JSON.stringify(g)}`);
  hashes.push(g.hash);
  recordSpend({ qor: 0.04, why: 'PR4 feegrant allowance', txHash: g.hash });
  await new Promise((r) => setTimeout(r, 3000));
  // 2. Agent sends 1 uqor to self with fee granter=owner.
  const before = await bankUqor(agent);
  const send = { typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: (await import('cosmjs-types/cosmos/bank/v1beta1/tx')).MsgSend.encode((await import('cosmjs-types/cosmos/bank/v1beta1/tx')).MsgSend.fromPartial({ fromAddress: agent, toAddress: agent, amount: [{ denom: 'uqor', amount: '1' }] })).finish() };
  const r = await cosmosTx(agentAcc, [send], { gas: 400_000n, memo: 'regent-pr4-agent-tx', feeGranter: owner });
  if (!r.admitted || r.code !== 0) throw new Error(`agent tx with feegrant failed: ${JSON.stringify(r)}`);
  hashes.push(r.hash);
  await new Promise((r2) => setTimeout(r2, 3000));
  const after = await bankUqor(agent);
  const feePaidByAgent = before - after - 0n; // self-send of 1 uqor nets 0; any drop is the fee
  // Self-send: balance change should be 0 if the owner paid the fee.
  const agentPaidZero = after === before;
  const grantBack = await restGet(`/cosmos/feegrant/v1beta1/allowance/${owner}/${agent}`);
  console.log(JSON.stringify({ grantTx: g.hash, agentTx: r.hash, agentBefore: before.toString(), agentAfter: after.toString(), agentPaidZero, allowanceLeft: grantBack?.allowance?.allowance?.spend_limit?.[0]?.amount ?? null }, null, 2));
  recordProbe({
    id: 'PR4',
    question: 'Feegrant with a hybrid agent: owner pays, agent pays 0',
    procedure: 'owner MsgGrantAllowance (BasicAllowance 1,000,000 uqor) to agent; agent self-send with fee granter=owner; compare agent balance before/after',
    result: agentPaidZero ? 'PASS' : 'FAIL',
    txHashes: hashes,
    errorText: agentPaidZero ? '' : `agent balance moved ${before} -> ${after} (fee not covered by feegrant)`,
    decision: agentPaidZero
      ? 'Feegrant works with a hybrid agent: the agent tx mined and the agent balance did not move — the owner paid the fee.'
      : 'Feegrant did NOT cover the agent fee — the agent fee-float fallback applies; see errorText.',
    extra: { agentBeforeUqor: before.toString(), agentAfterUqor: after.toString(), feePaidByAgentUqor: feePaidByAgent.toString(), allowanceLeft: grantBack?.allowance?.allowance?.spend_limit?.[0]?.amount ?? null },
  });
}
main().catch((e) => {
  recordProbe({ id: 'PR4', question: 'Feegrant with a hybrid agent', procedure: 'funded probe + agent accounts', result: 'FAIL', txHashes: [], errorText: String(e?.message ?? e), decision: 'Probe crashed; fix and re-run.' });
  process.exit(1);
});
