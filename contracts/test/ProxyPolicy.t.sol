// SPDX-License-Identifier: MIT
// ProxyPolicy tests (forge test).
//
// The pqcVerify precompile is replaced by MockPqcVerify — a TEST DOUBLE
// (see contracts/test/mocks/MockPqcVerify.sol). It is NOT ML-DSA-87. These
// tests prove the CONTRACT's control flow against that double; the real
// verify path is proven only by the live Diana deployment (probe PR6 proved
// the real precompile agrees with @qorechain/pqc on the same call encoding).
//
// Test signatures follow the mock's documented rule: sig = keccak256(pk ||
// message) in the first 32 bytes, zero-padded to the real ML-DSA-87
// signature length (4,627 B). Public keys are deterministic 2,592-byte
// buffers (the real ML-DSA-87 length, per PR6).
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../ProxyPolicy.sol";
import "./mocks/MockPqcVerify.sol";

contract ProxyPolicyTest is Test {
    ProxyPolicy public policy;
    MockPqcVerify public mock;

    bytes internal ownerPk;
    bytes internal agentPk;
    bytes internal otherPk;

    uint256 internal constant SOFT_LIMIT = 1_000_000; // 1 QOR, uqor
    uint256 internal constant BUDGET = 5_000_000; // 5 QOR, uqor
    bytes32 internal constant POLICY_HASH = keccak256("regent-policy-v1-test");
    bytes32 internal constant ACTION_PAY = keccak256("pay");
    bytes32 internal constant ACTION_STAKE = keccak256("stake");

    string internal constant DOMAIN = "regent-proxy-policy-v1";

    function setUp() public {
        vm.chainId(9800); // Diana EVM chain id; the constructor enforces it
        mock = new MockPqcVerify();
        policy = new ProxyPolicy(address(mock));
        ownerPk = _makePk(0x11);
        agentPk = _makePk(0x22);
        otherPk = _makePk(0x33);
    }

    // --- Helpers ----------------------------------------------------------

    function _makePk(uint8 seed) internal pure returns (bytes memory) {
        bytes memory pk = new bytes(2592);
        for (uint256 i = 0; i < 2592; i++) {
            pk[i] = bytes1(uint8(seed + i));
        }
        return pk;
    }

    /// Mock-rule signature: first 32 bytes = keccak256(pk || message),
    /// zero-padded to 4,627 bytes (real ML-DSA-87 signature length).
    function _mockSig(bytes memory pk, bytes32 digest) internal pure returns (bytes memory) {
        bytes memory sig = new bytes(4627);
        bytes32 head = keccak256(abi.encodePacked(pk, digest));
        for (uint256 i = 0; i < 32; i++) {
            sig[i] = head[i];
        }
        return sig;
    }

    function _registerOwnerDigest(bytes memory pk) internal view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN, "register-owner", block.chainid, address(policy), pk));
    }

    function _registerAgentDigest(bytes memory pk) internal view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN, "register-agent", block.chainid, address(policy), pk));
    }

    function _setPolicyDigest(bytes32 h, uint256 soft, uint256 budget, uint256 until, uint256 nonce)
        internal
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(DOMAIN, "set-policy", block.chainid, address(policy), h, soft, budget, until, nonce)
        );
    }

    function _denyActionDigest(bytes32 actionHash, uint256 nonce) internal view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN, "deny-action", block.chainid, address(policy), actionHash, nonce));
    }

    function _anchorDigest(bytes32 decisionHash, bytes32 actionHash, uint256 nonce)
        internal
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(DOMAIN, "anchor", block.chainid, address(policy), decisionHash, actionHash, nonce)
        );
    }

    function _proposeDigest(
        bytes32 proposalId,
        bytes32 payeeHash,
        uint256 amount,
        bytes32 decisionHash,
        bytes32 actionHash,
        uint256 nonce
    ) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                DOMAIN,
                "propose",
                block.chainid,
                address(policy),
                proposalId,
                payeeHash,
                amount,
                decisionHash,
                actionHash,
                nonce
            )
        );
    }

    function _decideDigest(string memory action, bytes32 proposalId, uint256 nonce)
        internal
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(DOMAIN, action, block.chainid, address(policy), proposalId, nonce));
    }

    function _registerOwner() internal {
        policy.registerOwnerKey(ownerPk, _mockSig(ownerPk, _registerOwnerDigest(ownerPk)));
    }

    function _registerAgent() internal {
        policy.registerAgentKey(agentPk, _mockSig(agentPk, _registerAgentDigest(agentPk)));
    }

    function _setPolicy(uint256 nonce) internal {
        uint256 until = block.timestamp + 30 days;
        policy.setPolicy(
            POLICY_HASH, SOFT_LIMIT, BUDGET, until, _mockSig(ownerPk, _setPolicyDigest(POLICY_HASH, SOFT_LIMIT, BUDGET, until, nonce)), nonce
        );
    }

    function _ready() internal {
        _registerOwner();
        _registerAgent();
        _setPolicy(1);
    }

    function _propose(bytes32 proposalId, uint256 amount, uint256 nonce) internal {
        bytes32 payeeHash = keccak256("qor1payee");
        bytes32 decisionHash = keccak256("decision-1");
        bytes memory sig =
            _mockSig(agentPk, _proposeDigest(proposalId, payeeHash, amount, decisionHash, ACTION_PAY, nonce));
        policy.propose(proposalId, payeeHash, amount, decisionHash, ACTION_PAY, sig, nonce);
    }

    // --- Constructor ------------------------------------------------------

    function test_Constructor_WrongChainId_Reverts() public {
        vm.chainId(1);
        vm.expectRevert(ProxyPolicy.WrongChainId.selector);
        new ProxyPolicy(address(mock));
        vm.chainId(9800);
    }

    function test_Constructor_ZeroPrecompile_Reverts() public {
        vm.expectRevert(ProxyPolicy.InvalidPrecompileAddress.selector);
        new ProxyPolicy(address(0));
    }

    // --- Key registration -------------------------------------------------

    function test_RegisterOwnerKey_ValidPoP() public {
        vm.expectEmit(true, false, false, false);
        emit ProxyPolicy.OwnerKeyRegistered(keccak256(ownerPk));
        policy.registerOwnerKey(ownerPk, _mockSig(ownerPk, _registerOwnerDigest(ownerPk)));
        assertTrue(policy.ownerKeyRegistered());
        assertEq(keccak256(policy.ownerPublicKey()), keccak256(ownerPk));
    }

    function test_RegisterOwnerKey_BadSig_Reverts() public {
        // Signature made for a different digest (altered message).
        bytes memory badSig = _mockSig(ownerPk, keccak256("something else"));
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.registerOwnerKey(ownerPk, badSig);
        assertFalse(policy.ownerKeyRegistered());
    }

    function test_RegisterOwnerKey_WrongKey_Reverts() public {
        // Signature made with the agent key over the owner registration
        // digest: the key being registered did not sign it (no PoP).
        bytes memory sig = _mockSig(agentPk, _registerOwnerDigest(ownerPk));
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.registerOwnerKey(ownerPk, sig);
    }

    function test_RegisterOwnerKey_Twice_Reverts() public {
        _registerOwner();
        vm.expectRevert(ProxyPolicy.KeyAlreadyRegistered.selector);
        policy.registerOwnerKey(ownerPk, _mockSig(ownerPk, _registerOwnerDigest(ownerPk)));
    }

    function test_RegisterOwnerKey_WrongPkLength_Reverts() public {
        bytes memory shortPk = new bytes(100);
        vm.expectRevert(ProxyPolicy.InvalidPublicKeyLength.selector);
        policy.registerOwnerKey(shortPk, _mockSig(shortPk, _registerOwnerDigest(shortPk)));
    }

    function test_RegisterOwnerKey_WrongSigLength_Reverts() public {
        bytes memory shortSig = new bytes(64);
        vm.expectRevert(ProxyPolicy.InvalidSignatureLength.selector);
        policy.registerOwnerKey(ownerPk, shortSig);
    }

    function test_RegisterAgentKey_ValidPoP() public {
        policy.registerAgentKey(agentPk, _mockSig(agentPk, _registerAgentDigest(agentPk)));
        assertTrue(policy.agentKeyRegistered());
        assertEq(keccak256(policy.agentPublicKey()), keccak256(agentPk));
    }

    function test_RegisterAgentKey_BadSig_Reverts() public {
        bytes memory badSig = _mockSig(otherPk, _registerAgentDigest(agentPk));
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.registerAgentKey(agentPk, badSig);
        assertFalse(policy.agentKeyRegistered());
    }

    function test_RotateOwnerKey() public {
        _registerOwner();
        bytes memory newPk = _makePk(0x44);
        bytes32 rotationDigest =
            keccak256(abi.encode(DOMAIN, "rotate-owner", block.chainid, address(policy), newPk, 1));
        bytes memory oldSig = _mockSig(ownerPk, rotationDigest);
        bytes memory newSig = _mockSig(newPk, _registerOwnerDigest(newPk));
        vm.expectEmit(true, true, false, false);
        emit ProxyPolicy.OwnerKeyRotated(keccak256(ownerPk), keccak256(newPk));
        policy.rotateOwnerKey(newPk, oldSig, newSig, 1);
        assertEq(keccak256(policy.ownerPublicKey()), keccak256(newPk));
        // The new key can now set policy; the old key cannot. (Rotation
        // consumed owner nonce 1, so setPolicy uses fresh nonces.)
        uint256 until = block.timestamp + 30 days;
        policy.setPolicy(
            POLICY_HASH, SOFT_LIMIT, BUDGET, until, _mockSig(newPk, _setPolicyDigest(POLICY_HASH, SOFT_LIMIT, BUDGET, until, 2)), 2
        );
        assertEq(policy.policyVersion(), 1);
        bytes32 otherDigest = _setPolicyDigest(POLICY_HASH, SOFT_LIMIT, BUDGET, until, 3);
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.setPolicy(POLICY_HASH, SOFT_LIMIT, BUDGET, until, _mockSig(ownerPk, otherDigest), 3);
    }

    function test_RotateOwnerKey_BadOldSig_Reverts() public {
        _registerOwner();
        bytes memory newPk = _makePk(0x44);
        bytes32 rotationDigest =
            keccak256(abi.encode(DOMAIN, "rotate-owner", block.chainid, address(policy), newPk, 1));
        // "Old" signature made with the agent key, not the owner key.
        bytes memory badOldSig = _mockSig(agentPk, rotationDigest);
        bytes memory newSig = _mockSig(newPk, _registerOwnerDigest(newPk));
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.rotateOwnerKey(newPk, badOldSig, newSig, 1);
    }

    function test_RotateOwnerKey_NoPoPFromNewKey_Reverts() public {
        _registerOwner();
        bytes memory newPk = _makePk(0x44);
        bytes32 rotationDigest =
            keccak256(abi.encode(DOMAIN, "rotate-owner", block.chainid, address(policy), newPk, 1));
        bytes memory oldSig = _mockSig(ownerPk, rotationDigest);
        // New-key "PoP" signed with the old key instead of the new key.
        bytes memory badNewSig = _mockSig(ownerPk, _registerOwnerDigest(newPk));
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.rotateOwnerKey(newPk, oldSig, badNewSig, 1);
    }

    // --- setPolicy ----------------------------------------------------------

    function test_SetPolicy_ValidOwnerSig() public {
        _registerOwner();
        uint256 until = block.timestamp + 30 days;
        vm.expectEmit(true, true, false, true);
        emit ProxyPolicy.PolicySet(1, POLICY_HASH, SOFT_LIMIT, BUDGET, until);
        policy.setPolicy(
            POLICY_HASH, SOFT_LIMIT, BUDGET, until, _mockSig(ownerPk, _setPolicyDigest(POLICY_HASH, SOFT_LIMIT, BUDGET, until, 1)), 1
        );
        assertEq(policy.policyHash(), POLICY_HASH);
        assertEq(policy.softLimitPerPayment(), SOFT_LIMIT);
        assertEq(policy.budgetTotal(), BUDGET);
        assertEq(policy.validUntil(), until);
        assertEq(policy.policyVersion(), 1);
    }

    function test_SetPolicy_BeforeOwnerRegistered_Reverts() public {
        uint256 until = block.timestamp + 30 days;
        vm.expectRevert(ProxyPolicy.OwnerKeyNotRegistered.selector);
        policy.setPolicy(
            POLICY_HASH, SOFT_LIMIT, BUDGET, until, _mockSig(ownerPk, _setPolicyDigest(POLICY_HASH, SOFT_LIMIT, BUDGET, until, 1)), 1
        );
    }

    function test_SetPolicy_AlteredField_Reverts() public {
        _registerOwner();
        uint256 until = block.timestamp + 30 days;
        // Signature is over the real limits, but the call passes a different
        // budget: the digest no longer matches.
        bytes memory sig = _mockSig(ownerPk, _setPolicyDigest(POLICY_HASH, SOFT_LIMIT, BUDGET, until, 1));
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.setPolicy(POLICY_HASH, SOFT_LIMIT, BUDGET + 1, until, sig, 1);
        assertEq(policy.policyVersion(), 0);
    }

    function test_SetPolicy_WrongKey_Reverts() public {
        _registerOwner();
        _registerAgent();
        uint256 until = block.timestamp + 30 days;
        bytes memory sig = _mockSig(agentPk, _setPolicyDigest(POLICY_HASH, SOFT_LIMIT, BUDGET, until, 1));
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.setPolicy(POLICY_HASH, SOFT_LIMIT, BUDGET, until, sig, 1);
    }

    function test_SetPolicy_ReplayedNonce_Reverts() public {
        _registerOwner();
        _setPolicy(1);
        uint256 until = block.timestamp + 30 days;
        vm.expectRevert(ProxyPolicy.NonceAlreadyUsed.selector);
        policy.setPolicy(
            POLICY_HASH, SOFT_LIMIT, BUDGET, until, _mockSig(ownerPk, _setPolicyDigest(POLICY_HASH, SOFT_LIMIT, BUDGET, until, 1)), 1
        );
    }

    function test_SetPolicy_FailedSig_DoesNotBurnNonce() public {
        _registerOwner();
        uint256 until = block.timestamp + 30 days;
        // Bad signature with nonce 7: reverts, nonce stays free.
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.setPolicy(
            POLICY_HASH, SOFT_LIMIT, BUDGET, until, _mockSig(ownerPk, keccak256("wrong")), 7
        );
        assertFalse(policy.usedOwnerNonces(7));
        // Same nonce with a good signature now succeeds.
        policy.setPolicy(
            POLICY_HASH, SOFT_LIMIT, BUDGET, until, _mockSig(ownerPk, _setPolicyDigest(POLICY_HASH, SOFT_LIMIT, BUDGET, until, 7)), 7
        );
        assertTrue(policy.usedOwnerNonces(7));
        assertEq(policy.policyVersion(), 1);
    }

    function test_SetPolicy_ZeroSoftLimit_Reverts() public {
        _registerOwner();
        uint256 until = block.timestamp + 30 days;
        vm.expectRevert(ProxyPolicy.InvalidPolicyLimits.selector);
        policy.setPolicy(
            POLICY_HASH, 0, BUDGET, until, _mockSig(ownerPk, _setPolicyDigest(POLICY_HASH, 0, BUDGET, until, 1)), 1
        );
    }

    function test_SetPolicy_BudgetBelowSoftLimit_Reverts() public {
        _registerOwner();
        uint256 until = block.timestamp + 30 days;
        vm.expectRevert(ProxyPolicy.InvalidPolicyLimits.selector);
        policy.setPolicy(
            POLICY_HASH, SOFT_LIMIT, SOFT_LIMIT - 1, until,
            _mockSig(ownerPk, _setPolicyDigest(POLICY_HASH, SOFT_LIMIT, SOFT_LIMIT - 1, until, 1)), 1
        );
    }

    function test_SetPolicy_ExpiredValidUntil_Reverts() public {
        _registerOwner();
        vm.expectRevert(ProxyPolicy.InvalidValidUntil.selector);
        policy.setPolicy(
            POLICY_HASH, SOFT_LIMIT, BUDGET, block.timestamp,
            _mockSig(ownerPk, _setPolicyDigest(POLICY_HASH, SOFT_LIMIT, BUDGET, block.timestamp, 1)), 1
        );
    }

    // --- denyAction ---------------------------------------------------------

    function test_DenyAction_Valid() public {
        _registerOwner();
        vm.expectEmit(true, false, false, false);
        emit ProxyPolicy.ActionDenied(ACTION_STAKE);
        policy.denyAction(ACTION_STAKE, _mockSig(ownerPk, _denyActionDigest(ACTION_STAKE, 1)), 1);
        assertTrue(policy.isActionDenied(ACTION_STAKE));
        assertTrue(policy.deniedActions(ACTION_STAKE));
        assertFalse(policy.isActionDenied(ACTION_PAY));
    }

    function test_DenyAction_BadSig_Reverts() public {
        _registerOwner();
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.denyAction(ACTION_STAKE, _mockSig(agentPk, _denyActionDigest(ACTION_STAKE, 1)), 1);
        assertFalse(policy.isActionDenied(ACTION_STAKE));
    }

    function test_DenyAction_ReplayedNonce_Reverts() public {
        _registerOwner();
        policy.denyAction(ACTION_STAKE, _mockSig(ownerPk, _denyActionDigest(ACTION_STAKE, 1)), 1);
        vm.expectRevert(ProxyPolicy.NonceAlreadyUsed.selector);
        policy.denyAction(ACTION_PAY, _mockSig(ownerPk, _denyActionDigest(ACTION_PAY, 1)), 1);
    }

    // --- anchorLog ----------------------------------------------------------

    function test_AnchorLog_Valid() public {
        _ready();
        bytes32 decisionHash = keccak256("decision-1");
        vm.expectEmit(true, true, true, false);
        emit ProxyPolicy.DecisionAnchored(0, decisionHash, ACTION_PAY);
        policy.anchorLog(
            decisionHash, ACTION_PAY, _mockSig(agentPk, _anchorDigest(decisionHash, ACTION_PAY, 1)), 1
        );
        assertEq(policy.anchorCount(), 1);
        assertEq(policy.anchors(0), decisionHash);
    }

    function test_AnchorLog_BadAgentSig_Reverts() public {
        _ready();
        bytes32 decisionHash = keccak256("decision-1");
        // Signed with the owner key, not the agent key.
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.anchorLog(
            decisionHash, ACTION_PAY, _mockSig(ownerPk, _anchorDigest(decisionHash, ACTION_PAY, 1)), 1
        );
        assertEq(policy.anchorCount(), 0);
    }

    function test_AnchorLog_AlteredDecisionHash_Reverts() public {
        _ready();
        bytes32 decisionHash = keccak256("decision-1");
        bytes memory sig = _mockSig(agentPk, _anchorDigest(decisionHash, ACTION_PAY, 1));
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.anchorLog(keccak256("decision-2"), ACTION_PAY, sig, 1);
    }

    function test_AnchorLog_UnregisteredAgent_Reverts() public {
        _registerOwner();
        _setPolicy(1);
        bytes32 decisionHash = keccak256("decision-1");
        vm.expectRevert(ProxyPolicy.AgentKeyNotRegistered.selector);
        policy.anchorLog(
            decisionHash, ACTION_PAY, _mockSig(agentPk, _anchorDigest(decisionHash, ACTION_PAY, 1)), 1
        );
    }

    function test_AnchorLog_BeforePolicySet_Reverts() public {
        _registerOwner();
        _registerAgent();
        bytes32 decisionHash = keccak256("decision-1");
        vm.expectRevert(ProxyPolicy.PolicyNotSet.selector);
        policy.anchorLog(
            decisionHash, ACTION_PAY, _mockSig(agentPk, _anchorDigest(decisionHash, ACTION_PAY, 1)), 1
        );
    }

    function test_AnchorLog_Replay_Reverts() public {
        _ready();
        bytes32 decisionHash = keccak256("decision-1");
        policy.anchorLog(
            decisionHash, ACTION_PAY, _mockSig(agentPk, _anchorDigest(decisionHash, ACTION_PAY, 1)), 1
        );
        vm.expectRevert(ProxyPolicy.NonceAlreadyUsed.selector);
        policy.anchorLog(
            decisionHash, ACTION_PAY, _mockSig(agentPk, _anchorDigest(decisionHash, ACTION_PAY, 1)), 1
        );
    }

    function test_AnchorLog_DeniedAction_Reverts() public {
        _ready();
        policy.denyAction(ACTION_PAY, _mockSig(ownerPk, _denyActionDigest(ACTION_PAY, 9)), 9);
        bytes32 decisionHash = keccak256("decision-1");
        vm.expectRevert(ProxyPolicy.ActionDeniedError.selector);
        policy.anchorLog(
            decisionHash, ACTION_PAY, _mockSig(agentPk, _anchorDigest(decisionHash, ACTION_PAY, 1)), 1
        );
    }

    // --- propose / approve / deny ------------------------------------------

    function test_ProposeApproveFlow() public {
        _ready();
        bytes32 proposalId = keccak256("proposal-1");
        vm.expectEmit(true, true, true, true);
        emit ProxyPolicy.ProposalCreated(proposalId, keccak256("qor1payee"), 2_000_000, keccak256("decision-1"));
        _propose(proposalId, 2_000_000, 1);
        (bytes32 payeeHash, uint256 amount, bytes32 decisionHash, bytes32 actionHash, ProxyPolicy.ProposalStatus status, uint256 createdAt) =
            policy.getProposal(proposalId);
        assertEq(payeeHash, keccak256("qor1payee"));
        assertEq(amount, 2_000_000);
        assertEq(decisionHash, keccak256("decision-1"));
        assertEq(actionHash, ACTION_PAY);
        assertEq(uint256(status), uint256(ProxyPolicy.ProposalStatus.Pending));
        assertGt(createdAt, 0);

        vm.expectEmit(true, false, false, false);
        emit ProxyPolicy.ProposalApproved(proposalId);
        policy.approve(proposalId, _mockSig(ownerPk, _decideDigest("approve", proposalId, 2)), 2);
        (, , , , status, ) = policy.getProposal(proposalId);
        assertEq(uint256(status), uint256(ProxyPolicy.ProposalStatus.Approved));
    }

    function test_Propose_AtSoftLimit_Reverts() public {
        _ready();
        bytes32 proposalId = keccak256("proposal-1");
        bytes32 payeeHash = keccak256("qor1payee");
        bytes32 decisionHash = keccak256("decision-1");
        // Exactly at the soft limit: within the agent's mandate, no co-sign.
        vm.expectRevert(ProxyPolicy.AmountNotAboveSoftLimit.selector);
        policy.propose(
            proposalId,
            payeeHash,
            SOFT_LIMIT,
            decisionHash,
            ACTION_PAY,
            _mockSig(agentPk, _proposeDigest(proposalId, payeeHash, SOFT_LIMIT, decisionHash, ACTION_PAY, 1)),
            1
        );
    }

    function test_Propose_BelowSoftLimit_Reverts() public {
        _ready();
        bytes32 proposalId = keccak256("proposal-1");
        bytes32 payeeHash = keccak256("qor1payee");
        bytes32 decisionHash = keccak256("decision-1");
        vm.expectRevert(ProxyPolicy.AmountNotAboveSoftLimit.selector);
        policy.propose(
            proposalId,
            payeeHash,
            SOFT_LIMIT - 1,
            decisionHash,
            ACTION_PAY,
            _mockSig(agentPk, _proposeDigest(proposalId, payeeHash, SOFT_LIMIT - 1, decisionHash, ACTION_PAY, 1)),
            1
        );
    }

    function test_Propose_BadAgentSig_Reverts() public {
        _ready();
        bytes32 proposalId = keccak256("proposal-1");
        bytes32 payeeHash = keccak256("qor1payee");
        bytes32 decisionHash = keccak256("decision-1");
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.propose(
            proposalId,
            payeeHash,
            2_000_000,
            decisionHash,
            ACTION_PAY,
            _mockSig(ownerPk, _proposeDigest(proposalId, payeeHash, 2_000_000, decisionHash, ACTION_PAY, 1)),
            1
        );
        (, , , , ProxyPolicy.ProposalStatus status, ) = policy.getProposal(proposalId);
        assertEq(uint256(status), uint256(ProxyPolicy.ProposalStatus.None));
    }

    function test_Propose_Duplicate_Reverts() public {
        _ready();
        bytes32 proposalId = keccak256("proposal-1");
        _propose(proposalId, 2_000_000, 1);
        vm.expectRevert(ProxyPolicy.ProposalAlreadyExists.selector);
        _propose(proposalId, 2_000_000, 2);
    }

    function test_Propose_DeniedAction_Reverts() public {
        _ready();
        policy.denyAction(ACTION_PAY, _mockSig(ownerPk, _denyActionDigest(ACTION_PAY, 9)), 9);
        bytes32 proposalId = keccak256("proposal-1");
        bytes32 payeeHash = keccak256("qor1payee");
        bytes32 decisionHash = keccak256("decision-1");
        vm.expectRevert(ProxyPolicy.ActionDeniedError.selector);
        policy.propose(
            proposalId,
            payeeHash,
            2_000_000,
            decisionHash,
            ACTION_PAY,
            _mockSig(agentPk, _proposeDigest(proposalId, payeeHash, 2_000_000, decisionHash, ACTION_PAY, 1)),
            1
        );
    }

    function test_Propose_BeforePolicySet_Reverts() public {
        _registerOwner();
        _registerAgent();
        bytes32 proposalId = keccak256("proposal-1");
        bytes32 payeeHash = keccak256("qor1payee");
        bytes32 decisionHash = keccak256("decision-1");
        vm.expectRevert(ProxyPolicy.PolicyNotSet.selector);
        policy.propose(
            proposalId,
            payeeHash,
            2_000_000,
            decisionHash,
            ACTION_PAY,
            _mockSig(agentPk, _proposeDigest(proposalId, payeeHash, 2_000_000, decisionHash, ACTION_PAY, 1)),
            1
        );
    }

    function test_Approve_WrongOwnerSig_Reverts() public {
        _ready();
        bytes32 proposalId = keccak256("proposal-1");
        _propose(proposalId, 2_000_000, 1);
        // "Owner" signature made with the agent key.
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.approve(proposalId, _mockSig(agentPk, _decideDigest("approve", proposalId, 2)), 2);
        (, , , , ProxyPolicy.ProposalStatus status, ) = policy.getProposal(proposalId);
        assertEq(uint256(status), uint256(ProxyPolicy.ProposalStatus.Pending));
    }

    function test_Approve_Twice_Reverts() public {
        _ready();
        bytes32 proposalId = keccak256("proposal-1");
        _propose(proposalId, 2_000_000, 1);
        policy.approve(proposalId, _mockSig(ownerPk, _decideDigest("approve", proposalId, 2)), 2);
        vm.expectRevert(ProxyPolicy.ProposalNotPending.selector);
        policy.approve(proposalId, _mockSig(ownerPk, _decideDigest("approve", proposalId, 3)), 3);
    }

    function test_Approve_ReplayedNonce_Reverts() public {
        _ready();
        bytes32 p1 = keccak256("proposal-1");
        bytes32 p2 = keccak256("proposal-2");
        _propose(p1, 2_000_000, 1);
        _propose(p2, 2_000_000, 2);
        policy.approve(p1, _mockSig(ownerPk, _decideDigest("approve", p1, 5)), 5);
        vm.expectRevert(ProxyPolicy.NonceAlreadyUsed.selector);
        policy.approve(p2, _mockSig(ownerPk, _decideDigest("approve", p2, 5)), 5);
    }

    function test_DenyFlow() public {
        _ready();
        bytes32 proposalId = keccak256("proposal-1");
        _propose(proposalId, 2_000_000, 1);
        vm.expectEmit(true, false, false, false);
        emit ProxyPolicy.ProposalDenied(proposalId);
        policy.deny(proposalId, _mockSig(ownerPk, _decideDigest("deny", proposalId, 2)), 2);
        (, , , , ProxyPolicy.ProposalStatus status, ) = policy.getProposal(proposalId);
        assertEq(uint256(status), uint256(ProxyPolicy.ProposalStatus.Denied));
        // A denied proposal can no longer be approved.
        vm.expectRevert(ProxyPolicy.ProposalNotPending.selector);
        policy.approve(proposalId, _mockSig(ownerPk, _decideDigest("approve", proposalId, 3)), 3);
    }

    function test_Deny_WrongSig_Reverts() public {
        _ready();
        bytes32 proposalId = keccak256("proposal-1");
        _propose(proposalId, 2_000_000, 1);
        vm.expectRevert(ProxyPolicy.InvalidSignature.selector);
        policy.deny(proposalId, _mockSig(agentPk, _decideDigest("deny", proposalId, 2)), 2);
    }

    function test_Approve_NonexistentProposal_Reverts() public {
        _ready();
        bytes32 proposalId = keccak256("proposal-missing");
        vm.expectRevert(ProxyPolicy.ProposalNotPending.selector);
        policy.approve(proposalId, _mockSig(ownerPk, _decideDigest("approve", proposalId, 2)), 2);
    }

    // --- Precompile call encoding & failure modes --------------------------

    function test_PrecompileCalldataEncoding_MatchesPR6() public {
        // Hand-built expected encoding of pqcVerify(pk, sig, msg), the same
        // layout pr6.mjs builds by hand: selector 0xf52bde0a, three 32-byte
        // offsets (96, 2720, 7392), then len+data for each arg, 32-aligned.
        // pk 2592 B (divisible by 32); sig 4627 B -> padded to 4640.
        bytes memory sig = _mockSig(ownerPk, _registerOwnerDigest(ownerPk));
        bytes32 digest = _registerOwnerDigest(ownerPk);
        bytes memory expected = abi.encodePacked(
            bytes4(0xf52bde0a),
            uint256(96),
            uint256(2720),
            uint256(7392),
            uint256(2592),
            ownerPk,
            uint256(4627),
            sig,
            new bytes(13), // 4627 -> 4640 padding
            uint256(32),
            digest
        );
        // expectCall asserts the contract's staticcall to the mock carries
        // exactly this calldata — no state recording in the mock needed.
        vm.expectCall(address(mock), expected);
        policy.registerOwnerKey(ownerPk, sig);
        assertTrue(policy.ownerKeyRegistered());
    }

    function test_PrecompileAbsent_Reverts() public {
        // Deployed against the REAL precompile address, which has no code in
        // this test environment: the call succeeds with empty returndata, and
        // the contract must treat that as a failed call, not a false sig.
        ProxyPolicy live = new ProxyPolicy(0x0000000000000000000000000000000000000a01);
        vm.expectRevert(ProxyPolicy.PrecompileCallFailed.selector);
        live.registerOwnerKey(ownerPk, _mockSig(ownerPk, _registerOwnerDigest(ownerPk)));
    }

    function test_PrecompileRevert_Reverts() public {
        mock.setForceRevert(true);
        vm.expectRevert(ProxyPolicy.PrecompileCallFailed.selector);
        policy.registerOwnerKey(ownerPk, _mockSig(ownerPk, _registerOwnerDigest(ownerPk)));
        mock.setForceRevert(false);
    }

    function test_PrecompileShortReturn_Reverts() public {
        mock.setReturnShort(true);
        vm.expectRevert(ProxyPolicy.PrecompileCallFailed.selector);
        policy.registerOwnerKey(ownerPk, _mockSig(ownerPk, _registerOwnerDigest(ownerPk)));
        mock.setReturnShort(false);
    }

    // --- Zero funds ---------------------------------------------------------

    function test_NoFunds_PlainTransferReverts() public {
        vm.deal(address(this), 1 ether);
        (bool ok, ) = address(policy).call{value: 1 ether}("");
        assertFalse(ok, "contract must reject plain ETH transfers: no receive/fallback");
        assertEq(address(policy).balance, 0);
    }

    function test_NoFunds_PayableCallReverts() public {
        _ready();
        vm.deal(address(this), 1 ether);
        // setPolicy is not payable: attaching value reverts.
        uint256 until = block.timestamp + 30 days;
        bytes memory sig = _mockSig(ownerPk, _setPolicyDigest(POLICY_HASH, SOFT_LIMIT, BUDGET, until, 9));
        // Low-level call with value: setPolicy is not payable, so the EVM
        // must reject the value before any logic runs.
        (bool ok, ) = address(policy).call{value: 1 wei}(
            abi.encodeWithSelector(ProxyPolicy.setPolicy.selector, POLICY_HASH, SOFT_LIMIT, BUDGET, until, sig, 9)
        );
        assertFalse(ok, "non-payable function must reject attached value");
        assertEq(address(policy).balance, 0);
    }

    function test_NoFunds_BalanceStaysZeroAfterUse() public {
        _ready();
        bytes32 decisionHash = keccak256("decision-1");
        policy.anchorLog(
            decisionHash, ACTION_PAY, _mockSig(agentPk, _anchorDigest(decisionHash, ACTION_PAY, 1)), 1
        );
        _propose(keccak256("proposal-1"), 2_000_000, 2);
        assertEq(address(policy).balance, 0);
    }
}
