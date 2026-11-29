// deploy-proxy-policy.mjs — deploy ProxyPolicy to Diana (EVM chain id 9800).
// WRITTEN BUT NOT RUN: deployment is BLOCKED on funding (all team accounts
// at 0 uqor; faucet claims pending via the coordinator). Do NOT run this
// until the deployer holds test QOR. It never funds anything itself.
//
// Usage (from the repo root, in a TTY — forge prompts for the keystore
// password unless REGENT_DEPLOYER_PASSWORD_FILE is set):
//   REGENT_DEPLOYER_KEYSTORE=~/.foundry/keystores/deployer \
//   REGENT_OWNER_ADDRESS=qor1... \
//   node scripts/deploy-proxy-policy.mjs [--force]
//
// Env:
//   REGENT_DEPLOYER_KEYSTORE        path to the deployer's foundry keystore (required)
//   REGENT_DEPLOYER_PASSWORD_FILE  0600 file holding the keystore password (optional;
//                                  without it, forge prompts interactively — the
//                                  password is NEVER passed on a command line)
//   REGENT_OWNER_ADDRESS           qor1... owner address (required — its on-chain
//                                  ML-DSA key must already be registered with
//                                  proof-of-possession, checked via REST first)
//   REGENT_EVM_RPC_URL             default https://evm-testnet.qore.host
//   REGENT_REST_URL                default https://api-testnet.qore.host
//
// Preflight gates (each fails loudly, exit 3, nothing is broadcast):
//   1. REST chain id is qorechain-diana.
//   2. Owner keyStatus: registered + possessionProven + algorithm_id 1 (ML-DSA-87).
//      The contract enforces proof-of-possession again in-contract at
//      registerOwnerKey; this gate only stops a deploy whose owner key is not
//      even registered on chain yet.
//   3. Deployer EVM balance > 0 and >= 0.01 QOR (1e16 wei) floor. 0.01 QOR is
//      an ESTIMATE with margin (deploy is ~1-2M gas); the script prints the
//      actual cost afterwards. Below the floor it stops and says so.
//   4. evidence/runs/P16-proxy.json must not already hold a deployment
//      address (unless --force), so a live deployment record is never
//      silently overwritten.
//
// On success it writes evidence/runs/P16-proxy.json (recordRun shape, so
// scripts/build-claims.mjs picks it up) and prints the follow-up steps:
// register the owner + agent keys, setPolicy, and the first owner-signed
// anchorLog — the P16 follow-up run. Tech 21 is claimed ONLY after that
// follow-up run is mined and verified (see docs/TECH_POINT.md).
//
// Secrets: this script never reads, prints, or logs any mnemonic, keystore
// content, passphrase, or token. The password file PATH may appear in logs;
// its CONTENT never does.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PQC_VERIFY_PRECOMPILE = '0x0000000000000000000000000000000000000a01';
const DIANA_CHAIN_ID = 9800;
const MIN_BALANCE_WEI = 10n ** 16n; // 0.01 QOR floor (estimate with margin)
const RUN_PATH = join(root, 'evidence', 'runs', 'P16-proxy.json');

const env = {
  keystore: process.env.REGENT_DEPLOYER_KEYSTORE,
  passwordFile: process.env.REGENT_DEPLOYER_PASSWORD_FILE,
  owner: process.env.REGENT_OWNER_ADDRESS,
  evm: process.env.REGENT_EVM_RPC_URL ?? 'https://evm-testnet.qore.host',
  rest: process.env.REGENT_REST_URL ?? 'https://api-testnet.qore.host',
  force: process.argv.includes('--force'),
};

function fail(code, msg) {
  console.error(`deploy-proxy-policy: ${msg}`);
  process.exit(code);
}

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', cwd: root, ...opts }).trim();
}

async function restGet(path) {
  const res = await fetch(`${env.rest}${path}`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`GET ${path} -> HTTP ${res.status}`);
  return res.json();
}

