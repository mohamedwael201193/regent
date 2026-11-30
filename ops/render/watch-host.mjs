// Always-on host for `regent watch --rules` (Render web service, one persistent disk).
// - Writes the agent keystore (an ENCRYPTED file) from REGENT_AGENT_KEYSTORE_B64 to the disk, mode 0600.
//   The passphrase is REGENT_AGENT_PASSPHRASE. Neither value is ever logged or served.
//   The owner key is never on this host.
// - Runs the rules daemon as a child and restarts it on exit.
// - Serves read-only public files over HTTP so /api/health can read the live signed log:
//     GET /health                          { ok, daemon_started_at, restarts }
//     GET /evidence/log/regent-log.jsonl   the signed decision log (public by design, signed entries only)
//     GET /ops/acknowledged-txs.json       the acknowledged tx list from this checkout
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const home = process.env.REGENT_HOME ?? '/var/data/regent';
mkdirSync(home, { recursive: true, mode: 0o700 });
const b64 = process.env.REGENT_AGENT_KEYSTORE_B64;
if (!b64 || !process.env.REGENT_AGENT_PASSPHRASE) {
  console.error('watch-host: REGENT_AGENT_KEYSTORE_B64 and REGENT_AGENT_PASSPHRASE must be set');
  process.exit(1);
}
const ks = join(home, 'agent.keystore.json');
writeFileSync(ks, Buffer.from(b64, 'base64'), { mode: 0o600 });
chmodSync(ks, 0o600);

let restarts = 0;
let startedAt = null;
function start() {
  startedAt = new Date().toISOString();
  const child = spawn(process.execPath, ['packages/mcp/dist/cli.js', 'watch', '--rules'], {
    stdio: 'inherit',
    env: { ...process.env, REGENT_HOME: home, REGENT_RUN_MODE: 'daemon' },
  });
  child.on('exit', (code) => {
    console.error(`watch-host: daemon exited (${code}); restarting in 15 s`);
    restarts += 1;
    setTimeout(start, 15_000);
  });
}
start();

const files = {
  '/evidence/log/regent-log.jsonl': [join(home, 'log.jsonl'), 'application/x-ndjson'],
  '/ops/acknowledged-txs.json': [join(process.cwd(), 'ops', 'acknowledged-txs.json'), 'application/json'],
};
createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  res.setHeader('access-control-allow-origin', '*');
  if (path === '/health') {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true, daemon_started_at: startedAt, restarts }));
    return;
  }
  const f = files[path];
  if (!f || !existsSync(f[0])) {
    res.statusCode = 404;
    res.end('not found');
    return;
  }
  res.setHeader('content-type', f[1]);
  res.end(readFileSync(f[0]));
}).listen(Number(process.env.PORT ?? 10000), '0.0.0.0');
