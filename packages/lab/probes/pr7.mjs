// pr7.mjs — PR7 reward rate: delegate 10 QOR from the probe account, read
// rewards at two heights, compute uqor per QOR per block. The number may be
// tiny or zero (mint inflation is 0) — that is itself the finding, and it sets
// restake.min_reward. Requires a FUNDED probe account.
import { recordProbe, loadTeamAccount, cosmosTx, bankUqor, restGet, recordSpend } from '../lib.mjs';

const GRAVITON = 'qorvaloper1gyvjym2qmf4fckpn68ehkwj9yr30eelpuxdx0y';
const WAIT_MS = 90_000; // ~15 blocks between the two reward reads

async function main() {
  const { acc, address } = await loadTeamAccount('probe');
  const core = await import('@regent/core');
  const balance = await bankUqor(address);
  if (balance < 11_000_000n) {
    recordProbe({
      id: 'PR7', question: 'Reward rate: uqor per QOR per block on a real delegation',
      procedure: 'funded probe account required (delegate 10 QOR + fees)',
      result: 'BLOCKED', txHashes: [],
      errorText: `probe balance ${balance} uqor < 11 QOR needed; faucet claim pending for ${address}`,
      decision: 'BLOCKED on funding; re-run after the faucet claim.',
      extra: { address, balanceUqor: balance.toString() },
    });
    return;
  }
  const hashes = [];
  // Delegate 10 QOR to Graviton (if not already delegated there).
  const dels = await restGet(`/cosmos/staking/v1beta1/delegations/${address}`);
  const hasDel = (dels?.delegation_responses ?? []).some((d) => d.delegation.validator_address === GRAVITON);
  if (!hasDel) {
    const { MsgDelegate } = await import('cosmjs-types/cosmos/staking/v1beta1/tx');
    const del = {
      typeUrl: '/cosmos.staking.v1beta1.MsgDelegate',
      value: MsgDelegate.encode(MsgDelegate.fromPartial({ delegatorAddress: address, validatorAddress: GRAVITON, amount: { denom: 'uqor', amount: '10000000' } })).finish(),
    };
    const r = await cosmosTx(acc, [del], { gas: 400_000n, memo: 'regent-pr7-delegate-10' });
    if (!r.admitted || r.code !== 0) throw new Error(`delegate failed: ${JSON.stringify(r)}`);
    hashes.push(r.hash);
    recordSpend({ qor: 0.04, why: 'PR7 delegate 10 QOR', txHash: r.hash });
    await new Promise((r2) => setTimeout(r2, 6000));
  }
  const read = async () => {
    const rw = await restGet(`/cosmos/distribution/v1beta1/delegators/${address}/rewards`);
    const h = await restGet('/cosmos/base/tendermint/v1beta1/blocks/latest');
    const total = (rw?.rewards ?? []).reduce((s, v) => {
      const row = (v.reward ?? []).find((x) => x.denom === 'uqor');
      return s + Math.floor(Number(row?.amount ?? '0'));
    }, 0);
    return { total, height: Number(h?.block?.header?.height ?? 0) };
  };
  const a = await read();
  console.log('read 1:', JSON.stringify(a));
  await new Promise((r) => setTimeout(r, WAIT_MS));
  const b = await read();
  console.log('read 2:', JSON.stringify(b));
  const blocks = b.height - a.height;
  const gained = b.total - a.total;
  const perQorPerBlock = blocks > 0 ? gained / 10 / blocks : null;
  // Weekly projection at ~6s blocks: 604800/6 = 100800 blocks/week.
  const weeklyUqor = perQorPerBlock !== null ? perQorPerBlock * 10 * 100800 : null;
  const restakeViable = weeklyUqor !== null && weeklyUqor > 20 * 40000; // 20x the restake fee
  console.log(JSON.stringify({ blocks, gainedUqor: gained, perQorPerBlock, weeklyUqor, restakeViable }, null, 2));
  recordProbe({
    id: 'PR7',
    question: 'Reward rate: uqor per QOR per block on a real 10 QOR delegation',
    procedure: `delegate 10 QOR to Graviton; read rewards at two heights ${WAIT_MS / 1000}s apart; compute rate`,
    result: 'PASS',
    txHashes: hashes,
    errorText: '',
    decision: restakeViable
      ? `Measured rate ${perQorPerBlock} uqor/QOR/block; weekly projection ${weeklyUqor} uqor on 10 QOR — restake is economically viable; set restake.min_reward from this rate.`
      : `Measured rate ${perQorPerBlock} uqor/QOR/block (gained ${gained} uqor over ${blocks} blocks); weekly projection ${weeklyUqor} uqor on 10 QOR — below 20x the restake fee, so restake is DEMO-ONLY (labelled) and restake.min_reward is set from the measured rate. Mint inflation is 0, so a near-zero rate is the expected finding, not a failure.`,
    extra: { blocks, gainedUqor: gained, perQorPerBlock, weeklyUqor, restakeViable, validator: GRAVITON },
  });
}
main().catch((e) => {
  recordProbe({ id: 'PR7', question: 'Reward rate', procedure: 'funded probe account; delegate 10 QOR; two reward reads', result: 'FAIL', txHashes: [], errorText: String(e?.message ?? e), decision: 'Probe crashed; fix and re-run.' });
  process.exit(1);
});
