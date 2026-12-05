// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {PackedUserOperation} from "@openzeppelin/contracts/interfaces/draft-IERC4337.sol";

/// @dev The subset of the official EntryPoint v0.8.0 interface these tests use.
interface IEntryPointV08 {
    error FailedOp(uint256 opIndex, string reason);
    error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner);

    function handleOps(PackedUserOperation[] calldata ops, address payable beneficiary) external;
    function getNonce(address sender, uint192 key) external view returns (uint256);
    function getUserOpHash(PackedUserOperation calldata userOp) external view returns (bytes32);
    function senderCreator() external view returns (address);
}

interface VmEntryPointHarness {
    struct Log {
        bytes32[] topics;
        bytes data;
        address emitter;
    }

    function readFile(string calldata) external view returns (string memory);
    function parseBytes(string calldata) external pure returns (bytes memory);
    function recordLogs() external;
    function getRecordedLogs() external returns (Log[] memory);
    function deal(address, uint256) external;
}

/**
 * @dev Anvil/Foundry-only harness: deploys the OFFICIAL EntryPoint v0.8.0 at its canonical
 * address and drives real `handleOps` calls, instead of impersonating the EntryPoint.
 *
 * Provenance (see docs/evidence/entrypoint-v0.8.0.json): init code from
 * eth-infinitism/account-abstraction tag v0.8.0, `deployments/ethereum/EntryPoint.json`,
 * reproduced byte-for-byte from the recorded solc input. It is deployed through the
 * deterministic CREATE2 deployer with the official salt, so the canonical address itself
 * proves the init code. The chain-31337 runtime code hash is pinned as well.
 */
