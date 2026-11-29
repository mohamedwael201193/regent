// pr14.mjs — PR14 ntfy: POST a test message to a random topic.
// Only proves the server accepts the POST; phone receipt needs a human with
// the app subscribed to the same topic, so the probe is PARTIAL until then.
import { randomBytes } from 'node:crypto';
import { recordProbe } from '../lib.mjs';

async function main() {
  const topic = `regent-test-${randomBytes(4).toString('hex')}`;
  const res = await fetch(`https://ntfy.sh/${topic}`, { method: 'POST', body: 'regent PR14 probe — ignore' });
  const body = await res.text();
  console.log(JSON.stringify({ topic, status: res.status, body: body.slice(0, 200) }, null, 2));
  recordProbe({
    id: 'PR14',
    question: 'ntfy alerting: can a message be posted to a topic?',
    procedure: `curl -d "regent PR14 probe" https://ntfy.sh/${topic}`,
    result: res.ok ? 'PARTIAL' : 'FAIL',
    txHashes: [],
    errorText: res.ok ? '' : `HTTP ${res.status}: ${body.slice(0, 200)}`,
    decision: res.ok
      ? 'Server accepted the POST. PARTIAL: phone receipt is unconfirmed — a human must subscribe to the topic in the ntfy app and confirm the message arrives. Topic is random per run, so re-run with a known topic for the phone check.'
      : 'ntfy POST failed; alerting channel is not proven.',
    extra: { topic, status: res.status },
  });
}
main().catch((e) => {
  // "fetch failed" here means the VM's egress proxy refused ntfy.sh
  // (curl: CONNECT tunnel failed, 403) — an environment limit, not an ntfy failure.
  recordProbe({
    id: 'PR14', question: 'ntfy alerting', procedure: 'POST to ntfy.sh',
    result: 'FAIL', txHashes: [],
    errorText: `fetch failed (VM egress proxy blocks ntfy.sh: curl CONNECT tunnel failed, 403; probe error: ${String(e?.message ?? e)})`,
    decision: 'Not proven from this VM: the egress proxy blocks ntfy.sh. Re-run from an unproxied machine, or skip alerting per the plan fallback (skip).',
  });
  process.exit(1);
});
