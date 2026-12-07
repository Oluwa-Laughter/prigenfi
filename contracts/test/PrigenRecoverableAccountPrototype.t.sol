// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {PrigenAgileAccountPrototype} from "../src/accounts/PrigenAgileAccountPrototype.sol";
import {PrigenRecoverableAccountPrototype} from "../src/accounts/PrigenRecoverableAccountPrototype.sol";
import {PrigenAccountFactory} from "../src/accounts/PrigenAccountFactory.sol";
import {PrigenAccountPolicyHook} from "../src/accounts/PrigenAccountPolicyHook.sol";
import {EntryPointV08Harness} from "./helpers/EntryPointV08Harness.sol";
import {Account} from "@openzeppelin/contracts/account/Account.sol";
import {
    IERC7579Execution,
    IERC7579Module,
    IERC7579ModuleConfig,
    MODULE_TYPE_EXECUTOR
} from "@openzeppelin/contracts/interfaces/draft-IERC7579.sol";
import {PackedUserOperation} from "@openzeppelin/contracts/interfaces/draft-IERC4337.sol";
import {MultiSignerERC7913} from "@openzeppelin/contracts/utils/cryptography/signers/MultiSignerERC7913.sol";
import {ERC7913P256Verifier} from "@openzeppelin/contracts/utils/cryptography/verifiers/ERC7913P256Verifier.sol";

interface VmRecovery {
    function prank(address) external;
    function warp(uint256) external;
    function chainId(uint256) external;
    function expectRevert(bytes calldata) external;
    function addr(uint256) external pure returns (address);
    function sign(uint256, bytes32) external pure returns (uint8, bytes32, bytes32);
    function signP256(uint256, bytes32) external pure returns (bytes32, bytes32);
    function publicKeyP256(uint256) external pure returns (uint256, uint256);
}

contract RecoveryTarget {
    uint256 public pings;

    function ping() external {
        pings += 1;
    }
}

/// @dev TEST-ONLY executor that forwards anything (a compromised executor).
contract RecoveryRogueExecutor is IERC7579Module {
    function onInstall(bytes calldata) external {}
    function onUninstall(bytes calldata) external {}

    function isModuleType(uint256 moduleTypeId) external pure returns (bool) {
        return moduleTypeId == MODULE_TYPE_EXECUTOR;
    }

    function run(address account, bytes calldata executionCalldata) external {
        IERC7579Execution(account).executeFromExecutor(bytes32(0), executionCalldata);
    }
}

