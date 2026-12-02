// Public client API on the always-on host (read + signed write; no secrets served).
//
//   POST /inbox            one signed owner row for thread regent/client/<owner>.
//                          Accepted only if it chains onto the thread (seq, prev
//                          hash, owner->agent, fresh timestamp) AND its hybrid
//                          signature verifies against the ML-DSA-87 key the
//                          chain holds for the sender, with possession proven.
//                          The daemon re-verifies before it acts.
//   GET  /thread/<qor1…>   the whole thread (owner commands + agent replies).
//   GET  /clients          owners with a thread, newest first (addresses only).
//   GET  /kem              the agent's ML-KEM-1024 key record, read from the chain.
//                          A sealed row (body "sealed ml-kem-1024 <sha256>") must
//                          carry the envelope that hash names (packages/lab/sealed.mjs).
//   POST /drip             { address }: one-time 1 test QOR so a brand-new
//                          browser key can pay its first fees. Testnet only,
//                          once per address, only to an empty account, daily cap.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

const AGENT = (() => {
  try {
    const md = readFileSync(process.env.REGENT_POLICY_PATH ?? join(process.cwd(), 'policy', 'policy.md'), 'utf8');
    return /^agent:\s*(qor1[0-9a-z]+)/m.exec(md)?.[1] ?? '';
  } catch {
    return '';
  }
})();
const REST = process.env.REGENT_REST_URL ?? 'https://api-testnet.qore.host';
const CHAIN_ID = 'qorechain-diana';
const MAX_BODY = 40_000; // a sealed command carries an ML-KEM-1024 envelope (~7 KB)
const PER_OWNER_PER_HOUR = 40;
const MAX_THREADS = 2000;
const DRIP_UQOR = 1_000_000n;
const DRIP_DAILY_CAP = 40;
const ADDR = /^qor1[02-9ac-hj-np-z]{38}$/;

let labP = null;
let sealP = null;
const sealMod = () => (sealP ??= import('../../packages/lab/sealed.mjs'));
const lab = () => (labP ??= import('../../packages/lab/client-thread.mjs'));
let lockP = null;
const lockMod = () => (lockP ??= import('../../packages/mcp/dist/lock.js'));

function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const recent = new Map(); // owner -> [timestamps]
function rateOk(owner) {
  const now = Date.now();
  const list = (recent.get(owner) ?? []).filter((t) => now - t < 3600_000);
  if (list.length >= PER_OWNER_PER_HOUR) return false;
  list.push(now);
  recent.set(owner, list);
  return true;
}

