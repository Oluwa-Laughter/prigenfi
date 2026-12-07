// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {PrigenAgileAccountPrototype} from "../src/accounts/PrigenAgileAccountPrototype.sol";
import {PrigenRecoverableAccountPrototype} from "../src/accounts/PrigenRecoverableAccountPrototype.sol";
import {PrigenAccountPolicyHook} from "../src/accounts/PrigenAccountPolicyHook.sol";
import {SessionCallExecutor} from "../src/accounts/SessionCallExecutor.sol";
import {EntryPointV08Harness} from "./helpers/EntryPointV08Harness.sol";
import {
    IERC7579Execution,
    IERC7579Module,
    IERC7579ModuleConfig,
    Execution,
    MODULE_TYPE_EXECUTOR,
    MODULE_TYPE_HOOK
} from "@openzeppelin/contracts/interfaces/draft-IERC7579.sol";
import {ERC4337Utils} from "@openzeppelin/contracts/account/utils/draft-ERC4337Utils.sol";
import {PackedUserOperation} from "@openzeppelin/contracts/interfaces/draft-IERC4337.sol";

interface VmHook {
    function prank(address) external;
    function warp(uint256) external;
    function expectRevert(bytes calldata) external;
    function addr(uint256) external pure returns (address);
    function sign(uint256, bytes32) external pure returns (uint8, bytes32, bytes32);
}

contract HookTarget {
    uint256 public pings;
    uint256 public received;

    function ping() external {
        pings += 1;
    }

    /// @dev Shaped like a token approval; used to prove the selector, not the target, is refused.
    function approve(address, uint256) external pure returns (bool) {
        return true;
    }

    receive() external payable {
        received += msg.value;
    }
}

/// @dev TEST-ONLY model of a compromised or buggy executor: forwards any mode and payload.
contract RogueExecutor is IERC7579Module {
    function onInstall(bytes calldata) external {}
    function onUninstall(bytes calldata) external {}

    function isModuleType(uint256 moduleTypeId) external pure returns (bool) {
        return moduleTypeId == MODULE_TYPE_EXECUTOR;
    }

    function run(address account, bytes32 mode, bytes calldata executionCalldata) external returns (bytes[] memory) {
        return IERC7579Execution(account).executeFromExecutor(mode, executionCalldata);
    }
}

