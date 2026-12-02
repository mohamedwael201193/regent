// SPDX-License-Identifier: MIT
// Invariants for MandateGateV2 under random sequences of binds, x/pqc key rotations, rebinds, policy changes and
// registry failures. Both precompiles are TEST DOUBLES (not ML-DSA); the real path runs on Diana
// (evidence/runs/2026-12-02-gate-v2.json, evidence/campaign/2026-12-02-gate-v2.json).
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../MandateGateV2.sol";
import "./mocks/MockPqcVerify.sol";
import "./mocks/MockPqcKeyStatus.sol";

contract GateV2Handler is Test {
    MandateGateV2 public gate;
    MockPqcKeyStatus public registry;
    address public owner = address(0xA11CE);
    address public payee = address(0xBEEF);
    uint64 public maxNonceSeen;
    uint256 public accepted;

    constructor(MandateGateV2 g, MockPqcKeyStatus r) {
        gate = g;
        registry = r;
    }

    function _key(uint8 k) internal pure returns (bytes memory pk) {
        pk = new bytes(2592);
        pk[0] = bytes1(0x40 + (k % 4));
    }

    function _sig(bytes memory key, bytes memory message) internal pure returns (bytes memory s) {
        s = new bytes(4627);
        bytes32 h = keccak256(abi.encodePacked(key, message));
        for (uint256 i = 0; i < 32; i++) s[i] = h[i];
    }

    function _bindSig(bytes memory pk) internal view returns (bytes memory) {
        return _sig(pk, gate.signedBytes("bind", gate.bindDigest(owner, keccak256(pk))));
    }

    function _nonce() internal view returns (uint64 n) {
        (, n,,,,,) = gate.mandateOf(owner);
    }

    function _track() internal {
        uint64 n = _nonce();
        if (n > maxNonceSeen) maxNonceSeen = n;
    }

    /// MsgRotatePQCKey: x/pqc now holds key k for the owner.
    function rotate(uint8 k) external {
        registry.set(owner, _key(k));
    }

    /// The registry answers something unusable (not proven, other algorithm) or nothing at all.
    function breakRegistry(uint8 mode) external {
        if (mode % 3 == 0) registry.setRaw(owner, true, 1, _key(mode), false);
        else if (mode % 3 == 1) registry.setRaw(owner, true, 2, _key(mode), true);
        else registry.setForceRevert(true);
    }

    function healRegistry(uint8 k) external {
        registry.setForceRevert(false);
        registry.set(owner, _key(k));
    }

    function bind(uint8 k) external {
        bytes memory pk = _key(k);
        try gate.bind(owner, pk, _bindSig(pk)) { accepted++; } catch {}
        _track();
    }

    function rebind(uint8 k) external {
        bytes memory pk = _key(k);
        try gate.rebind(owner, pk, _bindSig(pk)) { accepted++; } catch {}
        _track();
    }

    function setPolicy(uint8 k, uint128 perTx, bool skipNonce) external {
        perTx = uint128(bound(perTx, 1, 1e12));
        bytes memory pk = _key(k);
        uint64 nonce = _nonce() + (skipNonce ? 2 : 1);
        address[] memory p = new address[](1);
        p[0] = payee;
        bytes memory s = _sig(pk, gate.signedBytes("policy", gate.policyDigest(owner, nonce, p, perTx, perTx * 4)));
        try gate.setPolicy(owner, nonce, p, perTx, perTx * 4, pk, s) { accepted++; } catch {}
        _track();
    }
}

contract MandateGateV2InvariantTest is Test {
    MandateGateV2 gate;
    MockPqcKeyStatus registry;
    GateV2Handler handler;

    function setUp() public {
        MockPqcVerify verifier = new MockPqcVerify();
        registry = new MockPqcKeyStatus();
        gate = new MandateGateV2(address(verifier), address(registry));
        handler = new GateV2Handler(gate, registry);
        registry.set(handler.owner(), new bytes(2592));
        targetContract(address(handler));
    }

    /// allows() is only ever true while the bound key is the one x/pqc currently holds for the owner.
    function invariant_allowsOnlyWithTheRegistryKey() public view {
        (bytes32 pkHash,, uint128 perTx,,,,) = gate.mandateOf(handler.owner());
        if (perTx == 0) return;
        if (gate.allows(handler.owner(), handler.payee(), perTx)) {
            assertEq(gate.registryKeyHash(handler.owner()), pkHash);
            assertTrue(pkHash != bytes32(0));
        }
    }

    /// The nonce never goes backwards, also across rebinds (old signatures can never become valid again).
    function invariant_nonceNeverDecreases() public view {
        (, uint64 nonce,,,,,) = gate.mandateOf(handler.owner());
        assertEq(nonce, handler.maxNonceSeen());
    }

    /// Not vacuous: each run lands real binds, rebinds or policy changes, not only refusals.
    function afterInvariant() public view {
        assertGt(handler.accepted(), 0);
    }

    /// Amounts above the per-payment cap are never allowed.
    function invariant_capHolds() public view {
        (,, uint128 perTx,,,,) = gate.mandateOf(handler.owner());
        assertFalse(gate.allows(handler.owner(), handler.payee(), perTx + 1));
    }
}
