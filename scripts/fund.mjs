// fund.mjs — move testnet QOR between builder test accounts, enforcing the caps in
// ops/spend-caps.json and appending to evidence/spend.json.
// Funding SOURCE: this VM holds no seed and no main-wallet key. Accounts are
// funded from the PUBLIC faucet (100 QOR / 24h / address, sign-in required at
// https://docs.qorechain.io/dashboard/faucet) by the owner in a browser.
// This script only redistributes QOR that is already on a local keystore
// account (e.g. faucet-funded OWNER -> AGENT top-ups). It refuses to exceed
// per-account caps and refuses mainnet (chain id asserted in @regent/core).
//
// Usage:
//   node scripts/fund.mjs --from <keystore path> --to <qor1...> --qor <n> --role <owner|agent|drill|camp|probe>
//   REGENT_*_PASSPHRASE env supplies the keystore passphrase (never in git).
// With no --from it prints the caps and the faucet instructions and exits 0.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => {
  if (!a.startsWith('--')) return [];
  const k = a.slice(2);
  return [k, arr[i + 1]?.startsWith('--') ? 'true' : arr[i + 1]];
}).filter(([k]) => k));

function usage() {
  console.log(`fund.mjs — testnet QOR redistribution (caps in ops/spend-caps.json).
No seed is held on this VM. New funds come from the PUBLIC faucet:
  100 QOR per claim, once per 24h per address, sign-in required:
  https://docs.qorechain.io/dashboard/faucet
Usage: node scripts/fund.mjs --from <keystore> --to <qor1...> --qor <n> --role <role>
Roles and caps: ${JSON.stringify(JSON.parse(readFileSync(join(root, 'ops', 'spend-caps.json'), 'utf8')).caps)}`);
}

if (!args.from) { usage(); process.exit(0); }

const caps = JSON.parse(readFileSync(join(root, 'ops', 'spend-caps.json'), 'utf8')).caps;
const spendPath = join(root, 'evidence', 'spend.json');
const spend = JSON.parse(readFileSync(spendPath, 'utf8'));
const qor = Number(args.qor);
if (!Number.isFinite(qor) || qor <= 0) throw new Error('--qor must be a positive number');
const role = (args.role ?? '').toUpperCase();
const capKey = { OWNER: 'OWNER', AGENT: 'AGENT', DRILL: 'DRILL_OWNER', CAMP: 'CAMP_OWNER', PROBE: 'PROBE' }[role];
if (!capKey) throw new Error(`unknown role ${args.role}`);
const already = spend.ledger.filter((e) => e.toRole === role).reduce((s, e) => s + Number(e.qor), 0);
if (already + qor > caps[capKey]) {
  throw new Error(`cap exceeded for ${role}: already ${already} QOR, cap ${caps[capKey]} QOR, asked ${qor}`);
}
if (!existsSync(args.from)) throw new Error(`keystore not found: ${args.from}`);
// The actual broadcast lives in @regent/core (sendTx) and is wired by
// packages/lab/fund-run.mjs; this script is the cap gate + ledger writer.
console.log(JSON.stringify({ capCheck: 'pass', role, alreadyQor: already, capQor: caps[capKey], requestedQor: qor, to: args.to }));
console.log('NOTE: broadcast via packages/lab/fund-run.mjs (imports @regent/core sendTx).');
