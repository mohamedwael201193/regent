// SPDX-License-Identifier: MIT
// NOTE (2026-11-29, approved wallet decision): this contract is an
// EVALUATED-AND-REJECTED alternative. It is NOT deployed, NOT part of the
// product, and MUST NOT be presented as the enforcement: the enforcement is
// native authz (MsgGrant/MsgRevoke on chain; ProxyPolicy was deliberately
// removed, D2). The code is kept, not deleted, as the record of the
// evaluation. Do not deploy it.
//
// ProxyPolicy — Regent's on-chain policy gate (restored, v1 design).
//
// What it is: a conditionality-only policy/anchor contract on QoreChain Diana
// (EVM chain id 9800). It verifies ML-DSA-87 signatures IN-CONTRACT via the
// chain's `pqcVerify` precompile (0x0000000000000000000000000000000000000a01,
// selector 0xf52bde0a — proven working by probe PR6: good message -> 0x...01,
// one-bit flip -> 0x...00). It holds NO funds and executes NO payments.
//
// What it adds over the native x/authz grants (which the chain already
// enforces): an on-chain, owner-signed policy record plus an owner co-sign
// gate for above-limit payments and an agent-signed decision anchor that any
// third party can verify without trusting Regent's off-chain log.
//
// What it does NOT do:
//  - It never holds, receives or moves funds. There is no payable function,
//    no receive(), no fallback(), no selfdestruct.
//  - It does not replace the D8 fallback: an approved above-limit payment is
//    still executed by the OWNER as a native MsgSend (memo
//    `regent1:approve:<decisionHash>`). This contract records the co-sign;
//    it is not a vault and not a payment executor.
//  - It does not call `pqcKeyStatus` (0x...0a02): that precompile's selector
//    is unresolved (packages/lab/lib.mjs: keyStatusViaPrecompile throws).
//    Proof-of-possession is instead enforced IN-CONTRACT: a key is only
//    registered when its holder presents a valid ML-DSA-87 signature over a
//    domain-separated registration message for that key. Chain-side
//    registration status (registered / possessionProven / algorithm_id) is
//    checked OFF-CHAIN by the deploy script via REST keyStatus before deploy.
//
// Signed-message format: the ML-DSA signature is over the 32-byte keccak256
// digest `keccak256(abi.encode("regent-proxy-policy-v1", <action>, block.chainid,
// address(this), <action fields...>, <nonce>))`. The signer (off-chain,
// @qorechain/pqc `mldsa.sign`) signs exactly those 32 bytes. Every signed
// action carries a nonce; a nonce is consumed only after a successful
// verification, so a failed attempt never burns a nonce, and a verified
// signature can never be replayed.
pragma solidity ^0.8.24;