abstract contract EntryPointV08Harness {
    VmEntryPointHarness private constant EP_VM =
        VmEntryPointHarness(address(uint160(uint256(keccak256("hevm cheat code")))));

    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    bytes32 internal constant ENTRYPOINT_V08_SALT = 0x0a59dbff790c23c976a548690c27297883cc66b4c67024f9117b0238995e35e9;
    bytes32 internal constant ENTRYPOINT_V08_INITCODE_HASH =
        0x2a7c999e10f113d5f71f2abb9069a95091852afbd016309139559b9e47bb59dd;
    bytes32 internal constant ENTRYPOINT_V08_RUNTIME_CODEHASH_31337 =
        0x0a58ad57e3f8266dcc99cda79b0d3d784a4cedc4e972f33a8a2c5cecbb9e67b4;
    IEntryPointV08 internal constant ENTRYPOINT_V08 = IEntryPointV08(0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108);
    address payable internal constant BUNDLER_BENEFICIARY = payable(address(0xB0B5));

    bytes32 private constant USER_OP_EVENT =
        keccak256("UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)");
    bytes32 private constant USER_OP_REVERT_REASON =
        keccak256("UserOperationRevertReason(bytes32,address,uint256,bytes)");

    function _deployEntryPointV08() internal {
        require(block.chainid == 31337, "EP_LOCAL_CHAIN_ONLY");
        if (address(ENTRYPOINT_V08).code.length == 0) {
            bytes memory initCode = EP_VM.parseBytes(EP_VM.readFile("test/fixtures/entrypoint-v0.8.0.initcode.hex"));
            require(keccak256(initCode) == ENTRYPOINT_V08_INITCODE_HASH, "EP_INITCODE_HASH");
            (bool ok, bytes memory deployed) = CREATE2_DEPLOYER.call(abi.encodePacked(ENTRYPOINT_V08_SALT, initCode));
            require(ok && deployed.length == 20, "EP_DEPLOY_FAILED");
            require(address(bytes20(deployed)) == address(ENTRYPOINT_V08), "EP_CANONICAL_ADDRESS");
        }
        require(address(ENTRYPOINT_V08).codehash == ENTRYPOINT_V08_RUNTIME_CODEHASH_31337, "EP_RUNTIME_CODEHASH");
    }

    /// @dev Prefund for UserOperation gas. Test ETH on a local chain only.
    function _fundAccount(address account) internal {
        EP_VM.deal(account, 10 ether);
    }

    function _draftUserOp(address sender, bytes memory callData)
        internal
        view
        returns (PackedUserOperation memory op, bytes32 userOpHash)
    {
        op.sender = sender;
        op.nonce = ENTRYPOINT_V08.getNonce(sender, 0);
        op.callData = callData;
        // verificationGasLimit (high 128) | callGasLimit (low 128). P-256 may run without the precompile.
        op.accountGasLimits = bytes32((uint256(3_000_000) << 128) | uint256(3_000_000));
        op.preVerificationGas = 100_000;
        // maxPriorityFeePerGas (high 128) | maxFeePerGas (low 128).
        op.gasFees = bytes32((uint256(1 gwei) << 128) | uint256(1 gwei));
        userOpHash = ENTRYPOINT_V08.getUserOpHash(op);
    }

    /// @dev Submits one operation. Validation failures revert (FailedOp/FailedOpWithRevert);
    /// execution failures are reported by the EntryPoint events and returned here.
    function _handleOp(PackedUserOperation memory op) internal returns (bool success, bytes memory revertReason) {
        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = op;
        EP_VM.recordLogs();
        ENTRYPOINT_V08.handleOps(ops, BUNDLER_BENEFICIARY);
        VmEntryPointHarness.Log[] memory logs = EP_VM.getRecordedLogs();
        bool seen;
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].emitter != address(ENTRYPOINT_V08) || logs[i].topics.length == 0) continue;
            if (logs[i].topics[0] == USER_OP_REVERT_REASON) {
                (, revertReason) = abi.decode(logs[i].data, (uint256, bytes));
            } else if (logs[i].topics[0] == USER_OP_EVENT) {
                (, success,,) = abi.decode(logs[i].data, (uint256, bool, uint256, uint256));
                seen = true;
            }
        }
        require(seen, "NO_USER_OPERATION_EVENT");
    }

    function _expectOpSuccess(PackedUserOperation memory op) internal {
        (bool success,) = _handleOp(op);
        require(success, "USER_OP_EXECUTION_FAILED");
    }

    /// @dev The operation validates and is executed, but the account call reverts with exactly `reason`.
    function _expectOpExecutionRevert(PackedUserOperation memory op, bytes memory reason) internal {
        (bool success, bytes memory revertReason) = _handleOp(op);
        require(!success, "USER_OP_UNEXPECTED_SUCCESS");
        require(keccak256(revertReason) == keccak256(reason), "USER_OP_REVERT_REASON_MISMATCH");
    }

    /// @dev Submits through a low-level call and returns the EntryPoint validation error, or "" if accepted.
    function _validationError(PackedUserOperation memory op) internal returns (string memory) {
        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = op;
        (bool ok, bytes memory ret) =
            address(ENTRYPOINT_V08).call(abi.encodeCall(IEntryPointV08.handleOps, (ops, BUNDLER_BENEFICIARY)));
        if (ok) return "";
        require(ret.length >= 4, "UNEXPECTED_ENTRYPOINT_ERROR");
        bytes4 selector = bytes4(ret);
        bytes memory body = new bytes(ret.length - 4);
        for (uint256 i = 0; i < body.length; ++i) {
            body[i] = ret[i + 4];
        }
        if (selector == IEntryPointV08.FailedOp.selector) {
            (, string memory reason) = abi.decode(body, (uint256, string));
            return reason;
        }
        if (selector == IEntryPointV08.FailedOpWithRevert.selector) {
            (, string memory reason,) = abi.decode(body, (uint256, string, bytes));
            return reason;
        }
        revert("UNEXPECTED_ENTRYPOINT_ERROR");
    }

    function _expectValidationError(PackedUserOperation memory op, string memory reason) internal {
        require(keccak256(bytes(_validationError(op))) == keccak256(bytes(reason)), "VALIDATION_ERROR_MISMATCH");
    }
}
