// cli.mjs — lab CLI twin of the `regent` command (plan Phase 1/2).
// The MCP server is Builder 2's (packages/mcp); this CLI drives the same
// @regent/core chain layer from scripts so proofs can run without MCP.
// Keystores live in REGENT_HOME (default ~/.regent). Passphrases come from
// REGENT_OWNER_PASSPHRASE / REGENT_AGENT_PASSPHRASE env vars only.
// NEVER prints a mnemonic except `keys backup-owner` on a TTY.
import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';

const HOME = process.env.REGENT_HOME ?? join(homedir(), '.regent');
const POLICY_PATH = process.env.REGENT_POLICY_PATH ?? join(process.cwd(), 'policy', 'policy.md');

async function core() {
  return import('@regent/core');
}
async function sdk() {
  return import('@qorechain/sdk');
}

function usage() {
  console.log(`regent lab CLI (testnet only)
  keys init --role owner|agent|drill|camp|probe --out <path>
  keys backup-owner
  register --role owner|agent
  status
  delegate-self --validator <valoper> --qor <n>
  grant plan | grant apply | grant revoke | grant renew
  verify-policy
  anchor head|heartbeat
  verify-log [--path <log.jsonl>]
  fund --to <qor1...> --qor <n> --role <role>   (cap-gated; see scripts/fund.mjs)`);
}

function keystorePath(role) {
  const env = { owner: 'REGENT_OWNER_KEYSTORE', agent: 'REGENT_AGENT_KEYSTORE' }[role];
  return process.env[env] ?? join(HOME, `${role}.keystore.json`);
}
function passphrase(role) {
  const env = { owner: 'REGENT_OWNER_PASSPHRASE', agent: 'REGENT_AGENT_PASSPHRASE' }[role];
  const p = process.env[env];
  if (!p) throw new Error(`${env} is not set (passphrases come from env only, never from chat)`);
  return p;
}
async function loadAccount(role) {
  const { openKeystoreMnemonic } = await core();
  const ks = JSON.parse(readFileSync(keystorePath(role), 'utf8'));
  const mnemonic = openKeystoreMnemonic(ks, passphrase(role));
  const { deriveUnifiedAccount } = await sdk();
  const acc = await deriveUnifiedAccount(mnemonic, 0);
  if (acc.cosmos !== ks.address) throw new Error(`keystore address mismatch for ${role}`);
  return { ks, mnemonic, acc };
}
function readPolicy() {
  return readFileSync(POLICY_PATH, 'utf8');
}

