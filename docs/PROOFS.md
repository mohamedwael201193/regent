# Proof index: claim, evidence, and the check that re-reads it

Every claim below has a recorded evidence file and at least one `npm run reverify` check that re-reads it from
the chain (or recounts it offline) with no keys. Latest full output: [`evidence/reverify-latest.txt`](../evidence/reverify-latest.txt)
(101 checks, all pass). Explorer links for each transaction are in the README tables.

| Claim | Evidence | reverify checks |
|---|---|---|
| The signed decision log is an unbroken hash chain | `evidence/log/regent-log.jsonl` | `log:chain` |
| Each recorded agent action landed with code 0 and an ML-DSA-87 hybrid signature | `evidence/claims.json` (25 transactions) | `recorded-<kind>-<hash>` and `:hybrid` / `:pqc` (71 checks) |
| Each public run's transactions match their recorded result | `evidence/runs/*.json` (13 runs) | `run:<file>` |
| MandateGate binds the owner to the key x/pqc holds and refuses a classical signature, another PQ key and a replay | `evidence/runs/2026-12-02-mandate-gate.json` | `gate:code`, `gate:key`, `gate:policy`, `gate:refused` |
| 1,000 hostile and control calls on MandateGate: 820 hostile, 0 accepted | `evidence/campaign/2026-12-02.json` | `campaign:v1` |
| MandateGateV2 follows a real `MsgRotatePQCKey`: squatter refused, retired key refused, rebind to the new key accepted | `evidence/runs/2026-12-02-gate-v2.json` | `gate2:code`, `gate2:registry`, `gate2:rebound`, `gate2:allows`, `gate2:refused`, `run:2026-12-02-gate-v2.json` |
| 1,000 calls on MandateGateV2 across the rotation: 930 hostile, 0 accepted, `KeyNotCurrent` seen 35 times | `evidence/campaign/2026-12-02-gate-v2.json` | `campaign:v2` |
| The deployed MandateGate, MandateGateV2 and DecisionLog are exactly what the sources compile to | `contracts/*.deployed.json` | `gate:bytecode`, `gate2:bytecode`, `log:bytecode` |
| Every mutant of the contract checks is caught by a test (26 + 1 equivalent, and 19 for V2) | `contracts/mutations-results.json`, `contracts/mutations-v2-results.json` | `mutation:v1`, `mutation:v2` |

Not re-read by reverify, and why:

- Foundry tests (110, including the MandateGateV2 invariant suite) run in CI (`.github/workflows/ci.yml`, job `contracts`);
  mutation runs in `.github/workflows/mutation.yml`. Both use test doubles for the precompiles; the real ML-DSA-87 path is
  what the on-chain checks above cover.
- The hourly hostile replays (`.github/workflows/hostile-campaign.yml`) and the daily reverify
  (`.github/workflows/reverify-daily.yml`) leave their results in the Actions logs.

Run it yourself: `npm ci && npm run reverify` (Node 22, about a minute; `--offline-only` for the 30 checks that need no network).
