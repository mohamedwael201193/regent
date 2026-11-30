# regent-monitor-api — keyless read-only public backend (Render)

The live backend the frontend reads. It is the fallback design
`docs/OPERATIONS.md` named ("a Render keyless read-only mirror") — needed
now because the frontend's only other live paths are a static
`snapshot.json` (captured 29 Nov 01:30) and the Vercel `/api/rest` proxy,
which 404s in production (Vercel platform `NOT_FOUND` — no function
matched `app/api/rest/[...path].ts`), so the frontend's live poll can
never succeed there today. Vercel `/api/health` does serve (503,
truthfully failing: owner/agent not configured).

## What it is — and is not

- **Is:** a public, always-on, keyless API serving the proofs/claims feed
  (each claim re-verified live against Diana testnet), the decision-log
  mirror, and an independent health endpoint.
- **Is not:** a signer. No private key, no keystore, no signing, no
  secrets anywhere on Render or in this repo. The agent daemon runs on a
  separate service (`regent-watch`, see `docs/OPERATIONS.md`); this
  service never writes to the chain.

## Endpoints (all GET, JSON, CORS `*`)

| Endpoint | Returns |
|---|---|
| `GET /` | Service info + endpoint list |
| `GET /health` | `{ ok, checks[] }` — 200 when testnet REST answers with chain id `qorechain-diana` and a fresh block, 503 otherwise. Also reports the Vercel `/api/health` status honestly. |
| `GET /feed` | Snapshot claims, each re-verified live (tx lookup; result code compared to the recorded code). `verified: true` = tx exists on chain with the recorded code right now; `false` = mismatch / not found; `null` = testnet REST did not answer (not a verdict). Each claim also carries `onChainCode` and `onChainRawLog` so a mismatch can be inspected. Cached 120 s. |

**Live re-verification finding (2026-11-29, verified against Diana
testnet): 7 of 10 claims verify; 3 do not match their recorded code.**
`4D4E0CDA` (over-limit refusal: recorded 4, on chain 5 — "requested
amount is more than spend limit"), `9E61D0B3` (post-revoke refusal:
recorded 4, on chain 2 — "failed to get grant"), and `50E58554` (vote:
recorded 0 = success, on chain 3 — "51: inactive proposal"). The
refusals are real refusals (the raw logs match the recorded reasons);
only the numeric codes differ — except the vote, which the snapshot
records as a success but the chain records as failed. The snapshot
itself is left as-recorded (it is the record of what was claimed); the
feed exposes the discrepancy with both codes. The snapshot needs a
re-capture / correction by the evidence owner — flagged to the
coordinator, not silently rewritten here.
| `GET /snapshot` | The bundled snapshot as recorded |
| `GET /log` | Decision-log mirror. Today: `{ entries: [], count: 0 }` with an honest note — `evidence/log/regent-log.jsonl` does not exist yet, so there are no live rows to serve. No fixture rows are mixed in. |

## Cost

Render **Starter** web service (never sleeps): **$7/month**. No database:
there is nothing to persist yet — the decision log has zero live rows and
the claims feed is served from the bundled snapshot + live chain
re-verification, stateless with an in-memory cache. Postgres is
ready-to-add when the log publisher publishes live rows (est. $6/month
Basic 256 MB then); do not provision it before then.

## Deploy (Render)

- Service: `regent-monitor-api`, repo `mohamedwael201193/regent`,
  branch `main`, root dir `services/monitor-api`, runtime Node,
  build command: none (zero dependencies), start command:
  `node server.mjs`, plan Starter, region Frankfurt,
  health check path `/health`, auto-deploy on push to main.
- Env vars (public values only, no secrets):
  `UPSTREAM_REST_URL=https://api-testnet.qore.host`,
  `VERCEL_APP_URL=https://regent-app-six.vercel.app`.
- Public URL: `https://regent-monitor-api.onrender.com` — the frontend
  reads it via `app/src/lib/backend.ts` (`REGENT_BACKEND_URL`).

## Refreshing the data

- `data/snapshot.json` is a copy of `app/public/snapshot.json` at deploy
  time. When the snapshot is re-captured, copy it here and push; Render
  auto-deploys.
- `data/log.jsonl`: when the log publisher publishes
  `evidence/log/regent-log.jsonl`, copy it here as `data/log.jsonl` and
  push (until Postgres is added, per the cost note above).

## Run locally

```bash
cd services/monitor-api
node server.mjs        # listens on $PORT (default 10000)
curl -s localhost:10000/health
curl -s localhost:10000/feed | head -c 600
curl -s localhost:10000/log
```

## How the frontend uses it

`app/src/lib/backend.ts` holds the public URL; `useSnapshot` fetches
`/feed` after painting the bundled snapshot and, when the backend
answers, swaps in the live-verified claims and marks the page LIVE.
If the backend is unreachable the page keeps the honestly-labelled
snapshot — the backend can never break the first paint.
