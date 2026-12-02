// gate-relay.mjs: lets any owner put a post-quantum mandate in MandateGate from the browser.
//
// The owner signs; this host only pays the EVM gas. The owner's browser (or QoreX) signs
// "regent-mandate-v1:<bind|policy>:<digest>" with its ML-DSA-87 key, and the contract checks
// that signature with the pqcVerify precompile against the key x/pqc holds for the owner.
// The relayer cannot change a payee, a cap or a nonce without breaking the signature, and
// it calls only MandateGate's bind and setPolicy. The relayer is a separate account derived
// from the drip mnemonic (index 1); the drip account tops it up when it runs low.
// QoreChain lets no account use the EVM lane without a registered ML-DSA-87 key and an
// EVM window opened with a hybrid signature, so the relayer registers its own key once and
// opens a one-transaction window scoped to MandateGate before each relay.
import { fromBech32, toBech32 } from '@cosmjs/encoding';
import { createPublicClient, createWalletClient, defineChain, http, keccak256, parseAbi, toHex, BaseError, ContractFunctionRevertedError } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

export const GATE = (process.env.REGENT_MANDATE_GATE ?? '0xdca4dc458f27cc4ca332ff7bdc5e6f80089a6a4f').toLowerCase();
const EVM = process.env.REGENT_EVM_RPC_URL ?? 'https://evm-testnet.qore.host';
const ABI = parseAbi([
  'function bind(address owner, bytes pk, bytes sig)',
  'function setPolicy(address owner, uint64 nonce, address[] payees, uint128 perTxUqor, uint128 dailyUqor, bytes pk, bytes sig)',
  'function bindDigest(address owner, bytes32 pkHash) view returns (bytes32)',
  'function policyDigest(address owner, uint64 nonce, address[] payees, uint128 perTxUqor, uint128 dailyUqor) view returns (bytes32)',
  'function mandateOf(address owner) view returns (bytes32 pkHash, uint64 nonce, uint128 perTxUqor, uint128 dailyUqor, uint64 updatedAt, bytes32 policyHash, address[] payees)',
  'error AlreadyBound()',
  'error NotBound()',
  'error WrongKey()',
  'error BadPqcSignature()',
  'error BadNonce(uint64 expected, uint64 got)',
  'error TooManyPayees()',
  'error PrecompileCallFailed()',
]);
const ADDR = /^qor1[02-9ac-hj-np-z]{38}$/;
const MAX_PAYEES = 16;
const RELAYS_PER_DAY = 60;
const POLICIES_PER_OWNER_PER_DAY = 6;
const GAS = 2_500_000n;

const chain = defineChain({ id: 9800, name: 'QoreChain Diana EVM', nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 }, rpcUrls: { default: { http: [EVM] } } });
const pub = createPublicClient({ chain, transport: http(EVM, { timeout: 20_000 }) });
const toEvm = (q) => toHex(fromBech32(q, 90).data).toLowerCase();

/** Parse and check what the browser sent. Returns { error } or the clean request. */
export function parseGateRequest(body) {
  const owner = String(body?.owner ?? '');
  if (!ADDR.test(owner)) return { error: 'AddressMalformed' };
  const action = body?.action;
  if (action !== 'bind' && action !== 'policy') return { error: 'ActionMustBeBindOrPolicy' };
  if (action === 'bind') return { owner, action };
  const payees = Array.isArray(body.payees) ? body.payees.map(String) : null;
  if (!payees || payees.length === 0 || payees.length > MAX_PAYEES || !payees.every((p) => ADDR.test(p))) return { error: 'PayeesMalformed' };
  if (new Set(payees).size !== payees.length) return { error: 'PayeesRepeated' };
  let perTx, daily;
  try {
    perTx = BigInt(String(body.perTxUqor));
    daily = BigInt(String(body.dailyUqor));
  } catch {
    return { error: 'CapsMalformed' };
  }
  if (perTx <= 0n || daily < perTx || daily > 10n ** 15n) return { error: 'CapsMalformed' };
  return { owner, action, payees, perTx, daily };
}

