# Mutation testing: MandateGate, DecisionLog and MandateGateV2

The two contracts that are live on Diana are mutated one change at a time, and the Foundry
suite must fail on each change. Runner: `node contracts/script/mutation-check.mjs`
(one exact-string replacement per mutant from `contracts/script/mutations.json`, file always
restored). Results: `contracts/mutations-results.json`.

## Result, 2 Dec 2026

**26 of 26 counted mutants killed; 1 equivalent mutant (G16), explained below.**

| Round | Killed | Survived | What changed |
|---|---|---|---|
| 1 | 19 of 27 | 8 | first run of the 27 mutants on the 75-test suite |
| 2 | 26 of 26 (+1 equivalent) | 0 | `contracts/test/MandateGate.hardening.t.sol`, 9 new tests written for the survivors |

What the first round showed the suite did not check, and the test that now does:

| Mutant | Change | New test |
|---|---|---|
| G09 | policy digest drops the payee list | a signature over one payee list cannot install another |
| G11 | policy digest drops the owner | one owner's signed change cannot change another owner with the same key |
| G12 | bind digest drops the owner | a bind proof for one owner cannot bind another |
| G13 | verifier accepts any key or signature length | a 32-byte key and a 65-byte signature are refused before the precompile |
| G14 | a failing precompile call counts as success | a reverting verifier means refused |
| G19 | signed-text prefix changed | the signed text is pinned to the exact QoreSign string |
| G20 | wrong hex nibble in the signed digest | fuzz: signed text equals `vm.toString(digest)` |

G16 (`allows()` without the `nonce == 0` guard) is equivalent: no reachable state has nonce 0
with a payee. Before the first signed policy the list is empty and the cap is 0, so `allows()`
returns false either way (`testFuzz_boundButNoPolicyAllowsNothing` pins that).

The accept-all verifier (G00) fails 15 tests. The mock verifier is a test double, not ML-DSA;
the real ML-DSA-87 path is checked on Diana by the hostile campaign
(`node scripts/pq/hostile-campaign.mjs`, evidence in `evidence/campaign/`).

## MandateGateV2 (registry-bound gate), 2 Dec 2026

**19 of 19 mutants killed.** Runner: `node contracts/script/mutation-check.mjs --set v2`
(mutants in `contracts/script/mutations-v2.json`, results in `contracts/mutations-v2-results.json`).
The mutants break the checks that make V2 follow QoreChain's key registry: the registry match in
`bind`/`rebind` (squatting), `KeyNotCurrent` in `setPolicy` (a retired key still signing), the
registry match in `allows()` (failing open after a rotation), `rebind` keeping the old caps,
payees or resetting the nonce, and each field of the `pqcKeyStatus` answer (registered, algorithm,
proof of possession, key length, a short answer).

| Round | Killed | Survived | What changed |
|---|---|---|---|
| 1 | 16 of 19 | 3 | first run on the 106-test suite |
| 2 | 19 of 19 | 0 | 3 tests in `contracts/test/MandateGateV2Edge.t.sol` |

| Mutant | Change | New test |
|---|---|---|
| V12 | a registry key of any length counts | a 1,312-byte key in the registry gives `registryKeyHash` 0 |
| V14 | `setPolicy` skips the nonce check | a correctly signed policy with nonce 2 instead of 1 reverts `BadNonce(1, 2)` |
| V15 | `bind` skips `AlreadyBound` | a second bind with the same registered key reverts `AlreadyBound` |

Removing the registry check in `bind`/`rebind` (V01) fails 21 tests. The live counterpart is
`evidence/runs/2026-12-02-gate-v2.json` (a squatter's bind reverted `NotRegisteredKey` on Diana).
