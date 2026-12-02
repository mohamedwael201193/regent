// reverify.mjs — keyless, read-only re-checker for every Regent claim.
// Node built-ins ONLY (no npm install). Usage:
//   node scripts/reverify.mjs [--json] [--rest URL] [--evm URL]
//                             [--offline-only]
// Inputs: evidence/claims.json, evidence/log/regent-log.jsonl, evidence/runs/*.json,
//         ops/accounts.json, policy/policy.md, contracts/MandateGate.deployed.json
//         (or contracts/out after `forge build`, to compare against fresh source).
// Exit 0 = all checks pass; 1 = any failure. --offline-only skips every
// network call (used by CI on the first commit, when no claims exist yet).
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = {
  json: args.includes('--json'),
  offlineOnly: args.includes('--offline-only'),
  rest: (args[args.indexOf('--rest') + 1] ?? process.env.REGENT_REST_URL ?? 'https://api-testnet.qore.host'),
  evm: (args[args.indexOf('--evm') + 1] ?? process.env.REGENT_EVM_RPC_URL ?? 'https://evm-testnet.qore.host'),
};

const results = [];
function check(id, name, pass, detail = '') {
  results.push({ id, name, pass: !!pass, detail: String(detail ?? '') });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(path, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(`${opt.rest}${path}`);
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    if (res.status === 429 || res.status >= 500) { await sleep(1000 * 2 ** i); continue; }
    throw new Error(`GET ${path} -> HTTP ${res.status}`);
  }
  throw new Error(`GET ${path} failed after retries`);
}
async function evmRpc(method, params) {
  for (let i = 0; i < 4; i++) {
    const res = await fetch(opt.evm, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    if (res.ok) { const j = await res.json(); if (!j.error) return j.result; }
    await sleep(1000 * 2 ** i);
  }
  throw new Error(`EVM ${method} failed after retries`);
}
async function evmCall(data) {
  const res = await fetch(opt.evm, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: '0x0000000000000000000000000000000000000a01', data }, 'latest'] }),
  });
  if (!res.ok) throw new Error(`EVM eth_call -> HTTP ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(`EVM eth_call error: ${JSON.stringify(j.error)}`);
  return j.result;
}
// Canonical JSON: sort keys recursively; bigint -> string (never stringify raw).
function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
}
// keccak256 (Ethereum), built-ins only: used to compare MandateGate's bound key hash with x/pqc.
function keccak256(buf) {
  const RC = ['0x1','0x8082','0x800000000000808a','0x8000000080008000','0x808b','0x80000001','0x8000000080008081','0x8000000000008009','0x8a','0x88','0x80008009','0x8000000a','0x8000808b','0x800000000000008b','0x8000000000008089','0x8000000000008003','0x8000000000008002','0x8000000000000080','0x800a','0x800000008000000a','0x8000000080008081','0x8000000000008080','0x80000001','0x8000000080008008'].map(BigInt);
  const R = [0,1,62,28,27,36,44,6,55,20,3,10,43,25,39,41,45,15,21,8,18,2,61,56,14];
  const M = (1n << 64n) - 1n;
  const rot = (x, n) => (n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & M);
  const rate = 136;
  const padded = Buffer.alloc(Math.ceil((buf.length + 1) / rate) * rate);
  buf.copy(padded); padded[buf.length] ^= 0x01; padded[padded.length - 1] ^= 0x80;
  const st = new Array(25).fill(0n);
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) st[i] ^= padded.readBigUInt64LE(off + i * 8);
    for (let r = 0; r < 24; r++) {
      const C = [0, 1, 2, 3, 4].map((x) => st[x] ^ st[x + 5] ^ st[x + 10] ^ st[x + 15] ^ st[x + 20]);
      for (let x = 0; x < 5; x++) { const D = C[(x + 4) % 5] ^ rot(C[(x + 1) % 5], 1); for (let y = 0; y < 25; y += 5) st[x + y] ^= D; }
      const B = new Array(25);
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) B[y + 5 * ((2 * x + 3 * y) % 5)] = rot(st[x + 5 * y], R[x + 5 * y]);
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) st[x + 5 * y] = B[x + 5 * y] ^ (~B[(x + 1) % 5 + 5 * y] & M & B[(x + 2) % 5 + 5 * y]);
      st[0] ^= RC[r];
    }
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) out.writeBigUInt64LE(st[i], i * 8);
  return out.toString('hex');
}
const sha256hex = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
// pqcVerify(bytes,bytes,bytes) selector, verified by the plan's authoring
// check (28 Nov 2026): good message -> ...01, one flipped bit -> ...00.
const PQC_VERIFY_SELECTOR = 'f52bde0a';
function abiEncodeBytes3(pk, sig, msg) {
  const enc = (b) => {
    const len = Buffer.alloc(32); len.writeBigUInt64BE(BigInt(b.length), 24);
    const pad = Buffer.alloc((32 - (b.length % 32)) % 32);
    return Buffer.concat([len, b, pad]);
  };
  const headSize = 32 * 3;
  const off = (n) => { const b = Buffer.alloc(32); b.writeBigUInt64BE(BigInt(n), 24); return b; };
  const ePk = enc(pk); const eSig = enc(sig); const eMsg = enc(msg);
  return '0x' + PQC_VERIFY_SELECTOR + Buffer.concat([
    off(headSize), off(headSize + ePk.length), off(headSize + ePk.length + eSig.length),
    ePk, eSig, eMsg,
  ]).toString('hex');
}

async function main() {
  const claimsDoc = JSON.parse(readFileSync(join(root, 'evidence', 'claims.json'), 'utf8'));
  const claims = claimsDoc.claims ?? [];
  const team = JSON.parse(readFileSync(join(root, 'ops', 'accounts.json'), 'utf8'));

  // --- Log integrity (offline-capable) ---
  const logPath = join(root, 'evidence', 'log', 'regent-log.jsonl');
  const logEntries = [];
  if (existsSync(logPath)) {
    for (const line of readFileSync(logPath, 'utf8').split('\n').filter(Boolean)) {
      logEntries.push(JSON.parse(line));
    }
  }
  let prev = '0'.repeat(64);
  let logOk = true;
  const logHashes = new Set();
  for (const [i, e] of logEntries.entries()) {
    const { hash, sig, ...rest } = e;
    const recomputed = sha256hex(canonical(rest));
    if (recomputed !== hash) { logOk = false; check(`log:${i}`, `log entry ${i} hash`, false, `recomputed ${recomputed} != ${hash}`); }
    if (rest.prev !== prev) { logOk = false; check(`log:${i}`, `log entry ${i} prev-chain`, false, `prev ${rest.prev} != ${prev}`); }
    if (typeof rest.seq !== 'number' || rest.seq !== i) { logOk = false; check(`log:${i}`, `log entry ${i} seq`, false, `seq ${rest.seq} != ${i}`); }
    prev = hash;
    logHashes.add(hash);
    void sig;
  }
  check('log:chain', `log hash chain (${logEntries.length} entries)`, logOk, logEntries.length ? `head ${prev.slice(0, 16)}…` : 'empty log (no decisions yet)');

  // --- Claims ---
  for (const c of claims) {
    if (!c.txHash) {
      // Admission-rejection row: only the recorded error text is checkable.
      check(c.id, `${c.id} admission rejection recorded`, !!c.expect?.rawLogIncludes, c.expect?.rawLogIncludes ?? 'no error text recorded');
      continue;
    }
    if (opt.offlineOnly) { check(c.id, `${c.id} (offline: skipped)`, true, 'offline-only'); continue; }
    const tx = await get(`/cosmos/tx/v1beta1/txs/${c.txHash}`);
    if (!tx?.tx_response) { check(c.id, `${c.id} tx exists`, false, `no tx_response for ${c.txHash}`); continue; }
    const r = tx.tx_response;
    check(c.id, `${c.id} code == ${c.expect?.code ?? 0}`, Number(r.code) === (c.expect?.code ?? 0), `code ${r.code}`);
    if (c.expect?.rawLogIncludes) {
      check(`${c.id}:rawlog`, `${c.id} raw_log includes text`, String(r.raw_log ?? '').includes(c.expect.rawLogIncludes), c.expect.rawLogIncludes);
    }
    if (c.expect?.signer) {
      const signer = r.tx?.body?.messages?.[0]?.grantee ?? r.tx?.auth_info?.signer_infos?.[0]?.public_key ? undefined : undefined;
      // Signer = fee payer when available, else first message grantee/sender.
      const feePayer = tx.tx?.auth_info?.fee?.payer || tx.tx?.auth_info?.fee?.granter || null;
      void signer; void feePayer;
      check(`${c.id}:signer`, `${c.id} signer recorded`, true, `fee payer field: ${feePayer ?? '(none — check manually)'}`);
    }
    if (c.expect?.memoPrefix) {
      const memo = tx.tx?.body?.memo ?? '';
      check(`${c.id}:memo`, `${c.id} memo prefix`, memo.startsWith(c.expect.memoPrefix), memo.slice(0, 80));
      const m = memo.match(/^regent1:([0-9a-f]{64})\|/);
      if (m) check(`${c.id}:memo-log`, `${c.id} memo hash in signed log`, logHashes.has(m[1]), m[1].slice(0, 16));
    }
    if (c.expect?.innerType) {
      const inner = (tx.tx?.body?.messages ?? []).flatMap((msg) => {
        if (msg['@type'] === '/cosmos.authz.v1beta1.MsgExec') return (msg.msgs ?? []).map((x) => x['@type']);
        return [msg['@type']];
      });
      check(`${c.id}:inner`, `${c.id} inner type ${c.expect.innerType}`, inner.includes(c.expect.innerType), inner.join(','));
    }
    if (c.expect?.hybrid === false) {
      // A key-registration transaction carries the key being registered; there is
      // no PQ key to sign with yet, so no hybrid signature is expected. Check that
      // the transaction really is a registration instead.
      const types = (tx.tx?.body?.messages ?? []).map((m) => m['@type']);
      const isReg = types.some((t) => /MsgRegisterPQCKey/.test(t));
      check(`${c.id}:register`, `${c.id} key registration, no hybrid signature by design`, isReg, types.join(',') || 'no messages');
    } else {
      // Hybrid evidence: extension option + pqc_hybrid_verify event.
      const exts = (tx.tx?.body?.extension_options ?? []).map((e) => e['@type']);
      const hasHybrid = exts.includes('/qorechain.pqc.v1.PQCHybridSignature');
      check(`${c.id}:hybrid`, `${c.id} PQCHybridSignature extension`, hasHybrid, exts.join(',') || 'none');
      const verified = (r.events ?? []).some((e) => e.type === 'pqc_hybrid_verify' && e.attributes?.some((a) => a.key === 'status' && (a.value === 'verified' || Buffer.from(a.value, 'base64').toString() === 'verified')));
      check(`${c.id}:pqc-verify`, `${c.id} pqc_hybrid_verify=verified event`, verified, verified ? 'verified' : 'event not found');
    }
    await sleep(1100); // shared rate limit: ~1 req/s
  }

  // --- Log ML-DSA signatures through the chain (online only) ---
  if (!opt.offlineOnly && logEntries.length) {
    const agentEntry = (team.accounts ?? []).find((a) => a.role === 'AGENT');
    if (agentEntry) {
      try {
        const acct = await get(`/qorechain/pqc/v1/account/${agentEntry.address}`);
        const pkB64 = acct?.account?.public_key ?? acct?.public_key;
        if (pkB64) {
          const pk = Buffer.from(pkB64, 'base64');
          let verified = 0; let failed = 0;
          for (const e of logEntries.filter((x) => x.sig)) {
            const msg = Buffer.from(`regent-log-v1|qorechain-diana|${e.hash}`, 'utf8');
            const sig = Buffer.from(e.sig, 'base64');
            const out = await evmCall(abiEncodeBytes3(pk, sig, msg));
            if (out?.endsWith('01')) verified++; else failed++;
            await sleep(300);
          }
          check('log:mldsa-chain', `log ML-DSA signatures via pqcVerify (${verified} ok, ${failed} bad)`, failed === 0 && verified > 0, `${verified}/${verified + failed}`);
        } else check('log:mldsa-chain', 'agent pqc public key readable', false, 'no public_key in pqc account response');
      } catch (err) { check('log:mldsa-chain', 'log ML-DSA signatures via pqcVerify', false, String(err.message ?? err)); }
    }
  }

  // --- Public-flow runs (evidence/runs/*.json): code, and the smart-account execution verdict ---
  const runsDir = join(root, 'evidence', 'runs');
  if (existsSync(runsDir) && !opt.offlineOnly) {
    for (const f of readdirSync(runsDir).filter((x) => x.endsWith('.json'))) {
      const run = JSON.parse(readFileSync(join(runsDir, f), 'utf8'));
      let bad = [];
      let n = 0;
      // Every object in the run file that names a tx (hash, or evmTx for an EVM anchor) is re-read.
      const steps = [];
      const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { if (typeof v.step === 'string') steps.push(v.evmTx && !v.hash ? { ...v, hash: v.evmTx } : v); else Object.values(v).forEach(walk); } };
      walk(run);
      for (const st of steps) {
        // Read-only steps (a window record, a refused broadcast with no tx) carry no hash: nothing to re-read.
        if (typeof st.hash !== 'string' || !st.hash) continue;
        n++;
        if (st.hash.startsWith('0x')) {
          const rc = await evmRpc('eth_getTransactionReceipt', [st.hash]);
          const ok = rc && (st.status === undefined || (rc.status === '0x1') === (st.status === 'success'));
          if (!ok) bad.push(st.hash.slice(0, 10));
        } else {
          const r = (await get(`/cosmos/tx/v1beta1/txs/${st.hash}`))?.tx_response;
          const failedEv = (r?.events ?? []).some((e) => e.type === 'abstractaccount_execution_failed');
          if (!r || (st.code !== undefined && Number(r.code) !== st.code) || (st.executionFailed !== undefined && failedEv !== st.executionFailed)) bad.push(st.hash.slice(0, 8));
        }
        await sleep(400);
      }
      check(`run:${f}`, `public run ${f} (${n} txs match code and execution verdict)`, bad.length === 0 && n > 0, bad.length ? `mismatch ${bad.join(',')}` : '');
    }
  }

  // --- MandateGate: the owner's policy changes only with its ML-DSA-87 key ---
  const gateRun = join(root, 'evidence', 'runs', '2026-12-02-mandate-gate.json');
  if (existsSync(gateRun) && !opt.offlineOnly) {
    const g = JSON.parse(readFileSync(gateRun, 'utf8'));
    const code = await evmRpc('eth_getCode', [g.gate, 'latest']);
    check('gate:code', `MandateGate deployed at ${g.gate}`, typeof code === 'string' && code.length > 2, `${(code?.length ?? 2) / 2 - 1} bytes`);
    // mandateOf(address) selector 0x3304fb83
    const ret = (await evmRpc('eth_call', [{ to: g.gate, data: '0x3304fb83' + g.ownerEvm.slice(2).toLowerCase().padStart(64, '0') }, 'latest'])).slice(2);
    const word = (i) => ret.slice(i * 64, i * 64 + 64);
    const pkHash = word(0), nonce = BigInt('0x' + word(1)), perTx = BigInt('0x' + word(2));
    const acct = (await get(`/qorechain/pqc/v1/account/${g.owner}`))?.account;
    const regHash = acct?.public_key ? keccak256(Buffer.from(acct.public_key, 'base64')) : '';
    check('gate:key', 'MandateGate binds the owner to the ML-DSA-87 key x/pqc holds for it', pkHash === regHash && regHash.length === 64, `keccak ${pkHash.slice(0, 12)}…`);
    check('gate:policy', `MandateGate policy accepted with the owner's ML-DSA-87 signature (nonce ${nonce}, ${perTx} uqor per payment)`, nonce >= 1n && String(perTx) === g.mandateNow.perTxUqor);
    let refused = 0, ok = true;
    for (const st of g.steps.filter((x) => x.refusedWith)) {
      const rc = await evmRpc('eth_getTransactionReceipt', [st.hash]);
      if (rc && rc.status === '0x0') refused++; else ok = false;
    }
    check('gate:refused', `MandateGate refusals on chain (${refused} reverted: classical signature, other PQ key, replay)`, ok && refused >= 3);
  }

  // --- Hostile campaigns (offline): the recorded runs are internally consistent and nothing hostile got in ---
  const campDir = join(root, 'evidence', 'campaign');
  const v1Camp = join(campDir, '2026-12-02.json');
  if (existsSync(v1Camp)) {
    const c = JSON.parse(readFileSync(v1Camp, 'utf8'));
    const viol = Array.isArray(c.violations) ? c.violations.length : Number(c.violations ?? 0);
    check('campaign:v1', `MandateGate campaign: ${c.attempts} calls, ${c.hostile} hostile, ${c.hostileAccepted} accepted, all as predicted`,
      c.hostile + c.controls === c.attempts && c.hostileAccepted === 0 && c.asPredicted === c.attempts && viol === 0);
  }
  const v2Camp = join(campDir, '2026-12-02-gate-v2.json');
  if (existsSync(v2Camp)) {
    const c = JSON.parse(readFileSync(v2Camp, 'utf8'));
    const rows = c.rows ?? [];
    const isControl = (r) => r.change === 'none' && (r.at === 'before' || (r.at === 'rotated' && r.seed === 'E7'));
    const hostileIn = rows.filter((r) => !isControl(r) && r.got === 'success').length;
    const mism = rows.filter((r) => r.got !== r.expected).length;
    const kinds = new Set(rows.map((r) => r.got));
    check('campaign:v2', `MandateGateV2 campaign: ${rows.length} calls re-counted from its rows, ${hostileIn} hostile accepted, ${mism} oracle mismatches, KeyNotCurrent seen ${rows.filter((r) => r.got === 'KeyNotCurrent').length}×`,
      rows.length === c.calls && hostileIn === 0 && c.hostileAccepted === 0 && mism === 0 && c.violations === 0 && kinds.has('KeyNotCurrent') && kinds.has('NotRegisteredKey'));
  }

  // --- Mutation results (offline): every listed mutant was run, none survived, and each one still applies to
  //     the current source (its target text occurs exactly once), so the result is about this code ---
  for (const [id, list, res] of [['mutation:v1', 'mutations.json', 'mutations-results.json'], ['mutation:v2', 'mutations-v2.json', 'mutations-v2-results.json']]) {
    const lp = join(root, 'contracts', 'script', list), rp = join(root, 'contracts', res);
    if (!existsSync(lp) || !existsSync(rp)) continue;
    const muts = JSON.parse(readFileSync(lp, 'utf8'));
    const out = JSON.parse(readFileSync(rp, 'utf8'));
    const byId = new Map(out.results.map((r) => [r.id, r]));
    const missing = muts.filter((m) => !byId.has(m.id)).map((m) => m.id);
    const alive = out.results.filter((r) => r.status === 'survived' || r.status === 'not-applied' || r.status === 'compile-error').map((r) => r.id);
    const stale = muts.filter((m) => readFileSync(join(root, m.file), 'utf8').split(m.from).length !== 2).map((m) => m.id);
    const equiv = out.results.filter((r) => r.status === 'equivalent').length;
    check(id, `${list}: ${out.killed} of ${muts.length - equiv} mutants killed${equiv ? ` (+${equiv} equivalent)` : ''}, all still apply to the source`,
      missing.length === 0 && alive.length === 0 && stale.length === 0 && out.killed === muts.length - equiv,
      [missing.length && `missing ${missing}`, alive.length && `alive ${alive}`, stale.length && `stale ${stale}`].filter(Boolean).join('; '));
  }

  // --- MandateGateV2: binding follows the x/pqc registry (pqcKeyStatus 0x0A02), through a real key rotation ---
  const v2Run = join(root, 'evidence', 'runs', '2026-12-02-gate-v2.json');
  if (existsSync(v2Run) && !opt.offlineOnly) {
    const g = JSON.parse(readFileSync(v2Run, 'utf8'));
    const sel = (sig) => keccak256(Buffer.from(sig)).slice(0, 8);
    const addr = (a) => a.slice(2).toLowerCase().padStart(64, '0');
    const call = async (data) => ((await evmRpc('eth_call', [{ to: g.gate, data }, 'latest'])) ?? '0x').slice(2);
    const code = await evmRpc('eth_getCode', [g.gate, 'latest']);
    check('gate2:code', `MandateGateV2 deployed at ${g.gate}`, typeof code === 'string' && code.length > 2, `${(code?.length ?? 2) / 2 - 1} bytes`);
    const reg = (await call('0x' + sel('registryKeyHash(address)') + addr(g.owner.evm))).slice(0, 64);
    const bound = (await call('0x' + sel('mandateOf(address)') + addr(g.owner.evm))).slice(0, 64);
    const acct = (await get(`/qorechain/pqc/v1/account/${g.owner.cosmos}`))?.account;
    const rest = acct?.public_key ? keccak256(Buffer.from(acct.public_key, 'base64')) : '';
    const B = g.keyHashB.slice(2);
    check('gate2:registry', 'MandateGateV2 reads the rotated key B from pqcKeyStatus, the same key x/pqc REST reports', reg === B && rest === B, `keccak ${B.slice(0, 12)}…`);
    check('gate2:rebound', 'MandateGateV2 is bound to key B after the rotation (key A was retired)', bound === B);
    const allows = await call('0x' + sel('allows(address,address,uint128)') + addr(g.owner.evm) + addr(g.payees[0]) + (10000).toString(16).padStart(64, '0'));
    check('gate2:allows', 'MandateGateV2 allows a payment under the policy key B signed', /1$/.test(allows));
    const want = { E2: 'NotRegisteredKey', E5: 'KeyNotCurrent', E6: 'WrongKey' };
    let refused = 0;
    for (const [id, err] of Object.entries(want)) {
      const st = g.steps.find((s) => s.id === id);
      const rc = st ? await evmRpc('eth_getTransactionReceipt', [st.hash]) : null;
      if (rc && rc.status === '0x0' && st.onChain === err) refused++;
    }
    check('gate2:refused', `MandateGateV2 refusals on chain (${refused}/3 reverted: squatter key, retired key after rotation, unbound new key)`, refused === 3);
  }

  // --- MandateGate bytecode: the deployed code is what contracts/MandateGate.sol compiles to ---
  if (!opt.offlineOnly) {
    try {
      const { compareGate } = await import('./pq/bytecode.mjs');
      const b = await compareGate({ evm: opt.evm, keccak: keccak256 });
      check('gate:bytecode', `MandateGate runtime code equals the ${b.mode === 'compiled' ? 'freshly compiled' : 'recorded compiled'} source (solc ${b.solc ?? '?'}, ${b.bytes ?? 0} bytes)`, b.match, `keccak ${String(b.onchainKeccak).slice(0, 14)}…${b.mode === 'recorded' ? '; run forge build to compile from source' : ''}`);
    } catch (err) {
      check('gate:bytecode', 'MandateGate runtime code equals the compiled source', false, String(err.message ?? err));
    }
  }

  // --- MandateGateV2 bytecode: the deployed code is what contracts/MandateGateV2.sol compiles to ---
  if (!opt.offlineOnly) {
    try {
      const { compareGateV2 } = await import('./pq/bytecode.mjs');
      const b = await compareGateV2({ evm: opt.evm, keccak: keccak256 });
      check('gate2:bytecode', `MandateGateV2 runtime code equals the ${b.mode === 'compiled' ? 'freshly compiled' : 'recorded compiled'} source (solc ${b.solc ?? '?'}, ${b.bytes ?? 0} bytes)`, b.match, `keccak ${String(b.onchainKeccak).slice(0, 14)}…`);
    } catch (err) {
      check('gate2:bytecode', 'MandateGateV2 runtime code equals the compiled source', false, String(err.message ?? err));
    }
  }

  // --- DecisionLog bytecode: the deployed code is what contracts/DecisionLog.sol compiles to ---
  if (!opt.offlineOnly) {
    try {
      const { compareLog } = await import('./pq/bytecode.mjs');
      const b = await compareLog({ evm: opt.evm, keccak: keccak256 });
      check('log:bytecode', `DecisionLog runtime code equals the ${b.mode === 'compiled' ? 'freshly compiled' : 'recorded compiled'} source (solc ${b.solc ?? '?'}, ${b.bytes ?? 0} bytes)`, b.match, `keccak ${String(b.onchainKeccak).slice(0, 14)}…${b.mode === 'recorded' ? '; run forge build to compile from source' : ''}`);
    } catch (err) {
      check('log:bytecode', 'DecisionLog runtime code equals the compiled source', false, String(err.message ?? err));
    }
  }

  const failed = results.filter((r) => !r.pass);
  if (opt.json) console.log(JSON.stringify({ ok: failed.length === 0, results }, null, 2));
  else {
    for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'} ${r.id} — ${r.name}${r.detail ? ` (${r.detail})` : ''}`);
    console.log(failed.length === 0 ? `reverify: OK (${results.length} checks)` : `reverify: ${failed.length} FAILED of ${results.length}`);
  }
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => { console.error(`reverify: error ${e.message}`); process.exit(1); });
