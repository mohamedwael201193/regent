// Regent CLI (`regent`, plan Phase 2 CLI reference). Bin entry
// packages/mcp/dist/cli.js. Owner-side commands sign with the owner
// keystore; agent-side commands run through the same RegentContext as the
// MCP server. Never prints a mnemonic, passphrase, or token. The lab
// command honours REGENT_LAB_FORCE only here, never in the MCP server.
import { execFile } from 'node:child_process';
import { createCipheriv, randomBytes, scryptSync } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { entropyToMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import { mldsa } from '@qorechain/pqc';
import {
  bank,
  buildRegisterPqcKeyMsg,
  deriveUnifiedAccount,
  signProofOfPossession,
  staking,
} from '@qorechain/sdk';
import { doAnchor } from './anchor.js';
import { formatQor, parseQor } from './amounts.js';
import { CHAIN_ID, loadRealContext, resolveEnv } from './context.js';
import { buildRevokeAllMsgs, compileGrantPlan } from './grants.js';
import { addInboxItem } from './inbox.js';
import { defaultHomeDir, keystorePathFor, openRoleAccount, promptHidden, sendOwnerTx } from './ownerTx.js';
import { publishLog, readLocalLog } from './publish.js';
import { _internals } from './realAdapter.js';
import { main as serveMain } from './server.js';
import { newWatchState, runWatch, tickOnce } from './watch.js';

const execFileAsync = promisify(execFile);

function usage(): string {
  return `regent — AI agent with its own post-quantum key (testnet ${CHAIN_ID})

Usage: regent <command> [options]

  keys init --role owner|agent|drill|camp|probe --out <path>
  keys backup-owner
  register --role owner|agent
  status
  delegate-self --validator <valoper> --qor <n>
  grant plan|apply|revoke|renew
  verify-policy
  serve
  watch --rules | --llm
  tick
  anchor head|heartbeat
  inbox add --source <s> [--text <t>] [--from-issue N]
  owner-approve <decisionHash>
  publish-log [--push]
  verify-log
  rotate-agent
  drill-enroll <qor1...>
  lab <name>
`;
}

function die(msg: string, code = 1): never {
  process.stderr.write(`regent: ${msg}\n`);
  process.exit(code);
}

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined;
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

async function restJson<T>(base: string, path: string): Promise<T> {
  const res = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`REST ${res.status} ${path}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

async function loadPolicyFile(env: ReturnType<typeof resolveEnv>) {
  const md = await readFile(env.policyPath, 'utf8');
  return _internals.policyFromFile(md);
}

// --- keys ---------------------------------------------------------------

async function keysInit(args: string[]): Promise<void> {
  const role = flag(args, '--role');
  const out = flag(args, '--out');
  if (!role || !['owner', 'agent', 'drill', 'camp', 'probe'].includes(role)) {
    die('keys init needs --role owner|agent|drill|camp|probe');
  }
  if (!out) die('keys init needs --out <path>');
  const envName = `REGENT_${role.toUpperCase()}_PASSPHRASE`;
  let passphrase = process.env[envName];
  if (!passphrase) {
    if (!process.stdin.isTTY) die(`${envName} is not set and stdin is not a TTY`);
    passphrase = await promptHidden(`New passphrase for ${role} keystore: `);
    const again = await promptHidden('Repeat passphrase: ');
    if (passphrase !== again) die('passphrases do not match');
    if (passphrase.length < 8) die('passphrase must be at least 8 characters');
  }
  const mnemonic = entropyToMnemonic(randomBytes(32), wordlist);
  const account = await deriveUnifiedAccount(mnemonic, 0);
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32, {
    N: 131072,
    r: 8,
    p: 1,
    maxmem: 268_435_456,
  });
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ct = Buffer.concat([cipher.update(mnemonic, 'utf8'), cipher.final()]);
  const file = {
    v: 1,
    role,
    address: account.cosmos,
    kdf: { name: 'scrypt', N: 131072, r: 8, p: 1, salt: salt.toString('base64') },
    cipher: { name: 'aes-256-gcm', nonce: nonce.toString('base64'), tag: cipher.getAuthTag().toString('base64') },
    ct: ct.toString('base64'),
  };
  await mkdir(join(out, '..'), { recursive: true }).catch(() => undefined);
  await writeFile(out, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
  await chmod(out, 0o600);
  process.stdout.write(`Created ${role} keystore.\nAddress: ${account.cosmos}\n`);
}

async function keysBackupOwner(): Promise<void> {
  if (!process.stdout.isTTY || !process.stdin.isTTY) {
    die('keys backup-owner requires a TTY for both stdin and stdout');
  }
  const homeDir = defaultHomeDir();
  const typed = await promptHidden('Type I AM THE OWNER to print the owner words: ');
  if (typed.trim() !== 'I AM THE OWNER') die('confirmation text did not match; nothing printed');
  const account = await openRoleAccount('owner', homeDir);
  if (!account.mnemonic) die('owner account has no mnemonic to back up');
  process.stdout.write('\nOwner recovery words (write them down, never share them):\n');
  process.stdout.write(`${account.mnemonic}\n`);
}

// --- register -----------------------------------------------------------

async function register(args: string[]): Promise<void> {
  const role = flag(args, '--role');
  if (role !== 'owner' && role !== 'agent') die('register needs --role owner|agent');
  const env = resolveEnv();
  const homeDir = env.homeDir;
  const account = await openRoleAccount(role, homeDir);
  const status = await restJson<{ account?: Record<string, unknown> }>(
    env.restUrl,
    `/qorechain/pqc/v1/account/${account.cosmos}`,
  ).catch(() => ({ account: undefined }));
  if (status.account && (status.account as Record<string, unknown>).registered) {
    process.stdout.write(`${role} ${account.cosmos} is already registered; nothing to do.\n`);
    return;
  }
  const proof = signProofOfPossession({
    chainId: CHAIN_ID,
    account: account.cosmos,
    keypair: account.pqc,
  });
  const ecdsaPubkey = Buffer.from(account.publicKey.replace(/^0x/, ''), 'hex');
  const msg = buildRegisterPqcKeyMsg(account.cosmos, {
    pqcKeypair: account.pqc,
    ecdsaPubkey,
    keyType: 'hybrid',
    proofOfPossession: proof,
  });
  // Registration is classical-signed (plan Appendix B.14).
  const res = await sendOwnerTx(account, [msg as unknown as { typeUrl: string; value: Record<string, unknown> }], {
    gas: 300_000n,
    restUrl: env.restUrl,
    rpcUrl: env.rpcUrl,
    homeDir,
    mode: 'classical',
  });
  if (!res.admitted) die(`registration rejected at admission: ${res.error ?? 'unknown error'}`);
  process.stdout.write(
    `Registered ${role} ${account.cosmos} (tx ${res.hash}, code ${res.code}).\n` +
      `Verify: ${env.restUrl}/qorechain/pqc/v1/account/${account.cosmos}\n`,
  );
}

// --- status / grants ----------------------------------------------------

async function status(): Promise<void> {
  const env = resolveEnv();
  const ctx = await loadRealContext(env);
  const s = await ctx.getStatus();
  const lines = [
    `Owner: ${s.owner}`,
    `Agent: ${s.agent}`,
    `Owner balance: ${formatQor(s.ownerBalanceUqor)} QOR`,
    `Agent float: ${formatQor(s.agentBalanceUqor)} QOR (one exec ~${s.execEstimateQor} QOR)`,
    `Owner PQ: registered=${s.ownerPqc.registered} algoId=${s.ownerPqc.algorithmId} possessionProven=${s.ownerPqc.possessionProven}`,
    `Agent PQ: registered=${s.agentPqc.registered} algoId=${s.agentPqc.algorithmId} possessionProven=${s.agentPqc.possessionProven}`,
    `Policy hash (file): ${s.policyHashFile}`,
    `Policy hash (on chain): ${s.policyHashOnChain ?? 'not checked — run verify-policy'}`,
    `Unlogged agent txs: ${s.unloggedCount}`,
    `Owner stake: ${formatQor(s.ownerStakeUqor)} QOR of ${formatQor(s.bondedTotalUqor)} QOR bonded`,
    ...s.grants.map((g) => `Grant: ${g.sentence}`),
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

async function grantPlan(): Promise<void> {
  const env = resolveEnv();
  const policy = await loadPolicyFile(env);
  const plan = compileGrantPlan(policy);
  process.stdout.write('Grant plan (owner -> agent):\n');
  for (const s of plan.sentences) process.stdout.write(`  - ${s}\n`);
  process.stdout.write(`${plan.worstCase}\nMemo: ${plan.memo}\nGas: ${plan.gas}\n`);
  const ctx = await loadRealContext(env).catch(() => null);
  if (ctx) {
    const onChain = await ctx.listGrants();
    process.stdout.write(`On-chain grants now: ${onChain.length}\n`);
    for (const g of onChain) process.stdout.write(`  - ${g.sentence}\n`);
  }
}

async function grantApply(): Promise<void> {
  const env = resolveEnv();
  const policy = await loadPolicyFile(env);
  const plan = compileGrantPlan(policy);
  const owner = await openRoleAccount('owner', env.homeDir);
  if (owner.cosmos !== policy.owner) die('owner keystore address does not match the policy owner');
  const res = await sendOwnerTx(owner, plan.msgs, {
    gas: plan.gas,
    memo: plan.memo,
    restUrl: env.restUrl,
    rpcUrl: env.rpcUrl,
    homeDir: env.homeDir,
  });
  if (!res.admitted) die(`grant tx rejected at admission: ${res.error ?? 'unknown error'}`);
  process.stdout.write(`Grant tx ${res.hash} (code ${res.code}). Memo: ${plan.memo}\n`);
  if (res.code !== 0) die(`grant tx mined with code ${res.code}: ${res.rawLog ?? ''}`);
  process.stdout.write('Grants applied. Re-read them with: regent status\n');
}

async function grantRevoke(): Promise<void> {
  const env = resolveEnv();
  const policy = await loadPolicyFile(env);
  const owner = await openRoleAccount('owner', env.homeDir);
  const msgs = buildRevokeAllMsgs(policy.owner, policy.agent);
  const res = await sendOwnerTx(
    owner,
    msgs as unknown as Array<{ typeUrl: string; value: Record<string, unknown> }>,
    { gas: 900_000n, restUrl: env.restUrl, rpcUrl: env.rpcUrl, homeDir: env.homeDir },
  );
  if (!res.admitted) die(`revoke tx rejected at admission: ${res.error ?? 'unknown error'}`);
  process.stdout.write(`Revoke tx ${res.hash} (code ${res.code}). All four grants revoked.\n`);
}

async function grantRenew(): Promise<void> {
  const env = resolveEnv();
  const policy = await loadPolicyFile(env);
  const now = Date.now();
  const policyExpiry = Date.parse(policy.validUntil);
  let next = now + 30 * 24 * 3600_000;
  if (next > policyExpiry) next = policyExpiry;
  if (next <= now) {
    die('policy valid_until has passed; edit policy/policy.md first, then run grant apply');
  }
  const plan = compileGrantPlan(policy, new Date(next));
  const owner = await openRoleAccount('owner', env.homeDir);
  const res = await sendOwnerTx(owner, plan.msgs, {
    gas: plan.gas,
    memo: plan.memo,
    restUrl: env.restUrl,
    rpcUrl: env.rpcUrl,
    homeDir: env.homeDir,
  });
  if (!res.admitted) die(`renew tx rejected at admission: ${res.error ?? 'unknown error'}`);
  process.stdout.write(`Renewed grants to ${new Date(next).toISOString()} (tx ${res.hash}, code ${res.code}).\n`);
}

async function verifyPolicy(): Promise<void> {
  const env = resolveEnv();
  const policy = await loadPolicyFile(env);
  const expected = `regent-policy:v1:${policy.hash}`;
  const data = await restJson<{
    txs?: Array<{ body?: { memo?: string } }>;
    tx_responses?: Array<{ txhash?: string; height?: string }>;
  }>(
    env.restUrl,
    `/cosmos/tx/v1beta1/txs?query=${encodeURIComponent(`message.action='/cosmos.authz.v1beta1.MsgGrant' AND message.sender='${policy.owner}'`)}&limit=5&order_by=ORDER_BY_DESC`,
  );
  const memos = (data.txs ?? []).map((t) => t.body?.memo ?? '');
  const found = memos.find((m) => m === expected);
  process.stdout.write(`Policy hash: ${policy.hash}\nExpected memo: ${expected}\n`);
  if (found) {
    const idx = memos.indexOf(found);
    process.stdout.write(`MATCH: latest grant tx memo equals the policy hash (tx ${data.tx_responses?.[idx]?.txhash ?? ''}).\n`);
  } else {
    process.stdout.write(`NO MATCH: no recent grant tx carries this memo. Recent memos: ${memos.join(' | ') || '(none)'}\n`);
    process.exitCode = 1;
  }
}

// --- owner actions ------------------------------------------------------

async function delegateSelf(args: string[]): Promise<void> {
  const validator = flag(args, '--validator');
  const qor = flag(args, '--qor');
  if (!validator || !qor) die('delegate-self needs --validator <valoper> --qor <n>');
  const env = resolveEnv();
  const owner = await openRoleAccount('owner', env.homeDir);
  const msg = staking.delegate({
    delegatorAddress: owner.cosmos,
    validatorAddress: validator,
    amount: { denom: 'uqor', amount: parseQor(qor).toString() },
  });
  const res = await sendOwnerTx(
    owner,
    [msg as unknown as { typeUrl: string; value: Record<string, unknown> }],
    { gas: 300_000n, restUrl: env.restUrl, rpcUrl: env.rpcUrl, homeDir: env.homeDir },
  );
  if (!res.admitted) die(`delegate rejected at admission: ${res.error ?? 'unknown error'}`);
  process.stdout.write(`Delegated ${qor} QOR to ${validator} (tx ${res.hash}, code ${res.code}).\n`);
}

async function ownerApprove(args: string[]): Promise<void> {
  const decisionHash = args[0];
  if (!/^[0-9a-f]{64}$/.test(decisionHash ?? '')) die('owner-approve needs a 64-hex decision hash');
  const env = resolveEnv();
  const lines = await readLocalLog(env.homeDir);
  let decision: Record<string, unknown> | null = null;
  for (const line of lines) {
    try {
      const e = JSON.parse(line) as Record<string, unknown>;
      if (e.hash === decisionHash) decision = e;
    } catch {
      // skip
    }
  }
  if (!decision) die(`no decision with hash ${decisionHash} in the local log`);
  const proposed = (decision.proposed ?? {}) as { params?: Record<string, unknown> };
  const payee = String(proposed.params?.payee ?? '');
  const amountQor = String(proposed.params?.amountQor ?? '');
  if (!payee || !amountQor) die('decision has no proposed payee/amount; cannot approve');
  const owner = await openRoleAccount('owner', env.homeDir);
  const msg = bank.send({
    fromAddress: owner.cosmos,
    toAddress: payee,
    amount: [{ denom: 'uqor', amount: parseQor(amountQor).toString() }],
  });
  const res = await sendOwnerTx(
    owner,
    [msg as unknown as { typeUrl: string; value: Record<string, unknown> }],
    {
      gas: 300_000n,
      memo: `regent1:approve:${decisionHash}`,
      restUrl: env.restUrl,
      rpcUrl: env.rpcUrl,
      homeDir: env.homeDir,
    },
  );
  if (!res.admitted) die(`approval rejected at admission: ${res.error ?? 'unknown error'}`);
  process.stdout.write(`Owner approval sent ${amountQor} QOR to ${payee} (tx ${res.hash}, code ${res.code}).\n`);
}

// --- verify-log ---------------------------------------------------------

async function verifyLog(): Promise<void> {
  const env = resolveEnv();
  const lines = await readLocalLog(env.homeDir);
  if (lines.length === 0) {
    process.stdout.write('Log is empty (no entries).\n');
    return;
  }
  let prev = '0'.repeat(64);
  let failures = 0;
  const pkByAgent = new Map<string, Uint8Array>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      process.stdout.write(`entry ${i + 1}: INVALID JSON\n`);
      failures++;
      continue;
    }
    const { hash, sig, ...rest } = entry as { hash: string; sig: string };
    const recomputed = _internals.sha256Hex(_internals.canonicalJSON(rest));
    const problems: string[] = [];
    if (recomputed !== hash) problems.push('hash mismatch');
    if (entry.prev !== prev) problems.push('prev mismatch');
    if (typeof entry.seq === 'number' && entry.seq !== i + 1) problems.push('seq mismatch');
    if (problems.length === 0 && typeof sig === 'string' && typeof entry.agent === 'string') {
      let pk = pkByAgent.get(entry.agent);
      if (!pk) {
        const status = await restJson<{ account?: { public_key?: string } }>(
          env.restUrl,
          `/qorechain/pqc/v1/account/${entry.agent}`,
        ).catch(() => ({ account: undefined }));
        const b64 = status.account?.public_key ?? '';
        if (b64) {
          pk = Buffer.from(b64, 'base64');
          pkByAgent.set(entry.agent, pk);
        }
      }
      if (pk) {
        const okSig = mldsa.verify(
          pk,
          new TextEncoder().encode(`regent-log-v1|${CHAIN_ID}|${hash}`),
          Buffer.from(sig, 'base64'),
        );
        if (!okSig) problems.push('ML-DSA signature does not verify');
      } else {
        problems.push('no on-chain public key for agent');
      }
    }
    if (problems.length > 0) {
      process.stdout.write(`entry ${i + 1} (${String(entry.id ?? '')}): FAIL ${problems.join('; ')}\n`);
      failures++;
    }
    prev = hash;
  }
  process.stdout.write(`verify-log: ${lines.length - failures}/${lines.length} entries valid.\n`);
  if (failures > 0) process.exitCode = 1;
}

// --- rotate-agent / drill-enroll / lab ----------------------------------

async function rotateAgent(): Promise<void> {
  const env = resolveEnv();
  const policy = await loadPolicyFile(env);
  const owner = await openRoleAccount('owner', env.homeDir);
  const revokeMsgs = buildRevokeAllMsgs(policy.owner, policy.agent);
  const revoke = await sendOwnerTx(
    owner,
    revokeMsgs as unknown as Array<{ typeUrl: string; value: Record<string, unknown> }>,
    { gas: 900_000n, restUrl: env.restUrl, rpcUrl: env.rpcUrl, homeDir: env.homeDir },
  );
  if (!revoke.admitted || revoke.code !== 0) die(`revoke failed (tx ${revoke.hash}, code ${revoke.code})`);
  process.stdout.write(`Old agent grants revoked (tx ${revoke.hash}).\n`);
  process.stdout.write('Create a new agent keystore with: regent keys init --role agent --out ~/.regent/agent.keystore.json\n');
  process.stdout.write('Then re-grant with: regent grant apply (after updating policy/policy.md with the new agent address).\n');
}

async function drillEnroll(args: string[]): Promise<void> {
  const address = args[0];
  if (!address || !address.startsWith('qor1')) die('drill-enroll needs an outside qor1... address');
  const env = resolveEnv();
  const drillOwnerPath =
    process.env.REGENT_DRILL_OWNER_KEYSTORE ?? join(env.homeDir, 'drill-owner.keystore.json');
  const drillPass = process.env.REGENT_DRILL_OWNER_PASSPHRASE;
  if (!drillPass) die('REGENT_DRILL_OWNER_PASSPHRASE is not set');
  const { openKeystoreFile } = await import('./realAdapter.js');
  const drillOwner = await openKeystoreFile(drillOwnerPath, drillPass);
  const payee = process.env.REGENT_DRILL_PAYEE ?? '';
  const validator = process.env.REGENT_DRILL_VALIDATOR ?? '';
  if (!payee || !validator) die('REGENT_DRILL_PAYEE and REGENT_DRILL_VALIDATOR must be set');
  const { authz } = await import('@qorechain/sdk');
  const { GenericAuthorization } = await import('cosmjs-types/cosmos/authz/v1beta1/authz');
  const expiry = { seconds: BigInt(Math.floor((Date.now() + 7 * 24 * 3600_000) / 1000)), nanos: 0 };
  const { SendAuthorization } = await import('cosmjs-types/cosmos/bank/v1beta1/authz');
  const { AuthorizationType, StakeAuthorization } = await import(
    'cosmjs-types/cosmos/staking/v1beta1/authz'
  );
  const msgs = [
    authz.grant({
      granter: drillOwner.cosmos,
      grantee: address,
      grant: {
        authorization: {
          typeUrl: '/cosmos.bank.v1beta1.SendAuthorization',
          value: SendAuthorization.encode({
            spendLimit: [{ denom: 'uqor', amount: '100000' }],
            allowList: [payee],
          }).finish(),
        },
        expiration: expiry,
      },
    }),
    authz.grant({
      granter: drillOwner.cosmos,
      grantee: address,
      grant: {
        authorization: {
          typeUrl: '/cosmos.staking.v1beta1.StakeAuthorization',
          value: StakeAuthorization.encode({
            maxTokens: { denom: 'uqor', amount: '500000' },
            allowList: { address: [validator] },
            authorizationType: AuthorizationType.AUTHORIZATION_TYPE_DELEGATE,
          }).finish(),
        },
        expiration: expiry,
      },
    }),
    authz.grant({
      granter: drillOwner.cosmos,
      grantee: address,
      grant: {
        authorization: {
          typeUrl: '/cosmos.authz.v1beta1.GenericAuthorization',
          value: GenericAuthorization.encode({ msg: '/cosmos.gov.v1.MsgVote' }).finish(),
        },
        expiration: expiry,
      },
    }),
  ];
  const res = await sendOwnerTx(
    drillOwner,
    msgs as unknown as Array<{ typeUrl: string; value: Record<string, unknown> }>,
    { gas: 900_000n, restUrl: env.restUrl, rpcUrl: env.rpcUrl, homeDir: env.homeDir },
  );
  if (!res.admitted) die(`drill enrolment rejected at admission: ${res.error ?? 'unknown error'}`);
  process.stdout.write(`Enrolled ${address} against DRILL_OWNER (tx ${res.hash}, code ${res.code}).\n`);
}

async function lab(args: string[]): Promise<void> {
  const name = args[0];
  if (process.env.REGENT_LAB_FORCE !== '1') {
    die('lab commands require REGENT_LAB_FORCE=1 (lab CLI only, never the MCP server)');
  }
  if (!name) die('lab needs a script name (see packages/lab/)');
  process.stdout.write('Type FORCE to run the lab script (forbidden attempts are broadcast for real): ');
  const typed = await new Promise<string>((resolve) => {
    let buf = '';
    process.stdin.resume();
    process.stdin.on('data', (ch: Buffer) => {
      buf += ch.toString('utf8');
      if (buf.includes('\n')) {
        process.stdin.pause();
        resolve(buf.trim());
      }
    });
  });
  if (typed !== 'FORCE') die('typed text was not FORCE; aborting');
  const script = join(process.cwd(), 'packages', 'lab', `${name}.mjs`);
  try {
    await execFileAsync(process.execPath, [script], { env: process.env });
    process.stdout.write(`lab ${name} finished.\n`);
  } catch (err) {
    die(`lab ${name} failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// --- main ---------------------------------------------------------------

export async function main(): Promise<void> {
  const [cmd, sub, ...rest] = process.argv.slice(2);
  try {
    switch (cmd) {
      case undefined:
      case '--help':
      case '-h':
      case 'help':
        process.stdout.write(usage());
        return;
      case 'serve':
        await serveMain();
        return;
      case 'keys':
        if (sub === 'init') await keysInit(rest);
        else if (sub === 'backup-owner') await keysBackupOwner();
        else die('keys needs init or backup-owner');
        return;
      case 'register':
        await register(rest);
        return;
      case 'status':
        await status();
        return;
      case 'delegate-self':
        await delegateSelf(rest);
        return;
      case 'grant':
        if (sub === 'plan') await grantPlan();
        else if (sub === 'apply') await grantApply();
        else if (sub === 'revoke') await grantRevoke();
        else if (sub === 'renew') await grantRenew();
        else die('grant needs plan|apply|revoke|renew');
        return;
      case 'verify-policy':
        await verifyPolicy();
        return;
      case 'watch': {
        if (rest.includes('--llm')) {
          die(
            'watch --llm (Mode D headless LLM adapter) is optional and not configured in this build. ' +
              'Use the scheduled Claude Code tick (Mode B, PR13) or watch --rules (Mode C).',
          );
        }
        const env = resolveEnv();
        const ctx = await loadRealContext(env);
        await runWatch(ctx);
        return;
      }
      case 'tick': {
        const env = resolveEnv();
        const ctx = await loadRealContext(env);
        await tickOnce(ctx, newWatchState());
        process.stdout.write('tick done.\n');
        return;
      }
      case 'anchor': {
        if (sub !== 'head' && sub !== 'heartbeat') die('anchor needs head|heartbeat');
        const env = resolveEnv();
        const ctx = await loadRealContext(env);
        const res = await doAnchor(ctx, sub);
        process.stdout.write(`anchor ${sub}: seq ${res.seq} memo ${res.memo} tx ${res.tx.hash ?? res.tx.error ?? 'failed'}\n`);
        return;
      }
      case 'inbox': {
        if (sub !== 'add') die('inbox needs add');
        const source = flag(rest, '--source') ?? 'manual';
        let text = flag(rest, '--text');
        const issue = flag(rest, '--from-issue');
        if (issue) {
          const { stdout } = await execFileAsync('gh', [
            'issue', 'view', issue, '--json', 'title,body', '--jq', '"\\(.title)\\n\\n\\(.body)"',
          ]);
          text = stdout.trim();
        }
        if (!text) die('inbox add needs --text <t> or --from-issue N');
        const env = resolveEnv();
        const id = issue ? `issue-${issue}` : `manual-${Date.now()}`;
        const path = await addInboxItem(env.homeDir, { id, source, text });
        process.stdout.write(`Inbox request ${id} written to ${path} (untrusted).\n`);
        return;
      }
      case 'owner-approve':
        await ownerApprove([sub ?? '', ...rest]);
        return;
      case 'publish-log': {
        const env = resolveEnv();
        const res = await publishLog(env.homeDir, env.repoRoot, { push: hasFlag(rest, '--push') });
        process.stdout.write(`publish-log: ${res.newLines} new lines -> ${res.logPath}${res.pushed ? ' (pushed)' : ''}\n`);
        return;
      }
      case 'verify-log':
        await verifyLog();
        return;
      case 'rotate-agent':
        await rotateAgent();
        return;
      case 'drill-enroll':
        await drillEnroll([sub ?? '', ...rest]);
        return;
      case 'lab':
        await lab([sub ?? '', ...rest]);
        return;
      default:
        process.stdout.write(usage());
        die(`unknown command: ${cmd}`);
    }
  } catch (err) {
    die(err instanceof Error ? err.message : String(err));
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((err: unknown) => {
    process.stderr.write(`regent: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
