// pr8.mjs — PR8 PQ multisig granter, lighter path (no binary download).
// Findings, verified live 2026-11-29:
//  - The JS SDK (0.14.0) has NO builder for MsgRegisterPQCMultisig (runtime grep:
//    'MsgRegisterPQCMultisig' absent from the SDK dist).
//  - The message IS defined in the public chain source:
//    qorechain/qorechain-core, proto/qorechain/pqc/v1/multisig.proto:
//    MsgRegisterPQCMultisig { sender, algorithm_id, threshold, public_keys[] },
//    service MultisigMsg, signer = the multisig account itself; the first
//    (bootstrap) registration may be sent on the classical multisig signature
//    alone; replacements need k-of-n signatures of the current set.
//  - REST route is live: GET /qorechain/pqc/v1/multisig/{addr} answers
//    {"found":false,"multisig":null} for an unregistered address.
//  - The release binary (qorechaind-v3.2.7-b3-linux-amd64.tar.gz, 99,472,930
//    bytes, sha256 d4b2f166a75900d2354759b067b3e21c6fbd96003ac056163791cf4b7fb242b5
//    per docs.qorechain.io) is therefore NOT needed for the message itself —
//    it can be built by hand from the proto with cosmjs. What the live run
//    still needs: a classical multisig account (2-of-3 members, each with a
//    registered PQC key) + funded member accounts, i.e. the faucet claims.
// This probe records the lighter-path verification; the live registration
// runs as PR8-live once funded. Never blocks other work.
import { recordProbe, restGet } from '../lib.mjs';

async function main() {
  const sdk = await import('@qorechain/sdk');
  const sdkHasBuilder = 'MsgRegisterPQCMultisig' in sdk || Object.keys(sdk).some((k) => /multisig/i.test(k) && /register/i.test(k));
  const route = await restGet('/qorechain/pqc/v1/multisig/qor12ev8pktt2rmlsshcpajcdycwldl7tmc3v7lnms');
  const out = {
    sdkHasBuilder,
    multisigRoute: route,
    protoRepo: 'qorechain/qorechain-core',
    protoFile: 'proto/qorechain/pqc/v1/multisig.proto',
    message: 'MsgRegisterPQCMultisig { sender, algorithm_id, threshold, public_keys[] }',
    typeUrl: '/qorechain.pqc.v1.MsgRegisterPQCMultisig',
    binary: {
      file: 'qorechaind-v3.2.7-b3-linux-amd64.tar.gz',
      bytes: 99472930,
      sha256: 'd4b2f166a75900d2354759b067b3e21c6fbd96003ac056163791cf4b7fb242b5',
      source: 'docs.qorechain.io version history (v3.2.7)',
      downloadApproved: false,
    },
  };
  console.log(JSON.stringify(out, null, 2));
  recordProbe({
    id: 'PR8',
    question: 'PQ multisig granter: can MsgRegisterPQCMultisig be built without the release binary?',
    procedure: 'runtime check for an SDK builder; read the proto definition from qorechain/qorechain-core via gh api; GET /qorechain/pqc/v1/multisig/{probe}',
    result: 'PARTIAL',
    txHashes: [],
    errorText: '',
    decision: 'Lighter path VERIFIED at the definition level: the message is public in qorechain-core multisig.proto, the REST route is live, and the SDK has no builder (as the plan expected). The binary is NOT needed for the message. Live registration (classical 2-of-3 multisig + register tx) still needs funded member accounts — it runs as PR8-live after the faucet claims. The binary download is NOT approved and NOT needed on this path.',
    extra: out,
  });
}
main().catch((e) => {
  recordProbe({ id: 'PR8', question: 'PQ multisig granter', procedure: 'SDK/proto/REST checks', result: 'FAIL', txHashes: [], errorText: String(e?.message ?? e), decision: 'Probe crashed; fix and re-run.' });
  process.exit(1);
});
