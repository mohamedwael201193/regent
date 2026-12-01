// SPDX-License-Identifier: MIT
// DecisionLog: an append-only, per-agent anchor of Regent's signed decision log.
// Regent's off-chain log is a hash chain (entry.hash = sha256 of the entry, entry.prev =
// the previous hash, genesis prev = 32 zero bytes). This contract stores the same chain
// on chain, keyed by the calling agent address, so anyone can compare the log file with
// what the agent committed. It holds no funds, has no owner, no admin and no upgrade path.
// The agent reaches it through a scoped EVM window whose only allowed target is this address.
pragma solidity ^0.8.24;

contract DecisionLog {
    error WrongSequence(uint64 expected, uint64 given);
    error WrongPrev(bytes32 expected, bytes32 given);
    error EmptyHash();

    event Decision(address indexed agent, uint64 indexed seq, bytes32 hash, bytes32 prev, uint64 blockNumber);

    mapping(address => uint64) public countOf;
    mapping(address => bytes32) public headOf;
    mapping(address => mapping(uint64 => bytes32)) public hashAt;

    function record(uint64 seq, bytes32 prev, bytes32 hash) external {
        if (hash == bytes32(0)) revert EmptyHash();
        uint64 expected = countOf[msg.sender];
        if (seq != expected) revert WrongSequence(expected, seq);
        bytes32 head = headOf[msg.sender];
        if (prev != head) revert WrongPrev(head, prev);
        hashAt[msg.sender][seq] = hash;
        headOf[msg.sender] = hash;
        countOf[msg.sender] = expected + 1;
        emit Decision(msg.sender, seq, hash, prev, uint64(block.number));
    }
}
