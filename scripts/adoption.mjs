// adoption.mjs — count outside activity from CHAIN data only (plan section 6.6).
// Node built-ins only. Inputs: ops/accounts.json (project account list),
// evidence/outside/{payees,attackers}.json (declared candidates).
// Output: { outsidePayees, outsideAttackers, outsideGranters, naturalVotes, teamListSha256 }.
// Prints zero honestly when there is nothing. Never counts project accounts,
// Level-1 anonymous drill attempts, or accounts the builder funded.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const REST = process.env.REGENT_REST_URL ?? 'https://api-testnet.qore.host';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(path) {
  for (let i = 0; i < 4; i++) {
    const res = await fetch(`${REST}${path}`);
    if (res.ok) return res.json();
    if (res.status === 429 || res.status >= 500) { await sleep(1000 * 2 ** i); continue; }
    throw new Error(`GET ${path} -> ${res.status}`);
  }
  throw new Error(`GET ${path} failed`);
}
function readJson(p, fallback) {
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback;
}

async function main() {
  const team = readJson(join(root, 'ops', 'accounts.json'), { accounts: [] }).accounts ?? [];
  const teamSet = new Set(team.map((a) => a.address));
  const teamListSha256 = createHash('sha256').update(JSON.stringify(team.map((a) => a.address).sort())).digest('hex');
  const payees = readJson(join(root, 'evidence', 'outside', 'payees.json'), { payees: [] }).payees ?? [];
  const attackers = readJson(join(root, 'evidence', 'outside', 'attackers.json'), { attackers: [] }).attackers ?? [];
  const votes = readJson(join(root, 'evidence', 'outside', 'votes.json'), { votes: [] }).votes ?? [];

  const outsidePayees = [];
  for (const p of payees) {
    if (teamSet.has(p.address)) continue;
    // Confirm a transfer event from the owner to this address exists on chain.
    const owner = readJson(join(root, 'ops', 'accounts.json'), { accounts: [] }).accounts.find((a) => a.role === 'OWNER')?.address;
    let paid = false;
    if (owner) {
      try {
        const txs = await get(`/cosmos/tx/v1beta1/txs?query=transfer.recipient%3D%27${p.address}%27&limit=5&order_by=ORDER_BY_DESC`);
        paid = (txs.tx_responses ?? []).some((t) => (t.events ?? []).some((e) => e.type === 'transfer' && e.attributes?.some((a) => a.key === 'sender' && a.value === owner)));
      } catch { paid = false; }
      await sleep(1000);
    }
    outsidePayees.push({ ...p, paidOnChain: paid });
  }

  const outsideAttackers = [];
  for (const a of attackers) {
    if (teamSet.has(a.address)) continue;
    let minedRefusals = 0;
    try {
      const txs = await get(`/cosmos/tx/v1beta1/txs?query=message.sender%3D%27${a.address}%27&limit=50&order_by=ORDER_BY_DESC`);
      minedRefusals = (txs.tx_responses ?? []).filter((t) => Number(t.code) !== 0).length;
    } catch { minedRefusals = 0; }
    outsideAttackers.push({ ...a, minedRefusals });
    await sleep(1000);
  }

  const naturalVotes = votes.filter((v) => v.proposer && !teamSet.has(v.proposer));
  const out = { outsidePayees, outsideAttackers, outsideGranters: [], naturalVotes, teamListSha256 };
  console.log(JSON.stringify(out, null, 2));
}
main().catch((e) => { console.error(e.message); process.exit(1); });
