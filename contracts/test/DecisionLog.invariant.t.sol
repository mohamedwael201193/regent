// SPDX-License-Identifier: MIT
// Fuzz and invariant tests for DecisionLog: the on-chain copy of Regent's hash chain
// can only grow by one linked entry at a time, per agent.
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../DecisionLog.sol";

contract LogHandler is Test {
    DecisionLog public log_;
    address[3] public agents = [address(0xA1), address(0xA2), address(0xA3)];
    mapping(address => uint64) public ghostCount;
    mapping(address => bytes32) public ghostHead;

    constructor(DecisionLog l) {
        log_ = l;
    }

    function append(uint8 who, bytes32 hash) external {
        if (hash == bytes32(0)) hash = bytes32(uint256(1));
        address a = agents[who % 3];
        vm.prank(a);
        log_.record(ghostCount[a], ghostHead[a], hash);
        ghostCount[a]++;
        ghostHead[a] = hash;
    }

    function skipAhead(uint8 who, uint64 jump, bytes32 hash) external {
        address a = agents[who % 3];
        uint64 seq = ghostCount[a] + uint64(bound(jump, 1, 1000));
        vm.prank(a);
        try log_.record(seq, ghostHead[a], hash) { revert("gap accepted"); } catch {}
    }

    function forkHistory(uint8 who, bytes32 wrongPrev, bytes32 hash) external {
        address a = agents[who % 3];
        if (wrongPrev == ghostHead[a]) wrongPrev = ~wrongPrev;
        vm.prank(a);
        try log_.record(ghostCount[a], wrongPrev, hash) { revert("fork accepted"); } catch {}
    }

    function writeForAnother(uint8 who, uint8 victim, bytes32 hash) external {
        address a = agents[who % 3];
        address v = agents[victim % 3];
        if (a == v || ghostCount[a] == ghostCount[v]) return;
        vm.prank(a);
        // The caller can only ever extend its own chain: a write at the victim's sequence lands nowhere else.
        try log_.record(ghostCount[v], ghostHead[v], hash) { revert("cross-write accepted"); } catch {}
    }
}

/// forge-config: default.invariant.fail-on-revert = true
contract DecisionLogInvariantTest is Test {
    DecisionLog log_;
    LogHandler handler;

    function setUp() public {
        log_ = new DecisionLog();
        handler = new LogHandler(log_);
        targetContract(address(handler));
    }

    function invariant_countAndHeadMatchAcceptedAppends() public view {
        for (uint256 i = 0; i < 3; i++) {
            address a = handler.agents(i);
            uint64 c = log_.countOf(a);
            assertEq(c, handler.ghostCount(a));
            assertEq(log_.headOf(a), handler.ghostHead(a));
            if (c > 0) assertEq(log_.hashAt(a, c - 1), log_.headOf(a));
        }
    }

    function testFuzz_chainOfN(uint8 n, bytes32 seed) public {
        bytes32 prev;
        for (uint64 i = 0; i < uint64(n % 40); i++) {
            bytes32 h = keccak256(abi.encode(seed, i));
            log_.record(i, prev, h);
            assertEq(log_.hashAt(address(this), i), h);
            prev = h;
        }
        assertEq(log_.countOf(address(this)), n % 40);
        assertEq(log_.headOf(address(this)), prev);
    }

    function testFuzz_emptyHashRefused(uint64 seq) public {
        vm.expectRevert(DecisionLog.EmptyHash.selector);
        log_.record(seq, bytes32(0), bytes32(0));
    }
}
