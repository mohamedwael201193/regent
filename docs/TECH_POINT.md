# Regent Tech point — recovery decision (file 25: v2 84, TIES −1)

> **SUPERSEDED — approved wallet decision, 2026-11-29.** See "Decision
> (approved, 2026-11-29)" below. Option A (restore the ProxyPolicy
> contract gate) is REJECTED, not pending: the contract will NOT be
> deployed.

## Decision (approved, 2026-11-29) — ProxyPolicy evaluated and REJECTED

The parent reviewed the wallet decision against the plan + field evidence
and APPROVED it. This supersedes the Option A recommendation below.

- ProxyPolicy was evaluated and REJECTED. Per the approved wallet
  decision (D2 deliberate removal), native authz IS the enforcement:
  owner MsgGrant (SendAuthorization allow_list, StakeAuthorization
  allow_list, GenericAuthorization for withdraw rewards + MsgVote) and
  MsgRevoke to stop — all ordinary messages QoreX allows, chain-enforced
  (proven in probes_r3b). There is NO contract gate to restore, and no
  contract is presented as the enforcement in copy or UI.
- The contract code in `contracts/ProxyPolicy.sol` is an
  evaluated-and-rejected alternative: built, NOT deployed, NOT part of
  the product. It is kept, not deleted, as the record of the evaluation.
- Honest standing: **Tech 20 / v2 84 (tie) BY DESIGN**. The contract point
  is not recovered, and is not recoverable by a contract under this
  decision. The path to 85+ is the other flip conditions — real votes on
  natural proposals, real outside users, the refusal campaign — not a
  contract.
- Owner flow (target, AFTER the gate): QoreX Pattern B — connect QoreX,
  write policy in plain sentences, page shows exact grants, QoreX signs
  one MsgGrant batch, agent feed shows each action, "Stop" signs
  MsgRevoke, next attempt refused on chain. Agent: hybrid ML-DSA-87
  account in the owner's local MCP server — no browser, no QoreX.
- **GATE (mandatory before building the wallet flow):** one live probe of
  signArbitrary from the REAL QoreX extension on testnet, signature
  verified by the deployed contract, tx hash recorded. The parent runs
  this in the user's Chrome (it needs the real extension). The QoreX
  connect/signing flow is NOT built until the gate is done and recorded.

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

## Decision (SUPERSEDED 2026-11-29 — see the approved decision above)

Superseded by the approved wallet decision above. Kept for the record of
what was evaluated; Option A is NOT the recovery path.

