// SPDX-License-Identifier: MIT
// Tests added from mutation testing (contracts/script/mutation-check.mjs): each one pins a
// property that an earlier surviving mutant showed the suite did not yet check.
// The pqcVerify precompile is replaced by MockPqcVerify, a TEST DOUBLE (not ML-DSA).
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../MandateGate.sol";
import "./mocks/MockPqcVerify.sol";

contract MandateGateHardeningTest is Test {
    MockPqcVerify mock;
    MandateGate gate;
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address payee = address(0xBEEF);
    bytes pk;

    function setUp() public {
        mock = new MockPqcVerify();
        gate = new MandateGate(address(mock));
        pk = new bytes(2592);
        pk[0] = 0x42;
    }

    function _sig(bytes memory key, bytes memory message) internal pure returns (bytes memory s) {
        s = _sigLen(key, message, 4627);
    }

    function _sigLen(bytes memory key, bytes memory message, uint256 len) internal pure returns (bytes memory s) {
        s = new bytes(len);
        bytes32 h = keccak256(abi.encodePacked(key, message));
        for (uint256 i = 0; i < 32 && i < len; i++) s[i] = h[i];
    }

    function _bindSig(address owner, bytes memory key) internal view returns (bytes memory) {
        return _sig(key, gate.signedBytes("bind", gate.bindDigest(owner, keccak256(key))));
    }

    function _bind(address owner) internal {
        gate.bind(owner, pk, _bindSig(owner, pk));
    }

    function _one(address a) internal pure returns (address[] memory p) {
        p = new address[](1);
        p[0] = a;
    }

    function _policySig(address owner, uint64 nonce, address[] memory p, uint128 perTx, uint128 daily) internal view returns (bytes memory) {
        return _sig(pk, gate.signedBytes("policy", gate.policyDigest(owner, nonce, p, perTx, daily)));
    }

    /// The payee list is part of what the owner signs: a signature over one list cannot install another.
    function test_signatureForOnePayeeListCannotInstallAnother() public {
        _bind(alice);
        bytes memory s = _policySig(alice, 1, _one(payee), 50_000, 200_000);
        vm.expectRevert(MandateGate.BadPqcSignature.selector);
        gate.setPolicy(alice, 1, _one(address(0xBAD)), 50_000, 200_000, pk, s);
    }

    /// The owner is part of the policy digest: one owner's signed change cannot be applied to another
    /// owner, even when both bound the same post-quantum key.
    function test_policySignedForOneOwnerCannotChangeAnother() public {
        _bind(alice);
        _bind(bob);
        bytes memory s = _policySig(alice, 1, _one(payee), 50_000, 200_000);
        vm.expectRevert(MandateGate.BadPqcSignature.selector);
        gate.setPolicy(bob, 1, _one(payee), 50_000, 200_000, pk, s);
    }

    /// The owner is part of the bind digest: a bind proof for one owner cannot bind another.
    function test_bindProofForOneOwnerCannotBindAnother() public {
        bytes memory s = _bindSig(alice, pk);
        vm.expectRevert(MandateGate.BadPqcSignature.selector);
        gate.bind(bob, pk, s);
    }

    /// Only ML-DSA-87 sizes reach the precompile: a short key or a short signature is refused
    /// even when the verifier itself would accept it.
    function test_wrongKeyLengthIsRefusedBeforeTheVerifier() public {
        bytes memory shortPk = new bytes(32);
        shortPk[0] = 0x42;
        bytes memory m = gate.signedBytes("bind", gate.bindDigest(alice, keccak256(shortPk)));
        vm.expectRevert(MandateGate.BadPqcSignature.selector);
        gate.bind(alice, shortPk, _sig(shortPk, m));
    }

    function test_wrongSignatureLengthIsRefusedBeforeTheVerifier() public {
        bytes memory m = gate.signedBytes("bind", gate.bindDigest(alice, keccak256(pk)));
        vm.expectRevert(MandateGate.BadPqcSignature.selector);
        gate.bind(alice, pk, _sigLen(pk, m, 65));
    }

    /// A failing precompile call is a refusal, never an acceptance.
    function test_revertingVerifierMeansRefused() public {
        bytes memory s = _bindSig(alice, pk);
        mock.setForceRevert(true);
        vm.expectRevert(MandateGate.BadPqcSignature.selector);
        gate.bind(alice, pk, s);
    }

    /// The signed text is byte-exact what QoreSign signArbitrary signs, so the QoreX wallet and a
    /// browser key produce the same signature. Pinned against a literal.
    function test_signedBytesAreTheQoreSignText() public view {
        bytes32 d = 0xff00a5f09e1d2c3b4a5968778695a4b3c2d1e0f0123456789abcdef0fedcba98;
        bytes memory got = gate.signedBytes("policy", d);
        assertEq(
            string(got),
            "qorechain-msg-v1|qorechain-diana|regent-mandate-v1:policy:0xff00a5f09e1d2c3b4a5968778695a4b3c2d1e0f0123456789abcdef0fedcba98"
        );
    }

    function testFuzz_signedBytesHexMatchesVmToString(bytes32 d) public view {
        assertEq(
            string(gate.signedBytes("bind", d)),
            string.concat("qorechain-msg-v1|qorechain-diana|regent-mandate-v1:bind:", vm.toString(d))
        );
    }

    /// Before any signed policy, nothing is allowed, whatever the amount.
    function testFuzz_boundButNoPolicyAllowsNothing(address anyPayee, uint128 amount) public {
        _bind(alice);
        assertFalse(gate.allows(alice, anyPayee, amount));
    }
}
