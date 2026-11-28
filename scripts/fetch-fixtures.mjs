// Fetch real REST captures from Diana testnet into packages/core/test/fixtures/real/.
// Each file is wrapped { _capture: { url, chainId, height, note }, data }.
// No dependencies; Node built-ins only. Throttled to 1 request/second
// (shared per-IP Cloudflare limit).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REST = process.env.REGENT_REST_URL ?? 'https://api-testnet.qore.host';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'core', 'test', 'fixtures', 'real');
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${REST}${path}`, { headers: { accept: 'application/json' } });
    if (res.ok) return res.json();
    if (res.status === 429 || res.status >= 500) { await sleep(1000 * 2 ** attempt); continue; }
    throw new Error(`GET ${path} -> HTTP ${res.status}`);
  }
  throw new Error(`GET ${path} failed after retries`);
}

async function main() {
  const latest = await get('/cosmos/base/tendermint/v1beta1/blocks/latest');
  const height = latest?.block?.header?.height ?? 'unknown';
  const chainId = latest?.block?.header?.chain_id ?? 'qorechain-diana';
  if (chainId !== 'qorechain-diana') throw new Error(`refusing: chainId is ${chainId}`);

  const jobs = [
    ['gov-proposals-all', '/cosmos/gov/v1/proposals?pagination.limit=100'],
    ['gov-params-voting', '/cosmos/gov/v1/params/voting'],
    ['gov-params-deposit', '/cosmos/gov/v1/params/deposit'],
    ['gov-params-tallying', '/cosmos/gov/v1/params/tallying'],
    ['staking-params', '/cosmos/staking/v1beta1/params'],
    ['staking-pool', '/cosmos/staking/v1beta1/pool'],
    ['validators-bonded', '/cosmos/staking/v1beta1/validators?status=BOND_STATUS_BONDED&pagination.limit=100'],
    ['distribution-params', '/cosmos/distribution/v1beta1/params'],
    ['mint-inflation', '/cosmos/mint/v1beta1/inflation'],
    ['auth-params', '/cosmos/auth/v1beta1/params'],
    ['node-config', '/cosmos/base/node/v1beta1/config'],
    ['pqc-protocol-features', '/qorechain/pqc/v1/protocol_features'],
  ];
  // Paginate gov proposals fully.
  let proposals = [];
  let key = null;
  do {
    const q = `/cosmos/gov/v1/proposals?pagination.limit=100${key ? `&pagination.key=${encodeURIComponent(key)}` : ''}`;
    const page = await get(q);
    proposals = proposals.concat(page.proposals ?? []);
    key = page.pagination?.next_key ?? null;
    await sleep(1000);
  } while (key);
  const byName = new Map(jobs.map(([n]) => [n, null]));
  void byName;

  for (const [name, path] of jobs) {
    const data = name === 'gov-proposals-all' ? { proposals } : await get(path);
    const wrapped = {
      _capture: { url: `${REST}${path}`, chainId, height, note: 'real REST capture' },
      data,
    };
    writeFileSync(join(OUT, `${name}.json`), JSON.stringify(wrapped, null, 2) + '\n');
    console.log(`wrote ${name}.json (height ${height})`);
    await sleep(1000);
  }
  console.log(`fixtures captured at height ${height}; ${proposals.length} proposals total`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
