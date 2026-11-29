// SPDX-License-Identifier: MIT
// MockPqcVerify — TEST DOUBLE ONLY. It is NOT ML-DSA-87 and MUST NEVER be
// deployed to Diana or referenced by the deploy script.
//
// Why it exists: Foundry cannot execute QoreChain's native `pqcVerify`
// precompile (0x0000000000000000000000000000000000000a01), so the contract's
// verify paths cannot be exercised against the real precompile in `forge
// test`. This mock stands in for the precompile so the CONTRACT's control
// flow (valid sig passes, wrong-key / altered-message / replayed sig fails,
// denylist, proposal lifecycle, zero-funds) is fully testable.
//
// Acceptance rule (deliberately weak, deterministic, documented): a
// signature is accepted iff its FIRST 32 bytes equal
// keccak256(abi.encodePacked(publicKey, message)). The remaining 4,595
// bytes are ignored. Test helpers build signatures that way. The mock
// proves nothing about ML-DSA itself — the real verify path is proven only
// by the live Diana deployment (probe PR6 already proved the real
// precompile agrees with @qorechain/pqc: good -> 0x...01, flip -> 0x...00).
//
// The mock also can be forced to revert / return short
// data to exercise the contract's PrecompileCallFailed guard (via the
// forceRevert / returnShort flags, set in separate transactions).
pragma solidity ^0.8.24;

contract MockPqcVerify {
    // NOTE: pqcVerify is called via STATICCALL by ProxyPolicy, so it must
    // never write state. It only reads the forceRevert/returnShort flags
    // (set in separate transactions by the tests). Calldata-encoding checks
    // use vm.expectCall in the test instead of recording calldata here.
    bool public forceRevert;
    bool public returnShort;

    function setForceRevert(bool v) external {
        forceRevert = v;
    }

    function setReturnShort(bool v) external {
        returnShort = v;
    }

    function pqcVerify(bytes calldata pk, bytes calldata sig, bytes calldata message)
        external
        returns (bool)
    {
        if (forceRevert) revert("MockPqcVerify: forced revert");
        if (returnShort) {
            // Return empty bytes with success: exactly what a call to a
            // non-existent precompile address does on a real chain.
            assembly {
                return(0, 0)
            }
        }
        if (sig.length < 32) return false;
        bytes32 expected = keccak256(abi.encodePacked(pk, message));
        bytes32 head;
        assembly {
            head := calldataload(sig.offset)
        }
        return head == expected;
    }
}
