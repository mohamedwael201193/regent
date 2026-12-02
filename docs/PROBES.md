# Probes (Phase 0.6)

Live register: `evidence/probes.json` (machine-readable). This page is the human
record: one row per probe, the exact result, and the decision taken.
Updated 2026-11-29 ~02:30 EET.

| ID | Question | Result | Decision |
|----|----------|--------|----------|
| PR0 | Tooling (SDK 0.14.0, pqc 0.2.3, cosmjs 0.39.0 on Node 24.22.1) | PASS | Pin the installed versions. |
| PR1 | Memo on a hybrid tx; multi-message exec; real gas | not run yet — script written, BLOCKED on funding | Gate G0. Re-run after the faucet claim. |
| PR2 | Grant semantics (overwrite, multi-msg, expiry) | not run yet — script written, BLOCKED on funding | Gate G0. Re-run after the faucet claim. |
| PR3 | Live vote on an open natural proposal | OPEN | No proposal in voting period (checked 2026-11-29). Stays open until the first natural vote in Phase 6. |
| PR4 | Feegrant with a hybrid agent | not run yet — script written, BLOCKED on funding | Fallback: agent fee float. |
| PR5 | Simulate a failing MsgExec | PARTIAL | Simulate pipeline works (offline sign → TxRaw → POST); the chain answered HTTP 500 `empty address string is not allowed` (gas used 4429) on the unregistered probe account. The authz verdict needs the funded + registered probe account — re-run after the faucet claim. Until then the campaign uses real broadcasts only and LIVE dry-run stays hidden. |
| PR6 | ML-DSA format agreement (Node / browser / chain pqcVerify) | PARTIAL | Node and chain agree (good → `0x…01`, one-bit flip → `0x…00`, selector `0xf52bde0a`, sig 4,627 B, pk 2,592 B). Browser leg still unrun — it runs in the Phase 4 Playwright suite; until then no browser-verification claim is made. Gate G0 is therefore not fully closed. |
| PR-META | Vote metadata length cap | OPEN | No open proposal. Until measured, MAX_VOTE_METADATA stays 228. |
| PR7 | Reward rate (inflation 0 on Diana) | not run yet — script written, BLOCKED on funding | Restake demo-only if the measured rate is tiny. |
| PR8 | PQ multisig granter | PARTIAL | Lighter path VERIFIED at the definition level: `MsgRegisterPQCMultisig { sender, algorithm_id, threshold, public_keys[] }` is public in `qorechain/qorechain-core`, `proto/qorechain/pqc/v1/multisig.proto`; the SDK has no builder; the REST route `GET /qorechain/pqc/v1/multisig/{addr}` is live (`{"found":false,"multisig":null}`). The release binary (`qorechaind-v3.2.7-b3-linux-amd64.tar.gz`, 99,472,930 bytes, sha256 `d4b2f166…`) is NOT needed for the message and was NOT downloaded. Live registration (classical 2-of-3 multisig + register tx) needs funded member accounts. |
| PR10 | REST shapes and rate behaviour | PASS | txs-by-sender and txs-by-fee-payer both work (5 rows each); grants shape ok; pagination works (`next_key` present); burst of 20 parallel GETs → 20×200, 0 rate-limited. Note: the votes endpoint answers HTTP **400** (not 404) when the voter has no vote. |
| PR11 | Exact refusal texts; mined vs admission rejection | not written — HALTED | The P13 theft-drill battery work was halted by a safety flag during this session (2026-11-29). PR11 and the drill/campaign refusal scripts are not written. The coordinator decides how to proceed. This decides P13/P18 row shapes, so P13/P18 cannot be claimed until it is resolved. |
| PR12 | Phone signing | OPEN | Needs the Phase 4 build + a real Android phone. Primitives proven by the Pocket Drop spike (keygen 47 ms, sign 36–39 ms on real Android Chrome) — that does not stand in for Regent's own phone run. Fallback: laptop browser + phone screenshots, stated as such. |
| PR13 | Headless AI client (`claude -p`) | PARTIAL | `claude` CLI is not installed on this VM, so the headless tick cannot be tested here. Re-run on the host where Claude Code is installed; until it passes there, runs are labelled *supervised* and the rules daemon is the only unattended path. |
| PR14 | ntfy | FAIL | The VM's egress proxy blocks ntfy.sh (`curl: CONNECT tunnel failed, 403`) — an environment limit, not an ntfy failure. Re-run from an unproxied machine, or skip alerting per the plan fallback (skip). |
| PR15 | Atomicity of multi-message exec | not written | Script pending; needs a funded delegation. |
| PR16 | Keystore KDF (scrypt) | PASS (latest run) | Unlock measured **1,286 ms** on the latest run — under the 2 s target. An earlier run under heavier load measured **2,511 ms**, so timing is load-dependent on this 1.5-CPU VM; both measurements are recorded in `evidence/probes.json` history (the register keeps the latest). Wrong passphrase fails; keystore + passphrase-file modes are 0600. |
| PR17 | Outside payee procedure | not written | Script pending; Phase 6. |

## Funding note (2026-11-29)

No seed exists on this VM and the main test wallet
(`qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus`, ~5,417 QOR per the plan) is
NOT accessible here. Probe/drill/campaign accounts are funded from the PUBLIC
faucet: **100 QOR per claim, once per 24h per account and per address,
sign-in required** at https://docs.qorechain.io/dashboard/faucet.
Faucet claims need a signed-in browser session, so the coordinator claims for
the addresses this builder generates.

Builder accounts generated 2026-11-29 (keystores 0600 in `~/.regent` +
`~/.regent-probes`; passphrases in `~/.regent-probes/passphrases.env`, 0600,
never printed; addresses only in `ops/accounts.json`):

| role | address | faucet claim needed |
|------|---------|---------------------|
| probe | `qor12ev8pktt2rmlsshcpajcdycwldl7tmc3v7lnms` | 100 QOR |
| owner | `qor13lwystwlgq638gwmglqm6vu6vp24hew8c6s39h` | 100 QOR |
| agent | `qor12qw53hhcr7cxrkpslc7rycw94vlg7k5ht0994a` | 100 QOR |
| drill-owner | `qor1v74xu6d2vutfjar09lk2p67f0vnefd32glajg4` | 100 QOR |
| drill-agent | `qor1p7luvhq88vx8eumxhk4jfl8gq9kwrm49vdj992` | 100 QOR |
| camp | `qor12p9thaurlxsm5jlqty9ez0nw2pmxxpkm52pex4` | 100 QOR |

All six are at **0 uqor** (checked live 2026-11-29). If the faucet cannot
supply the plan's 450+3 QOR for the live OWNER/AGENT, the owner stake is
SCALED DOWN honestly (10–50 QOR) and the vote-weight claim is stated as
~1e-6 — never faked, never stalled silently. Spend caps:
`ops/spend-caps.json`; ledger: `evidence/spend.json`.

## Chain state at probe time

- REST `https://api-testnet.qore.host` reachable; node_info network
  `qorechain-diana` (checked 2026-11-29).
- `GET /cosmos/gov/v1/proposals?proposal_status=2` returned **0 voting
  proposals** at first check (2026-11-29 ~01:30 EET) and again at the PR3 run
  (~02:30 EET) — no open natural proposal; PR3 stays open.
- Bonded ~338M QOR; inflation 0; 52 proposals on record, all closed
  (fixtures in `packages/core/test/fixtures/real/`, height 10937281).
- CrossVM module enabled on testnet (`/qorechain/crossvm/v1/params`:
  `enabled: true`), but `bridge_allowed_targets` is a closed
  governance-controlled list — see `docs/TECH_POINT.md`.
