// Secret scan for Regent. Grep-based, no dependencies.
// Usage: node scripts/secret-scan.mjs [repoDir]
// Exit 0 = clean, 1 = findings. The ONLY private keys allowed in the repo are
// the throwaway DRILL keys in app/public/drill-keys.json (whitelisted by name).
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const root = resolve(process.argv[2] ?? '.');
const configPath = join(root, 'scripts', 'secret-scan.config.json');
const config = existsSync(configPath)
  ? JSON.parse(readFileSync(configPath, 'utf8'))
  : { whitelistFiles: ['app/public/drill-keys.json'] };
const whitelist = new Set((config.whitelistFiles ?? []).map((p) => p.split('/').join(sep)));

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', '.vercel', 'test-results']);
const SKIP_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.mp4']);

// Patterns that indicate a real secret. The mnemonic check only fires when
// an entire line is exactly 12 or 24 bare lowercase words (a pasted phrase);
// ordinary prose never matches because it has punctuation or capitals.
const PATTERNS = [
  { name: 'mnemonic phrase (whole line of 12/24 bare words)', re: null, line: (t) => {
      const words = t.trim().split(/\s+/);
      return (words.length === 12 || words.length === 24) && words.every((w) => /^[a-z]{3,8}$/.test(w));
    } },
  { name: 'BEGIN PRIVATE KEY', re: /-----BEGIN (?:[A-Z ]*)?PRIVATE KEY-----/ },
  { name: 'keystore JSON (ciphertext + kdf)', re: /"cipher"\s*:\s*\{[^}]*"name"\s*:\s*"aes-256-gcm"/ },
  // NOTE: `=` only (not `:`) — a colon match fires on prompt strings such as
  // 'Repeat passphrase: ' in Builder 2's CLI, which is not a secret value.
  { name: 'passphrase assignment', re: /(?:passphrase|PASSPHRASE)\s*=\s*['"][^'"]{4,}['"]/ },
  { name: 'github token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { name: 'generic api token assignment', re: /(?:GITHUB_TOKEN|VERCEL_TOKEN|API_KEY)\s*[:=]\s*['"][A-Za-z0-9_\-]{16,}['"]/ },
  { name: 'seed assignment', re: /\bseed\s*[:=]\s*['"][a-z ]{20,}['"]/ },
];

const findings = [];
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(entry)) walk(p);
      continue;
    }
    const rel = relative(root, p);
    if (whitelist.has(rel)) continue;
    if (SKIP_EXT.has(rel.slice(rel.lastIndexOf('.')).toLowerCase())) continue;
    if (st.size > 2_000_000) continue;
    let text;
    try { text = readFileSync(p, 'utf8'); } catch { continue; }
    if (text.includes('\0')) continue;
    for (const { name, re, line } of PATTERNS) {
      if (re && re.test(text)) findings.push(`${rel}: ${name}`);
      if (line && text.split('\n').some((l) => line(l))) findings.push(`${rel}: ${name}`);
    }
    // Long hex/base64 blobs that look like raw private keys (64 hex chars on
    // a line by itself, outside known-safe files).
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (/^[0-9a-fA-F]{64}$/.test(t) && !rel.endsWith('.md')) {
        findings.push(`${rel}: bare 64-hex secret candidate`);
        break;
      }
    }
  }
}
walk(root);
if (findings.length) {
  console.error('secret-scan: FAIL — findings:');
  for (const f of findings) console.error(`  ${f}`);
  process.exit(1);
}
console.log('secret-scan: clean');
