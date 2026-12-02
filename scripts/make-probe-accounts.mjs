// make-probe-accounts.mjs — generate Regent builder test accounts (probe/owner/agent/drill/camp).
// Keystores + mnemonic backups live OUTSIDE the repo (~/.regent, ~/.regent-probes),
// mode 0600. Passphrases are random per role, stored ONLY in
// ~/.regent-probes/passphrases.env (0600, never committed, never printed).
// This script prints ONLY addresses. Existing keystores are never overwritten.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { newAccountRecord, ROOT } from '../packages/lab/lib.mjs';

const HOME = homedir();
const PROBE_DIR = join(HOME, '.regent-probes');
const REGENT_DIR = join(HOME, '.regent');
const PASS_FILE = join(PROBE_DIR, 'passphrases.env');

mkdirSync(PROBE_DIR, { recursive: true });
mkdirSync(REGENT_DIR, { recursive: true });

// Passphrases: random per role, 0600 env file, created once, never printed.
let passLines = existsSync(PASS_FILE) ? readFileSync(PASS_FILE, 'utf8') : '';
const passphrases = {};
for (const line of passLines.split('\n')) {
  const m = line.match(/^REGENT_([A-Z_]+)_PASSPHRASE=(.+)$/);
  if (m) passphrases[m[1]] = m[2];
}
const roles = [
  { role: 'probe', dir: PROBE_DIR, envKey: 'PROBE' },
  { role: 'owner', dir: REGENT_DIR, envKey: 'OWNER' },
  { role: 'agent', dir: REGENT_DIR, envKey: 'AGENT' },
  { role: 'drill-owner', dir: PROBE_DIR, envKey: 'DRILL_OWNER' },
  { role: 'drill-agent', dir: PROBE_DIR, envKey: 'DRILL_AGENT' },
  { role: 'camp', dir: PROBE_DIR, envKey: 'CAMP' },
];
let changed = false;
for (const { envKey } of roles) {
  if (!passphrases[envKey]) {
    passphrases[envKey] = randomBytes(18).toString('base64url');
    passLines += `REGENT_${envKey}_PASSPHRASE=${passphrases[envKey]}\n`;
    changed = true;
  }
}
if (changed || !existsSync(PASS_FILE)) {
  writeFileSync(PASS_FILE, passLines, { mode: 0o600 });
  chmodSync(PASS_FILE, 0o600);
}

const accounts = [];
for (const { role, dir, envKey } of roles) {
  const ksPath = join(dir, `${role}.keystore.json`);
  const backupPath = join(dir, `${role}.mnemonic.txt`);
  if (existsSync(ksPath)) {
    const ks = JSON.parse(readFileSync(ksPath, 'utf8'));
    console.log(`${role}: exists ${ks.address}`);
    accounts.push({ address: ks.address, role, origin: 'team' });
    continue;
  }
  const rec = await newAccountRecord(role);
  const ks = await rec.saveKeystore(passphrases[envKey]);
  writeFileSync(ksPath, JSON.stringify(ks, null, 2) + '\n', { mode: 0o600 });
  rec.backupToFile(backupPath);
  chmodSync(backupPath, 0o600);
  console.log(`${role}: created ${rec.address}`);
  accounts.push({ address: rec.address, role, origin: 'team' });
}

// Public address registry (no secrets — addresses only).
const opsPath = join(ROOT, 'ops', 'accounts.json');
const ops = JSON.parse(readFileSync(opsPath, 'utf8'));
for (const a of accounts) {
  if (!ops.accounts.some((x) => x.address === a.address)) ops.accounts.push(a);
}
writeFileSync(opsPath, JSON.stringify(ops, null, 2) + '\n');
console.log(`ops/accounts.json: ${ops.accounts.length} builder test addresses`);
console.log('Keystores: ~/.regent/{owner,agent}.keystore.json, ~/.regent-probes/{probe,drill-owner,drill-agent,camp}.keystore.json (0600)');
console.log('Passphrases: ~/.regent-probes/passphrases.env (0600, never printed)');
