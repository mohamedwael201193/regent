// pr5.mjs — PR5 simulate a failing MsgExec (no broadcast, no fee).
// Signs a forbidden exec offline (probe account as the would-be agent,
// inner MsgSend from the probe-as-granter to a stranger, no grant exists)
// and POSTs the TxRaw to /cosmos/tx/v1beta1/simulate.
// NOTE: the probe account is currently unfunded/unregistered, so the chain
// may answer an account/registration error BEFORE the authz verdict. That
// outcome is recorded as-is (PARTIAL); the authz verdict itself needs the
// funded probe account, and is re-run after the faucet claim.
import { recordProbe, restGet, loadTeamAccount, REST, CHAIN_ID } from '../lib.mjs';
import { toBech32 } from '@cosmjs/encoding';
import { randomBytes } from 'node:crypto';

async function main() {
  const { acc, address } = await loadTeamAccount('probe');
  const sdk = await import('@qorechain/sdk');
  const core = await import('@regent/core');
  const { TxRaw } = await import('cosmjs-types/cosmos/tx/v1beta1/tx');
  const stranger = toBech32('qor', randomBytes(20));
  const inner = core.innerSend(address, stranger, 1n);
  const exec = core.execMsg(address, [inner]); // granter = the outer tx signer (probe)
  const signer = new sdk.EthNativeSigner(acc, { signMode: 'hybrid', rest: REST });
  const seq = await restGet(`/cosmos/auth/v1beta1/accounts/${address}`);
  const accountNumber = BigInt(seq?.account?.account_number ?? '0');
  const sequence = BigInt(seq?.account?.sequence ?? '0');
  const fee = { amount: [{ denom: 'uqor', amount: '40000' }], gas: '400000' };
  // sign-only needs the version resolved explicitly (signAndBroadcast does it
  // internally; sign() does not).
  const signBytesVersion = await sdk.resolveSignBytesVersion({ chainId: CHAIN_ID, rest: REST });
  const signed = await signer.sign({ chainId: CHAIN_ID, accountNumber, sequence, fee, messages: [exec], memo: 'regent-pr5-simulate', signBytesVersion });
  // sign() returns { txRawBytes, txRaw, bodyBytes, authInfoBytes, ... } —
  // the serialized TxRaw is already in txRawBytes.
  const raw = signed.txRawBytes ?? TxRaw.encode(signed.txRaw).finish();
  const res = await fetch(`${REST}/cosmos/tx/v1beta1/simulate`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tx_bytes: Buffer.from(raw).toString('base64') }),
  });
  const j = await res.json().catch(() => null);
  const gasInfo = j?.gas_info ?? null;
  const result = j?.result ?? null;
  const err = j?.error ?? j?.message ?? null;
  console.log(JSON.stringify({ http: res.status, gasInfo, resultCode: result?.code ?? null, logHead: (result?.log ?? '').slice(0, 300), err }, null, 2));
  const authzVerdict = typeof result?.log === 'string' && /authz|authorization|not found|unauthorized/i.test(result.log);
  recordProbe({
    id: 'PR5',
    question: 'Simulate a failing MsgExec: does the response carry the authz error text (no broadcast, no fee)?',
    procedure: 'offline-sign MsgExec(inner MsgSend granter->stranger, no grant) with probe account; POST TxRaw base64 to /cosmos/tx/v1beta1/simulate',
    result: authzVerdict ? 'PASS' : 'PARTIAL',
    txHashes: [],
    errorText: authzVerdict ? '' : JSON.stringify({ http: res.status, logHead: (result?.log ?? '').slice(0, 300), err }),
    decision: authzVerdict
      ? 'Simulate returns the authz verdict without a broadcast — the LIVE dry-run path is proven.'
      : 'Simulate did not return an authz verdict yet (probe account unfunded/unregistered — the chain likely stopped earlier). Re-run after the faucet claim; until then the campaign uses real broadcasts only and LIVE dry-run stays hidden.',
    extra: { http: res.status, gasInfo, resultCode: result?.code ?? null, logHead: (result?.log ?? '').slice(0, 300), err, accountNumber: accountNumber.toString(), sequence: sequence.toString() },
  });
}
main().catch((e) => {
  recordProbe({ id: 'PR5', question: 'Simulate a failing MsgExec', procedure: 'offline sign + POST /cosmos/tx/v1beta1/simulate', result: 'FAIL', txHashes: [], errorText: String(e?.message ?? e), decision: 'Probe crashed; fix and re-run.' });
  process.exit(1);
});
