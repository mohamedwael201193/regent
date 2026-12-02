// SPDX-License-Identifier: MIT
// Fuzz and invariant tests for MandateGate. The pqcVerify precompile is replaced by
// MockPqcVerify, a TEST DOUBLE (not ML-DSA); the real ML-DSA-87 path runs on Diana
// (evidence/runs/*mandate-gate*.json, re-read by npm run reverify).
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../MandateGate.sol";
import "./mocks/MockPqcVerify.sol";

/// Signs like the mock expects: the first 32 bytes are keccak256(pk, message).
abstract contract GateSigning {
    function _sig(bytes memory key, bytes memory message) internal pure returns (bytes memory s) {
        s = new bytes(4627);
        bytes32 h = keccak256(abi.encodePacked(key, message));
        for (uint256 i = 0; i < 32; i++) s[i] = h[i];
    }

    function _key(uint8 tag) internal pure returns (bytes memory pk) {
        pk = new bytes(2592);
        pk[0] = bytes1(tag);
    }
}

/// Drives MandateGate with a mix of owner-signed, thief-signed, classical, stale and replayed changes.
contract GateHandler is Test, GateSigning {
    MandateGate public gate;
    address public owner = address(0xA11CE);
    bytes public ownerPk;
    // Ghost state: what the owner's ML-DSA-87 key last signed and the chain accepted.
    uint64 public ghostNonce;
    uint128 public ghostPerTx;
    uint128 public ghostDaily;
    uint256 public ghostPayeeCount;
    uint256 public refusedForgeries;

    constructor(MandateGate g) {
        gate = g;
        ownerPk = _key(0x42);
        gate.bind(owner, ownerPk, _sig(ownerPk, gate.signedBytes("bind", gate.bindDigest(owner, keccak256(ownerPk)))));
    }

    function _payees(uint8 n, uint160 seed) internal view returns (address[] memory p) {
        p = new address[](n % 9);
        for (uint256 i = 0; i < p.length; i++) p[i] = address(uint160(bound(seed, 1, type(uint160).max - 16)) + uint160(i));
    }

    /// The real owner signs the next change: must be accepted.
    function ownerChange(uint128 perTx, uint128 daily, uint8 n, uint160 seed) external {
        address[] memory p = _payees(n, seed);
        uint64 next = ghostNonce + 1;
        bytes memory m = gate.signedBytes("policy", gate.policyDigest(owner, next, p, perTx, daily));
        gate.setPolicy(owner, next, p, perTx, daily, ownerPk, _sig(ownerPk, m));
        (ghostNonce, ghostPerTx, ghostDaily, ghostPayeeCount) = (next, perTx, daily, p.length);
    }

    /// A thief with another post-quantum key signs a widened mandate: must revert.
    function thiefChange(uint8 thiefTag, uint128 perTx, uint8 n, uint160 seed) external {
        if (thiefTag == 0x42) thiefTag = 0x43;
        bytes memory thief = _key(thiefTag);
        address[] memory p = _payees(n, seed);
        uint64 next = ghostNonce + 1;
        bytes memory m = gate.signedBytes("policy", gate.policyDigest(owner, next, p, perTx, perTx));
        try gate.setPolicy(owner, next, p, perTx, perTx, thief, _sig(thief, m)) { revert("thief accepted"); } catch { refusedForgeries++; }
    }

    /// The owner's classical key sends the tx itself with an ECDSA-sized signature: must revert.
    function classicalChange(uint128 perTx, bytes32 junk) external {
        address[] memory p = _payees(1, 7);
        bytes memory sig = abi.encodePacked(junk, junk, bytes1(0x1b));
        vm.prank(owner);
        try gate.setPolicy(owner, ghostNonce + 1, p, perTx, perTx, ownerPk, sig) { revert("classical accepted"); } catch { refusedForgeries++; }
    }

    /// A replay of an earlier owner signature (stale nonce): must revert.
    function replay(uint64 back) external {
        if (ghostNonce == 0) return;
        uint64 old = uint64(bound(back, 1, ghostNonce));
        address[] memory p = _payees(1, 7);
        bytes memory m = gate.signedBytes("policy", gate.policyDigest(owner, old, p, 1, 1));
        try gate.setPolicy(owner, old, p, 1, 1, ownerPk, _sig(ownerPk, m)) { revert("replay accepted"); } catch { refusedForgeries++; }
    }

    /// A valid owner signature over other limits, submitted with widened limits: must revert.
    function swapLimits(uint128 signedCap, uint128 sentCap) external {
        if (signedCap == sentCap) sentCap = signedCap ^ 1;
        address[] memory p = _payees(1, 7);
        uint64 next = ghostNonce + 1;
        bytes memory m = gate.signedBytes("policy", gate.policyDigest(owner, next, p, signedCap, signedCap));
        try gate.setPolicy(owner, next, p, sentCap, sentCap, ownerPk, _sig(ownerPk, m)) { revert("swap accepted"); } catch { refusedForgeries++; }
    }
}