**Option A is the recovery path. The contract is BUILT (see \"Status\" below)
but NOT YET DEPLOYED**: deployment is blocked on funding (all team accounts
at 0 uqor; faucet claims pending via the coordinator). Until the contract is
deployed AND the first owner-signed anchor is mined and verified, Regent
honestly stands at Tech 20 and the v2 score of 84 (tie) — no prose, no
double-counting, and no CrossVM claim is made to paper over it.

If the coordinator declines Option A, the fallback is to ship at Tech 20
and say so in the README (the grants + signed log + reverify are the
enforcement story as scored), not to invent a replacement primitive.

## Status: contract built, evaluated and REJECTED — NOT deployed (2026-11-29)

### What was built

- `contracts/ProxyPolicy.sol` (Solidity 0.8.24, Foundry; `foundry.toml` at
  repo root) — the v1 design restored, on the exact semantics of plan §0.4:
  - `registerOwnerKey` / `registerAgentKey`: a key is registered only when
    its holder presents a valid ML-DSA-87 signature over a domain-separated
    registration digest for that key — that signature IS the
    proof-of-possession, verified in-contract via the `pqcVerify`
    precompile. (The `pqcKeyStatus` precompile at 0x…0a02 is NOT called
    in-contract: its selector is unresolved — `packages/lab/lib.mjs`
    `keyStatusViaPrecompile` throws — so chain-side registration status is
    checked off-chain by the deploy script via REST `keyStatus` instead.
    No claim is made that the contract reads it.)
  - `setPolicy(policyHash, softLimitPerPayment, budgetTotal, validUntil,
    ownerSig, nonce)`: owner ML-DSA signature verified in-contract; the
    policy hash is the sha256 of the canonical `policy/policy.md`, so
    anyone can recompute it from the repo.
  - `anchorLog(decisionHash, actionHash, agentSig, nonce)`: agent
    ML-DSA signature verified in-contract against the registered agent
    key; anchors are stored on chain (`anchors[seq]`) and emitted.
  - `propose` / `approve` / `deny`: the agent proposes an above-limit
    payment (amount > soft-limit only; at/below the limit reverts as
    within the mandate), and the owner co-signs by ML-DSA signature
    verified in-contract. The contract never pays: an approved proposal
    is executed by the OWNER as a native `MsgSend` (D8 fallback, memo
    `regent1:approve:<decisionHash>`). This is a policy/anchor gate, not
    a vault.
  - `denyAction(actionHash, ownerSig, nonce)`: owner-signed denylist;
    `propose` and `anchorLog` revert on a denied action hash.
  - `rotateOwnerKey`: needs a signature from the CURRENT owner key AND a
    proof-of-possession signature from the NEW key, plus a nonce.
  - Replay protection: every signed action carries a nonce, consumed
    only after a successful verification — a failed attempt never burns
    a nonce, and a verified signature can never be replayed.
  - NO funds: no payable function, no `receive()`, no `fallback()`, no
    `selfdestruct`. The constructor enforces Diana only
    (`block.chainid == 9800`).
  - Signed-message format: the ML-DSA signature is over the 32-byte
    digest `keccak256(abi.encode("regent-proxy-policy-v1", <action>,
    block.chainid, address(this), <fields...>, <nonce>))`.
  - Precompile-call guard: `pqcVerify` is invoked by `staticcall` with
    selector `0xf52bde0a` and standard ABI encoding of
    `(bytes pk, bytes sig, bytes msg)` — the exact encoding probe PR6
    verified against the live precompile (good → `0x…01`, one-bit flip
    → `0x…00`). A call to a chain without the precompile returns
    success with EMPTY returndata, so a short return reverts with
    `PrecompileCallFailed` instead of silently returning false.
  - Events for every state change: `OwnerKeyRegistered`,
    `AgentKeyRegistered`, `OwnerKeyRotated`, `PolicySet`,
    `DecisionAnchored`, `ProposalCreated`, `ProposalApproved`,
    `ProposalDenied`, `ActionDenied`.
- `contracts/test/ProxyPolicy.t.sol` + `contracts/test/mocks/MockPqcVerify.sol`
  — Foundry tests (see below). `contracts/lib/forge-std` is vendored
  (plain files, v1.17.0) so the build needs no submodule init.
- `scripts/deploy-proxy-policy.mjs` — deployment script, WRITTEN but NOT
  RUN (see "Deployment readiness").

### Tests (2026-11-29, `forge test`, Foundry 1.8.6, solc 0.8.24)

- **52 tests, 52 passed, 0 failed.**
- Coverage (`forge coverage`): `contracts/ProxyPolicy.sol` — **100.00%
  lines (100/100), 94.62% statements (123/130), 81.08% branches (30/37),
  100.00% functions (14/14)**. The ≥90% line-coverage aim is met.
- Coverage includes: valid owner/agent signatures pass; wrong-key,
  altered-message, and replayed signatures fail; unregistered/unproven
  keys fail; `anchorLog` valid/invalid; full `propose`/`approve`/`deny`
  flows (including approve-after-deny and double-approve reverts);
  denylisted-action attempts fail for both `propose` and `anchorLog`;
  a failed signature never burns a nonce; zero-funds (plain transfer
  reverts, non-payable call with value reverts, balance stays 0 after
  use); precompile absent / reverting / short-return all revert with
  `PrecompileCallFailed`; and a byte-exact check that the contract's
  precompile calldata matches the PR6 hand-built encoding
  (`vm.expectCall` against selector `0xf52bde0a` + offsets 96/2720/7392).
- Honest limit, stated in the test file and the mock: Foundry cannot run
  QoreChain's native precompiles, so the tests run against
  `MockPqcVerify`, a TEST DOUBLE labelled as such in its source. It
  accepts a signature iff its first 32 bytes equal
  `keccak256(pk || message)` — it is NOT ML-DSA-87 and proves nothing
  about ML-DSA itself. It proves the CONTRACT's control flow. The real
  verify path is proven only by the live Diana deployment; probe PR6
  already proved the real precompile agrees with `@qorechain/pqc` on
  the same call encoding. **No live-verification claim is made until
  deployment happens.**

### Deployment readiness

- Script: `scripts/deploy-proxy-policy.mjs` (Node built-ins + `forge`/`cast`
  1.8.6). Preflight gates, in order: REST chain id is `qorechain-diana`;
  owner `keyStatus` is registered + `possessionProven` + `algorithm_id` 1;
  deployer EVM balance > 0 and ≥ 0.01 QOR floor (estimate with margin);
  no existing `evidence/runs/P16-proxy.json` deployment record (unless
  `--force`). On success it verifies code is present, `pqcVerifyPrecompile()`
  returns 0x…0a01, and both keys start unregistered, then writes
  `evidence/runs/P16-proxy.json` (recordRun shape, picked up by
  `scripts/build-claims.mjs`).
- **BLOCKED on funding**: all team accounts are at 0 uqor; faucet claims
  are pending via the coordinator. The script was NOT run, nothing was
  broadcast, nothing was funded by this workstream.
- Still needed after funding (P16 follow-up run, needs the owner + agent
  ML-DSA keys — not part of the deploy script): `registerOwnerKey` +
  `registerAgentKey` + `setPolicy` + first owner-signed `anchorLog` mined
  and verified, each tx recorded in `evidence/runs/`.
- QCAI note on the contract: NOT started — needs coordinator approval
  before any QCAI spend (see "Scope of the restore" above).

### The honest Tech statement

**Regent stands at Tech 20 until the contract is DEPLOYED and verified on
Diana.** Code as-shipped — however well tested — is Tech 20: the point
file 24 priced (Tech 21) was for in-contract ML-DSA verification that a
judge can call on chain, and an undeployed contract is not that. Tech 21
is claimed only once `evidence/runs/P16-proxy.json` holds a mined
deployment address AND the P16 follow-up run (owner key registered,
agent key registered, policy set, first owner-signed `anchorLog` mined)
is verified. The plan's "recovers the point elsewhere" claim is not
repeated here: it double-counts v1 items.