async function main() {
  if (!env.keystore) fail(2, 'usage: REGENT_DEPLOYER_KEYSTORE=<path> REGENT_OWNER_ADDRESS=qor1... node scripts/deploy-proxy-policy.mjs');
  if (!existsSync(env.keystore)) fail(2, `keystore not found: ${env.keystore}`);
  if (!env.owner || !env.owner.startsWith('qor1')) fail(2, 'REGENT_OWNER_ADDRESS must be a qor1... address');
  if (env.passwordFile && !existsSync(env.passwordFile)) fail(2, `password file not found: ${env.passwordFile}`);
  if (existsSync(RUN_PATH) && !env.force) {
    const prev = JSON.parse(readFileSync(RUN_PATH, 'utf8'));
    if (prev.address) fail(3, `BLOCKED: ${RUN_PATH} already records a deployment at ${prev.address} — refusing to overwrite (re-run with --force only if that deployment is void).`);
  }

  // 1. Chain id.
  const nodeInfo = await restGet('/cosmos/base/tendermint/v1beta1/node_info');
  const network = nodeInfo?.default_node_info?.network;
  if (network !== 'qorechain-diana') fail(3, `BLOCKED: chain id is ${network}, expected qorechain-diana — refusing to deploy.`);
  console.log(`chain: ${network} (Diana, EVM ${DIANA_CHAIN_ID})`);

  // 2. Owner key registered with proof-of-possession on chain.
  const ks = await restGet(`/qorechain/pqc/v1/account/${env.owner}`);
  const a = ks?.account ?? {};
  if (!a.registered || !a.possession_proven || (a.algorithm_id ?? 0) !== 1) {
    fail(3, `BLOCKED: owner ${env.owner} keyStatus is registered=${!!a.registered} possession_proven=${!!a.possession_proven} algorithm_id=${a.algorithm_id ?? 0} — need registered=true, possession_proven=true, algorithm_id=1 (ML-DSA-87). Register the owner key first (packages/lab registerWithPoP flow).`);
  }
  console.log(`owner key: registered, possessionProven, algorithm_id 1 (ML-DSA-87)`);

  // 3. Deployer balance (funding gate).
  const walletArgs = ['wallet', 'address', '--keystore', env.keystore];
  if (env.passwordFile) walletArgs.push('--password-file', env.passwordFile);
  const deployer = run('cast', walletArgs);
  if (!/^0x[0-9a-fA-F]{40}$/.test(deployer)) fail(3, `could not resolve deployer address from keystore (got: ${deployer})`);
  const balanceRaw = run('cast', ['balance', deployer, '--rpc-url', env.evm]);
  let balance;
  try {
    balance = BigInt(balanceRaw.trim());
  } catch {
    fail(3, `could not parse deployer balance (cast balance -> ${JSON.stringify(balanceRaw)})`);
  }
  console.log(`deployer: ${deployer} balance ${balance} wei`);
  if (balance === 0n) {
    fail(3, 'BLOCKED ON FUNDING: deployer holds 0 wei. Deployment cannot run until the deployer is funded — faucet claims are pending via the coordinator. Nothing was broadcast.');
  }
  if (balance < MIN_BALANCE_WEI) {
    fail(3, `BLOCKED ON FUNDING: deployer holds ${balance} wei, below the 0.01 QOR (${MIN_BALANCE_WEI} wei) floor for a deploy with margin. Fund the deployer and re-run. Nothing was broadcast.`);
  }

  // 4. Build, then broadcast the deployment.
  console.log('forge build...');
  run('forge', ['build'], { stdio: 'inherit' });
  const createArgs = [
    'create', '--rpc-url', env.evm, '--keystore', env.keystore, '--broadcast',
    'contracts/ProxyPolicy.sol:ProxyPolicy', '--constructor-args', PQC_VERIFY_PRECOMPILE,
  ];
  if (env.passwordFile) createArgs.push('--password-file', env.passwordFile);
  console.log('forge create (broadcasting)...');
  const out = run('forge', createArgs, { stdio: ['inherit', 'pipe', 'inherit'] });
  const address = out.match(/Deployed to:\s*(0x[0-9a-fA-F]{40})/)?.[1];
  const txHash = out.match(/Transaction hash:\s*(0x[0-9a-fA-F]{64})/)?.[1];
  if (!address || !txHash) fail(1, `forge create output did not contain an address + tx hash:\n${out}`);
  console.log(`deployed: ${address} tx ${txHash}`);

  // 5. Verify on chain: code present, precompile pointer, keys unregistered.
  const code = run('cast', ['code', address, '--rpc-url', env.evm]);
  if (!code || code === '0x') fail(1, `verification failed: no code at ${address}`);
  const precompile = run('cast', ['call', address, 'pqcVerifyPrecompile()(address)', '--rpc-url', env.evm]);
  if (precompile.toLowerCase() !== PQC_VERIFY_PRECOMPILE) {
    fail(1, `verification failed: pqcVerifyPrecompile() returned ${precompile}, expected ${PQC_VERIFY_PRECOMPILE}`);
  }
  const ownerRegistered = run('cast', ['call', address, 'ownerKeyRegistered()(bool)', '--rpc-url', env.evm]);
  const agentRegistered = run('cast', ['call', address, 'agentKeyRegistered()(bool)', '--rpc-url', env.evm]);
  console.log(`verified: code present, pqcVerify=${precompile}, ownerKeyRegistered=${ownerRegistered}, agentKeyRegistered=${agentRegistered}`);

  const runDoc = {
    id: 'P16-proxy',
    claim: 'ProxyPolicy contract deployed on Diana and verified on chain (in-contract ML-DSA-87 verify via pqcVerify precompile; holds no funds)',
    label: 'RECORDED',
    txHash,
    admitted: true,
    code: 0,
    signer: deployer,
    artifact: 'contracts/ProxyPolicy.sol',
    address,
    chainId: DIANA_CHAIN_ID,
    precompile: PQC_VERIFY_PRECOMPILE,
    deployTxHash: txHash,
    ownerAddress: env.owner,
    verified: { codeNonEmpty: true, precompile: precompile.toLowerCase(), ownerKeyRegistered, agentRegistered },
    note: 'Tech 21 is claimed ONLY after the P16 follow-up run: registerOwnerKey + registerAgentKey + setPolicy + first owner-signed anchorLog mined and verified. Code as-shipped is Tech 20 until then (see docs/TECH_POINT.md).',
    at: new Date().toISOString(),
  };
  mkdirSync(join(root, 'evidence', 'runs'), { recursive: true });
  writeFileSync(RUN_PATH, JSON.stringify(runDoc, null, 2) + '\n');
  console.log(`run recorded: ${RUN_PATH}`);
  console.log('NEXT (P16 follow-up, needs the owner + agent ML-DSA keys, NOT this script):');
  console.log('  1. registerOwnerKey(ownerPk, ownerPoPSig) — owner signs the registration digest');
  console.log('  2. registerAgentKey(agentPk, agentPoPSig) — agent signs its own registration digest');
  console.log('  3. setPolicy(policyHash, softLimit, budget, validUntil, ownerSig, nonce)');
  console.log('  4. anchorLog(decisionHash, actionHash, agentSig, nonce) — first on-chain anchor');
  console.log('  Record each tx in evidence/runs/ and re-run: node scripts/build-claims.mjs');
}

main().catch((e) => fail(1, `deploy-proxy-policy crashed: ${e?.message ?? e}`));