/// @dev Anvil/Foundry-only. Keys are ephemeral Foundry test scalars, not secrets. Owner actions are
/// signed UserOperations through the official EntryPoint v0.8.0; the EntryPoint is never impersonated.
contract PrigenRecoverableAccountPrototypeTest is EntryPointV08Harness {
    VmRecovery private constant vm = VmRecovery(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 private constant OWNER_KEY = 0xA11CE;
    uint256 private constant NEW_OWNER_KEY = 0xB0B;
    uint256 private constant G1_KEY = 0x6A1;
    uint256 private constant G2_KEY = 0x6A2;
    uint256 private constant G3_P256_KEY = 0xBEEF;
    uint256 private constant P256_N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551;
    uint48 private constant DELAY = 2 days;
    string private constant AA24 = "AA24 signature error";

    PrigenAccountFactory private factory;
    PrigenAccountPolicyHook private hook;
    PrigenRecoverableAccountPrototype private account;
    RecoveryTarget private target;
    ERC7913P256Verifier private p256Verifier;
    bytes private ownerSigner;
    bytes private newOwnerSigner;
    bytes private g1;
    bytes private g2;
    bytes private g3;

    function setUp() public {
        vm.warp(1_800_000_000);
        _deployEntryPointV08();
        factory = new PrigenAccountFactory();
        hook = new PrigenAccountPolicyHook();
        target = new RecoveryTarget();
        p256Verifier = new ERC7913P256Verifier();
        ownerSigner = abi.encodePacked(vm.addr(OWNER_KEY));
        newOwnerSigner = abi.encodePacked(vm.addr(NEW_OWNER_KEY));
        g1 = abi.encodePacked(vm.addr(G1_KEY));
        g2 = abi.encodePacked(vm.addr(G2_KEY));
        (uint256 qx, uint256 qy) = vm.publicKeyP256(G3_P256_KEY);
        g3 = abi.encodePacked(address(p256Verifier), bytes32(qx), bytes32(qy));
        account = PrigenRecoverableAccountPrototype(payable(factory.createAccount(_config(), bytes32("salt"))));
        _fundAccount(address(account));
    }

    // ------------------------------------------------------------ helpers

    function _one(bytes memory a) private pure returns (bytes[] memory out) {
        out = new bytes[](1);
        out[0] = a;
    }

    function _two(bytes memory a, bytes memory b) private pure returns (bytes[] memory out) {
        out = new bytes[](2);
        out[0] = a;
        out[1] = b;
    }

    function _three(bytes memory a, bytes memory b, bytes memory c) private pure returns (bytes[] memory out) {
        out = new bytes[](3);
        out[0] = a;
        out[1] = b;
        out[2] = c;
    }

    function _config() private view returns (PrigenAccountFactory.AccountConfig memory config) {
        config.signers = _one(ownerSigner);
        config.threshold = 1;
        config.guardians = _three(g1, g2, g3);
        config.guardianThreshold = 2;
        config.recoveryDelay = DELAY;
        config.hook = address(hook);
    }

    function _ecdsa(uint256 key, bytes32 hash) private pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, hash);
        return abi.encodePacked(r, s, v);
    }

    function _p256(uint256 key, bytes32 hash) private pure returns (bytes memory) {
        (bytes32 r, bytes32 s) = vm.signP256(key, hash);
        if (uint256(s) > P256_N / 2) s = bytes32(P256_N - uint256(s));
        return abi.encodePacked(r, s);
    }

    function _opBy(uint256 key, bytes memory signer, bytes memory callData)
        private
        view
        returns (PackedUserOperation memory op)
    {
        bytes32 userOpHash;
        (op, userOpHash) = _draftUserOp(address(account), callData);
        op.signature = abi.encode(_one(signer), _one(_ecdsa(key, userOpHash)));
    }

    function _exec(address to, bytes memory data) private pure returns (bytes memory) {
        return abi.encodeCall(IERC7579Execution.execute, (bytes32(0), abi.encodePacked(to, uint256(0), data)));
    }

    function _ownerSelf(bytes memory data) private {
        _expectOpSuccess(_opBy(OWNER_KEY, ownerSigner, _exec(address(account), data)));
    }

    function _ownerSelfReverts(bytes memory data, bytes memory reason) private {
        _expectOpExecutionRevert(_opBy(OWNER_KEY, ownerSigner, _exec(address(account), data)), reason);
    }

    function _ping(uint256 key, bytes memory signer) private view returns (PackedUserOperation memory) {
        return _opBy(key, signer, _exec(address(target), abi.encodeCall(RecoveryTarget.ping, ())));
    }

    /// @dev Guardian approvals for (`signers`, `threshold`) at the account's current nonce, by g1 + g3 (ECDSA + P-256).
    function _approve(bytes[] memory signers, uint64 threshold)
        private
        view
        returns (bytes[] memory guardians, bytes[] memory sigs)
    {
        bytes32 digest = account.recoveryDigest(signers, threshold);
        guardians = _two(g1, g3);
        sigs = _two(_ecdsa(G1_KEY, digest), _p256(G3_P256_KEY, digest));
    }

    function _initiate(bytes[] memory signers, uint64 threshold) private {
        (bytes[] memory guardians, bytes[] memory sigs) = _approve(signers, threshold);
        account.initiateRecovery(signers, threshold, guardians, sigs);
    }

    // ------------------------------------------------------------- factory

    function test_factoryAddressIsDeterministicAndCommitsToTheConfig() public {
        PrigenAccountFactory.AccountConfig memory config = _config();
        require(factory.predictAddress(config, bytes32("salt")) == address(account), "PREDICTED");
        require(factory.createAccount(config, bytes32("salt")) == address(account), "IDEMPOTENT");
        require(factory.predictAddress(config, bytes32("other")) != address(account), "SALT_MATTERS");
        config.signers = _one(newOwnerSigner);
        // Same caller salt, different owner: a different address, so nobody can front-run the owner.
        require(factory.predictAddress(config, bytes32("salt")) != address(account), "OWNER_IN_ADDRESS");
        config.signers = _one(ownerSigner);
        config.hook = address(0);
        require(factory.predictAddress(config, bytes32("salt")) != address(account), "HOOK_IN_ADDRESS");

        require(account.hook() == address(hook), "HOOK_FROM_BLOCK_ZERO");
        require(account.isSigner(ownerSigner) && account.threshold() == 1, "OWNER_SET");
        require(account.guardianThreshold() == 2 && account.getGuardians().length == 3, "GUARDIANS");
        require(account.recoveryDelay() == DELAY, "DELAY");
        require(
            keccak256(bytes(account.accountId())) == keccak256("prigenfi.recoverable-account-prototype.0.3.0"), "ID"
        );
    }

    function test_counterfactualAccountDeploysThroughEntryPointInitCode() public {
        PrigenAccountFactory.AccountConfig memory config = _config();
        config.signers = _one(newOwnerSigner);
        address predicted = factory.predictAddress(config, bytes32("4337"));
        require(predicted.code.length == 0, "NOT_YET_DEPLOYED");
        _fundAccount(predicted);

        PackedUserOperation memory op;
        op.sender = predicted;
        op.nonce = 0;
        op.initCode = abi.encodePacked(
            address(factory), abi.encodeCall(PrigenAccountFactory.createAccount, (config, bytes32("4337")))
        );
        op.callData = _exec(address(target), abi.encodeCall(RecoveryTarget.ping, ()));
        op.accountGasLimits = bytes32((uint256(5_000_000) << 128) | uint256(1_000_000));
        op.preVerificationGas = 100_000;
        op.gasFees = bytes32((uint256(1 gwei) << 128) | uint256(1 gwei));
        bytes32 userOpHash = ENTRYPOINT_V08.getUserOpHash(op);
        op.signature = abi.encode(_one(newOwnerSigner), _one(_ecdsa(NEW_OWNER_KEY, userOpHash)));
        _expectOpSuccess(op);
        require(predicted.code.length > 0 && target.pings() == 1, "DEPLOYED_AND_EXECUTED");
        require(PrigenRecoverableAccountPrototype(payable(predicted)).hook() == address(hook), "HOOKED");
    }

    function test_factoryRefusesOtherChains() public {
        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(PrigenAccountFactory.PrigenFactoryChainNotAllowed.selector, 1));
        factory.createAccount(_config(), bytes32("mainnet"));
    }

    // ------------------------------------------------------- recovery flow

    function test_guardianRecoveryAfterDelayReplacesTheOwner() public {
        _initiate(_one(newOwnerSigner), 1);
        (PrigenRecoverableAccountPrototype.PendingRecovery memory pending,) = account.pendingRecovery();
        require(pending.executeAfter == block.timestamp + DELAY, "DELAY_SET");

        // Nothing changes during the delay.
        vm.expectRevert(
            abi.encodeWithSelector(
                PrigenRecoverableAccountPrototype.PrigenRecoveryNotReady.selector, pending.executeAfter
            )
        );
        account.executeRecovery();
        vm.warp(block.timestamp + DELAY - 1);
        vm.expectRevert(
            abi.encodeWithSelector(
                PrigenRecoverableAccountPrototype.PrigenRecoveryNotReady.selector, pending.executeAfter
            )
        );
        account.executeRecovery();
        _expectOpSuccess(_ping(OWNER_KEY, ownerSigner));

        vm.warp(block.timestamp + 1);
        account.executeRecovery(); // anyone may finish it
        require(account.isSigner(newOwnerSigner) && !account.isSigner(ownerSigner), "OWNER_REPLACED");
        require(account.threshold() == 1 && account.getSignerCount() == 1, "THRESHOLD_REACHABLE");
        _expectValidationError(_ping(OWNER_KEY, ownerSigner), AA24);
        _expectOpSuccess(_ping(NEW_OWNER_KEY, newOwnerSigner));
        require(target.pings() == 2, "PINGS");
        vm.expectRevert(abi.encodeWithSelector(PrigenRecoverableAccountPrototype.PrigenNoPendingRecovery.selector));
        account.executeRecovery();
    }

    function test_ownerCancelsDuringDelayAndApprovalsCannotBeReplayed() public {
        bytes[] memory signers = _one(newOwnerSigner);
        (bytes[] memory guardians, bytes[] memory sigs) = _approve(signers, 1);
        account.initiateRecovery(signers, 1, guardians, sigs);
        _ownerSelf(abi.encodeCall(PrigenRecoverableAccountPrototype.cancelRecovery, ()));
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(abi.encodeWithSelector(PrigenRecoverableAccountPrototype.PrigenNoPendingRecovery.selector));
        account.executeRecovery();
        // The cancelled approvals were bound to the consumed nonce.
        vm.expectRevert(abi.encodeWithSelector(PrigenRecoverableAccountPrototype.PrigenRecoveryUnauthorized.selector));
        account.initiateRecovery(signers, 1, guardians, sigs);
        require(account.isSigner(ownerSigner) && !account.isSigner(newOwnerSigner), "OWNER_KEPT");
        // Cancelling with nothing pending is an error, not a silent success.
        _ownerSelfReverts(
            abi.encodeCall(PrigenRecoverableAccountPrototype.cancelRecovery, ()),
            abi.encodeWithSelector(PrigenRecoverableAccountPrototype.PrigenNoPendingRecovery.selector)
        );
    }

    function test_outsidersAndExecutorsCannotCancelOrReconfigure() public {
        _initiate(_one(newOwnerSigner), 1);
        vm.prank(address(0xBAD0));
        vm.expectRevert(abi.encodeWithSelector(Account.AccountUnauthorized.selector, address(0xBAD0)));
        account.cancelRecovery();
        // A guardian is not the owner either.
        vm.prank(vm.addr(G1_KEY));
        vm.expectRevert(abi.encodeWithSelector(Account.AccountUnauthorized.selector, vm.addr(G1_KEY)));
        account.setGuardians(_one(g1), 1);

        // An installed executor cannot self-call cancelRecovery/setGuardians: the policy hook denies it.
        RecoveryRogueExecutor rogue = new RecoveryRogueExecutor();
        _ownerSelf(abi.encodeCall(IERC7579ModuleConfig.installModule, (MODULE_TYPE_EXECUTOR, address(rogue), "")));
        vm.expectRevert(abi.encodeWithSelector(PrigenAccountPolicyHook.PolicySelfTargetForbidden.selector));
        rogue.run(
            address(account),
            abi.encodePacked(
                address(account), uint256(0), abi.encodeCall(PrigenRecoverableAccountPrototype.cancelRecovery, ())
            )
        );
        (PrigenRecoverableAccountPrototype.PendingRecovery memory pending,) = account.pendingRecovery();
        require(pending.executeAfter != 0, "STILL_PENDING");
    }

    function test_guardianQuorumAndSignatureChecks() public {
        bytes[] memory signers = _one(newOwnerSigner);
        bytes32 digest = account.recoveryDigest(signers, 1);
        bytes memory unauthorized =
            abi.encodeWithSelector(PrigenRecoverableAccountPrototype.PrigenRecoveryUnauthorized.selector);

        // One guardian is below the threshold.
        vm.expectRevert(unauthorized);
        account.initiateRecovery(signers, 1, _one(g1), _one(_ecdsa(G1_KEY, digest)));
        // The same guardian twice does not count as two.
        vm.expectRevert(unauthorized);
        account.initiateRecovery(signers, 1, _two(g1, g1), _two(_ecdsa(G1_KEY, digest), _ecdsa(G1_KEY, digest)));
        // A non-guardian key.
        bytes memory stranger = abi.encodePacked(vm.addr(0x5757));
        vm.expectRevert(unauthorized);
        account.initiateRecovery(signers, 1, _two(g1, stranger), _two(_ecdsa(G1_KEY, digest), _ecdsa(0x5757, digest)));
        // A guardian claiming with someone else's signature.
        vm.expectRevert(unauthorized);
        account.initiateRecovery(signers, 1, _two(g1, g2), _two(_ecdsa(G1_KEY, digest), _ecdsa(G1_KEY, digest)));
        // Valid signatures over a DIFFERENT request.
        bytes32 otherDigest = account.recoveryDigest(_one(abi.encodePacked(vm.addr(0x5757))), 1);
        vm.expectRevert(unauthorized);
        account.initiateRecovery(
            signers, 1, _two(g1, g2), _two(_ecdsa(G1_KEY, otherDigest), _ecdsa(G2_KEY, otherDigest))
        );
        // Raw (non-EIP-712) signatures over the struct hash are refused.
        vm.expectRevert(unauthorized);
        account.initiateRecovery(
            signers, 1, _two(g1, g2), _two(_ecdsa(G1_KEY, keccak256("raw")), _ecdsa(G2_KEY, keccak256("raw")))
        );
        // A recovery digest for a sibling account (same guardians) does not work here.
        PrigenAccountFactory.AccountConfig memory config = _config();
        PrigenRecoverableAccountPrototype sibling =
            PrigenRecoverableAccountPrototype(payable(factory.createAccount(config, bytes32("sibling"))));
        bytes32 siblingDigest = sibling.recoveryDigest(signers, 1);
        vm.expectRevert(unauthorized);
        account.initiateRecovery(
            signers, 1, _two(g1, g2), _two(_ecdsa(G1_KEY, siblingDigest), _ecdsa(G2_KEY, siblingDigest))
        );
        // ECDSA + ECDSA quorum works too.
        account.initiateRecovery(signers, 1, _two(g1, g2), _two(_ecdsa(G1_KEY, digest), _ecdsa(G2_KEY, digest)));
        // Only one recovery at a time.
        (bytes[] memory guardians, bytes[] memory sigs) = _approve(signers, 1);
        vm.expectRevert(abi.encodeWithSelector(PrigenRecoverableAccountPrototype.PrigenRecoveryPending.selector));
        account.initiateRecovery(signers, 1, guardians, sigs);
    }

    function test_recoveryRequestMustKeepTheThresholdReachable() public {
        bytes memory invalid =
            abi.encodeWithSelector(PrigenRecoverableAccountPrototype.PrigenInvalidRecoveryRequest.selector);
        (bytes[] memory guardians, bytes[] memory sigs) = _approve(_one(newOwnerSigner), 2);
        vm.expectRevert(invalid);
        account.initiateRecovery(_one(newOwnerSigner), 2, guardians, sigs); // 2-of-1
        (guardians, sigs) = _approve(_one(newOwnerSigner), 0);
        vm.expectRevert(invalid);
        account.initiateRecovery(_one(newOwnerSigner), 0, guardians, sigs);
        bytes[] memory empty = new bytes[](0);
        (guardians, sigs) = _approve(empty, 1);
        vm.expectRevert(invalid);
        account.initiateRecovery(empty, 1, guardians, sigs);
        (guardians, sigs) = _approve(_two(newOwnerSigner, newOwnerSigner), 2);
        vm.expectRevert(invalid);
        account.initiateRecovery(_two(newOwnerSigner, newOwnerSigner), 2, guardians, sigs); // duplicate
        bytes memory unsafe = abi.encodePacked(address(0x04));
        (guardians, sigs) = _approve(_one(unsafe), 1);
        vm.expectRevert(abi.encodeWithSelector(PrigenAgileAccountPrototype.PrigenUnsafeSigner.selector, unsafe));
        account.initiateRecovery(_one(unsafe), 1, guardians, sigs);
        bytes[] memory many = new bytes[](17);
        for (uint256 i = 0; i < many.length; ++i) {
            many[i] = abi.encodePacked(address(uint160(0x10000 + i)));
        }
        (guardians, sigs) = _approve(many, 1);
        vm.expectRevert(invalid);
        account.initiateRecovery(many, 1, guardians, sigs);
    }

    function test_recoveryIntoAMultiSignerSetAtTheCapAndOverlappingSigners() public {
        // Grow the owner set to the cap (16), then recover into 16 different signers, 2-of-16.
        bytes[] memory extra = new bytes[](15);
        for (uint256 i = 0; i < extra.length; ++i) {
            extra[i] = abi.encodePacked(address(uint160(0x20000 + i)));
        }
        _ownerSelf(abi.encodeCall(PrigenAgileAccountPrototype.addSigners, (extra)));
        _ownerSelf(abi.encodeCall(PrigenAgileAccountPrototype.setThreshold, (3)));
        bytes[] memory next = new bytes[](16);
        next[0] = newOwnerSigner;
        next[1] = extra[0]; // overlap is kept, not removed and re-added
        for (uint256 i = 2; i < next.length; ++i) {
            next[i] = abi.encodePacked(address(uint160(0x30000 + i)));
        }
        _initiate(next, 2);
        vm.warp(block.timestamp + DELAY);
        account.executeRecovery();
        require(account.getSignerCount() == 16 && account.threshold() == 2, "CAPPED_SET");
        require(account.isSigner(newOwnerSigner) && account.isSigner(extra[0]), "NEW_AND_OVERLAP");
        require(!account.isSigner(ownerSigner) && !account.isSigner(extra[1]), "OLD_REMOVED");
    }

    // ------------------------------------------------------ guardian config

    function test_guardianConfigurationKeepsTheGuardianThresholdReachable() public {
        bytes memory invalid = abi.encodeWithSelector(PrigenRecoverableAccountPrototype.PrigenInvalidGuardians.selector);
        _ownerSelfReverts(abi.encodeCall(PrigenRecoverableAccountPrototype.setGuardians, (_one(g1), 2)), invalid);
        _ownerSelfReverts(abi.encodeCall(PrigenRecoverableAccountPrototype.setGuardians, (_one(g1), 0)), invalid);
        _ownerSelfReverts(abi.encodeCall(PrigenRecoverableAccountPrototype.setGuardians, (_two(g1, g1), 1)), invalid);
        bytes memory self = abi.encodePacked(address(account));
        _ownerSelfReverts(
            abi.encodeCall(PrigenRecoverableAccountPrototype.setGuardians, (_one(self), 1)),
            abi.encodeWithSelector(PrigenAgileAccountPrototype.PrigenUnsafeSigner.selector, self)
        );
        _ownerSelfReverts(
            abi.encodeCall(PrigenRecoverableAccountPrototype.setRecoveryDelay, (1 hours)),
            abi.encodeWithSelector(PrigenRecoverableAccountPrototype.PrigenInvalidRecoveryDelay.selector, 1 hours)
        );
        _ownerSelfReverts(
            abi.encodeCall(PrigenRecoverableAccountPrototype.setRecoveryDelay, (31 days)),
            abi.encodeWithSelector(PrigenRecoverableAccountPrototype.PrigenInvalidRecoveryDelay.selector, 31 days)
        );

        // Changing guardians cancels a pending recovery and voids unsubmitted approvals.
        bytes[] memory signers = _one(newOwnerSigner);
        _initiate(signers, 1);
        // Approvals signed for the next nonce but not yet submitted.
        (bytes[] memory guardians, bytes[] memory sigs) = _approve(signers, 1);
        _ownerSelf(abi.encodeCall(PrigenRecoverableAccountPrototype.setGuardians, (_three(g1, g2, g3), 2)));
        (PrigenRecoverableAccountPrototype.PendingRecovery memory pending,) = account.pendingRecovery();
        require(pending.executeAfter == 0, "CANCELLED_BY_GUARDIAN_CHANGE");
        vm.expectRevert(abi.encodeWithSelector(PrigenRecoverableAccountPrototype.PrigenRecoveryUnauthorized.selector));
        account.initiateRecovery(signers, 1, guardians, sigs);

        // Disabling recovery: empty set, threshold 0.
        _ownerSelf(abi.encodeCall(PrigenRecoverableAccountPrototype.setGuardians, (new bytes[](0), 0)));
        (guardians, sigs) = _approve(signers, 1);
        vm.expectRevert(abi.encodeWithSelector(PrigenRecoverableAccountPrototype.PrigenRecoveryDisabled.selector));
        account.initiateRecovery(signers, 1, guardians, sigs);
    }

    function test_constructorValidation() public {
        bytes[] memory none = new bytes[](0);
        vm.expectRevert(
            abi.encodeWithSelector(PrigenRecoverableAccountPrototype.PrigenInvalidRecoveryDelay.selector, uint48(0))
        );
        new PrigenRecoverableAccountPrototype(_one(ownerSigner), 1, none, 0, 0, address(0));
        vm.expectRevert(abi.encodeWithSelector(PrigenRecoverableAccountPrototype.PrigenInvalidGuardians.selector));
        new PrigenRecoverableAccountPrototype(_one(ownerSigner), 1, _one(g1), 2, DELAY, address(0));
        vm.expectRevert(
            abi.encodeWithSelector(MultiSignerERC7913.MultiSignerERC7913UnreachableThreshold.selector, 1, 2)
        );
        new PrigenRecoverableAccountPrototype(_one(ownerSigner), 2, none, 0, DELAY, address(0));
        PrigenRecoverableAccountPrototype bare =
            new PrigenRecoverableAccountPrototype(_one(ownerSigner), 1, none, 0, DELAY, address(0));
        require(bare.hook() == address(0) && bare.guardianThreshold() == 0, "NO_HOOK_NO_GUARDIANS");
    }
}