export function createClientApi(home) {
  const threads = join(home, 'clients', 'threads');
  const dripPath = join(home, 'clients', 'drip.json');
  mkdirSync(threads, { recursive: true, mode: 0o700 });

  async function postInbox(req, res) {
    let row;
    try {
      row = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, { ok: false, reason: 'BodyNotJson' });
    }
    const owner = String(row?.from ?? '');
    if (!ADDR.test(owner) || owner === AGENT) return send(res, 400, { ok: false, reason: 'AddressMalformed' });
    if (row.to !== AGENT) return send(res, 400, { ok: false, reason: 'NotAddressedToRegent' });
    if (!rateOk(owner)) return send(res, 429, { ok: false, reason: 'TooManyMessages' });
    const path = join(threads, `${owner}.jsonl`);
    if (!existsSync(path) && readdirSync(threads).length >= MAX_THREADS) return send(res, 503, { ok: false, reason: 'ThreadCapReached' });
    const L = await lab();
    // A sealed command: the body must commit to the envelope it carries
    // (sha256), so the signature below covers the exact ciphertext.
    const sealedBad = await (await sealMod()).checkSealedRow(row);
    if (sealedBad) return send(res, 400, { ok: false, reason: sealedBad });
    // Signature first (no lock held during the network call).
    try {
      const { verifyMessageWithChain } = await import('@qorechain/qoresign/network');
      const v = await verifyMessageWithChain({ rest: REST, chainId: CHAIN_ID, signer: owner, data: String(row.text ?? ''), signature: row.signature });
      if (!v.possessionProven) return send(res, 403, { ok: false, reason: 'PossessionNotProven' });
    } catch (e) {
      return send(res, 403, { ok: false, reason: e?.code ?? 'SignatureRefused', detail: String(e?.message ?? '').slice(0, 200) });
    }
    const { withLock } = await lockMod();
    const out = await withLock(home, `client-${owner}`, async () => {
      const rows = existsSync(path) ? L.parseRows(readFileSync(path, 'utf8')) : [];
      const reason = L.checkClientRow(row, rows, { owner, agent: AGENT });
      if (reason) return { code: 409, body: { ok: false, reason, expectedSeq: rows.length + 1 } };
      const clean = {
        thread: row.thread, seq: row.seq, prev: row.prev, from: row.from, to: row.to,
        issuedAt: row.issuedAt, body: row.body, text: row.text,
        ...(typeof row.sealed === 'string' ? { sealed: row.sealed } : {}),
        signature: row.signature,
      };
      appendFileSync(path, `${JSON.stringify(clean)}\n`, { mode: 0o600 });
      return { code: 200, body: { ok: true, seq: row.seq } };
    });
    return send(res, out.code, out.body);
  }

  async function getThread(res, owner) {
    if (!ADDR.test(owner)) return send(res, 400, { ok: false, reason: 'AddressMalformed' });
    const path = join(threads, `${owner}.jsonl`);
    const L = await lab();
    const rows = existsSync(path) ? L.parseRows(readFileSync(path, 'utf8')) : [];
    return send(res, 200, { ok: true, agent: AGENT, owner, thread: L.clientThreadId(owner), rows });
  }

  function getClients(res) {
    const list = readdirSync(threads)
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => {
        const p = join(threads, f);
        const n = readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()).length;
        return { owner: f.replace(/\.jsonl$/, ''), messages: n, updatedAt: statSync(p).mtime.toISOString() };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return send(res, 200, { ok: true, agent: AGENT, clients: list });
  }

  // Public receipts for the model's answers: the signature NEAR AI's TEE made and the hardware evidence it was checked against.
  // They hold hashes and the signer, never the owner's text.
  function getModelReceipts(res) {
    const p = join(home, 'model-receipts.jsonl');
    const rows = existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()).slice(-30) : [];
    const receipts = [];
    for (const l of rows) { try { receipts.push(JSON.parse(l)); } catch { /* skip a torn line */ } }
    return send(res, 200, { ok: true, count: receipts.length, receipts: receipts.reverse(), models: { primary: process.env.REGENT_MODEL ?? 'z-ai/glm-5.3-flash', fallback: process.env.REGENT_MODEL_FALLBACK ?? 'Qwen/Qwen3.6-35B-A3B-FP8' }, keyConfigured: !!process.env.NEAR_AI_API_KEY });
  }

  let dripAcct = null;
  /** Send uqor from the drip account (hybrid-signed: it is PQ-registered). */
  async function dripSend(to, uqor, memo) {
    const core = await import('@regent/core');
    const { deriveUnifiedAccount } = await import('@qorechain/sdk');
    dripAcct ??= await deriveUnifiedAccount(process.env.REGENT_DRIP_MNEMONIC, 0);
    const chain = new core.Chain({ rest: REST, rpc: process.env.REGENT_RPC_URL ?? 'https://rpc-testnet.qore.host', evm: 'https://evm-testnet.qore.host' });
    return core.sendTx(chain, dripAcct, [core.innerSend(dripAcct.cosmos, to, uqor)], { gas: 400_000n, memo });
  }

  // MandateGate for every owner: the owner signs with ML-DSA-87, this host relays (pays gas only).
  let gateP = null;
  const gate = () =>
    (gateP ??= import('./gate-relay.mjs').then((m) => ({
      m,
      relay: m.createGateRelay({
        home,
        rest: REST,
        dripMnemonic: process.env.REGENT_DRIP_MNEMONIC,
        sendDrip: async (to, uqor, memo) => {
          const { withLock } = await lockMod();
          const r = await withLock(home, 'drip', () => dripSend(to, uqor, memo));
          if (!r.hash || r.code !== 0) throw new Error(`relayer top-up failed (code ${r.code})`);
          return r.hash;
        },
      }),
    })));
  async function postGate(req, res, step) {
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, { ok: false, reason: 'BodyNotJson' });
    }
    const g = await gate();
    const parsed = g.m.parseGateRequest(body);
    if (parsed.error) return send(res, 400, { ok: false, reason: parsed.error });
    if (!rateOk(`gate:${parsed.owner}`)) return send(res, 429, { ok: false, reason: 'TooManyMessages' });
    const { withLock } = await lockMod();
    const out = step === 'prepare' ? await g.relay.prepare(parsed) : await withLock(home, 'gate', () => g.relay.relay(parsed, body.sig));
    return send(res, out.code, out.body);
  }

  async function postDrip(req, res) {
    const mnemonic = process.env.REGENT_DRIP_MNEMONIC;
    if (!mnemonic) return send(res, 503, { ok: false, reason: 'DripNotConfigured' });
    let address;
    try {
      address = String(JSON.parse(await readBody(req))?.address ?? '');
    } catch {
      return send(res, 400, { ok: false, reason: 'BodyNotJson' });
    }
    if (!ADDR.test(address)) return send(res, 400, { ok: false, reason: 'AddressMalformed' });
    const { withLock } = await lockMod();
    const out = await withLock(home, 'drip', async () => {
      const book = existsSync(dripPath) ? JSON.parse(readFileSync(dripPath, 'utf8')) : { paid: {} };
      if (book.paid[address]) return { code: 409, body: { ok: false, reason: 'AlreadyFunded', tx: book.paid[address].tx } };
      const today = new Date().toISOString().slice(0, 10);
      const todayCount = Object.values(book.paid).filter((p) => String(p.at).startsWith(today)).length;
      if (todayCount >= DRIP_DAILY_CAP) return { code: 429, body: { ok: false, reason: 'DailyCapReached' } };
      const bal = await fetch(`${REST}/cosmos/bank/v1beta1/balances/${address}`).then((r) => r.json()).catch(() => null);
      const have = BigInt(bal?.balances?.find?.((b) => b.denom === 'uqor')?.amount ?? '0');
      if (have >= 300_000n) return { code: 409, body: { ok: false, reason: 'AccountAlreadyHasQor' } };
      const r = await dripSend(address, DRIP_UQOR, 'regent: first fees for a new owner key (testnet)');
      if (!r.hash || r.code !== 0) return { code: 502, body: { ok: false, reason: 'DripFailed', tx: r.hash ?? null, code: r.code ?? null, detail: String(r.error ?? r.rawLog ?? '').slice(0, 200) } };
      book.paid[address] = { tx: r.hash, at: new Date().toISOString(), uqor: DRIP_UQOR.toString() };
      writeFileSync(dripPath, `${JSON.stringify(book, null, 2)}\n`, { mode: 0o600 });
      return { code: 200, body: { ok: true, tx: r.hash, height: r.height ?? null, uqor: DRIP_UQOR.toString() } };
    });
    return send(res, out.code, out.body);
  }

  /** The agent's ML-KEM-1024 key as the CHAIN holds it (browsers read the chain themselves). */
  async function getKem(res) {
    const j = await fetch(`${REST}/qorechain/pqc/v1/kem/${AGENT}`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.json()).catch(() => null);
    if (!j) return send(res, 503, { ok: false, reason: 'ChainUnreachable' });
    return send(res, 200, {
      ok: true,
      agent: AGENT,
      found: Boolean(j.found),
      algorithm: j.key?.algorithm_name ?? j.key?.algorithmName ?? null,
      registeredHeight: j.key?.registered_height ?? j.key?.registeredHeight ?? null,
      source: `${REST}/qorechain/pqc/v1/kem/${AGENT}`,
      scheme: 'ML-KEM-1024 (FIPS 203) + HKDF-SHA256 + AES-256-GCM; see packages/lab/sealed.mjs',
    });
  }

  /** Returns true when the request was handled here. */
  return async function handle(req, res, path) {
    if (req.method === 'OPTIONS' && (path === '/inbox' || path === '/drip' || path === '/gate/prepare' || path === '/gate/relay')) {
      res.statusCode = 204;
      res.setHeader('access-control-allow-methods', 'POST, OPTIONS');
      res.setHeader('access-control-allow-headers', 'content-type');
      res.setHeader('access-control-max-age', '600');
      res.end();
      return true;
    }
    try {
      if (path === '/inbox' && req.method === 'POST') return await postInbox(req, res), true;
      if (path === '/drip' && req.method === 'POST') return await postDrip(req, res), true;
      if (path === '/gate/prepare' && req.method === 'POST') return await postGate(req, res, 'prepare'), true;
      if (path === '/gate/relay' && req.method === 'POST') return await postGate(req, res, 'relay'), true;
      if (path === '/clients' && req.method === 'GET') return getClients(res), true;
      if (path === '/model-receipts' && req.method === 'GET') return getModelReceipts(res), true;
      if (path === '/kem' && req.method === 'GET') return await getKem(res), true;
      if (path.startsWith('/thread/') && req.method === 'GET') return await getThread(res, path.slice(8)), true;
    } catch (e) {
      send(res, 500, { ok: false, reason: 'ServerError', detail: String(e?.message ?? e).slice(0, 200) });
      return true;
    }
    return false;
  };
}