const cmds = {
  async 'keys init'(args) {
    const role = args['--role'];
    const out = args['--out'];
    if (!['owner', 'agent', 'drill', 'camp', 'probe'].includes(role)) throw new Error('--role must be owner|agent|drill|camp|probe');
    if (!out) throw new Error('--out <path> is required');
    const { createKeystore, newMnemonic } = await core();
    const { deriveUnifiedAccount } = await sdk();
    const mnemonic = newMnemonic();
    const ks = await createKeystore(role, mnemonic, passphrase(role), deriveUnifiedAccount);
    mkdirSync(join(out, '..'), { recursive: true });
    writeFileSync(out, JSON.stringify(ks, null, 2) + '\n');
    try { chmodSync(out, 0o600); } catch { /* Windows: no POSIX modes */ }
    // The mnemonic is NOT printed here. The operator must run
    // `keys backup-owner` on a TTY to see the owner's words once.
    console.log(JSON.stringify({ role, address: ks.address, keystore: out }));
    if (role === 'owner') console.log('OWNER mnemonic created. Run `keys backup-owner` on a TTY to view it once and store it offline.');
  },

  async 'keys backup-owner'() {
    if (!process.stdout.isTTY) throw new Error('refusing: keys backup-owner only prints on a TTY');
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await new Promise((r) => rl.question('Type I AM THE OWNER to reveal the 24 words: ', r));
    rl.close();
    if (answer.trim() !== 'I AM THE OWNER') throw new Error('confirmation text did not match; aborting');
    const { mnemonic } = await loadAccount('owner');
    console.log(mnemonic);
  },

  async register(args) {
    const role = args['--role'];
    if (!['owner', 'agent'].includes(role)) throw new Error('--role must be owner|agent');
    const { acc } = await loadAccount(role);
    const { keyStatus } = await import('./lib.mjs').then((m) => ({ keyStatus: m.keyStatus }));
    const before = await keyStatus(acc.cosmos);
    if (before.registered) {
      console.log(JSON.stringify({ role, address: acc.cosmos, alreadyRegistered: true, ...before }));
      return;
    }
    const { registerWithPoP } = await import('./lib.mjs');
    const res = await registerWithPoP(acc);
    const after = await keyStatus(acc.cosmos);
    console.log(JSON.stringify({ role, address: acc.cosmos, registerResult: res, after }));
  },

  async status() {
    const { Chain } = await core();
    const chain = new Chain();
    const { keyStatus, bankUqor } = await import('./lib.mjs');
    const out = { chain: 'qorechain-diana' };
    for (const role of ['owner', 'agent']) {
      try {
        const { acc } = await loadAccount(role);
        const ks = await keyStatus(acc.cosmos);
        const bal = await bankUqor(acc.cosmos);
        const grants = await chain.grants(acc.cosmos).catch(() => []);
        out[role] = { address: acc.cosmos, balanceQor: (bal / 1000000n).toString(), ...ks, grantsOnChain: grants.length };
      } catch (e) {
        out[role] = { error: String(e.message ?? e) };
      }
    }
    console.log(JSON.stringify(out, null, 2));
  },

  async 'delegate-self'(args) {
    const validator = args['--validator'];
    const qor = args['--qor'];
    if (!validator || !qor) throw new Error('--validator and --qor are required');
    const { parseQor, innerDelegate } = await core();
    const { acc } = await loadAccount('owner');
    const { cosmosTx } = await import('./lib.mjs');
    const { execMsg } = await core();
    void execMsg;
    const res = await cosmosTx(acc, [{ typeUrl: '/cosmos.staking.v1beta1.MsgDelegate', value: innerDelegate(acc.cosmos, validator, parseQor(qor)).value }], { gas: 300_000n });
    console.log(JSON.stringify(res));
    if (!res.admitted || res.code !== 0) process.exit(1);
  },

  async 'grant plan'() {
    const { parsePolicy, policyHash, compilePolicy, Chain } = await core();
    const md = readPolicy();
    const policy = parsePolicy(md);
    const hash = policyHash(policy);
    const chain = new Chain();
    const owner = policy.front.owner;
    const validators = await chain.validators();
    const plan = compilePolicy(policy, {
      ownerBalanceUqor: await chain.balance(owner),
      ownerStakeUqor: 0n,
      validators: validators.map((v) => ({ operator_address: v.operator_address, status: v.status, jailed: v.jailed })),
    }, hash);
    console.log(JSON.stringify({ policyHash: hash, ...plan, sendLimitUqor: plan.sendLimitUqor.toString(), stakeMaxUqor: plan.stakeMaxUqor.toString(), gas: plan.gas.toString() }, null, 2));
    for (const line of plan.worstCase) console.log(`worst case: ${line}`);
    const onChain = await chain.grants(owner);
    const { diffPlan } = await core();
    const diff = diffPlan(plan, onChain);
    console.log(diff.length ? `diff vs chain:\n${diff.map((d) => `  - ${d}`).join('\n')}` : 'diff vs chain: none — grants on chain match the plan');
  },

  async 'grant apply'() {
    const { parsePolicy, policyHash, compilePolicy, buildGrantTx, Chain } = await core();
    const md = readPolicy();
    const policy = parsePolicy(md);
    const hash = policyHash(policy);
    const chain = new Chain();
    const owner = policy.front.owner;
    const validators = await chain.validators();
    const plan = compilePolicy(policy, {
      ownerBalanceUqor: await chain.balance(owner),
      ownerStakeUqor: 0n,
      validators: validators.map((v) => ({ operator_address: v.operator_address, status: v.status, jailed: v.jailed })),
    }, hash);
    const { msgs, memo, gas } = buildGrantTx(plan);
    const { acc } = await loadAccount('owner');
    const { cosmosTx, recordRun, recordSpend } = await import('./lib.mjs');
    const res = await cosmosTx(acc, msgs, { gas, memo });
    console.log(JSON.stringify(res));
    if (res.admitted && res.code === 0) {
      recordRun({ id: 'P02', claim: 'One owner tap grants the mandate (4 grants + policy hash memo)', label: 'RECORDED', txHash: res.hash, admitted: true, code: 0, signer: acc.cosmos, memoPrefix: 'regent-policy:v1:', innerType: '/cosmos.authz.v1beta1.MsgGrant' });
      recordSpend({ kind: 'fee', account: 'OWNER', qor: '0.09', note: 'P02 grant tx fee (approx, from gas used)' });
    } else process.exit(1);
  },

  async 'grant revoke'() {
    const { parsePolicy, buildRevokeAll } = await core();
    const policy = parsePolicy(readPolicy());
    const { acc } = await loadAccount('owner');
    const { cosmosTx } = await import('./lib.mjs');
    const res = await cosmosTx(acc, buildRevokeAll(policy.front.owner, policy.front.agent), { gas: 900_000n });
    console.log(JSON.stringify(res));
    if (!res.admitted || res.code !== 0) process.exit(1);
  },

  async 'verify-policy'() {
    const { parsePolicy, policyHash, Chain } = await core();
    const md = readPolicy();
    const policy = parsePolicy(md);
    const hash = policyHash(policy);
    const chain = new Chain();
    const owner = policy.front.owner;
    const txs = await chain.txsBy(owner, 20);
    let match = null;
    for (const t of txs) {
      const full = await chain.tx(t.hash);
      if (full?.memo === `regent-policy:v1:${hash}`) { match = t.hash; break; }
    }
    console.log(JSON.stringify({ policyHash: hash, memo: `regent-policy:v1:${hash}`, latestGrantTxWithThisMemo: match }));
    if (!match) { console.log('no grant tx with this policy memo found in the last 20 owner txs'); process.exit(1); }
  },

  async anchor(args) {
    const type = args._[0] ?? 'head';
    if (!['head', 'heartbeat'].includes(type)) throw new Error('anchor head|heartbeat');
    const { acc } = await loadAccount('agent');
    const { buildHeadMemo, innerSend } = await core();
    const logPath = join(HOME, 'log.jsonl');
    const { readLog, logHead } = await core();
    const head = logHead(logPath);
    const memo = buildHeadMemo(head.seq + 1, head.hash);
    const { cosmosTx, recordRun } = await import('./lib.mjs');
    const res = await cosmosTx(acc, [{ typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: innerSend(acc.cosmos, acc.cosmos, 1n).value }], { gas: 200_000n, memo });
    console.log(JSON.stringify({ ...res, memo }));
    if (res.admitted && res.code === 0) recordRun({ id: 'P15', claim: 'Head anchor self-send matches the public log head', label: 'RECORDED', txHash: res.hash, admitted: true, code: 0, signer: acc.cosmos, memoPrefix: 'regent1:head:' });
    else process.exit(1);
  },

  async 'verify-log'(args) {
    const { readLog, verifyLogChain } = await core();
    const path = args['--path'] ?? join(HOME, 'log.jsonl');
    const entries = readLog(path);
    const v = verifyLogChain(entries);
    console.log(JSON.stringify({ entries: entries.length, ok: v.ok, errors: v.errors }));
    if (!v.ok) process.exit(1);
  },
};

async function main() {
  const argv = process.argv.slice(2);
  const cmdName = argv[0] === 'grant' ? `grant ${argv[1] ?? ''}` : argv[0] === 'keys' ? `keys ${argv[1] ?? ''}` : argv[0];
  const rest = argv[0] === 'grant' || argv[0] === 'keys' ? argv.slice(2) : argv.slice(1);
  const args = { _: [] };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) args[rest[i]] = rest[i + 1]?.startsWith('--') ? 'true' : rest[++i];
    else args._.push(rest[i]);
  }
  const fn = cmds[cmdName];
  if (!fn) { usage(); process.exit(1); }
  try { await fn(args); } catch (e) {
    console.error(`error: ${e.message ?? e}`);
    process.exit(1);
  }
}
main();
