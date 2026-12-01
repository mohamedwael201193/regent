// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "forge-std/Test.sol";
import "../DecisionLog.sol";

contract DecisionLogTest is Test {
    DecisionLog d;
    address a = address(0xA1);
    address b = address(0xB2);
    function setUp() public { d = new DecisionLog(); }

    function test_chain_appends() public {
        vm.startPrank(a);
        d.record(0, bytes32(0), bytes32(uint256(1)));
        d.record(1, bytes32(uint256(1)), bytes32(uint256(2)));
        vm.stopPrank();
        assertEq(d.countOf(a), 2);
        assertEq(d.headOf(a), bytes32(uint256(2)));
        assertEq(d.hashAt(a, 0), bytes32(uint256(1)));
    }
    function test_wrong_seq_reverts() public {
        vm.prank(a);
        vm.expectRevert(abi.encodeWithSelector(DecisionLog.WrongSequence.selector, uint64(0), uint64(1)));
        d.record(1, bytes32(0), bytes32(uint256(1)));
    }
    function test_wrong_prev_reverts() public {
        vm.startPrank(a);
        d.record(0, bytes32(0), bytes32(uint256(1)));
        vm.expectRevert(abi.encodeWithSelector(DecisionLog.WrongPrev.selector, bytes32(uint256(1)), bytes32(uint256(9))));
        d.record(1, bytes32(uint256(9)), bytes32(uint256(2)));
        vm.stopPrank();
    }
    function test_empty_hash_reverts() public {
        vm.prank(a);
        vm.expectRevert(DecisionLog.EmptyHash.selector);
        d.record(0, bytes32(0), bytes32(0));
    }
    function test_agents_are_independent() public {
        vm.prank(a); d.record(0, bytes32(0), bytes32(uint256(1)));
        vm.prank(b); d.record(0, bytes32(0), bytes32(uint256(7)));
        assertEq(d.headOf(a), bytes32(uint256(1)));
        assertEq(d.headOf(b), bytes32(uint256(7)));
    }
    function testFuzz_cannot_skip(uint64 s) public {
        vm.assume(s != 0);
        vm.prank(a);
        vm.expectRevert();
        d.record(s, bytes32(0), bytes32(uint256(1)));
    }
}
