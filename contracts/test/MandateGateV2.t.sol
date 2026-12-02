// SPDX-License-Identifier: MIT
// MandateGateV2 with both precompiles replaced by TEST DOUBLES (MockPqcVerify, MockPqcKeyStatus; not ML-DSA).
// The real path (pqcVerify + pqcKeyStatus + MsgRotatePQCKey) is exercised on Diana: evidence/runs/*gate-v2*.json.
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../MandateGateV2.sol";
import "./mocks/MockPqcVerify.sol";
import "./mocks/MockPqcKeyStatus.sol";

contract MandateGateV2Test is Test {
    MockPqcVerify verifier;
    MockPqcKeyStatus registry;
    MandateGateV2 gate;
    address owner = address(0xA11CE);
    address payee = address(0xBEEF);
    bytes pkA;
    bytes pkB;
    bytes pkThief;

    function setUp() public {
        verifier = new MockPqcVerify();
        registry = new MockPqcKeyStatus();
        gate = new MandateGateV2(address(verifier), address(registry));
        pkA = _key(0x41);
        pkB = _key(0x42);
        pkThief = _key(0x66);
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

    function _payees() internal view returns (address[] memory p) {
        p = new address[](1);
        p[0] = payee;
    }

    function _policySig(bytes memory key, uint64 nonce, address[] memory p, uint128 perTx, uint128 daily) internal view returns (bytes memory) {
        bytes32 d = gate.policyDigest(owner, nonce, p, perTx, daily);
        return _sig(key, gate.signedBytes("policy", d));
    }

    function _policy(bytes memory key, uint64 nonce) internal {
        address[] memory p = _payees();
        bytes memory s = _policySig(key, nonce, p, 50_000, 200_000);
        gate.setPolicy(owner, nonce, p, 50_000, 200_000, key, s);
    }

    function test_bindNeedsTheRegisteredKey() public {
        bytes memory s = _bindSig(pkThief);
        vm.expectRevert(MandateGateV2.NotRegisteredKey.selector);
        gate.bind(owner, pkThief, s);
        gate.bind(owner, pkA, _bindSig(pkA));
        (bytes32 h,,,,,,) = gate.mandateOf(owner);
        assertEq(h, keccak256(pkA));
    }

    function test_squatterCannotBlockTheOwnersBind() public {
        // a stranger presenting their own valid key for the owner's address is refused, so the owner can still bind
        vm.prank(address(0xBAD));
        bytes memory s = _bindSig(pkThief);
        vm.expectRevert(MandateGateV2.NotRegisteredKey.selector);
        gate.bind(owner, pkThief, s);
        gate.bind(owner, pkA, _bindSig(pkA));
    }

    function test_bindRefusesUnprovenOrOtherAlgoOrShortRegistryEntries() public {
        registry.setRaw(owner, true, 1, pkA, false);
        bytes memory s = _bindSig(pkA);
        vm.expectRevert(MandateGateV2.NotRegisteredKey.selector);
        gate.bind(owner, pkA, s);
        registry.setRaw(owner, true, 2, pkA, true);
        vm.expectRevert(MandateGateV2.NotRegisteredKey.selector);
        gate.bind(owner, pkA, s);
        registry.setRaw(owner, false, 1, pkA, true);
        vm.expectRevert(MandateGateV2.NotRegisteredKey.selector);
        gate.bind(owner, pkA, s);
        registry.set(owner, pkA);
        registry.setReturnShort(true);
        vm.expectRevert(MandateGateV2.NotRegisteredKey.selector);
        gate.bind(owner, pkA, s);
    }

    function test_policyWithCurrentKeyIsAccepted() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        _policy(pkA, 1);
        assertTrue(gate.allows(owner, payee, 50_000));
        assertFalse(gate.allows(owner, payee, 50_001));
        assertFalse(gate.allows(owner, address(0xBAD), 1));
    }

    function test_afterRotationRetiredKeyCannotChangePolicy() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        _policy(pkA, 1);
        registry.set(owner, pkB); // MsgRotatePQCKey A -> B
        address[] memory p = _payees();
        bytes memory s = _policySig(pkA, 2, p, 1e12, 1e12);
        vm.expectRevert(MandateGateV2.KeyNotCurrent.selector);
        gate.setPolicy(owner, 2, p, 1e12, 1e12, pkA, s);
    }

    function test_afterRotationAllowsFailsClosed() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        _policy(pkA, 1);
        assertTrue(gate.allows(owner, payee, 1));
        registry.set(owner, pkB);
        assertFalse(gate.allows(owner, payee, 1));
        registry.setReturnShort(true);
        assertFalse(gate.allows(owner, payee, 1));
    }

    function test_newKeyMustRebindBeforeSettingPolicy() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        _policy(pkA, 1);
        registry.set(owner, pkB);
        address[] memory p = _payees();
        bytes memory s = _policySig(pkB, 2, p, 50_000, 200_000);
        vm.expectRevert(MandateGateV2.WrongKey.selector);
        gate.setPolicy(owner, 2, p, 50_000, 200_000, pkB, s);
    }

    function test_rebindClearsPolicyThenNewKeySignsANewOne() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        _policy(pkA, 1);
        registry.set(owner, pkB);
        gate.rebind(owner, pkB, _bindSig(pkB));
        (bytes32 h, uint64 nonce, uint128 perTx,,,, address[] memory got) = gate.mandateOf(owner);
        assertEq(h, keccak256(pkB));
        assertEq(nonce, 1); // kept: the old signature for nonce 1 cannot replay
        assertEq(perTx, 0);
        assertEq(got.length, 0);
        assertFalse(gate.allows(owner, payee, 1));
        _policy(pkB, 2);
        assertTrue(gate.allows(owner, payee, 50_000));
    }

    function test_rebindRefusedWhileKeyIsCurrentOrForAnotherKey() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        bytes memory sA = _bindSig(pkA);
        vm.expectRevert(MandateGateV2.StillCurrent.selector);
        gate.rebind(owner, pkA, sA);
        registry.set(owner, pkB);
        bytes memory sT = _bindSig(pkThief);
        vm.expectRevert(MandateGateV2.NotRegisteredKey.selector);
        gate.rebind(owner, pkThief, sT);
        bytes memory bad = _bindSig(pkA); // signed by A over a bind of A, presented with B
        vm.expectRevert(MandateGateV2.BadPqcSignature.selector);
        gate.rebind(owner, pkB, bad);
    }

    function test_rebindBeforeBindIsRefused() public {
        bytes memory s = _bindSig(pkA);
        vm.expectRevert(MandateGateV2.NotBound.selector);
        gate.rebind(owner, pkA, s);
    }

    function test_oldPolicySignatureCannotReplayAfterRebind() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        address[] memory p = _payees();
        bytes memory s1 = _policySig(pkA, 1, p, 50_000, 200_000);
        gate.setPolicy(owner, 1, p, 50_000, 200_000, pkA, s1);
        registry.set(owner, pkB);
        gate.rebind(owner, pkB, _bindSig(pkB));
        vm.expectRevert(MandateGateV2.WrongKey.selector);
        gate.setPolicy(owner, 1, p, 50_000, 200_000, pkA, s1);
    }

    function test_classicalLengthSignatureIsRefused() public {
        gate.bind(owner, pkA, _bindSig(pkA));
        address[] memory p = _payees();
        vm.expectRevert(MandateGateV2.BadPqcSignature.selector);
        gate.setPolicy(owner, 1, p, 50_000, 200_000, pkA, new bytes(65));
    }

    function testFuzz_onlyTheRegistryKeyCanBind(bytes32 seed) public {
        bytes memory k = _key(bytes1(uint8(uint256(seed) % 255) + 1));
        vm.assume(keccak256(k) != keccak256(pkA));
        bytes memory s = _bindSig(k);
        vm.expectRevert(MandateGateV2.NotRegisteredKey.selector);
        gate.bind(owner, k, s);
    }
}
