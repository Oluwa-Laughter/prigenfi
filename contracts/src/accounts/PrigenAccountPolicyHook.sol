// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {
    IERC7579Hook,
    IERC7579ModuleConfig,
    MODULE_TYPE_VALIDATOR,
    MODULE_TYPE_EXECUTOR,
    MODULE_TYPE_HOOK,
    Execution
} from "@openzeppelin/contracts/interfaces/draft-IERC7579.sol";
import {IERC7579Execution} from "@openzeppelin/contracts/interfaces/draft-IERC7579.sol";
import {ERC4337Utils} from "@openzeppelin/contracts/account/utils/draft-ERC4337Utils.sol";
import {ERC7579Utils, CallType} from "@openzeppelin/contracts/account/utils/draft-ERC7579Utils.sol";

/// @dev The one account view the hook reads back; `Account.entryPoint()` in OpenZeppelin 5.6.1.
interface IPrigenEntryPointView {
    function entryPoint() external view returns (address);
}

/**
 * @title Account-wide execution policy hook PROTOTYPE (Anvil-only, UNAUDITED)
 * @notice ERC-7579 hook module for `PrigenAgileAccountPrototype` and its successors. The
 * account calls `preCheck` before every `execute`, `executeFromExecutor`, module
 * (un)install and fallback. The hook is stateless: the policy is fixed in code and is
 * the same for every account and every executor.
 *
 * Executor path (`executeFromExecutor`, any installed executor, any exec type, every
 * call of a batch) — denied, before anything runs:
 * - every call type except single and batch (delegatecall and unknown types);
 * - native value;
 * - the account itself as target (so no signer management, module (un)install,
 *   recovery or nested `execute` through a self-call);
 * - the ERC-4337 EntryPoint as target (stake/deposit withdrawal);
 * - any ERC-7579 module as target (this hook, other executors, validators), so one
 *   executor cannot reconfigure another one in the account's name;
 * - calldata shorter than a selector, and the forbidden selector set below.
 *
 * Owner path (`execute`, reachable only from the EntryPoint or the account itself):
 * delegatecall is denied; everything else is the owner's decision. Token approvals,
 * ERC-7984 operator grants and signer management stay possible for the owner.
 *
 * Limits: the selector deny-list is not exhaustive (a non-standard token function can
 * still move value), the module probe trusts modules to implement `isModuleType`, and
 * a fallback handler is not inspected. Pair the hook with executors that pin their own
 * target and selector (`SessionCallExecutor`, `ConfidentialVaultDepositExecutor`).
 */
