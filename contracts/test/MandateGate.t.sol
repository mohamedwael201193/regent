// SPDX-License-Identifier: MIT
// The pqcVerify precompile is replaced by MockPqcVerify, a TEST DOUBLE (not ML-DSA).
// The real ML-DSA-87 path is exercised on Diana: see evidence/runs/*mandate-gate*.json.
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../MandateGate.sol";
import "./mocks/MockPqcVerify.sol";

contract MandateGateTest is Test {
    MockPqcVerify mock;
    MandateGate gate;
    address owner = address(0xA11CE);
    address payee = address(0xBEEF);
    bytes pk;

    function setUp() public {
        mock = new MockPqcVerify();
        gate = new MandateGate(address(mock));
        pk = new bytes(2592);
        pk[0] = 0x42;
    }

    // Mock rule: a "valid" signature starts with keccak(pk, message), padded to 4627 bytes.
    function _sig(bytes memory key, bytes memory message) internal pure returns (bytes memory s) {
        s = new bytes(4627);
        bytes32 h = keccak256(abi.encodePacked(key, message));
        for (uint256 i = 0; i < 32; i++) s[i] = h[i];
    }

    function _bind() internal {
        bytes memory msg_ = gate.signedBytes("bind", gate.bindDigest(owner, keccak256(pk)));
        gate.bind(owner, pk, _sig(pk, msg_));
    }

    function _payees() internal view returns (address[] memory p) {
        p = new address[](1);
        p[0] = payee;
    }

    function _policySig(uint64 nonce, address[] memory p, uint128 perTx, uint128 daily) internal view returns (bytes memory) {
        return _sig(pk, gate.signedBytes("policy", gate.policyDigest(owner, nonce, p, perTx, daily)));
    }

    function test_bindThenPqSignedPolicyIsAccepted() public {
        _bind();
        address[] memory p = _payees();
        gate.setPolicy(owner, 1, p, 50_000, 200_000, pk, _policySig(1, p, 50_000, 200_000));
        (bytes32 pkHash, uint64 nonce, uint128 perTx, uint128 daily,,, address[] memory got) = gate.mandateOf(owner);
        assertEq(pkHash, keccak256(pk));
        assertEq(nonce, 1);
        assertEq(perTx, 50_000);
        assertEq(daily, 200_000);
        assertEq(got.length, 1);
        assertTrue(gate.allows(owner, payee, 50_000));
        assertFalse(gate.allows(owner, payee, 50_001));
        assertFalse(gate.allows(owner, address(0xBAD), 1));
    }

    function test_ownerAsSenderWithClassicalSignatureIsRefused() public {
        _bind();
        address[] memory p = _payees();
        bytes memory ecdsaLike = new bytes(65);
        vm.prank(owner); // the stolen classical key sends the tx itself
        vm.expectRevert(MandateGate.BadPqcSignature.selector);
        gate.setPolicy(owner, 1, p, 1e12, 1e12, pk, ecdsaLike);
    }

    function test_otherPqKeyIsRefused() public {
        _bind();
        address[] memory p = _payees();
        bytes memory thiefPk = new bytes(2592);
        thiefPk[0] = 0x66;
        bytes memory m = gate.signedBytes("policy", gate.policyDigest(owner, 1, p, 1e12, 1e12));
        bytes memory s = _sig(thiefPk, m);
        vm.expectRevert(MandateGate.WrongKey.selector);
        gate.setPolicy(owner, 1, p, 1e12, 1e12, thiefPk, s);
    }

    function test_signatureForOtherLimitsIsRefused() public {
        _bind();
        address[] memory p = _payees();
        bytes memory s = _policySig(1, p, 50_000, 200_000);
        vm.expectRevert(MandateGate.BadPqcSignature.selector);
        gate.setPolicy(owner, 1, p, 1e12, 200_000, pk, s); // widened cap, old signature
    }

    function test_replayIsRefused() public {
        _bind();
        address[] memory p = _payees();
        bytes memory s = _policySig(1, p, 50_000, 200_000);
        gate.setPolicy(owner, 1, p, 50_000, 200_000, pk, s);
        vm.expectRevert(abi.encodeWithSelector(MandateGate.BadNonce.selector, uint64(2), uint64(1)));
        gate.setPolicy(owner, 1, p, 50_000, 200_000, pk, s);
    }

    function test_bindOnceAndNeedsPossession() public {
        bytes memory bad = new bytes(4627);
        vm.expectRevert(MandateGate.BadPqcSignature.selector);
        gate.bind(owner, pk, bad);
        _bind();
        vm.expectRevert(MandateGate.AlreadyBound.selector);
        gate.bind(owner, pk, bad);
    }

    function test_unboundOwnerIsRefused() public {
        address[] memory p = _payees();
        vm.expectRevert(MandateGate.NotBound.selector);
        gate.setPolicy(owner, 1, p, 1, 1, pk, new bytes(4627));
    }

    function test_tooManyPayees() public {
        _bind();
        address[] memory p = new address[](17);
        vm.expectRevert(MandateGate.TooManyPayees.selector);
        gate.setPolicy(owner, 1, p, 1, 1, pk, new bytes(4627));
    }

    function test_holdsNoFunds() public {
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(gate).call{value: 1}("");
        assertFalse(ok);
    }

    function testFuzz_anyWrongSignatureIsRefused(bytes32 junk, uint128 perTx) public {
        _bind();
        address[] memory p = _payees();
        bytes memory s = new bytes(4627);
        for (uint256 i = 0; i < 32; i++) s[i] = junk[i];
        vm.assume(keccak256(s) != keccak256(_policySig(1, p, perTx, perTx)));
        vm.expectRevert(MandateGate.BadPqcSignature.selector);
        gate.setPolicy(owner, 1, p, perTx, perTx, pk, s);
    }
}
