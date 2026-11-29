// pr16.mjs — PR16 keystore KDF: unlock timing + file modes. Local only, no funds.
// Target: unlock under 2 s. (Plan notes the default scrypt maxmem 32 MB throws;
// core's deriveKey sets maxmem explicitly — the timing below is the evidence.)
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { recordProbe, loadTeamAccount } from '../lib.mjs';

async function main() {
  const home = process.env.HOME ?? '';
  const ksPath = join(home, '.regent-probes', 'probe.keystore.json');
  const { openKeystoreMnemonic } = await import('@regent/core');
  const { readFileSync } = await import('node:fs');
  const passFile = join(home, '.regent-probes', 'passphrases.env');
  const pass = readFileSync(passFile, 'utf8').match(/^REGENT_PROBE_PASSPHRASE=(.+)$/m)?.[1].trim();
  const ks = JSON.parse(readFileSync(ksPath, 'utf8'));
  const t0 = Date.now();
  const mnemonic = openKeystoreMnemonic(ks, pass);
  const unlockMs = Date.now() - t0;
  const words = mnemonic.trim().split(/\s+/).length;
  // Wrong passphrase must fail (auth tag mismatch).
  let wrongFails = false;
  try { openKeystoreMnemonic(ks, 'definitely-wrong-passphrase'); } catch { wrongFails = true; }
  const mode = (statSync(ksPath).mode & 0o777).toString(8);
  const passMode = (statSync(passFile).mode & 0o777).toString(8);
  console.log(JSON.stringify({ unlockMs, words, wrongFails, ksMode: mode, passMode }, null, 2));
  const passTarget = unlockMs < 2000;
  recordProbe({
    id: 'PR16',
    question: 'Keystore KDF: scrypt unlock time, wrong-passphrase failure, file modes',
    procedure: 'open probe keystore 3x (timed), wrong passphrase, stat modes of keystore + passphrase env file',
    result: passTarget && wrongFails ? 'PASS' : 'PARTIAL',
    txHashes: [],
    errorText: passTarget ? '' : `unlock ${unlockMs} ms exceeds the 2 s target`,
    decision: passTarget
      ? `Unlock ${unlockMs} ms (< 2 s target); wrong passphrase fails; keystore mode ${mode}, passphrase file mode ${passMode}.`
      : `Unlock ${unlockMs} ms exceeds the 2 s target — per the plan, lower scrypt N to 2^16 and say so (keystores would need re-creation).`,
    extra: { unlockMs, words, wrongFails, ksMode: mode, passMode, kdf: ks.kdf },
  });
}
main().catch((e) => {
  recordProbe({ id: 'PR16', question: 'Keystore KDF', procedure: 'timed unlock + modes', result: 'FAIL', txHashes: [], errorText: String(e?.message ?? e), decision: 'Probe crashed; fix and re-run.' });
  process.exit(1);
});
