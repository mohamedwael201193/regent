// pr13.mjs — PR13 headless AI client: can a scheduled tick run non-interactively?
// Checks for the Claude Code CLI on this machine and, if present, for the
// headless flag that permits MCP tools without a prompt. The MCP server itself
// is Builder 2's; this probe only records the client-side facts.
// NOTE: the claude CLI is not installed on this VM, so the live headless run
// cannot be tested here — it runs on the host where Claude Code is installed.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { recordProbe } from '../lib.mjs';

const run = promisify(execFile);

async function main() {
  let claude = null;
  try {
    const { stdout } = await run('which', ['claude']);
    claude = stdout.trim();
  } catch { claude = null; }
  let help = '';
  if (claude) {
    try {
      const { stdout } = await run('claude', ['--help']);
      help = stdout;
    } catch (e) {
      help = String(e?.message ?? e);
    }
  }
  const flags = ['--print', '-p', '--no-interactive', '--allow-mcp', '--dangerously-skip-permissions']
    .filter((f) => help.includes(f));
  console.log(JSON.stringify({ claude, flags }, null, 2));
  recordProbe({
    id: 'PR13',
    question: 'Headless AI client: does `claude -p \"/regent-tick\"` run non-interactively with MCP tools?',
    procedure: 'which claude; claude --help; look for the headless/MCP flags',
    result: claude ? 'PARTIAL' : 'PARTIAL',
    txHashes: [],
    errorText: claude ? '' : 'claude CLI is not installed on this VM',
    decision: claude
      ? `Claude CLI present at ${claude}; flags seen: ${flags.join(', ') || 'none of the expected ones'}. The live scheduled-tick run (claude -p "/regent-tick" with the regent MCP config) still has to be executed and observed on that host — it is not proven by the presence of the binary.`
      : 'Claude CLI is not installed on this VM, so the headless tick cannot be tested here. Run this probe on the host where Claude Code is installed (the Phase 5 host); until it passes there, runs are labelled *supervised* and the rules daemon is the only unattended path.',
    extra: { claude, flags, headlessDocs: 'see Phase 5 resources in the plan for the exact flag' },
  });
}
main().catch((e) => {
  recordProbe({ id: 'PR13', question: 'Headless AI client', procedure: 'which claude; claude --help', result: 'FAIL', txHashes: [], errorText: String(e?.message ?? e), decision: 'Probe crashed; fix and re-run.' });
  process.exit(1);
});
