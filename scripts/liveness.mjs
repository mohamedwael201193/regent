// Keyless liveness monitor (plan 5.4). No deps; runs in GitHub Actions.
//   node scripts/liveness.mjs --app https://<app>
// Calls <app>/api/health. When unhealthy it opens (or comments on) a GitHub
// issue titled "Regent liveness" and POSTs ntfy.sh/$NTFY_TOPIC when the
// secret exists. When healthy again it closes the issue with a recovery
// note. Holds no chain key and no agent key; never put either in a secret.
// Exit 0 when healthy (or when no app URL is configured yet — the app is
// not deployed); exit 1 when unhealthy so the workflow run shows red.
const ISSUE_TITLE = 'Regent liveness';

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : undefined;
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { accept: 'application/json', ...(opts.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
  return res;
}

async function github(path, token, method = 'GET', body = undefined) {
  const res = await fetchJson(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`GitHub ${method} ${path} -> ${res.status}: ${text.slice(0, 200)}`);
  }
  return res.json();
}

async function findOpenIssue(repo, token) {
  const issues = await github(
    `/repos/${repo}/issues?state=open&per_page=100`,
    token,
  );
  return issues.find((i) => i.title === ISSUE_TITLE) ?? null;
}

async function notifyNtfy(topic, message) {
  if (!topic) return;
  try {
    const res = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
      method: 'POST',
      headers: { Title: 'Regent liveness' },
      body: message,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`ntfy: HTTP ${res.status} (ignored)`);
  } catch (err) {
    console.error(`ntfy: unreachable (${err.message}; ignored)`);
  }
}

async function main() {
  const app = (arg('--app') ?? process.env.LIVENESS_APP_URL ?? '').replace(/\/$/, '');
  if (!app) {
    console.log('liveness: no app URL configured (--app or LIVENESS_APP_URL); skipping.');
    return 0;
  }
  const repo = process.env.GITHUB_REPOSITORY ?? 'mohamedwael201193/regent';
  const token = process.env.GITHUB_TOKEN ?? '';
  const topic = process.env.NTFY_TOPIC ?? '';

  let health = null;
  let healthError = '';
  try {
    const res = await fetchJson(`${app}/api/health`);
    if (!res.ok) {
      healthError = `health endpoint returned HTTP ${res.status}`;
    } else {
      health = await res.json();
    }
  } catch (err) {
    healthError = `health endpoint unreachable: ${err.message}`;
  }
  const ok = health?.ok === true;
  const failing = ok
    ? []
    : (health?.checks ?? []).filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`);
  const summary = ok
    ? 'healthy'
    : healthError || `unhealthy: ${failing.join('; ') || 'unknown failure'}`;

  if (!token) {
    console.error(`liveness: ${summary} (no GITHUB_TOKEN; cannot open/update the issue)`);
    await notifyNtfy(topic, `Regent liveness: ${summary} (${app})`);
    return ok ? 0 : 1;
  }

  try {
    const existing = await findOpenIssue(repo, token);
    if (ok) {
      console.log(`liveness: healthy (${app})`);
      if (existing) {
        await github(`/repos/${repo}/issues/${existing.number}/comments`, token, 'POST', {
          body: `Recovered: \`/api/health\` is ok again at ${new Date().toISOString()} (${app}). Closing.`,
        });
        await github(`/repos/${repo}/issues/${existing.number}`, token, 'PATCH', { state: 'closed' });
        console.log(`liveness: closed issue #${existing.number}`);
      }
      return 0;
    }
    const body = [
      `Regent liveness failure at ${new Date().toISOString()}.`,
      ``,
      `App: ${app}`,
      `Health: ${summary}`,
      ...(failing.length > 0 ? ['', 'Failing checks:', ...failing.map((f) => `- ${f}`)] : []),
      ``,
      `Runbook: docs/OPERATIONS.md (symptom table). This issue is managed by the liveness monitor (scripts/liveness.mjs); it closes itself on recovery.`,
    ].join('\n');
    if (existing) {
      await github(`/repos/${repo}/issues/${existing.number}/comments`, token, 'POST', { body });
      console.log(`liveness: updated issue #${existing.number}`);
    } else {
      const created = await github(`/repos/${repo}/issues`, token, 'POST', {
        title: ISSUE_TITLE,
        body,
        labels: ['liveness'],
      });
      console.log(`liveness: opened issue #${created.number}`);
    }
    await notifyNtfy(topic, `Regent liveness: ${summary} (${app})`);
    return 1;
  } catch (err) {
    console.error(`liveness: GitHub update failed: ${err.message}`);
    await notifyNtfy(topic, `Regent liveness: ${summary} (${app})`);
    return 1;
  }
}

process.exitCode = await main();
