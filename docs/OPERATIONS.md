# Regent — Operations

Operator's page (plan §5). Everything here is a command; anything that
touches money is DEVMO's own action. Testnet only, chain `qorechain-diana`.

## Production URLs

- App: **https://regent-app-five.vercel.app** (live, 200 READY —
  coordinator's deploy; `regent-app.vercel.app` is squatted by a
  wrong-account project, ignore it). The paragraph below predates that
  deploy (wrong-account token history); Vercel deploys remain the
  coordinator's area — do NOT re-run `vercel deploy`/`vercel link`.
  The Vercel token in the
  env file belongs to a DIFFERENT account (wrong account): all Vercel
  deploys are STOPPED and the coordinator owns re-linking the project
  under the user's own account. One prod deploy was attempted under the
  wrong token before the correction arrived and FAILED at build
  (`tsc -b`: TS2307 `Cannot find module 'node:fs'` in
  `app/src/lib/lib.test.ts` and `'node:crypto'` in
  `packages/core/src/policy.ts` — the app build needs node types;
  Builder 3's area to fix before any prod deploy succeeds). A live
  deployment now exists (see App line above); the rest of this paragraph
  is the pre-deploy history. The six
  public env vars below were set on the wrong-account project
  (`regent-app`, `prj_HNEFkiZsgUbYU2vERUCKvpglM3CD`, which already
  existed before this session) — public values only, no secrets — and
  the local `.vercel`/`.env.local` linkage to it has been deleted.
  Do NOT re-run `vercel deploy`/`vercel link` until the coordinator
  says the project is re-linked under the user's own account.
  After the first good deploy, set the `REGENT_APP_URL` repo variable
  so the liveness workflow has a target.
- API: `<app>/api/health`, `<app>/api/rest/...`, `<app>/api/rpc`
- Backend (Render, live): **https://regent-monitor-api.onrender.com** —
  keyless read-only monitor-api (Starter $7/mo, Frankfurt, deploy live
  2026-11-29 04:11 UTC, `srv-dc5qb6u1egvs73cteu10`). Endpoints:
  `/health`, `/feed` (claims re-verified live), `/snapshot`, `/log`.
  The frontend reads `/feed` via `app/src/lib/backend.ts` + `useSnapshot`.
  Live status 2026-11-29: `/api/health` serves 503 truthfully
  (owner/agent not configured); `/api/rest/...` 404s in production
  (Vercel platform NOT_FOUND — coordinator / Builder 3's area).
- Repo: https://github.com/mohamedwael201193/regent
- Chain: REST https://api-testnet.qore.host, RPC https://rpc-testnet.qore.host
- Explorer: https://explore.qore.network/tx/<hash>

## Deploy the app (5.1)

> **API functions (2026-11-29, fix-back R3):** the project `rootDirectory`
> is null (repo root), so Vercel collects Serverless Functions from
> repo-root `api/` only — the handlers also live in `app/api/` for vitest,
> and the two copies must stay byte-identical (`npm run check:api-sync`).
> Do NOT move the static build to `rootDirectory=app`: the 00:38 UTC ERROR
> deploy proved the app build then had no `@types/node` (fixed 00:55 in
> 26cf9a0), and the app's `tsc -b` still reaches `../packages/core` via
> `lib.test.ts`, so the root build is the safe one.

```bash
vercel link   # project regent-app (from the repo root, not app/)
# set in the Vercel project (public values only, never keys):
#   UPSTREAM_REST_URL=https://api-testnet.qore.host
#   UPSTREAM_RPC_URL=https://rpc-testnet.qore.host
#   VITE_REGENT_OWNER=<owner qor1...>
#   VITE_REGENT_AGENT=<agent qor1...>
#   VITE_REGENT_POLICY_URL=https://raw.githubusercontent.com/mohamedwael201193/regent/main/policy/policy.md
#   VITE_REGENT_LOG_URL=https://raw.githubusercontent.com/mohamedwael201193/regent/main/evidence/log/regent-log.jsonl
vercel deploy --prod
curl -s https://<app>/api/health
```

`/api/health` returns 200 with `ok:true` only when all six checks pass
(grants present > 48 h, float > 1 QOR, anchor < 8 h, log head < 12 h, REST
reachable with the right chain id, no unlogged agent tx). Until Phase 1
completes (funding, registration, grants, daemon running) it truthfully
reports 503 — that is the signal, not a bug.

> **B10 corrections (J2-R4, 2026-11-29 — builder's record, annotated not
> rewritten):** (1) `/api/health` reads **four** env names, not six —
> `UPSTREAM_REST_URL`, `VITE_REGENT_OWNER`/`REGENT_OWNER`,
> `VITE_REGENT_AGENT`/`REGENT_AGENT`, `VITE_REGENT_LOG_URL`/`REGENT_LOG_URL`
> (see `app/api/health.ts`). The other two vars in the deploy list above
> are not read by health: `UPSTREAM_RPC_URL` is read by `app/api/rpc.ts:91`,
> and `VITE_REGENT_POLICY_URL` is read by **no code** (unused until wired).
> The six vars are the app's deploy set; the six *checks* are health's
> (the two sixes are different things). (2) The agent float is **0.13 QOR**,
> not 0: live balance 130,000 uqor for
> `qor1epntptf4dhcwnuqdkp3xvajtvjeq4l8gcschty`, verified on chain by an independent reviewer
> round 4 and re-verified by direct REST read during this fix-back
> (2026-11-29). It is still below the 1 QOR health threshold, so the
> `agent_float` check fails either way — only the stated figure was wrong.
> The snapshot's recorded `agentFloatQor: 3` is the 29 Nov 01:30 snapshot
> value (labelled RECORDED on the site; the Owner console live-reads the
> balance when reachable); see `evidence/SNAPSHOT_CORRECTIONS.md`.

## Always-on host (5.2)

A machine DEVMO owns (mini-PC, home server, personal VPS — not a shared
hosted function). Node 20+, clone to `/opt/regent` (Linux) or `C:\regent`
(Windows), `npm ci && npm run build`. Create the agent keystore on this
host (or copy the encrypted file); the passphrase lives in a protected env
file — Linux `/etc/regent/agent.env` (mode 0600, root-owned), Windows user
environment — never in the repo, never in Vercel, never in GitHub secrets.
Re-run the `chmod 600` / `icacls` hardening and check with `regent status`.

The keystore lives on this host only. The daemon here on the build VM is a
stopgap, not the always-on host.

## Services (5.3)

- **Rules daemon (Mode C)** — `regent watch --rules` as a restart-on-failure
  service: `ops/systemd/regent-watch.service` (Linux) or
  `ops/windows/register-watch.ps1` (Windows, ONSTART task).
- **Scheduled AI tick (Mode B)** — `claude -p "/regent-tick"` with
  `REGENT_RUN_MODE=scheduled` every 30 minutes (cron or
  `ops/windows/register-tick.ps1`). Needs the PR13 non-interactive MCP flag;
  allow only `mcp__regent__*` tools, never shell or file-write tools. If
  PR13 failed, run the tick interactively when DEVMO is present (labelled
  *supervised*).
- **Log publisher** — `regent publish-log --push` every 30 minutes
  (`ops/windows/register-publish-log.ps1` on Windows; cron on Linux).
  Commits `evidence/log/regent-log.jsonl` as DEVMO; push with a
  fine-grained token limited to this repo, via `-c http.extraheader`, never
  stored.

## Liveness monitor (5.4)

`.github/workflows/liveness.yml` runs `scripts/liveness.mjs` every 30
minutes. It calls `<app>/api/health`; on failure it opens/updates the
GitHub issue titled **Regent liveness** and POSTs `ntfy.sh/$NTFY_TOPIC` if
the repo secret exists; on recovery it closes the issue. Keyless by design:
it holds no chain key and no agent key. Verified 2026-11-29: pointed at a
deliberately failing URL it opened issue #1 (exit 1); pointed at a healthy
endpoint it closed it with a recovery comment (exit 0). While
`REGENT_APP_URL` is unset the script skips cleanly.

## Daily operating routine (5.6, through 15 Dec 2026)

1. `curl <app>/api/health` — must be ok.
2. `regent status` — grants unexpired, float > 1 QOR.
3. Confirm the day produced at least one logged action (a vote when a
   natural proposal appeared, a heartbeat anchor otherwise) and at least one
   AI-driven tick.
4. Top up the agent float by 2 QOR when under 1 QOR
   (`scripts/fund.mjs --to agent --qor 2`; spend caps apply).
5. `regent publish-log` (and `--push`).
6. Resolve any UNLOGGED banner (investigate first: it may be a real key
   compromise).
7. Answer outside payees/attackers; fix-only commits.

## Renewal (5.7)

Grants expire at `valid_until` and the compiler caps expiry at 30 days from
signing. Run `regent grant renew` (re-signs the plan with a new expiry and
the original policy hash, or a new hash if the policy changed) when expiry
is under 10 days away; confirm the P02-style read-back. Target: grant
expiry beyond 15 Dec 2026 plus a margin.

## Symptom table (5.9)

| Symptom | Action |
|---|---|
| `/api/health` red: grants missing/expired | `regent grant renew` (owner passphrase from DEVMO) |
| Float under 1 QOR | `scripts/fund.mjs --to agent --qor 2` (spend caps apply) |
| Watcher silent (no heartbeat > 8 h) | check service/schedule, REST reachable, 1015 rate limit; restart; run `regent anchor head` |
| UNLOGGED banner | treat as compromise: panic-revoke from the console, rotate the agent (`regent rotate-agent`), then investigate |
| Vote window missed | log a `skip` decision with the reason; do not backfill |
| REST down | retry/backoff; alert; do not switch to unverified endpoints |
| Keystore will not open | restore from the owner side: revoke, create a new agent, re-grant (agent keys are disposable) |

## Chain changes (5.8)

Poll `https://download.qore.host/testnet/latest.json` once a day. On a new
`version`, re-run the PR1/PR6/PR11 smoke (`npm run live -- --only smoke`)
before anything else. On a chain reset: stop the agent, record the event,
redeploy accounts and re-grant (document it).

## Render service (live)

The plan has no Render **signer** backend (the agent key never leaves the
owner's machine), and that still holds: nothing on Render signs, holds a
key, or writes to the chain. What shipped 2026-11-29 is the fallback
design this section used to name — a keyless read-only Render service —
because the gap became real: the frontend's claims feed was a static
`snapshot.json` (captured 29 Nov 01:30), the decision log had no live
rows at all, and the Vercel `/api/rest` proxy 404s in production, so the
frontend's live poll could never succeed there. The Render monitor-api
(`services/monitor-api/`, Starter $7/mo, no database — nothing to
persist yet) is the frontend's live backend: `/feed` re-verifies every
claim against Diana testnet, `/log` mirrors the decision log (honestly
empty until the log publisher publishes), `/health` is the health
signal independent of Vercel. The GitHub Actions liveness workflow
remains the second independent path. Postgres is ready-to-add ($6/mo
Basic 256 MB) when the log publisher publishes live rows — not before.

## Current state (2026-11-29, verified live)

- **MCP server (Builder 2) COMPLETE**: exactly the 16 plan tools, no
  others (`server.test.ts` asserts the exact set); real adapter wired
  to `packages/core` (no stubs/mocks — grep clean); watcher/daemon
  (`regent watch --rules`, 2-min proposals / 10-min health+detector /
  6-h heartbeat / 30-min publish) implemented in `packages/mcp/src/watch.ts`
  and wired in the CLI; `.claude/commands/regent-tick.md` +
  `regent-ablate.md` present; systemd unit + Windows tasks + this
  runbook landed (b134401). Tests: MCP **30/30 pass** (vitest,
  2026-11-29 00:30 EET); API handlers **8/8 pass** (live against
  testnet upstream, health truthfully 503 with 6 checks, REST check
  passing, 2026-11-29 00:39 EET).
- **Liveness monitor VERIFIED RUNNING**: workflow first run
  #46207416128, 2026-11-29 00:39 UTC, conclusion `success`; the script
  skipped cleanly ("no app URL configured") because `REGENT_APP_URL`
  is still unset — end-to-end alerting still needs the coordinator's
  prod deploy + variable. The Render monitor-api is now the independent
  second liveness path alongside this workflow (see "Render service
  (live)" below); there is still no Render signer backend — the agent
  key never leaves the owner's machine.
- **Vercel**: app live at https://regent-app-five.vercel.app (200 READY,
  coordinator's deploy). `/api/health` serves 503 truthfully
  (owner/agent not configured); `/api/rest/...` 404s in production
  (Vercel platform NOT_FOUND) — the frontend's live poll via that proxy
  cannot succeed; the Render `/feed` is the working live path. Vercel
  deploys remain the coordinator's area.
- **Render monitor-api LIVE 2026-11-29**: deploy `dep-dc5qb7e1egvs73ctevr0`
  live 04:11 UTC; `/health` 200 (`ok:true`, block 3 s old), `/feed` 200,
  `/log` 200 (honestly empty), `/snapshot` 200. **Live re-verification
  finding: 7/10 claims verify; 3 mismatch their recorded code**
  (`4D4E0CDA` 4→5, `9E61D0B3` 4→2, `50E58554` vote 0→3 — the vote the
  snapshot records as success actually failed on chain, "51: inactive
  proposal"). The feed reports both codes; the snapshot is left
  as-recorded. The snapshot needs a re-capture / correction by the
  evidence owner — flagged to the coordinator, not silently rewritten.
  Cost: **$7/mo** (Starter, never sleeps); no Postgres yet.
- Team accounts exist (owner `qor13lwystwlgq638gwmglqm6vu6vp24hew8c6s39h`,
  agent `qor12qw53hhcr7cxrkpslc7rycw94vlg7k5ht0994a`) but are **not yet
  registered on chain and not funded**; no grants exist. The MCP server,
  CLI status, grant plan, and live status smoke test all pass read-only
  against the live chain (bonded total 338,170,844 QOR, matching the plan).
- `policy/policy.md` still carries `qor1REPLACE_*` placeholders for
  owner/agent/payees — fill it with the real addresses before `grant
  apply`; the live pay/vote/anchor/daemon-heartbeat path is blocked until
  then (Builder 1 / coordinator). `regent status` on this VM fails
  exactly there: `REGENT_AGENT_PASSPHRASE is not set` (no agent
  keystore/passphrase on the build VM — by design, it lives on the
  always-on host).
- **Identity change (2026-11-29, evening):** the earlier owner/agent keys
  were lost with the previous build machine, so Regent moves to a fresh
  owner (`qor1wfn3fmdjpnkp4z9lp0u6gc7d0gsg328sqyvnj4`) and agent
  (`qor1t4sruezfzpwt569tc6xwk8yc6es6ly4qel6gc9`), plus two team payees
  (Rent `qor16vyuk3z6agw0xfcmt86cxptngzxeclu677h4ns`, Hosting
  `qor1amgcgfcrw4fv45t6q2xxpw6zldepq76unfmwq0`). `policy/policy.md` now
  carries these real addresses (policy hash in the grant memo is
  recomputable with `regent verify-policy`). Funding, registration and
  grants follow; this entry is not evidence of any of them.
- CI is red on `@regent/lab` typecheck only (`TS18003`: its tsconfig
  includes `*.mjs` without `allowJs`); core and MCP typechecks are green
  since the `prepare` fix. The lab fix belongs to the lab owner.
