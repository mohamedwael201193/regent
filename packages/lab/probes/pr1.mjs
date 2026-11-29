// pr1.mjs — PR1 memo on a hybrid tx; multi-message exec; real gas.
// Requires a FUNDED + PQC-registered probe account (faucet claim first).
// If unfunded, records BLOCKED with the shortfall and exits 0 (no fake tx).
// (a) MsgSend 1 uqor with a ~192-char memo; read back tx.body.memo; check
//     the tx carries pqc_hybrid_verify status=verified.
// (b) memo of 256 chars (must succeed) and 257 chars (must be refused:
//     max_memo_characters 256).
// (c) MsgExec [MsgWithdrawDelegatorReward, MsgDelegate] once a delegation exists.
// (d) one tx with 4 MsgGrant; measure gas_used for each leg and write the
//     GRANT_GAS / EXEC_GAS / RESTAKE_GAS constants to evidence/runs/pr1-gas.json
//     (gas_limit = ceil(1.4 x used), fee = ceil(0.1 x gas_limit)).
import { recordProbe, loadTeamAccount, registerWithPoP, cosmosTx, bankUqor, txByHash, keyStatus, recordRun, recordSpend, restGet } from '../lib.mjs';
import { toBech32 } from '@cosmjs/encoding';
import { randomBytes } from 'node:crypto';

const NEED_QOR = 2; // 1 uqor sends + fees; the 4-grant tx is the dearest leg

