// SPDX-License-Identifier: MIT
// MandateGate: an owner's payee list and limits for Regent, changeable ONLY with the
// owner's ML-DSA-87 signature, verified in this contract by QoreChain's pqcVerify
// precompile (0x...0a01). A stolen classical (secp256k1) key alone cannot change it:
// who sends the transaction does not matter, only the post-quantum signature does.
//
// - Holds no funds and moves none. No payable function, no receive, no fallback.
// - An owner is a 20-byte account (the bytes of its qor1 address). The contract keeps
//   keccak256 of the owner's ML-DSA-87 public key, bound once with a proof of possession.
//   Readers (Regent's agent and the app) also check that this key is the one x/pqc holds
//   for the owner on chain; a binding to any other key is ignored.
// - Signed bytes are exactly what QoreSign signArbitrary (QoreX) signs:
//     "qorechain-msg-v1|qorechain-diana|regent-mandate-v1:" + <action> + ":" + hex(digest)
//   so a browser key and the QoreX wallet produce the same, contract-verifiable signature.
// - Every policy change carries the next nonce; a verified signature cannot be replayed.
pragma solidity ^0.8.24;

contract MandateGate {
    bytes4 internal constant PQC_VERIFY_SELECTOR = 0xf52bde0a; // pqcVerify(bytes,bytes,bytes)
    uint256 internal constant PK_BYTES = 2592; // ML-DSA-87 public key
    uint256 internal constant SIG_BYTES = 4627; // ML-DSA-87 signature
    uint256 public constant MAX_PAYEES = 16;
    string internal constant PREFIX = "qorechain-msg-v1|qorechain-diana|regent-mandate-v1:";

    address public immutable pqcVerify;

    struct Mandate {
        bytes32 pkHash; // keccak256(ML-DSA-87 public key), 0 = not bound
        uint64 nonce; // policy changes accepted so far
        uint128 perTxUqor;
        uint128 dailyUqor;
        uint64 updatedAt;
        bytes32 policyHash;
        address[] payees;
    }

    mapping(address => Mandate) internal mandates;

    event Bound(address indexed owner, bytes32 pkHash);
    event PolicyChanged(address indexed owner, uint64 nonce, bytes32 policyHash, uint128 perTxUqor, uint128 dailyUqor, uint256 payeeCount);

    error AlreadyBound();
    error NotBound();
    error WrongKey();
    error BadPqcSignature();
    error BadNonce(uint64 expected, uint64 got);
    error TooManyPayees();
    error PrecompileCallFailed();

    constructor(address pqcVerify_) {
        pqcVerify = pqcVerify_;
    }

    // --- Digests (what the owner signs) ---------------------------------------------
    function bindDigest(address owner, bytes32 pkHash) public view returns (bytes32) {
        return keccak256(abi.encode("bind", block.chainid, address(this), owner, pkHash));
    }

    function policyDigest(address owner, uint64 nonce, address[] calldata payees, uint128 perTxUqor, uint128 dailyUqor)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode("policy", block.chainid, address(this), owner, nonce, payees, perTxUqor, dailyUqor));
    }

    /// The exact bytes the ML-DSA-87 signature must cover.
    function signedBytes(string memory action, bytes32 digest) public pure returns (bytes memory) {
        return abi.encodePacked(PREFIX, action, ":", _hex(digest));
    }

    // --- Writes -----------------------------------------------------------------------
    /// Bind an owner to its ML-DSA-87 key, once. The signature proves possession.
    function bind(address owner, bytes calldata pk, bytes calldata sig) external {
        Mandate storage m = mandates[owner];
        if (m.pkHash != bytes32(0)) revert AlreadyBound();
        bytes32 pkHash = keccak256(pk);
        if (!_verify(pk, sig, signedBytes("bind", bindDigest(owner, pkHash)))) revert BadPqcSignature();
        m.pkHash = pkHash;
        emit Bound(owner, pkHash);
    }

    /// Replace the owner's payee list and limits. Anyone may relay it; only the
    /// owner's ML-DSA-87 signature over the change makes it pass.
    function setPolicy(
        address owner,
        uint64 nonce,
        address[] calldata payees,
        uint128 perTxUqor,
        uint128 dailyUqor,
        bytes calldata pk,
        bytes calldata sig
    ) external {
        Mandate storage m = mandates[owner];
        if (m.pkHash == bytes32(0)) revert NotBound();
        if (keccak256(pk) != m.pkHash) revert WrongKey();
        if (payees.length > MAX_PAYEES) revert TooManyPayees();
        bytes32 digest = policyDigest(owner, nonce, payees, perTxUqor, dailyUqor);
        if (!_verify(pk, sig, signedBytes("policy", digest))) revert BadPqcSignature();
        if (nonce != m.nonce + 1) revert BadNonce(m.nonce + 1, nonce);
        m.nonce = nonce;
        m.perTxUqor = perTxUqor;
        m.dailyUqor = dailyUqor;
        m.updatedAt = uint64(block.timestamp);
        m.policyHash = digest;
        delete m.payees;
        for (uint256 i = 0; i < payees.length; i++) m.payees.push(payees[i]);
        emit PolicyChanged(owner, nonce, digest, perTxUqor, dailyUqor, payees.length);
    }

    // --- Reads ------------------------------------------------------------------------
    function mandateOf(address owner)
        external
        view
        returns (bytes32 pkHash, uint64 nonce, uint128 perTxUqor, uint128 dailyUqor, uint64 updatedAt, bytes32 policyHash, address[] memory payees)
    {
        Mandate storage m = mandates[owner];
        return (m.pkHash, m.nonce, m.perTxUqor, m.dailyUqor, m.updatedAt, m.policyHash, m.payees);
    }

    function allows(address owner, address payee, uint128 amountUqor) external view returns (bool) {
        Mandate storage m = mandates[owner];
        if (m.nonce == 0 || amountUqor > m.perTxUqor) return false;
        for (uint256 i = 0; i < m.payees.length; i++) if (m.payees[i] == payee) return true;
        return false;
    }

    // --- Internals --------------------------------------------------------------------
    function _verify(bytes calldata pk, bytes calldata sig, bytes memory message) internal view returns (bool) {
        if (pk.length != PK_BYTES || sig.length != SIG_BYTES) return false; // e.g. a 65-byte secp256k1 signature
        (bool ok, bytes memory ret) = pqcVerify.staticcall(abi.encodeWithSelector(PQC_VERIFY_SELECTOR, pk, sig, message));
        if (!ok) return false;
        if (ret.length != 32) revert PrecompileCallFailed();
        return abi.decode(ret, (bool));
    }

    function _hex(bytes32 v) internal pure returns (bytes memory out) {
        bytes16 alphabet = "0123456789abcdef";
        out = new bytes(66);
        out[0] = "0";
        out[1] = "x";
        for (uint256 i = 0; i < 32; i++) {
            out[2 + i * 2] = alphabet[uint8(v[i] >> 4)];
            out[3 + i * 2] = alphabet[uint8(v[i] & 0x0f)];
        }
    }
}
