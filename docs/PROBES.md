# Probes (Phase 0.6)

Live register: `evidence/probes.json` (machine-readable). This page is the human
record: one row per probe, the exact result, and the decision taken.

| ID | Question | Result | Decision |
|----|----------|--------|----------|
| PR0 | Tooling (SDK 0.14.0, pqc 0.2.3, cosmjs 0.39.0 on Node 24.22.1) | _pending_ | |
| PR1 | Memo on a hybrid tx; multi-message exec; real gas | _pending_ | Gate G0 |
| PR2 | Grant semantics (overwrite, multi-msg, expiry) | _pending_ | Gate G0 |
| PR3 | Live vote on an open natural proposal | _pending_ | stays open until first natural vote |
| PR4 | Feegrant with a hybrid agent | _pending_ | fallback: agent fee float |
| PR5 | Simulate a failing MsgExec | _pending_ | fallback: real broadcasts only |
| PR6 | ML-DSA format agreement (Node / browser / chain pqcVerify) | _pending_ | Gate G0 |
| PR-META | Vote metadata length cap | _pending_ | cap at 228 until measured |
| PR7 | Reward rate (inflation 0 on Diana) | _pending_ | restake demo-only if tiny |
| PR8 | PQ multisig granter | _pending_ | lighter path first (manual tx from chain proto files); 112 MB binary needs owner approval — NOT downloaded without it |
| PR10 | REST shapes and rate behaviour | _pending_ | |
| PR11 | Exact refusal texts; mined vs admission rejection | _pending_ | decides P13/P18 row shapes |
| PR12 | Phone signing | _pending_ | Phase 4 build; laptop + screenshots fallback |
| PR13 | Headless AI client (`claude -p`) | _pending_ | fallback: supervised runs only |
| PR14 | ntfy | _pending_ | skip if fails |
| PR15 | Atomicity of multi-message exec | _pending_ | |
| PR16 | Keystore KDF (scrypt maxmem) | _pending_ | |
| PR17 | Outside payee procedure | _pending_ | |

## Funding note (2026-11-29)

No seed exists on this VM and the main test wallet
(`qor1326uun7dghxxnlhrr6nwne3z9s0p3w7a6frcus`, ~5,417 QOR per the plan) is
NOT accessible here. Probe/drill/campaign accounts are funded from the PUBLIC
faucet: **100 QOR per claim, once per 24h per account and per address,
sign-in required** at https://docs.qorechain.io/dashboard/faucet
(docs: https://docs.qorechain.io/dashboard/faucet/). Faucet claims need a
signed-in browser session, so the coordinator claims for the addresses this
builder generates. If the faucet cannot supply the plan's 450+3 QOR for the
live OWNER/AGENT, the owner stake is SCALED DOWN honestly (10–50 QOR) and the
vote-weight claim is stated as ~1e-6 — never faked, never stalled silently.
Spend caps: `ops/spend-caps.json`; ledger: `evidence/spend.json`.

## Chain state at probe time

- REST `https://api-testnet.qore.host` reachable; node_info network
  `qorechain-diana` (checked 2026-11-29).
- `GET /cosmos/gov/v1/proposals?proposal_status=2` returned **0 voting
  proposals** at first check (2026-11-29 ~01:30 EET) — no open natural
  proposal at probe start; PR3 stays open.
