# Snapshot corrections — audit trail

The snapshot (`services/monitor-api/data/snapshot.json`, the copy the
monitor API serves) records a result `code` per claim. A live re-verification
against Diana testnet found 3 of the 10 recorded codes did not match the chain.
The corrections below were applied on 2026-11-29; nothing else in the snapshot
was changed, and no raw log was altered — the two refusal raw logs already on
record are substrings of the on-chain raw logs.

## Method (live re-verification, two independent reads per claim)

1. `GET https://regent-monitor-api.onrender.com/feed` — the monitor API
   re-verifies every claim live against Diana and returns `verified`,
   `onChainCode`, `onChainRawLog` per claim.
2. Direct chain read with the lab probe helper
   (`packages/lab/lib.mjs` `txByHash`, a read-only `GET
   /cosmos/tx/v1beta1/txs/<hash>` against `https://api-testnet.qore.host`).
   No transactions, no signing, no funds.

Both reads agreed on all three claims before any correction was made.

## Corrections

| Claim (tx hash prefix) | Kind | Recorded code | On-chain code | Height | Outcome change |
|---|---|---|---|---|---|
| `4D4E0CDA30B6…` | refused (pay over limit) | 4 | **5** | 10890463 | None — still a refusal. On-chain raw log: `failed to execute message; message index: 0: requested amount is more than spend limit: insufficient funds` |
| `9E61D0B3D723…` | refused (act after revoke) | 4 | **2** | 10890847 | None — still a refusal. On-chain raw log: `failed to execute message; message index: 0: failed to get grant with given granter: qor1wkgs47fhavnr7kewyspj3vlx8yx34kq40guwle, grantee: qor1epntptf4dhcwnuqdkp3xvajtvjeq4l8gcschty & msgType: /cosmos.bank.v1beta1.MsgSend : authorization not found` |
| `50E585548BB5…` | vote (gov v1 MsgVote via MsgExec) | 0 (success) | **3** | 10890690 | **YES — success → FAILED.** On-chain raw log: `failed to execute message; message index: 0: failed to execute message; message proposal_id:51 voter:"qor1wkgs47fhavnr7kewyspj3vlx8yx34kq40guwle" option:VOTE_OPTION_YES : 51: inactive proposal`. The vote was recorded as a success; on chain it failed because proposal 51 was inactive, so the vote was never counted. The claim label now reads `… — FAILED: proposal 51 inactive, vote not counted` and the verbatim on-chain raw log was added (none had been recorded). A failed vote must never be presented as a success. |

## Consequential stat update

`stats.refusalsRecorded` was 4 (the four `kind: "refused"` claims). With the
vote now correctly recorded as a chain failure, the snapshot contains 5 failed
claims, so the stat was updated 4 → 5. All other stats, grants, numbers and
claims are untouched.

## Live balance correction — agent float (J2-R4-B10, 2026-11-29)

The snapshot's `numbers.agentFloatQor` is **3** (recorded 29 Nov 01:30 UTC,
labelled RECORDED wherever the site shows it). The live agent balance is
**0.13 QOR** — 130,000 uqor for
`qor1epntptf4dhcwnuqdkp3xvajtvjeq4l8gcschty`, verified on chain by an independent reviewer
round 4 (`GET /cosmos/bank/v1beta1/balances/<agent>`) and re-verified by a
direct REST read during the B4 fix-back the same day. The earlier builder
record stating the float as 0 was wrong. The live figure is still below
the 1 QOR `/api/health` threshold, so the `agent_float` check fails either
way — only the stated figure was wrong. The snapshot number is left as
captured (a point-in-time record, like the claim codes above it); the
Owner console live-reads the balance when reachable and the site labels
the snapshot value RECORDED. Owner grants are 0 live (the single recorded
grant expired 2026-11-29T04:53:34Z and is pruned), verified the same way.

## Known sync gap (not corrected here)

`app/public/snapshot.json` is a byte-identical copy of the bundled snapshot
and belongs to the app package — it still carries the old codes (4, 4, 0).
The app owner should apply this same correction there so the two copies stay
in sync. The live `/feed` reads the bundled copy corrected here.

## Verification

After this commit reaches main and the monitor API auto-deploys, re-check
`GET https://regent-monitor-api.onrender.com/feed` — all 10 claims should
show `verified: true` with recorded codes equal to `onChainCode`.
