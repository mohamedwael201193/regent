# Design note: where Regent enforces an owner's limits

**Today.** Spending is enforced by the chain's own modules: native `x/authz`
grants (payee list, total, expiry) and the abstract-account spending rule. On
top of that, MandateGate (`contracts/MandateGate.sol`, deployed at
`0xdca4dc458f27cc4ca332ff7bdc5e6f80089a6a4f`) holds each owner's payee list and
caps and changes them only with the owner's ML-DSA-87 signature, verified in the
contract by the `pqcVerify` precompile (`0x0A01`). MandateGateV2
(`contracts/MandateGateV2.sol`, `0xE71c801586b3a95a4de9D3eF4B0663686d4017eB`)
also reads the owner's current key from the `pqcKeyStatus` precompile (`0x0A02`),
so a squatter cannot bind an owner and a key retired with `MsgRotatePQCKey`
cannot change the policy (README, "MandateGateV2 follows the chain's key
registry through a rotation").

Two other designs were evaluated on 29 Nov 2026 and not used. They are kept
here as a record.

## CrossVM anchor (rejected with evidence)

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

## ProxyPolicy (built and tested, never deployed)

A no-funds EVM policy and anchor contract with in-contract ML-DSA-87
verification. It was dropped because native `x/authz` grants already enforce
spending on chain, and a contract that also proposes and approves payments
duplicated that path. MandateGate later kept the useful part, owner policy
changes verified in-contract, with a much smaller surface.

### What was built

- `contracts/ProxyPolicy.sol` (Solidity 0.8.24, Foundry; `foundry.toml` at
  repo root) — the v1 design restored, on the exact semantics of plan §0.4:
  - `registerOwnerKey` / `registerAgentKey`: a key is registered only when
    its holder presents a valid ML-DSA-87 signature over a domain-separated
    registration digest for that key — that signature IS the
    proof-of-possession, verified in-contract via the `pqcVerify`
    precompile. (ProxyPolicy does not call the `pqcKeyStatus` precompile;
    MandateGateV2, below, does.)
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
- `scripts/deploy-proxy-policy.mjs` — deployment script, written and never run.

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
  about ML-DSA itself. It proves the CONTRACT's control flow. Probe PR6 proved the real precompile agrees with `@qorechain/pqc` on
  the same call encoding; ProxyPolicy itself was never deployed.
