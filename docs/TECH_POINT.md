# Regent Tech point — recovery decision (file 25: v2 84, TIES −1)

## The gap

File 25 scored Regent v2 at 84, TIES −1: the ProxyPolicy contract was REMOVED
(Tech 21→20, the exact price file 24 set). The plan's "recovers the point
elsewhere" claim double-counts v1 items and is **not repeated here**.

The missing point is specifically **in-contract ML-DSA verification of owner
policy signatures** — i.e. an on-chain enforcement primitive beyond the native
x/authz grants. The grants alone were already scored in v2 (Tech 20); they do
not recover the point.

## What was probed (live, 2026-11-29)

### Option B — CrossVM anchor (investigated first, REJECTED with evidence)

- `GET /qorechain/crossvm/v1/params` (live): `enabled: true`,
  `max_message_size: 65536`, `max_queue_size: 1000`.
- SDK exposes `crossvm.crossVmCall`, `createCrossVMClient`, `getCrossVmMessage`.
- **But** `bridge_allowed_targets` is a **closed, governance-controlled list**
  (6 entries: 5 `cosmwasm:qor1…` contracts + 1 SVM address). A new anchor
  contract cannot receive CrossVM calls unless it is added to that list, which
  needs a governance proposal — not feasible in the fest window.
- Verdict: the "minimal no-custody anchor contract via MsgCrossVMCall" path
  does **not** work without a governance change. Recorded honestly; no
  CrossVM claim is made.

### Option A — Restore the ProxyPolicy contract gate (RECOMMENDED)

An EVM contract on QoreChain (testnet) that:

1. verifies owner policy signatures **in-contract** with ML-DSA-87, via the
   `pqcVerify` precompile `0x0000000000000000000000000000000000000a01`
   (selector `0xf52bde0a` — proven working by PR6: good message → `0x…01`,
   one-bit flip → `0x…00`);
2. exposes `anchorLog(bytes32 policyHash, bytes ownerSig)` — the on-chain
   anchor the signed decision log points at (replacing the memo-only anchor
   when a memo is unavailable);
3. holds **no funds** (conditionality-only, per the programme doctrine:
   contracts must be conditionality-only, money never held).

This is the v1 design, which carried Tech 21. Restoring it restores the
point on the same basis the judges already accepted.

## Scope of the restore (what it needs)

- Solidity contract + Foundry tests (in-contract ML-DSA verify: valid sig
  passes, one-bit flip fails, wrong-policy-hash fails; anchorLog emits the
  hash and is readable back).
- QCAI note on the contract (no QCAI spend without coordinator approval).
- Diana deployment with a mined address + the agent calling `anchorLog`
  (owner-signed) once, recorded in `evidence/runs/`.
- `docs/TECH_POINT.md` updated with the deployment address and the judges'
  sign-off.

## Decision

**Option A is the recovery path. It is NOT started yet**: it is a new
workstream (contract + Foundry + deployment + QCAI note) that needs the
coordinator's go-ahead — specifically approval for the QCAI note spend and
for the deployment. Until it lands, Regent honestly stands at Tech 20 and
the v2 score of 84 (tie) — no prose, no double-counting, and no CrossVM
claim is made to paper over it.

If the coordinator declines Option A, the fallback is to ship at Tech 20
and say so in the README (the grants + signed log + reverify are the
enforcement story as scored), not to invent a replacement primitive.
