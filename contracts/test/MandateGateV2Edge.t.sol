// SPDX-License-Identifier: MIT
// MandateGateV2 edge cases: repeated rotations, rotating back, caps, payee limits, a failing registry, and
// fuzzed tampering. Both precompiles are TEST DOUBLES (not ML-DSA); the real path runs on Diana
// (evidence/runs/2026-12-02-gate-v2.json, evidence/campaign/2026-12-02-gate-v2.json).
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../MandateGateV2.sol";
import "./mocks/MockPqcVerify.sol";
import "./mocks/MockPqcKeyStatus.sol";

contract MandateGateV2EdgeTest is Test {
    MockPqcVerify verifier;
    MockPqcKeyStatus registry;
    MandateGateV2 gate;
    address owner = address(0xA11CE);
    address payee = address(0xBEEF);
    bytes pkA;
    bytes pkB;
    bytes pkC;

    function setUp() public {
        verifier = new MockPqcVerify();
        registry = new MockPqcKeyStatus();
        gate = new MandateGateV2(address(verifier), address(registry));
        pkA = _key(0x41);
        pkB = _key(0x42);
        pkC = _key(0x43);
        registry.set(owner, pkA);
    }

    function _key(bytes1 b) internal pure returns (bytes memory k) {
        k = new bytes(2592);
        k[0] = b;
    }

    function _sig(bytes memory key, bytes memory message) internal pure returns (bytes memory s) {
        s = new bytes(4627);
        bytes32 h = keccak256(abi.encodePacked(key, message));
        for (uint256 i = 0; i < 32; i++) s[i] = h[i];
    }

    function _bindSig(bytes memory key) internal view returns (bytes memory) {
        return _sig(key, gate.signedBytes("bind", gate.bindDigest(owner, keccak256(key))));
    }

    function _payees(uint256 n) internal pure returns (address[] memory p) {
        p = new address[](n);
        for (uint256 i = 0; i < n; i++) p[i] = address(uint160(0xBEEF + i));
    }

    function _policySig(bytes memory key, uint64 nonce, address[] memory p, uint128 perTx, uint128 daily) internal view returns (bytes memory) {
        bytes32 d = gate.policyDigest(owner, nonce, p, perTx, daily);
        return _sig(key, gate.signedBytes("policy", d));
    }

    function _policy(bytes memory key, uint64 nonce, uint128 perTx) internal {
        address[] memory p = _payees(1);
        bytes memory s = _policySig(key, nonce, p, perTx, perTx * 4);
        gate.setPolicy(owner, nonce, p, perTx, perTx * 4, key, s);
    }

    function _nonce() internal view returns (uint64 n) {
        (, n,,,,,) = gate.mandateOf(owner);
    }

    /// A -> B -> C: only the key x/pqc holds now can rebind; the intermediate key B is as dead as A.
    function test_twoRotationsOnlyTheLatestKeyCanRebind() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        _policy(pkA, 1, 50_000);
        registry.set(owner, pkB);
        registry.set(owner, pkC);
        bytes memory sB = _bindSig(pkB);
        vm.expectRevert(MandateGateV2.NotRegisteredKey.selector);
        gate.rebind(owner, pkB, sB);
        gate.rebind(owner, pkC, _bindSig(pkC));
        _policy(pkC, 2, 60_000);
        assertTrue(gate.allows(owner, payee, 60_000));
        assertEq(_nonce(), 2);
    }

    /// Rotating back to the bound key makes it current again: the old policy is valid again because the
    /// key that signed it is, once more, the one x/pqc holds. Documented behaviour, not a bypass.
    function test_rotatingBackToTheBoundKeyRestoresIt() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        _policy(pkA, 1, 50_000);
        registry.set(owner, pkB);
        assertFalse(gate.allows(owner, payee, 1));
        registry.set(owner, pkA);
        assertTrue(gate.allows(owner, payee, 1));
        _policy(pkA, 2, 70_000);
        assertEq(_nonce(), 2);
    }

    function test_allowsBoundaries() public {
        assertFalse(gate.allows(owner, payee, 1)); // not bound
        gate.bind(owner, pkA, _bindSig(pkA));
        assertFalse(gate.allows(owner, payee, 1)); // bound, no policy yet
        _policy(pkA, 1, 50_000);
        assertTrue(gate.allows(owner, payee, 50_000)); // exactly the cap
        assertFalse(gate.allows(owner, payee, 50_001)); // one over
        assertFalse(gate.allows(owner, address(0xD00D), 1)); // not on the list
        assertFalse(gate.allows(address(0xB0B), payee, 1)); // another owner
    }

    function test_payeeListLimit() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        address[] memory ok = _payees(16);
        gate.setPolicy(owner, 1, ok, 1, 4, pkA, _policySig(pkA, 1, ok, 1, 4));
        address[] memory tooMany = _payees(17);
        bytes memory s = _policySig(pkA, 2, tooMany, 1, 4);
        vm.expectRevert(MandateGateV2.TooManyPayees.selector);
        gate.setPolicy(owner, 2, tooMany, 1, 4, pkA, s);
        assertEq(_nonce(), 1);
    }

    /// If the key-status precompile reverts, every key check reads "no key": bind, rebind and setPolicy
    /// are refused and allows() is false. Nothing falls back to the stored binding.
    function test_registryRevertFailsClosed() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        _policy(pkA, 1, 50_000);
        registry.setForceRevert(true);
        assertEq(gate.registryKeyHash(owner), bytes32(0));
        assertFalse(gate.allows(owner, payee, 1));
        address[] memory p = _payees(1);
        bytes memory s = _policySig(pkA, 2, p, 1, 4);
        vm.expectRevert(MandateGateV2.KeyNotCurrent.selector);
        gate.setPolicy(owner, 2, p, 1, 4, pkA, s);
        bytes memory sb = _bindSig(pkA);
        vm.expectRevert(MandateGateV2.NotRegisteredKey.selector);
        gate.rebind(owner, pkA, sb);
        registry.setForceRevert(false);
        assertTrue(gate.allows(owner, payee, 1)); // back up: the signed policy applies again
    }

    /// Any change to a signed field after signing breaks the ML-DSA-87 check, and a refused change never
    /// consumes the nonce.
    function testFuzz_tamperedCapsAreRefused(uint128 perTx, uint128 daily) public {
        vm.assume(perTx != 50_000 || daily != 200_000);
        gate.bind(owner, pkA, _bindSig(pkA));
        address[] memory p = _payees(1);
        bytes memory s = _policySig(pkA, 1, p, 50_000, 200_000);
        vm.expectRevert(MandateGateV2.BadPqcSignature.selector);
        gate.setPolicy(owner, 1, p, perTx, daily, pkA, s);
        assertEq(_nonce(), 0);
        gate.setPolicy(owner, 1, p, 50_000, 200_000, pkA, s);
        assertEq(_nonce(), 1);
    }

    /// Whatever key x/pqc holds after a rotation, a policy signed by the bound key A is refused.
    function testFuzz_anyOtherRegistryKeyBlocksTheBoundKey(bytes1 tag) public {
        vm.assume(tag != bytes1(0x41));
        gate.bind(owner, pkA, _bindSig(pkA));
        registry.set(owner, _key(tag));
        address[] memory p = _payees(1);
        bytes memory s = _policySig(pkA, 1, p, 1, 4);
        vm.expectRevert(MandateGateV2.KeyNotCurrent.selector);
        gate.setPolicy(owner, 1, p, 1, 4, pkA, s);
        assertFalse(gate.allows(owner, address(0xBEEF), 1));
    }

    event Rebound(address indexed owner, bytes32 oldPkHash, bytes32 newPkHash);

    function test_rebindEmitsOldAndNewKeyHashes() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        registry.set(owner, pkB);
        bytes memory s = _bindSig(pkB);
        vm.expectEmit(true, false, false, true, address(gate));
        emit Rebound(owner, keccak256(pkA), keccak256(pkB));
        gate.rebind(owner, pkB, s);
    }

    /// A verify precompile that answers with no data is an error, never a silent "valid".
    function test_shortVerifyAnswerReverts() public {
        verifier.setReturnShort(true);
        bytes memory s = _bindSig(pkA);
        vm.expectRevert(MandateGateV2.PrecompileCallFailed.selector);
        gate.bind(owner, pkA, s);
        (bytes32 h,,,,,,) = gate.mandateOf(owner);
        assertEq(h, bytes32(0));
    }


    /// The registry holds a key of the wrong length (an ML-DSA-44 size): it is not a usable ML-DSA-87 key.
    function test_registryKeyOfWrongLengthIsNotUsable() public {
        bytes memory short = new bytes(1312);
        short[0] = 0x41;
        registry.setRaw(owner, true, 1, short, true);
        assertEq(gate.registryKeyHash(owner), bytes32(0));
    }


    /// A correctly signed policy with a skipped nonce is refused; nonces must go up by exactly one.
    function test_policyWithSkippedNonceIsRefused() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        address[] memory p = _payees(1);
        bytes memory s = _policySig(pkA, 2, p, 1_000, 4_000);
        vm.expectRevert(abi.encodeWithSelector(MandateGateV2.BadNonce.selector, uint64(1), uint64(2)));
        gate.setPolicy(owner, 2, p, 1_000, 4_000, pkA, s);
        assertEq(_nonce(), 0);
    }


    /// A second bind is refused even with the same registered key; changing keys goes through rebind only.
    function test_secondBindIsRefused() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        bytes memory s = _bindSig(pkA);
        vm.expectRevert(MandateGateV2.AlreadyBound.selector);
        gate.bind(owner, pkA, s);
    }
}