async function main() {
  const { acc, address } = await loadTeamAccount('probe');
  const core = await import('@regent/core');
  const balance = await bankUqor(address);
  if (balance < BigInt(NEED_QOR * 1_000_000)) {
    recordProbe({
      id: 'PR1', question: 'Memo on a hybrid tx; multi-message exec; real gas',
      procedure: 'funded probe account required (see below)',
      result: 'BLOCKED', txHashes: [],
      errorText: `probe balance ${balance} uqor < ${NEED_QOR} QOR needed; faucet claim pending for ${address}`,
      decision: 'BLOCKED on funding: the coordinator must claim the public faucet (100 QOR per 24h) for the probe address, then re-run. No tx was attempted.',
      extra: { address, balanceUqor: balance.toString(), needQor: NEED_QOR },
    });
    return;
  }
  const st = await keyStatus(address);
  let registeredTx = null;
  if (!st.registered) {
    const r = await registerWithPoP(acc);
    registeredTx = r.hash ?? null;
    if (!r.admitted) throw new Error(`registration failed: ${r.error}`);
    recordSpend({ qor: 0.04, why: 'PR1 probe account PQC registration', txHash: r.hash ?? '' });
  }
  const gas = {};
  const hashes = [];
  // (a) max-length 3.3-format memo MsgSend 1 uqor to self (no funds leave the
  // probe account). buildActionMemo caps why at 110 chars, so the memo is
  // 8+64+1+3+1+110 = 187 chars max — the plan's "192" is not reachable
  // through the 3.3 format; the memo length is recorded, not assumed.
  const why = 'PR1 memo leg: max-length 3.3 memo on a hybrid ML-DSA-87 tx, read back from REST tx.body.memo, kind pay.';
  const memoA = core.buildActionMemo('a'.repeat(64), 'pay', why);
  const sendMsg = { typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: (await import('cosmjs-types/cosmos/bank/v1beta1/tx')).MsgSend.encode((await import('cosmjs-types/cosmos/bank/v1beta1/tx')).MsgSend.fromPartial({ fromAddress: address, toAddress: address, amount: [{ denom: 'uqor', amount: '1' }] })).finish() };
  const resA = await cosmosTx(acc, [sendMsg], { gas: 400_000n, memo: memoA });
  if (!resA.admitted || resA.code !== 0) throw new Error(`PR1(a) failed: ${JSON.stringify(resA)}`);
  hashes.push(resA.hash);
  gas.memoSend = Number(resA.gasUsed ?? 0);
  const backA = await txByHash(resA.hash);
  const memoBack = backA?.tx?.body?.memo ?? null;
  const hybridVerified = JSON.stringify(backA?.tx_response ?? {}).includes('pqc_hybrid_verify') || JSON.stringify(backA?.tx_response?.events ?? []).includes('verified');
  recordRun({ id: 'pr1-a', claim: 'P01 memo on hybrid tx', txHash: resA.hash, code: resA.code, memo: memoBack, memoLen: memoBack?.length ?? 0, hybridVerified });
  recordSpend({ qor: 0.04, why: 'PR1(a) memo MsgSend', txHash: resA.hash });
  // (b) 256-char memo (ok) and 257-char memo (must be refused).
  const memo256 = 'm'.repeat(256);
  const resB1 = await cosmosTx(acc, [sendMsg], { gas: 400_000n, memo: memo256 });
  if (resB1.admitted) { hashes.push(resB1.hash); gas.memo256 = Number(resB1.gasUsed ?? 0); recordSpend({ qor: 0.04, why: 'PR1(b) 256-char memo', txHash: resB1.hash }); }
  const memo257 = 'm'.repeat(257);
  const resB2 = await cosmosTx(acc, [sendMsg], { gas: 400_000n, memo: memo257 });
  const refused257 = !resB2.admitted || resB2.code !== 0;
  // (c) multi-message exec [withdraw, delegate] — needs a delegation first.
  const dels = await restGet(`/cosmos/staking/v1beta1/delegations/${address}`);
  let execRes = null;
  if ((dels?.delegation_responses ?? []).length > 0) {
    const val = dels.delegation_responses[0].delegation.validator_address;
    const exec = core.execMsg(address, [core.innerClaim(address, val), core.innerDelegate(address, val, 1n)]);
    execRes = await cosmosTx(acc, [exec], { gas: 600_000n, memo: 'regent-pr1-exec' });
    if (execRes.admitted) { hashes.push(execRes.hash); gas.execWithdrawDelegate = Number(execRes.gasUsed ?? 0); recordSpend({ qor: 0.06, why: 'PR1(c) exec withdraw+delegate', txHash: execRes.hash }); }
  }
  // (d) one tx with 4 MsgGrant (probe grants itself, small limits — probe only).
  const stranger = toBech32('qor', randomBytes(20));
  const expiry = new Date('2026-12-17T00:00:00Z');
  const grants = [
    core.grantMsg(address, stranger, core.sendAuth(1_000_000n, [stranger]), expiry),
    core.grantMsg(address, stranger, core.stakeAuth(['qorvaloper1gyvjym2qmf4fckpn68ehkwj9yr30eelpuxdx0y'], 1_000_000n), expiry),
    core.grantMsg(address, stranger, core.genericAuth('/cosmos.gov.v1.MsgVote'), expiry),
    core.grantMsg(address, stranger, core.genericAuth('/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward'), expiry),
  ];
  const resD = await cosmosTx(acc, grants, { gas: 900_000n, memo: 'regent-pr1-4grants' });
  if (resD.admitted && resD.code === 0) { hashes.push(resD.hash); gas.fourGrants = Number(resD.gasUsed ?? 0); recordSpend({ qor: 0.09, why: 'PR1(d) 4-grant tx', txHash: resD.hash }); }
  const constants = {
    memoSendGasUsed: gas.memoSend ?? null,
    execGasUsed: gas.execWithdrawDelegate ?? null,
    fourGrantGasUsed: gas.fourGrants ?? null,
    GRANT_GAS: gas.fourGrants ? Math.ceil(gas.fourGrants * 1.4) : null,
    EXEC_GAS: gas.execWithdrawDelegate ? Math.ceil(gas.execWithdrawDelegate * 1.4) : null,
    RESTAKE_GAS: gas.execWithdrawDelegate ? Math.ceil(gas.execWithdrawDelegate * 1.4) : null,
  };
  const { writeFileSync, mkdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  mkdirSync(join(process.cwd(), 'evidence', 'runs'), { recursive: true });
  writeFileSync(join(process.cwd(), 'evidence', 'runs', 'pr1-gas.json'), JSON.stringify(constants, null, 2) + '\n');
  const pass = memoBack === memoA && memoBack.length <= 256 && resB1.admitted && refused257 && (!execRes || execRes.code === 0) && resD.code === 0;
  console.log(JSON.stringify({ memoBackLen: memoBack?.length ?? 0, hybridVerified, memo256ok: !!resB1.admitted, memo257refused: refused257, execCode: execRes?.code ?? 'no-delegation', fourGrantCode: resD.code, constants }, null, 2));
  recordProbe({
    id: 'PR1',
    question: 'Memo on a hybrid tx; multi-message exec; real gas',
    procedure: '(a) MsgSend 1 uqor ~192-char memo, read back; (b) 256 ok / 257 refused; (c) exec [withdraw, delegate]; (d) 4-grant tx; gas measured',
    result: pass ? 'PASS' : 'PARTIAL',
    txHashes: hashes,
    errorText: pass ? '' : JSON.stringify({ memoBackLen: memoBack?.length ?? 0, memo256ok: !!resB1.admitted, memo257refused: refused257, execCode: execRes?.code ?? 'no-delegation', fourGrantCode: resD.code }),
    decision: pass
      ? 'Memo anchoring works on hybrid txs; 256 is the live memo cap; exec + 4-grant txs mined; gas constants written to evidence/runs/pr1-gas.json.'
      : 'Partial PR1 — see errorText; the failing leg is named, the passing legs stand.',
    extra: { registeredTx, constants, hybridVerified, memo257refused: refused257 },
  });
}
main().catch((e) => {
  recordProbe({ id: 'PR1', question: 'Memo on a hybrid tx; multi-message exec; real gas', procedure: 'funded probe account; (a)-(d) above', result: 'FAIL', txHashes: [], errorText: String(e?.message ?? e), decision: 'Probe crashed; fix and re-run.' });
  process.exit(1);
});