contract PrigenAccountPolicyHook is IERC7579Hook {
    /// @dev Gas for each module-type probe; enough for a pure `isModuleType`, too little for a gas grief.
    uint256 private constant PROBE_GAS = 30_000;

    error PolicyUnsupportedCallType(bytes1 callType);
    error PolicyNativeValueForbidden(address target, uint256 value);
    error PolicySelfTargetForbidden();
    error PolicyEntryPointTargetForbidden(address target);
    error PolicyModuleTargetForbidden(address target);
    error PolicyForbiddenSelector(address target, bytes4 selector);
    error PolicyMissingSelector(address target);

    // ---------------------------------------------------------------- module

    function onInstall(bytes calldata) external {}

    function onUninstall(bytes calldata) external {}

    function isModuleType(uint256 moduleTypeId) external pure returns (bool) {
        return moduleTypeId == MODULE_TYPE_HOOK;
    }

    // ------------------------------------------------------------------ hook

    /// @notice Reverts when the account call breaks the policy. `msg.sender` is the account.
    function preCheck(address, uint256, bytes calldata msgData) external view returns (bytes memory) {
        if (msgData.length < 4) return "";
        bytes4 outer = bytes4(msgData[0:4]);
        if (outer == IERC7579Execution.executeFromExecutor.selector) {
            (bytes32 mode, bytes calldata executionCalldata) = _decodeExecuteArgs(msgData);
            _checkExecutorExecution(msg.sender, mode, executionCalldata);
        } else if (outer == IERC7579Execution.execute.selector) {
            (bytes32 mode,) = _decodeExecuteArgs(msgData);
            if (_callType(mode) == ERC7579Utils.CALLTYPE_DELEGATECALL) {
                revert PolicyUnsupportedCallType(bytes1(mode));
            }
        }
        return "";
    }

    function postCheck(bytes calldata) external pure {}

    // ---------------------------------------------------------------- policy

    /**
     * @notice Selectors no executor may call on any target: token movement and approval
     * (ERC-20/721/1155/2612/7984 — a superset of `SessionCallExecutor`), ERC-7579 account
     * and module authority, UUPS upgrades, owner signer management and guardian recovery.
     */
    function isForbiddenSelector(bytes4 selector) public pure returns (bool) {
        return selector == bytes4(0) // empty / fallback
            || 
            // ERC-20 / 721 / 1155 / 2612
            selector == 0xa9059cbb // transfer(address,uint256)
            || selector == 0x23b872dd // transferFrom(address,address,uint256)
            || selector == 0x095ea7b3 // approve(address,uint256)
            || selector == 0x39509351 // increaseAllowance(address,uint256)
            || selector == 0xd505accf // permit(...) ERC-2612
            || selector == 0xa22cb465 // setApprovalForAll(address,bool)
            || selector == 0x42842e0e // safeTransferFrom(address,address,uint256)
            || selector == 0xb88d4fde // safeTransferFrom(address,address,uint256,bytes)
            || selector == 0xf242432a // safeTransferFrom ERC-1155
            || selector == 0x2eb2c2d6 // safeBatchTransferFrom ERC-1155
            || 
            // ERC-7984 confidential tokens (signatures from @zama-fhe/sdk 3.7.1 ABI)
            selector == 0xd4febb96 // setOperator(address,uint48)
            || selector == 0x5bebed7e // confidentialTransfer(address,bytes32)
            || selector == 0x2fb74e62 // confidentialTransfer(address,bytes32,bytes)
            || selector == 0x537d3c50 // confidentialTransferAndCall(address,bytes32,bytes)
            || selector == 0xde642119 // confidentialTransferAndCall(address,bytes32,bytes,bytes)
            || selector == 0xeb3155b5 // confidentialTransferFrom(address,address,bytes32)
            || selector == 0xe064b9bb // confidentialTransferFrom(address,address,bytes32,bytes)
            || selector == 0xc7b8a75e // confidentialTransferFromAndCall(address,address,bytes32,bytes)
            || selector == 0x34c45743 // confidentialTransferFromAndCall(address,address,bytes32,bytes,bytes)
            || selector == 0xbf376c7a // wrap(address,uint256)
            || selector == 0xe8c15fd4 // unwrap(address,address,bytes32)
            || selector == 0x5bf4ef06 // unwrap(address,address,bytes32,bytes)
            || 
            // ERC-7579 account / module / UUPS authority
            selector == 0x9517e29f // installModule(uint256,address,bytes)
            || selector == 0xa71763a8 // uninstallModule(uint256,address,bytes)
            || selector == 0xe9ae5c53 // execute(bytes32,bytes)
            || selector == 0xd691c964 // executeFromExecutor(bytes32,bytes)
            || selector == 0x4f1ef286 // upgradeToAndCall(address,bytes)
            || selector == 0x3659cfe6 // upgradeTo(address)
            || 
            // owner signer management (PrigenAgileAccountPrototype ERC-7913 signer set)
            selector == 0x96d4110b // addSigners(bytes[])
            || selector == 0x7cc2046b // removeSigners(bytes[])
            || selector == 0x17c4de35 // setThreshold(uint64)
            || selector == 0x56f368d5 // rotateSigner(bytes,bytes)
            || 
            // guardian recovery (PrigenRecoverableAccountPrototype)
            selector == 0xc09a1acb // setGuardians(bytes[],uint64)
            || selector == 0x3d8d7b0b // setRecoveryDelay(uint48)
            || selector == 0x0ba234d6 // cancelRecovery()
            || 
            // ERC-4337 EntryPoint stake and deposit
            selector == 0x205c2878 // withdrawTo(address,uint256)
            || selector == 0xc23a5cea // withdrawStake(address)
            || selector == 0xbb9fe6bf // unlockStake()
            || selector == 0x0396cb60; // addStake(uint32)
    }

    // -------------------------------------------------------------- internal

    function _checkExecutorExecution(address account, bytes32 mode, bytes calldata executionCalldata) private view {
        CallType callType = _callType(mode);
        if (callType == ERC7579Utils.CALLTYPE_SINGLE) {
            (address target, uint256 value, bytes calldata callData) = ERC7579Utils.decodeSingle(executionCalldata);
            _checkCall(account, target, value, callData);
        } else if (callType == ERC7579Utils.CALLTYPE_BATCH) {
            Execution[] calldata batch = ERC7579Utils.decodeBatch(executionCalldata);
            for (uint256 i = 0; i < batch.length; ++i) {
                _checkCall(account, batch[i].target, batch[i].value, batch[i].callData);
            }
        } else {
            revert PolicyUnsupportedCallType(bytes1(mode));
        }
    }

    function _checkCall(address account, address target, uint256 value, bytes calldata callData) private view {
        if (value != 0) revert PolicyNativeValueForbidden(target, value);
        if (target == account) revert PolicySelfTargetForbidden();
        if (_isEntryPoint(account, target)) revert PolicyEntryPointTargetForbidden(target);
        if (target == address(this) || _isModule(account, target)) revert PolicyModuleTargetForbidden(target);
        if (callData.length < 4) revert PolicyMissingSelector(target);
        bytes4 selector = bytes4(callData[0:4]);
        if (isForbiddenSelector(selector)) revert PolicyForbiddenSelector(target, selector);
    }

    function _isEntryPoint(address account, address target) private view returns (bool) {
        if (
            target == address(ERC4337Utils.ENTRYPOINT_V07) || target == address(ERC4337Utils.ENTRYPOINT_V08)
                || target == address(ERC4337Utils.ENTRYPOINT_V09)
        ) return true;
        try IPrigenEntryPointView(account).entryPoint() returns (address configured) {
            return target == configured;
        } catch {
            return false;
        }
    }

    /// @dev Installed on this account as validator/executor/hook, or self-reporting any ERC-7579 module
    /// type (1 validator, 2 executor, 3 fallback, 4 hook).
    function _isModule(address account, address target) private view returns (bool) {
        uint256[3] memory installedTypes = [MODULE_TYPE_VALIDATOR, MODULE_TYPE_EXECUTOR, MODULE_TYPE_HOOK];
        for (uint256 i = 0; i < installedTypes.length; ++i) {
            try IERC7579ModuleConfig(account).isModuleInstalled(installedTypes[i], target, "") returns (bool yes) {
                if (yes) return true;
            } catch {}
        }
        if (target.code.length == 0) return false;
        for (uint256 moduleType = MODULE_TYPE_VALIDATOR; moduleType <= MODULE_TYPE_HOOK; ++moduleType) {
            if (_probeModuleType(target, moduleType)) return true;
        }
        return false;
    }

    /// @dev `target.isModuleType(moduleType) == true`, with capped gas and at most 32 bytes of return
    /// data copied (no return bomb). Reverts, short or non-boolean answers count as "not a module".
    function _probeModuleType(address target, uint256 moduleType) private view returns (bool) {
        bool ok;
        uint256 size;
        uint256 answer;
        assembly ("memory-safe") {
            mstore(0x00, 0xecd05961) // isModuleType(uint256)
            mstore(0x20, moduleType)
            ok := staticcall(PROBE_GAS, target, 0x1c, 0x24, 0x00, 0x20)
            size := returndatasize()
            answer := mload(0x00)
        }
        return ok && size >= 32 && answer == 1;
    }

    /// @dev Reads `(bytes32 mode, bytes executionCalldata)` from the account's own calldata exactly as the
    /// Solidity ABI decoder does for `execute`/`executeFromExecutor`, so the hook checks the bytes that run.
    function _decodeExecuteArgs(bytes calldata msgData)
        private
        pure
        returns (bytes32 mode, bytes calldata executionCalldata)
    {
        bytes calldata args = msgData[4:];
        mode = bytes32(args[0:32]);
        uint256 offset = uint256(bytes32(args[32:64]));
        uint256 length = uint256(bytes32(args[offset:offset + 32]));
        executionCalldata = args[offset + 32:offset + 32 + length];
    }

    function _callType(bytes32 mode) private pure returns (CallType) {
        return CallType.wrap(bytes1(mode));
    }
}
