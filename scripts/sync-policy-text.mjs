// sync-policy-text.mjs — app/src/lib/policyText.ts must be a byte-for-byte
// copy of policy/policy.md, because the Policy page and the Owner console hash
// it and put that hash in the grant memo. `node scripts/sync-policy-text.mjs`
// rewrites the copy; `--check` exits 1 when the two differ (CI / npm run check:policy-sync).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const md = readFileSync(join(root, 'policy', 'policy.md'), 'utf8').replace(/\n+$/, '');
if (md.includes('`') || md.includes('${')) throw new Error('policy.md contains a backtick or ${; escape it before embedding');
const out = `// The canonical policy document. The Policy page renders it, hashes it, and the
// Owner console puts the same hash in the memo of the hybrid-signed grant tx,
// so anyone can recompute the hash from this text and compare it with the memo.
// GENERATED from policy/policy.md by scripts/sync-policy-text.mjs. Do not hand-edit.
export const POLICY_MD = \`${md}\`;
`;
const target = join(root, 'app', 'src', 'lib', 'policyText.ts');
if (process.argv.includes('--check')) {
  const cur = readFileSync(target, 'utf8');
  if (cur !== out) {
    console.error('policy-sync: app/src/lib/policyText.ts differs from policy/policy.md. Run: node scripts/sync-policy-text.mjs');
    process.exit(1);
  }
  console.log('policy-sync: policyText.ts matches policy/policy.md');
} else {
  writeFileSync(target, out);
  console.log('policy-sync: wrote app/src/lib/policyText.ts');
}