/** Human text for a contract revert. */
export function explainRevert(name) {
  return (
    {
      AlreadyBound: 'This account is already bound to its key in MandateGate.',
      NotBound: 'Bind your key first.',
      WrongKey: 'The key on chain is not the key this account was bound to.',
      BadPqcSignature: 'The ML-DSA-87 signature did not verify against your key on chain.',
      BadNonce: 'Someone changed the policy meanwhile. Sign again.',
      TooManyPayees: 'Too many payees (16 at most).',
    }[name] ?? `MandateGate refused it (${name}).`
  );
}

export function createGateRelay({ home, rest, dripMnemonic, sendDrip }) {
  let relayer = null;
  const book = { day: '', total: 0, owners: new Map() };

  async function pqKey(owner) {
    const j = await fetch(`${rest}/qorechain/pqc/v1/account/${owner}`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.json());
    if (!j?.account?.public_key) return null;
    return toHex(Buffer.from(j.account.public_key, 'base64'));
  }

  async function prepare(req) {
    const pk = await pqKey(req.owner);
    if (!pk) return { code: 409, body: { ok: false, reason: 'NoPqKeyOnChain', detail: 'Register your ML-DSA-87 key on chain first (step 2).' } };
    const ownerEvm = toEvm(req.owner);
    const m = await pub.readContract({ address: GATE, abi: ABI, functionName: 'mandateOf', args: [ownerEvm] });
    const boundHash = m[0];
    const bound = !/^0x0+$/.test(boundHash);
    const mandate = { bound, keyMatchesChain: bound && boundHash === keccak256(pk), nonce: Number(m[1]), perTxUqor: m[2].toString(), dailyUqor: m[3].toString(), payees: m[6].map((p) => toBech32('qor', Buffer.from(p.slice(2), 'hex'))) };
    let digest, nonce = null;
    if (req.action === 'bind') {
      if (bound) return { code: 409, body: { ok: false, reason: 'AlreadyBound', mandate } };
      digest = await pub.readContract({ address: GATE, abi: ABI, functionName: 'bindDigest', args: [ownerEvm, keccak256(pk)] });
    } else {
      if (!bound) return { code: 409, body: { ok: false, reason: 'NotBound', mandate } };
      nonce = mandate.nonce + 1;
      digest = await pub.readContract({ address: GATE, abi: ABI, functionName: 'policyDigest', args: [ownerEvm, BigInt(nonce), req.payees.map(toEvm), req.perTx, req.daily] });
    }
    return { code: 200, body: { ok: true, gate: GATE, data: `regent-mandate-v1:${req.action}:${digest}`, nonce, mandate } };
  }

  const REST_RPC = process.env.REGENT_RPC_URL ?? 'https://rpc-testnet.qore.host';
  async function getRelayer() {
    if (relayer) return relayer;
    const sdk = await import('@qorechain/sdk');
    const core = await import('@regent/core');
    const acct = await sdk.deriveUnifiedAccount(dripMnemonic, 1);
    const account = privateKeyToAccount(String(acct.privateKey).startsWith('0x') ? acct.privateKey : `0x${acct.privateKey}`);
    const cchain = new core.Chain({ rest, rpc: REST_RPC, evm: EVM });
    relayer = { sdk, core, acct, cchain, account, cosmos: acct.cosmos, wallet: createWalletClient({ account, chain, transport: http(EVM, { timeout: 30_000 }) }) };
    return relayer;
  }

  async function topUp(r) {
    const bal = await pub.getBalance({ address: r.account.address });
    if (bal >= 10n ** 18n) return null; // 1 QOR is enough for a few relays
    const tx = await sendDrip(r.cosmos, 3_000_000n, 'regent: gas for the MandateGate relayer (testnet)');
    for (let i = 0; i < 15 && (await pub.getBalance({ address: r.account.address })) < 10n ** 18n; i++) await new Promise((s) => setTimeout(s, 2000));
    return tx;
  }

  /** The relayer's own ML-DSA-87 key, registered once (QoreChain requires it for the EVM lane). */
  async function ensureRegistered(r) {
    if (await pqKey(r.cosmos)) return null;
    const proof = r.sdk.signProofOfPossession({ chainId: 'qorechain-diana', account: r.cosmos, keypair: r.acct.pqc });
    const msg = r.sdk.buildRegisterPqcKeyMsg(r.cosmos, { pqcKeypair: r.acct.pqc, ecdsaPubkey: Buffer.from(String(r.acct.publicKey).replace(/^0x/, ''), 'hex'), keyType: 'hybrid', proofOfPossession: proof });
    const t = await r.core.sendTx(r.cchain, r.acct, [msg], { gas: 450_000n, mode: 'classical', memo: 'regent: register the MandateGate relayer key (testnet)' });
    if (!t.hash || t.code !== 0) throw new Error(`relayer key registration failed (code ${t.code})`);
    for (let i = 0; i < 10 && !(await pqKey(r.cosmos)); i++) await new Promise((s) => setTimeout(s, 2000));
    return t.hash;
  }

  /** A hybrid-signed EVM window for exactly one transaction, to MandateGate only. */
  async function openWindow(r) {
    const gasPrice = await pub.getGasPrice();
    const msg = r.sdk.openEvmWindowMsg({ sender: r.cosmos, blocks: 120n, maxTxs: 1n, maxValue: gasPrice * GAS, allowedTargets: [GATE] });
    const t = await r.core.sendTx(r.cchain, r.acct, [msg], { gas: 800_000n, mode: 'hybrid', memo: 'regent: one-tx EVM window, MandateGate only' });
    if (!t.hash || t.code !== 0) throw new Error(`EVM window failed (code ${t.code})`);
    return t.hash;
  }

  function allow(owner, action) {
    const day = new Date().toISOString().slice(0, 10);
    if (book.day !== day) Object.assign(book, { day, total: 0, owners: new Map() });
    if (book.total >= RELAYS_PER_DAY) return 'RelayDailyCapReached';
    const n = book.owners.get(owner) ?? 0;
    if (action === 'policy' && n >= POLICIES_PER_OWNER_PER_DAY) return 'TooManyPolicyChangesToday';
    book.total += 1;
    book.owners.set(owner, n + 1);
    return null;
  }

  async function relay(req, sigB64) {
    if (!dripMnemonic) return { code: 503, body: { ok: false, reason: 'RelayNotConfigured' } };
    let sig;
    try {
      sig = toHex(Buffer.from(String(sigB64 ?? ''), 'base64'));
    } catch {
      return { code: 400, body: { ok: false, reason: 'SignatureMalformed' } };
    }
    if (sig.length !== 2 + 2 * 4627) return { code: 400, body: { ok: false, reason: 'SignatureMalformed', detail: 'An ML-DSA-87 signature is 4627 bytes.' } };
    const p = await prepare(req);
    if (p.code !== 200) return p;
    const pk = await pqKey(req.owner);
    const ownerEvm = toEvm(req.owner);
    const args = req.action === 'bind' ? [ownerEvm, pk, sig] : [ownerEvm, BigInt(p.body.nonce), req.payees.map(toEvm), req.perTx, req.daily, pk, sig];
    const functionName = req.action === 'bind' ? 'bind' : 'setPolicy';
    const r = await getRelayer();
    // Simulate first: a bad signature costs the relayer nothing.
    try {
      await pub.simulateContract({ address: GATE, abi: ABI, functionName, args, account: r.account, gas: GAS });
    } catch (e) {
      const rev = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
      const name = rev?.data?.errorName ?? 'Reverted';
      return { code: 400, body: { ok: false, reason: name, detail: explainRevert(name) } };
    }
    const why = allow(req.owner, req.action);
    if (why) return { code: 429, body: { ok: false, reason: why } };
    const fund = await topUp(r);
    const registered = await ensureRegistered(r);
    const window = await openWindow(r);
    const hash = await r.wallet.writeContract({ address: GATE, abi: ABI, functionName, args, gas: GAS });
    const rc = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
    return {
      code: rc.status === 'success' ? 200 : 502,
      body: { ok: rc.status === 'success', tx: hash, block: Number(rc.blockNumber), gasUsed: rc.gasUsed.toString(), relayer: r.account.address, window, ...(fund ? { relayerTopUp: fund } : {}), ...(registered ? { relayerKeyRegistered: registered } : {}), nonce: p.body.nonce },
    };
  }

  return { prepare, relay, getRelayer };
}
