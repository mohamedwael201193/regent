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
const MAX_BODY = 12_000;
const PER_OWNER_PER_HOUR = 40;
const MAX_THREADS = 2000;
const DRIP_UQOR = 1_000_000n;
const DRIP_DAILY_CAP = 40;
const ADDR = /^qor1[02-9ac-hj-np-z]{38}$/;

let labP = null;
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
        issuedAt: row.issuedAt, body: row.body, text: row.text, signature: row.signature,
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

  let dripAcct = null;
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
      const core = await import('@regent/core');
      const { deriveUnifiedAccount } = await import('@qorechain/sdk');
      dripAcct ??= await deriveUnifiedAccount(mnemonic, 0);
      const chain = new core.Chain({ rest: REST, rpc: process.env.REGENT_RPC_URL ?? 'https://rpc-testnet.qore.host', evm: 'https://evm-testnet.qore.host' });
      const msg = core.innerSend(dripAcct.cosmos, address, DRIP_UQOR);
      const r = await core.sendTx(chain, dripAcct, [msg], { gas: 400_000n, memo: 'regent: first fees for a new owner key (testnet)' });
      if (!r.hash || r.code !== 0) return { code: 502, body: { ok: false, reason: 'DripFailed', tx: r.hash ?? null, code: r.code ?? null, detail: String(r.error ?? r.rawLog ?? '').slice(0, 200) } };
      book.paid[address] = { tx: r.hash, at: new Date().toISOString(), uqor: DRIP_UQOR.toString() };
      writeFileSync(dripPath, `${JSON.stringify(book, null, 2)}\n`, { mode: 0o600 });
      return { code: 200, body: { ok: true, tx: r.hash, height: r.height ?? null, uqor: DRIP_UQOR.toString() } };
    });
    return send(res, out.code, out.body);
  }

  /** Returns true when the request was handled here. */
  return async function handle(req, res, path) {
    if (req.method === 'OPTIONS' && (path === '/inbox' || path === '/drip')) {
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
      if (path === '/clients' && req.method === 'GET') return getClients(res), true;
      if (path.startsWith('/thread/') && req.method === 'GET') return await getThread(res, path.slice(8)), true;
    } catch (e) {
      send(res, 500, { ok: false, reason: 'ServerError', detail: String(e?.message ?? e).slice(0, 200) });
      return true;
    }
    return false;
  };
}
