// SPDX-License-Identifier: MIT
// MandateGateV2: MandateGate with the owner's key read from QoreChain's own registry, on chain.
//
// MandateGate (v1, the gate the hosted agent and the app read today) keeps keccak256 of the owner's ML-DSA-87 key
// and leaves one check to its readers: that this key is the one x/pqc holds for the owner. V2 makes that check part
// of the contract, through the pqcKeyStatus precompile (0x...0a02):
//   - bind:      the key must be the owner's registered, possession-proven ML-DSA-87 key. Nobody can bind an owner
//                to another key first (in v1 such a binding was ignored by readers but blocked the owner's own bind).
//   - setPolicy: the bound key must still be the key x/pqc holds. After MsgRotatePQCKey the retired key can no
//                longer change the mandate (KeyNotCurrent).
//   - allows:    answers false while the bound key is not the registry's key, so a reader that only asks
//                allows() fails closed after a rotation.
//   - rebind:    after a rotation, the account's NEW registered key re-binds itself (proof of possession). The old
//                policy is cleared: the new key starts from an empty mandate and must sign one. Rotation already
//                needs the old and the new key (x/pqc checks both), so rebind adds no new way in.
// Signed bytes, digests and the nonce rule are v1's ("regent-mandate-v1:" prefix), so QoreX signArbitrary signs it.
// Holds no funds and moves none. No payable function, no receive, no fallback.
pragma solidity ^0.8.24;

contract MandateGateV2 {
    bytes4 internal constant PQC_VERIFY_SELECTOR = 0xf52bde0a; // pqcVerify(bytes,bytes,bytes)
    bytes4 internal constant PQC_KEY_STATUS_SELECTOR = bytes4(keccak256("pqcKeyStatus(address)"));
    uint8 internal constant ALGO_ML_DSA_87 = 1;
    uint256 internal constant PK_BYTES = 2592; // ML-DSA-87 public key
    uint256 internal constant SIG_BYTES = 4627; // ML-DSA-87 signature
    uint256 public constant MAX_PAYEES = 16;
    string internal constant PREFIX = "qorechain-msg-v1|qorechain-diana|regent-mandate-v1:";

    address public immutable pqcVerify;
    address public immutable pqcKeyStatus;

    struct Mandate {
        bytes32 pkHash; // keccak256(bound ML-DSA-87 public key), 0 = not bound
        uint64 nonce; // policy changes accepted so far (kept across a rebind, so no old signature replays)
        uint128 perTxUqor;
        uint128 dailyUqor;
        uint64 updatedAt;
        bytes32 policyHash;
        address[] payees;
    }

    mapping(address => Mandate) internal mandates;

    event Bound(address indexed owner, bytes32 pkHash);
    event Rebound(address indexed owner, bytes32 oldPkHash, bytes32 newPkHash);
    event PolicyChanged(address indexed owner, uint64 nonce, bytes32 policyHash, uint128 perTxUqor, uint128 dailyUqor, uint256 payeeCount);

    error AlreadyBound();
    error NotBound();
    error WrongKey();
    error NotRegisteredKey();
    error KeyNotCurrent();
    error StillCurrent();
    error BadPqcSignature();
    error BadNonce(uint64 expected, uint64 got);
    error TooManyPayees();
    error PrecompileCallFailed();

    constructor(address pqcVerify_, address pqcKeyStatus_) {
        pqcVerify = pqcVerify_;
        pqcKeyStatus = pqcKeyStatus_;
    }

    // --- Digests (what the owner signs; identical to v1) ------------------------------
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

    function signedBytes(string memory action, bytes32 digest) public pure returns (bytes memory) {
        return abi.encodePacked(PREFIX, action, ":", _hex(digest));
    }

    // --- Writes -----------------------------------------------------------------------
    /// Bind an owner to its registered ML-DSA-87 key, once. The key must be the one x/pqc holds for the owner
    /// (pqcKeyStatus: registered, ML-DSA-87, possession proven); the signature proves possession here too.
    function bind(address owner, bytes calldata pk, bytes calldata sig) external {
        Mandate storage m = mandates[owner];
        if (m.pkHash != bytes32(0)) revert AlreadyBound();
        bytes32 pkHash = _checkRegisteredBind(owner, pk, sig);
        m.pkHash = pkHash;
        emit Bound(owner, pkHash);
    }

    /// After the owner's key was rotated on x/pqc: bind the account's new registered key and clear the policy.
    function rebind(address owner, bytes calldata pk, bytes calldata sig) external {
        Mandate storage m = mandates[owner];
        bytes32 old = m.pkHash;
        if (old == bytes32(0)) revert NotBound();
        if (registryKeyHash(owner) == old) revert StillCurrent();
        bytes32 pkHash = _checkRegisteredBind(owner, pk, sig);
        m.pkHash = pkHash;
        m.perTxUqor = 0;
        m.dailyUqor = 0;
        m.updatedAt = uint64(block.timestamp);
        m.policyHash = bytes32(0);
        delete m.payees;
        emit Rebound(owner, old, pkHash);
    }

    /// Replace the owner's payee list and limits: only with the owner's ML-DSA-87 signature, by the bound key,
    /// while that key is still the one x/pqc holds.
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
        if (registryKeyHash(owner) != m.pkHash) revert KeyNotCurrent();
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

    /// True only if the bound key is still the owner's registered key and the payment fits the signed policy.
    function allows(address owner, address payee, uint128 amountUqor) external view returns (bool) {
        Mandate storage m = mandates[owner];
        if (m.nonce == 0 || m.perTxUqor == 0 || amountUqor > m.perTxUqor) return false;
        if (registryKeyHash(owner) != m.pkHash) return false;
        for (uint256 i = 0; i < m.payees.length; i++) if (m.payees[i] == payee) return true;
        return false;
    }

    /// keccak256 of the owner's usable ML-DSA-87 key in x/pqc, or 0 if there is none (not registered, another
    /// algorithm, possession not proven, wrong length, or the precompile answered nothing usable).
    function registryKeyHash(address owner) public view returns (bytes32) {
        (bool ok, bytes memory ret) = pqcKeyStatus.staticcall(abi.encodeWithSelector(PQC_KEY_STATUS_SELECTOR, owner));
        if (!ok || ret.length < 160) return bytes32(0);
        (bool registered, uint8 algoId, bytes memory pk, bool proven) = abi.decode(ret, (bool, uint8, bytes, bool));
        if (!registered || algoId != ALGO_ML_DSA_87 || !proven || pk.length != PK_BYTES) return bytes32(0);
        return keccak256(pk);
    }

    // --- Internals --------------------------------------------------------------------
    /// `pk` must be the owner's registered key in x/pqc and `sig` its ML-DSA-87 signature over the bind digest.
    function _checkRegisteredBind(address owner, bytes calldata pk, bytes calldata sig) internal view returns (bytes32 pkHash) {
        pkHash = keccak256(pk);
        if (registryKeyHash(owner) != pkHash) revert NotRegisteredKey();
        if (!_verify(pk, sig, signedBytes("bind", bindDigest(owner, pkHash)))) revert BadPqcSignature();
    }

    function _verify(bytes calldata pk, bytes calldata sig, bytes memory message) internal view returns (bool) {
        if (pk.length != PK_BYTES || sig.length != SIG_BYTES) return false;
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