contract ProxyPolicy {
    // --- Precompile -------------------------------------------------------
    // pqcVerify(bytes pk, bytes sig, bytes msg) -> bool.
    // Selector = keccak256("pqcVerify(bytes,bytes,bytes)")[0:4] = 0xf52bde0a.
    bytes4 internal constant PQC_VERIFY_SELECTOR = 0xf52bde0a;
    // ML-DSA-87 sizes, proven by PR6 (probe account): pk 2,592 B, sig 4,627 B.
    uint256 internal constant MLDSA87_PUBLIC_KEY_BYTES = 2592;
    uint256 internal constant MLDSA87_SIGNATURE_BYTES = 4627;
    // QoreChain Diana testnet EVM chain id. Testnet only, per the plan.
    uint256 internal constant DIANA_CHAIN_ID = 9800;

    string internal constant DOMAIN = "regent-proxy-policy-v1";

    address public immutable pqcVerifyPrecompile;

    // --- Errors -----------------------------------------------------------
    error InvalidPrecompileAddress();
    error WrongChainId();
    error PrecompileCallFailed();
    error InvalidPublicKeyLength();
    error InvalidSignatureLength();
    error InvalidSignature();
    error KeyAlreadyRegistered();
    error OwnerKeyNotRegistered();
    error AgentKeyNotRegistered();
    error PolicyNotSet();
    error InvalidPolicyLimits();
    error InvalidValidUntil();
    error NonceAlreadyUsed();
    error AmountNotAboveSoftLimit();
    error ProposalAlreadyExists();
    error ProposalNotPending();
    error ActionDeniedError();

    // --- Policy state -----------------------------------------------------
    bytes public ownerPublicKey;
    bool public ownerKeyRegistered;
    bytes public agentPublicKey;
    bool public agentKeyRegistered;

    bytes32 public policyHash;
    uint256 public softLimitPerPayment; // uqor; payments above this need owner co-sign
    uint256 public budgetTotal; // uqor; G-SEND cumulative budget mirrored on chain
    uint256 public validUntil; // unix seconds; the mandate expiry
    uint256 public policyVersion;

    // --- Anchors ----------------------------------------------------------
    uint256 public anchorCount;
    mapping(uint256 => bytes32) public anchors; // seq -> decisionHash

    // --- Denylist ---------------------------------------------------------
    // Action hashes the owner has forbidden. propose/anchorLog revert on them.
    mapping(bytes32 => bool) public deniedActions;

    // --- Proposals (above-limit payments awaiting owner co-sign) ----------
    enum ProposalStatus {
        None,
        Pending,
        Approved,
        Denied
    }

    struct Proposal {
        bytes32 payeeHash; // keccak256 of the payee's qor1... address string
        uint256 amountUqor;
        bytes32 decisionHash;
        bytes32 actionHash;
        ProposalStatus status;
        uint256 createdAt;
    }

    mapping(bytes32 => Proposal) public proposals;

    // --- Replay protection ------------------------------------------------
    mapping(uint256 => bool) public usedOwnerNonces;
    mapping(uint256 => bool) public usedAgentNonces;

    // --- Events -----------------------------------------------------------
    event OwnerKeyRegistered(bytes32 indexed publicKeyHash);
    event AgentKeyRegistered(bytes32 indexed publicKeyHash);
    event OwnerKeyRotated(bytes32 indexed oldPublicKeyHash, bytes32 indexed newPublicKeyHash);
    event PolicySet(
        uint256 indexed version,
        bytes32 indexed policyHash,
        uint256 softLimitPerPayment,
        uint256 budgetTotal,
        uint256 validUntil
    );
    event DecisionAnchored(uint256 indexed seq, bytes32 indexed decisionHash, bytes32 indexed actionHash);
    event ProposalCreated(
        bytes32 indexed proposalId, bytes32 indexed payeeHash, uint256 amountUqor, bytes32 indexed decisionHash
    );
    event ProposalApproved(bytes32 indexed proposalId);
    event ProposalDenied(bytes32 indexed proposalId);
    event ActionDenied(bytes32 indexed actionHash);

    constructor(address pqcVerify_) {
        if (pqcVerify_ == address(0)) revert InvalidPrecompileAddress();
        if (block.chainid != DIANA_CHAIN_ID) revert WrongChainId();
        pqcVerifyPrecompile = pqcVerify_;
    }

    // --- Key registration (proof-of-possession, in-contract) --------------

    /// @notice Register the owner's ML-DSA-87 public key. The signature must
    /// be a valid ML-DSA-87 signature BY the key being registered, over the
    /// domain-separated registration digest — that is the proof of possession.
    /// One-time; rotation uses rotateOwnerKey.
    function registerOwnerKey(bytes calldata publicKey, bytes calldata signature) external {
        if (ownerKeyRegistered) revert KeyAlreadyRegistered();
        bytes32 digest = keccak256(
            abi.encode(DOMAIN, "register-owner", block.chainid, address(this), publicKey)
        );
        if (!_verifySignature(publicKey, signature, digest)) revert InvalidSignature();
        ownerPublicKey = publicKey;
        ownerKeyRegistered = true;
        emit OwnerKeyRegistered(keccak256(publicKey));
    }

    /// @notice Register the agent's ML-DSA-87 public key, same PoP rule:
    /// the agent signs its own registration digest with the key itself.
    function registerAgentKey(bytes calldata publicKey, bytes calldata signature) external {
        if (agentKeyRegistered) revert KeyAlreadyRegistered();
        bytes32 digest = keccak256(
            abi.encode(DOMAIN, "register-agent", block.chainid, address(this), publicKey)
        );
        if (!_verifySignature(publicKey, signature, digest)) revert InvalidSignature();
        agentPublicKey = publicKey;
        agentKeyRegistered = true;
        emit AgentKeyRegistered(keccak256(publicKey));
    }

    /// @notice Rotate the owner key. Requires BOTH a signature from the
    /// CURRENT owner key authorising the rotation AND a proof-of-possession
    /// signature from the NEW key over its own registration digest. The
    /// rotation carries a nonce so it cannot be replayed.
    function rotateOwnerKey(bytes calldata newPublicKey, bytes calldata oldSignature, bytes calldata newSignature, uint256 nonce)
        external
    {
        if (!ownerKeyRegistered) revert OwnerKeyNotRegistered();
        if (usedOwnerNonces[nonce]) revert NonceAlreadyUsed();
        bytes32 rotationDigest = keccak256(
            abi.encode(DOMAIN, "rotate-owner", block.chainid, address(this), newPublicKey, nonce)
        );
        if (!_verifySignature(ownerPublicKey, oldSignature, rotationDigest)) revert InvalidSignature();
        bytes32 registrationDigest = keccak256(
            abi.encode(DOMAIN, "register-owner", block.chainid, address(this), newPublicKey)
        );
        if (!_verifySignature(newPublicKey, newSignature, registrationDigest)) revert InvalidSignature();
        usedOwnerNonces[nonce] = true;
        bytes32 oldHash = keccak256(ownerPublicKey);
        ownerPublicKey = newPublicKey;
        emit OwnerKeyRotated(oldHash, keccak256(newPublicKey));
    }

    // --- Policy -----------------------------------------------------------

    /// @notice Set (or replace) the policy. Only the registered owner key can
    /// do this, by ML-DSA-87 signature verified in-contract. The policyHash
    /// is sha256 of the canonical policy document (see policy/policy.md);
    /// anyone can recompute it from the repo.
    function setPolicy(
        bytes32 _policyHash,
        uint256 _softLimitPerPayment,
        uint256 _budgetTotal,
        uint256 _validUntil,
        bytes calldata ownerSignature,
        uint256 nonce
    ) external {
        if (!ownerKeyRegistered) revert OwnerKeyNotRegistered();
        if (usedOwnerNonces[nonce]) revert NonceAlreadyUsed();
        if (_softLimitPerPayment == 0 || _budgetTotal < _softLimitPerPayment) revert InvalidPolicyLimits();
        if (_validUntil <= block.timestamp) revert InvalidValidUntil();
        bytes32 digest = keccak256(
            abi.encode(
                DOMAIN,
                "set-policy",
                block.chainid,
                address(this),
                _policyHash,
                _softLimitPerPayment,
                _budgetTotal,
                _validUntil,
                nonce
            )
        );
        if (!_verifySignature(ownerPublicKey, ownerSignature, digest)) revert InvalidSignature();
        usedOwnerNonces[nonce] = true;
        policyHash = _policyHash;
        softLimitPerPayment = _softLimitPerPayment;
        budgetTotal = _budgetTotal;
        validUntil = _validUntil;
        policyVersion += 1;
        emit PolicySet(policyVersion, _policyHash, _softLimitPerPayment, _budgetTotal, _validUntil);
    }

    /// @notice Forbid an action hash outright (owner-signed). Any later
    /// propose/anchorLog carrying it reverts.
    function denyAction(bytes32 actionHash, bytes calldata ownerSignature, uint256 nonce) external {
        if (!ownerKeyRegistered) revert OwnerKeyNotRegistered();
        if (usedOwnerNonces[nonce]) revert NonceAlreadyUsed();
        bytes32 digest = keccak256(
            abi.encode(DOMAIN, "deny-action", block.chainid, address(this), actionHash, nonce)
        );
        if (!_verifySignature(ownerPublicKey, ownerSignature, digest)) revert InvalidSignature();
        usedOwnerNonces[nonce] = true;
        deniedActions[actionHash] = true;
        emit ActionDenied(actionHash);
    }

    // --- Decision anchor --------------------------------------------------

    /// @notice Anchor an agent decision on chain. The agent ML-DSA-signs the
    /// decision hash; the contract verifies it against the registered agent
    /// key. Replaces the memo-only anchor when a memo is unavailable.
    function anchorLog(bytes32 decisionHash, bytes32 actionHash, bytes calldata agentSignature, uint256 nonce)
        external
    {
        if (!agentKeyRegistered) revert AgentKeyNotRegistered();
        if (policyVersion == 0) revert PolicyNotSet();
        if (usedAgentNonces[nonce]) revert NonceAlreadyUsed();
        if (deniedActions[actionHash]) revert ActionDeniedError();
        bytes32 digest = keccak256(
            abi.encode(DOMAIN, "anchor", block.chainid, address(this), decisionHash, actionHash, nonce)
        );
        if (!_verifySignature(agentPublicKey, agentSignature, digest)) revert InvalidSignature();
        usedAgentNonces[nonce] = true;
        anchors[anchorCount] = decisionHash;
        emit DecisionAnchored(anchorCount, decisionHash, actionHash);
        anchorCount += 1;
    }

    // --- Above-limit payment co-sign --------------------------------------

    /// @notice Propose an above-limit payment for owner co-sign. The agent
    /// signs the proposal; the contract checks it is genuinely above the
    /// policy soft limit and not a denied action. The contract never pays:
    /// an approved proposal is executed by the OWNER as a native MsgSend
    /// (D8 fallback), bound by decisionHash.
    function propose(
        bytes32 proposalId,
        bytes32 payeeHash,
        uint256 amountUqor,
        bytes32 decisionHash,
        bytes32 actionHash,
        bytes calldata agentSignature,
        uint256 nonce
    ) external {
        if (!agentKeyRegistered) revert AgentKeyNotRegistered();
        if (policyVersion == 0) revert PolicyNotSet();
        if (usedAgentNonces[nonce]) revert NonceAlreadyUsed();
        if (proposals[proposalId].status != ProposalStatus.None) revert ProposalAlreadyExists();
        if (amountUqor <= softLimitPerPayment) revert AmountNotAboveSoftLimit();
        if (deniedActions[actionHash]) revert ActionDeniedError();
        bytes32 digest = keccak256(
            abi.encode(
                DOMAIN,
                "propose",
                block.chainid,
                address(this),
                proposalId,
                payeeHash,
                amountUqor,
                decisionHash,
                actionHash,
                nonce
            )
        );
        if (!_verifySignature(agentPublicKey, agentSignature, digest)) revert InvalidSignature();
        usedAgentNonces[nonce] = true;
        proposals[proposalId] = Proposal({
            payeeHash: payeeHash,
            amountUqor: amountUqor,
            decisionHash: decisionHash,
            actionHash: actionHash,
            status: ProposalStatus.Pending,
            createdAt: block.timestamp
        });
        emit ProposalCreated(proposalId, payeeHash, amountUqor, decisionHash);
    }

    /// @notice Owner co-sign: approve a pending above-limit proposal.
    function approve(bytes32 proposalId, bytes calldata ownerSignature, uint256 nonce) external {
        _decide(proposalId, ownerSignature, nonce, "approve", ProposalStatus.Approved);
        emit ProposalApproved(proposalId);
    }

    /// @notice Owner co-sign: deny a pending above-limit proposal.
    function deny(bytes32 proposalId, bytes calldata ownerSignature, uint256 nonce) external {
        _decide(proposalId, ownerSignature, nonce, "deny", ProposalStatus.Denied);
        emit ProposalDenied(proposalId);
    }

    function _decide(
        bytes32 proposalId,
        bytes calldata ownerSignature,
        uint256 nonce,
        string memory action,
        ProposalStatus outcome
    ) internal {
        if (!ownerKeyRegistered) revert OwnerKeyNotRegistered();
        if (usedOwnerNonces[nonce]) revert NonceAlreadyUsed();
        if (proposals[proposalId].status != ProposalStatus.Pending) revert ProposalNotPending();
        bytes32 digest = keccak256(
            abi.encode(DOMAIN, action, block.chainid, address(this), proposalId, nonce)
        );
        if (!_verifySignature(ownerPublicKey, ownerSignature, digest)) revert InvalidSignature();
        usedOwnerNonces[nonce] = true;
        proposals[proposalId].status = outcome;
    }

    // --- Views ------------------------------------------------------------

    function getProposal(bytes32 proposalId)
        external
        view
        returns (
            bytes32 payeeHash,
            uint256 amountUqor,
            bytes32 decisionHash,
            bytes32 actionHash,
            ProposalStatus status,
            uint256 createdAt
        )
    {
        Proposal storage p = proposals[proposalId];
        return (p.payeeHash, p.amountUqor, p.decisionHash, p.actionHash, p.status, p.createdAt);
    }

    function isActionDenied(bytes32 actionHash) external view returns (bool) {
        return deniedActions[actionHash];
    }

    // --- In-contract ML-DSA-87 verification -------------------------------

    /// @notice Verify an ML-DSA-87 signature through the chain precompile.
    /// The precompile address returns success with EMPTY returndata when it
    /// does not exist, so a short return is treated as a failed call, not
    /// as a failed signature — calling this on a chain without the
    /// precompile reverts instead of silently returning false.
    function _verifySignature(bytes memory publicKey, bytes memory signature, bytes32 digest)
        internal
        view
        returns (bool)
    {
        if (publicKey.length != MLDSA87_PUBLIC_KEY_BYTES) revert InvalidPublicKeyLength();
        if (signature.length != MLDSA87_SIGNATURE_BYTES) revert InvalidSignatureLength();
        bytes memory message = abi.encodePacked(digest);
        (bool ok, bytes memory ret) = pqcVerifyPrecompile.staticcall(
            abi.encodeWithSelector(PQC_VERIFY_SELECTOR, publicKey, signature, message)
        );
        if (!ok || ret.length != 32) revert PrecompileCallFailed();
        return abi.decode(ret, (bool));
    }

    // NOTE: deliberately no receive(), no fallback(), no payable function,
    // no selfdestruct. This contract can never hold funds; any plain ETH
    // transfer to it reverts.
}
