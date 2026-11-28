// pr0.mjs — PR0 tooling probe: SDK/pqc/cosmjs exports on Node 24.22.1.
// Appends to evidence/probes.json. No chain writes; REST read only.
import { recordProbe, assertChainId, REST } from '../lib.mjs';

async function main() {
  const info = await assertChainId();
  const sdk = await import('@qorechain/sdk');
  const pqc = await import('@qorechain/pqc');
  const stargate = await import('@cosmjs/stargate');
  const nodeVersion = process.version;

  const net = sdk.getNetwork('testnet');
  const checks = {
    chainId: net.chainId,
    endpoints: net.endpoints ?? net,
    EthNativeSigner: typeof sdk.EthNativeSigner,
    deriveUnifiedAccount: typeof sdk.deriveUnifiedAccount,
    authzKeys: sdk.authz ? Object.keys(sdk.authz) : [],
    feegrantKeys: sdk.feegrant ? Object.keys(sdk.feegrant) : [],
    govKeys: sdk.gov ? Object.keys(sdk.gov) : [],
    pqcKeys: Object.keys(pqc),
    mldsa: pqc.mldsa ? Object.keys(pqc.mldsa) : [],
    stargateClient: typeof stargate.StargateClient,
  };
  console.log(JSON.stringify({ nodeVersion, ...checks }, null, 2));
  const pass =
    net.chainId === 'qorechain-diana' &&
    typeof sdk.EthNativeSigner === 'function' &&
    typeof sdk.deriveUnifiedAccount === 'function' &&
    (sdk.authz ? ['grant', 'revoke', 'exec'].every((k) => k in sdk.authz) : false);
  recordProbe({
    id: 'PR0',
    question: 'Tooling: @qorechain/sdk 0.14.0, @qorechain/pqc 0.2.3, cosmjs 0.39.0 on Node 24.22.1',
    procedure: 'import SDK/pqc/stargate; getNetwork(testnet); list authz/feegrant/gov helpers',
    result: pass ? 'PASS' : 'PARTIAL',
    txHashes: [],
    errorText: pass ? '' : JSON.stringify(checks),
    decision: pass
      ? 'Toolchain works on Node 24.22.1 (plan wanted >=20.11; no downgrade needed). Pin the installed versions.'
      : 'Tooling mismatch — see errorText; pin the version the probes used and adapt imports.',
    extra: { nodeVersion, rest: REST, nodeInfo: info?.default_node_info?.network, checks },
  });
}
main().catch((e) => {
  recordProbe({
    id: 'PR0', question: 'Tooling', procedure: 'import SDK/pqc/stargate',
    result: 'FAIL', txHashes: [], errorText: String(e?.message ?? e),
    decision: 'Tooling import failed; do not proceed to live probes until fixed.',
  });
  process.exit(1);
});