/// @dev Anvil/Foundry-only. Owner actions are signed UserOperations through the official
/// EntryPoint v0.8.0; keys are ephemeral Foundry test scalars.
contract PrigenAccountPolicyHookTest is EntryPointV08Harness {
    VmHook private constant vm = VmHook(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 private constant OWNER_KEY = 0xA11CE;
    address private constant AGENT = address(0xA6E47);
    bytes32 private constant SINGLE = bytes32(0);
    bytes32 private constant BATCH = bytes32(uint256(0x01) << 248);
    bytes32 private constant TRY_SINGLE = bytes32(uint256(0x0001) << 240);
    bytes32 private constant DELEGATE = bytes32(uint256(0xff) << 248);
    bytes32 private constant STATIC = bytes32(uint256(0xfe) << 248);

    PrigenAgileAccountPrototype private account;
    PrigenAccountPolicyHook private hook;
    RogueExecutor private rogue;
    SessionCallExecutor private sessions;
    HookTarget private target;
    bytes private ownerSigner;

    function setUp() public {
        vm.warp(1_800_000_000);
        _deployEntryPointV08();
        ownerSigner = abi.encodePacked(vm.addr(OWNER_KEY));
        bytes[] memory signers = new bytes[](1);
        signers[0] = ownerSigner;
        account = new PrigenAgileAccountPrototype(signers, 1);
        _fundAccount(address(account));
        hook = new PrigenAccountPolicyHook();
        rogue = new RogueExecutor();
        sessions = new SessionCallExecutor();
        target = new HookTarget();
        _ownerSelf(abi.encodeCall(IERC7579ModuleConfig.installModule, (MODULE_TYPE_HOOK, address(hook), "")));
        _ownerSelf(abi.encodeCall(IERC7579ModuleConfig.installModule, (MODULE_TYPE_EXECUTOR, address(rogue), "")));
        _ownerSelf(abi.encodeCall(IERC7579ModuleConfig.installModule, (MODULE_TYPE_EXECUTOR, address(sessions), "")));
    }

    // ------------------------------------------------------------ helpers

    function _ownerOp(bytes memory callData) private view returns (PackedUserOperation memory op) {
        bytes32 userOpHash;
        (op, userOpHash) = _draftUserOp(address(account), callData);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_KEY, userOpHash);
        bytes[] memory signers = new bytes[](1);
        signers[0] = ownerSigner;
        bytes[] memory sigs = new bytes[](1);
        sigs[0] = abi.encodePacked(r, s, v);
        op.signature = abi.encode(signers, sigs);
    }

    function _execMode(bytes32 mode, bytes memory payload) private pure returns (bytes memory) {
        return abi.encodeCall(IERC7579Execution.execute, (mode, payload));
    }

    function _ownerSelf(bytes memory data) private {
        _expectOpSuccess(_ownerOp(_execMode(SINGLE, abi.encodePacked(address(account), uint256(0), data))));
    }

    function _single(address to, uint256 value, bytes memory data) private pure returns (bytes memory) {
        return abi.encodePacked(to, value, data);
    }

    /// @dev Runs the rogue executor and requires the exact revert.
    function _rogueReverts(bytes32 mode, bytes memory payload, bytes memory reason) private {
        vm.expectRevert(reason);
        rogue.run(address(account), mode, payload);
    }

    function _forbidden(address to, bytes4 selector) private pure returns (bytes memory) {
        return abi.encodeWithSelector(PrigenAccountPolicyHook.PolicyForbiddenSelector.selector, to, selector);
    }

    // ------------------------------------------------------------ positives

    function test_executorCanStillMakeAnOrdinaryCall() public {
        rogue.run(address(account), SINGLE, _single(address(target), 0, abi.encodeCall(HookTarget.ping, ())));
        Execution[] memory batch = new Execution[](2);
        batch[0] = Execution(address(target), 0, abi.encodeCall(HookTarget.ping, ()));
        batch[1] = Execution(address(target), 0, abi.encodeCall(HookTarget.ping, ()));
        rogue.run(address(account), BATCH, abi.encode(batch));
        require(target.pings() == 3, "THREE_PINGS");
    }

    function test_ownerPathKeepsSignerManagementTokenApprovalAndValue() public {
        bytes[] memory extra = new bytes[](1);
        extra[0] = abi.encodePacked(address(0xBEEF01));
        _ownerSelf(abi.encodeCall(PrigenAgileAccountPrototype.addSigners, (extra)));
        require(account.isSigner(extra[0]), "OWNER_ADDED_SIGNER");
        _expectOpSuccess(
            _ownerOp(
                _execMode(
                    SINGLE, _single(address(target), 0, abi.encodeCall(HookTarget.approve, (address(1), uint256(5))))
                )
            )
        );
        _expectOpSuccess(_ownerOp(_execMode(SINGLE, _single(address(target), 1 wei, ""))));
        require(target.received() == 1 wei, "OWNER_VALUE");
    }

    function test_ownerDelegatecallIsDeniedByAccountAndHook() public {
        _expectOpExecutionRevert(
            _ownerOp(_execMode(DELEGATE, abi.encodePacked(address(target), bytes("")))),
            abi.encodeWithSelector(PrigenAgileAccountPrototype.PrigenDelegatecallForbidden.selector)
        );
        // The hook refuses it on its own as well (defence in depth for accounts without the check).
        vm.prank(address(account));
        vm.expectRevert(
            abi.encodeWithSelector(PrigenAccountPolicyHook.PolicyUnsupportedCallType.selector, bytes1(0xff))
        );
        hook.preCheck(address(ENTRYPOINT_V08), 0, _execMode(DELEGATE, abi.encodePacked(address(target), bytes(""))));
    }

    // ------------------------------------------------- executor: call types

    function test_executorDelegatecallAndUnknownCallTypesDenied() public {
        // The account rejects delegatecall before the hook runs; the hook rejects it too (below).
        _rogueReverts(
            DELEGATE,
            abi.encodePacked(address(target), bytes("")),
            abi.encodeWithSelector(PrigenAgileAccountPrototype.PrigenDelegatecallForbidden.selector)
        );
        bytes memory data = abi.encodeCall(
            IERC7579Execution.executeFromExecutor, (DELEGATE, abi.encodePacked(address(target), bytes("")))
        );
        vm.prank(address(account));
        vm.expectRevert(
            abi.encodeWithSelector(PrigenAccountPolicyHook.PolicyUnsupportedCallType.selector, bytes1(0xff))
        );
        hook.preCheck(address(rogue), 0, data);
        _rogueReverts(
            STATIC,
            _single(address(target), 0, abi.encodeCall(HookTarget.ping, ())),
            abi.encodeWithSelector(PrigenAccountPolicyHook.PolicyUnsupportedCallType.selector, bytes1(0xfe))
        );
    }

    // ------------------------------------------- executor: self + authority

    function test_executorCannotTargetTheAccountOnAnyPath() public {
        bytes[] memory extra = new bytes[](1);
        extra[0] = abi.encodePacked(address(0xBEEF01));
        bytes memory addSigners = abi.encodeCall(PrigenAgileAccountPrototype.addSigners, (extra));
        bytes memory selfDenied = abi.encodeWithSelector(PrigenAccountPolicyHook.PolicySelfTargetForbidden.selector);
        _rogueReverts(SINGLE, _single(address(account), 0, addSigners), selfDenied);
        _rogueReverts(TRY_SINGLE, _single(address(account), 0, addSigners), selfDenied);

        Execution[] memory batch = new Execution[](2);
        batch[0] = Execution(address(target), 0, abi.encodeCall(HookTarget.ping, ()));
        batch[1] = Execution(address(account), 0, addSigners);
        _rogueReverts(BATCH, abi.encode(batch), selfDenied);
        _rogueReverts(
            SINGLE,
            _single(
                address(account),
                0,
                abi.encodeCall(IERC7579ModuleConfig.uninstallModule, (MODULE_TYPE_HOOK, address(hook), ""))
            ),
            selfDenied
        );
        _rogueReverts(
            SINGLE,
            _single(address(account), 0, abi.encodeCall(IERC7579Execution.execute, (SINGLE, bytes("")))),
            selfDenied
        );
        require(target.pings() == 0 && !account.isSigner(extra[0]), "NOTHING_RAN");
        require(account.hook() == address(hook), "HOOK_STILL_INSTALLED");
    }

    function test_executorCannotReconfigureModulesOrTheEntryPoint() public {
        bytes memory grant = abi.encodeCall(
            SessionCallExecutor.grantSession,
            (
                AGENT,
                address(target),
                HookTarget.ping.selector,
                uint48(block.timestamp),
                uint48(block.timestamp + 1 hours),
                1
            )
        );
        // Another installed executor, this hook, and a module that is not installed here.
        _rogueReverts(
            SINGLE,
            _single(address(sessions), 0, grant),
            abi.encodeWithSelector(PrigenAccountPolicyHook.PolicyModuleTargetForbidden.selector, address(sessions))
        );
        _rogueReverts(
            SINGLE,
            _single(address(hook), 0, abi.encodeCall(PrigenAccountPolicyHook.onUninstall, (""))),
            abi.encodeWithSelector(PrigenAccountPolicyHook.PolicyModuleTargetForbidden.selector, address(hook))
        );
        SessionCallExecutor foreign = new SessionCallExecutor();
        _rogueReverts(
            SINGLE,
            _single(address(foreign), 0, grant),
            abi.encodeWithSelector(PrigenAccountPolicyHook.PolicyModuleTargetForbidden.selector, address(foreign))
        );
        _rogueReverts(
            SINGLE,
            _single(address(ENTRYPOINT_V08), 0, abi.encodeWithSelector(bytes4(0x205c2878), address(AGENT), uint256(1))),
            abi.encodeWithSelector(
                PrigenAccountPolicyHook.PolicyEntryPointTargetForbidden.selector, address(ENTRYPOINT_V08)
            )
        );
        _rogueReverts(
            SINGLE,
            _single(address(ERC4337Utils.ENTRYPOINT_V09), 0, abi.encodeCall(HookTarget.ping, ())),
            abi.encodeWithSelector(
                PrigenAccountPolicyHook.PolicyEntryPointTargetForbidden.selector, address(ERC4337Utils.ENTRYPOINT_V09)
            )
        );
    }

    // ------------------------------------------ executor: value + selectors

    function test_executorCannotMoveNativeValue() public {
        _rogueReverts(
            SINGLE,
            _single(address(target), 1, ""),
            abi.encodeWithSelector(PrigenAccountPolicyHook.PolicyNativeValueForbidden.selector, address(target), 1)
        );
        Execution[] memory batch = new Execution[](1);
        batch[0] = Execution(address(target), 1 ether, abi.encodeCall(HookTarget.ping, ()));
        _rogueReverts(
            BATCH,
            abi.encode(batch),
            abi.encodeWithSelector(
                PrigenAccountPolicyHook.PolicyNativeValueForbidden.selector, address(target), 1 ether
            )
        );
        _rogueReverts(
            SINGLE,
            _single(address(target), 0, hex"01"),
            abi.encodeWithSelector(PrigenAccountPolicyHook.PolicyMissingSelector.selector, address(target))
        );
    }

    function test_executorCannotCallForbiddenSelectorsOnAnyTargetOrPath() public {
        bytes4[8] memory denied = [
            bytes4(0x095ea7b3), // approve
            bytes4(0xa9059cbb), // transfer
            bytes4(0xd4febb96), // setOperator (ERC-7984)
            bytes4(0xeb3155b5), // confidentialTransferFrom
            bytes4(0x96d4110b), // addSigners
            bytes4(0x56f368d5), // rotateSigner
            bytes4(0xc09a1acb), // setGuardians
            bytes4(0x0ba234d6) // cancelRecovery
        ];
        for (uint256 i = 0; i < denied.length; ++i) {
            bytes memory data = abi.encodePacked(denied[i], uint256(0), uint256(0));
            _rogueReverts(SINGLE, _single(address(target), 0, data), _forbidden(address(target), denied[i]));
            _rogueReverts(TRY_SINGLE, _single(address(target), 0, data), _forbidden(address(target), denied[i]));
            Execution[] memory batch = new Execution[](2);
            batch[0] = Execution(address(target), 0, abi.encodeCall(HookTarget.ping, ()));
            batch[1] = Execution(address(target), 0, data);
            _rogueReverts(BATCH, abi.encode(batch), _forbidden(address(target), denied[i]));
        }
        require(target.pings() == 0, "NO_PARTIAL_BATCH");
    }

    /// @dev The SessionCallExecutor lets an owner grant a session on a module or with a signer-management
    /// selector on a third contract; the hook still blocks the call at execution time.
    function test_hookBlocksWhatAnOwnerGrantedSessionWouldOtherwiseAllow() public {
        uint48 until = uint48(block.timestamp + 1 hours);
        // A session whose target is another installed executor would let the agent drive that executor.
        _ownerGrant(address(rogue), RogueExecutor.run.selector, until);
        bytes32 first = keccak256(abi.encode(block.chainid, address(sessions), address(account), uint64(0), uint256(1)));
        vm.prank(AGENT);
        vm.expectRevert(
            abi.encodeWithSelector(PrigenAccountPolicyHook.PolicyModuleTargetForbidden.selector, address(rogue))
        );
        sessions.executeSession(
            address(account), first, abi.encodeCall(RogueExecutor.run, (address(account), SINGLE, bytes("")))
        );

        PrigenAgileAccountPrototype other = new PrigenAgileAccountPrototype(_one(ownerSigner), 1);
        _ownerGrant(address(other), PrigenAgileAccountPrototype.rotateSigner.selector, until);
        bytes32 second =
            keccak256(abi.encode(block.chainid, address(sessions), address(account), uint64(0), uint256(2)));
        vm.prank(AGENT);
        vm.expectRevert(_forbidden(address(other), PrigenAgileAccountPrototype.rotateSigner.selector));
        sessions.executeSession(
            address(account),
            second,
            abi.encodeCall(PrigenAgileAccountPrototype.rotateSigner, (ownerSigner, ownerSigner))
        );
    }

    function _ownerGrant(address to, bytes4 selector, uint48 until) private {
        _expectOpSuccess(
            _ownerOp(
                _execMode(
                    SINGLE,
                    _single(
                        address(sessions),
                        0,
                        abi.encodeCall(
                            SessionCallExecutor.grantSession, (AGENT, to, selector, uint48(block.timestamp), until, 1)
                        )
                    )
                )
            )
        );
    }

    function _one(bytes memory a) private pure returns (bytes[] memory out) {
        out = new bytes[](1);
        out[0] = a;
    }

    function test_ownerCanUninstallTheHookExecutorCannot() public {
        _ownerSelf(abi.encodeCall(IERC7579ModuleConfig.uninstallModule, (MODULE_TYPE_HOOK, address(hook), "")));
        require(account.hook() == address(0), "OWNER_UNINSTALLED");
        // Without the hook, the rogue executor's self-call goes through: the hook is what stops it.
        bytes[] memory extra = _one(abi.encodePacked(address(0xBEEF01)));
        rogue.run(
            address(account),
            SINGLE,
            _single(address(account), 0, abi.encodeCall(PrigenAgileAccountPrototype.addSigners, (extra)))
        );
        require(account.isSigner(extra[0]), "UNHOOKED_ACCOUNT_IS_EXPOSED");
    }

    // ------------------------------------------------------------- selectors

    function test_recoverySelectorsMatchTheAccount() public view {
        require(hook.isForbiddenSelector(PrigenRecoverableAccountPrototype.setGuardians.selector), "SET_GUARDIANS");
        require(hook.isForbiddenSelector(PrigenRecoverableAccountPrototype.setRecoveryDelay.selector), "SET_DELAY");
        require(hook.isForbiddenSelector(PrigenRecoverableAccountPrototype.cancelRecovery.selector), "CANCEL");
        require(hook.isForbiddenSelector(PrigenAgileAccountPrototype.addSigners.selector), "ADD");
        require(hook.isForbiddenSelector(PrigenAgileAccountPrototype.removeSigners.selector), "REMOVE");
        require(hook.isForbiddenSelector(PrigenAgileAccountPrototype.setThreshold.selector), "THRESHOLD");
        require(hook.isForbiddenSelector(PrigenAgileAccountPrototype.rotateSigner.selector), "ROTATE");
        require(hook.isForbiddenSelector(IERC7579ModuleConfig.installModule.selector), "INSTALL");
        require(hook.isForbiddenSelector(IERC7579Execution.executeFromExecutor.selector), "EXEC_FROM_EXECUTOR");
        require(!hook.isForbiddenSelector(bytes4(keccak256("join(address,bytes32,bytes)"))), "JOIN_ALLOWED");
        require(hook.isModuleType(MODULE_TYPE_HOOK) && !hook.isModuleType(MODULE_TYPE_EXECUTOR), "HOOK_TYPE");
    }

    function testFuzz_hookDenyListIsASupersetOfTheSessionExecutor(bytes4 selector) public view {
        if (sessions.isForbiddenSelector(selector)) require(hook.isForbiddenSelector(selector), "SUPERSET");
    }

    function testFuzz_onlyNonForbiddenSelectorsReachAnOrdinaryTarget(bytes4 selector) public {
        bytes memory data = abi.encodePacked(selector, uint256(0));
        if (hook.isForbiddenSelector(selector)) {
            _rogueReverts(SINGLE, _single(address(target), 0, data), _forbidden(address(target), selector));
        } else {
            // HookTarget has no fallback for unknown selectors: the call reverts in the target, not the hook.
            (bool ok, bytes memory ret) = address(rogue)
                .call(abi.encodeCall(RogueExecutor.run, (address(account), SINGLE, _single(address(target), 0, data))));
            if (!ok) require(bytes4(ret) != PrigenAccountPolicyHook.PolicyForbiddenSelector.selector, "NOT_THE_HOOK");
        }
    }
}