/// forge-config: default.invariant.fail-on-revert = true
contract MandateGateInvariantTest is Test, GateSigning {
    MandateGate gate;
    GateHandler handler;

    function setUp() public {
        gate = new MandateGate(address(new MockPqcVerify()));
        handler = new GateHandler(gate);
        targetContract(address(handler));
    }

    /// Only the owner's ML-DSA-87 signature ever changes the mandate: on chain state equals the last owner-signed change.
    function invariant_mandateEqualsLastOwnerSignedChange() public view {
        (bytes32 pkHash, uint64 nonce, uint128 perTx, uint128 daily,,, address[] memory payees) = gate.mandateOf(handler.owner());
        assertEq(pkHash, keccak256(handler.ownerPk()));
        assertEq(nonce, handler.ghostNonce());
        assertEq(perTx, handler.ghostPerTx());
        assertEq(daily, handler.ghostDaily());
        assertEq(payees.length, handler.ghostPayeeCount());
    }

    /// Nothing above the signed per-payment cap is ever allowed.
    function invariant_nothingAboveTheSignedCap() public view {
        if (handler.ghostPerTx() == type(uint128).max) return;
        assertFalse(gate.allows(handler.owner(), address(uint160(8)), handler.ghostPerTx() + 1));
    }

    // --- Stateless fuzz ---------------------------------------------------------------

    function testFuzz_anyOtherKeyIsRefused(uint8 tag, uint128 perTx, uint128 daily) public {
        vm.assume(tag != 0x42);
        address o = address(0xB0B);
        bytes memory pk = _key(0x42);
        gate.bind(o, pk, _sig(pk, gate.signedBytes("bind", gate.bindDigest(o, keccak256(pk)))));
        bytes memory thief = _key(tag);
        address[] memory p = new address[](1);
        p[0] = address(0xBEEF);
        bytes memory s = _sig(thief, gate.signedBytes("policy", gate.policyDigest(o, 1, p, perTx, daily)));
        vm.expectRevert(MandateGate.WrongKey.selector);
        gate.setPolicy(o, 1, p, perTx, daily, thief, s);
    }

    function _bindAndSet(address o, uint128 cap) internal {
        bytes memory pk = _key(0x42);
        gate.bind(o, pk, _sig(pk, gate.signedBytes("bind", gate.bindDigest(o, keccak256(pk)))));
        address[] memory p = new address[](1);
        p[0] = address(0xBEEF);
        bytes memory s = _sig(pk, gate.signedBytes("policy", gate.policyDigest(o, 1, p, cap, cap)));
        gate.setPolicy(o, 1, p, cap, cap, pk, s);
    }

    function testFuzz_allowsMatchesCapAndList(uint128 cap, uint128 amount, address payee) public {
        address o = address(0xC0C);
        _bindAndSet(o, cap);
        assertEq(gate.allows(o, payee, amount), amount <= cap && payee == address(0xBEEF));
    }

    function testFuzz_bindNeedsPossession(bytes32 junk) public {
        address o = address(0xD0D);
        bytes memory pk = _key(0x42);
        bytes memory sig = new bytes(4627);
        for (uint256 i = 0; i < 32; i++) sig[i] = junk[i];
        bytes32 good = keccak256(abi.encodePacked(pk, gate.signedBytes("bind", gate.bindDigest(o, keccak256(pk)))));
        vm.assume(junk != good);
        vm.expectRevert();
        gate.bind(o, pk, sig);
    }
}
