// SPDX-License-Identifier: MIT
// MockPqcKeyStatus — TEST DOUBLE ONLY, never deployed. Stands in for QoreChain's pqcKeyStatus precompile
// (0x...0a02), which Foundry cannot execute: it returns (registered, algoId, pubkey, possessionProven) for an
// account, set by the test. The real precompile is exercised on Diana (evidence/runs/*gate-v2*.json).
pragma solidity ^0.8.24;

contract MockPqcKeyStatus {
    struct Entry { bool registered; uint8 algoId; bytes pk; bool proven; }
    mapping(address => Entry) internal entries;
    bool public returnShort;
    bool public forceRevert;

    function set(address account, bytes calldata pk) external {
        entries[account] = Entry(true, 1, pk, true);
    }

    function setRaw(address account, bool registered, uint8 algoId, bytes calldata pk, bool proven) external {
        entries[account] = Entry(registered, algoId, pk, proven);
    }

    function setReturnShort(bool v) external {
        returnShort = v;
    }

    function setForceRevert(bool v) external {
        forceRevert = v;
    }

    function pqcKeyStatus(address account) external view returns (bool, uint8, bytes memory, bool) {
        require(!forceRevert, "precompile down");
        if (returnShort) {
            assembly {
                return(0, 0)
            }
        }
        Entry storage e = entries[account];
        return (e.registered, e.algoId, e.pk, e.proven);
    }
}
