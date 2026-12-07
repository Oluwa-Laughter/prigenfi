// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Create2} from "@openzeppelin/contracts/utils/Create2.sol";
import {PrigenRecoverableAccountPrototype} from "./PrigenRecoverableAccountPrototype.sol";

/**
 * @title Deterministic CREATE2 factory for the recoverable account PROTOTYPE (Anvil-only, UNAUDITED)
 * @notice The address commits to the whole initial configuration (owner signers and
 * threshold, guardians and threshold, recovery delay, policy hook) and a caller salt, so
 * nobody can front-run a counterfactual address with a different owner. `createAccount`
 * is idempotent and returns the address, which is what an ERC-4337 `initCode` needs.
 *
 * Contract creation is restricted to chain 31337 (Anvil) and 11155111 (Sepolia) by
 * project policy; no Sepolia deployment exists or is authorized until independent review.
 */
contract PrigenAccountFactory {
    struct AccountConfig {
        bytes[] signers;
        uint64 threshold;
        bytes[] guardians;
        uint64 guardianThreshold;
        uint48 recoveryDelay;
        address hook;
    }

    event AccountCreated(address indexed account, bytes32 indexed salt);

    error PrigenFactoryChainNotAllowed(uint256 chainId);

    function createAccount(AccountConfig calldata config, bytes32 userSalt) external returns (address account) {
        if (block.chainid != 31337 && block.chainid != 11155111) revert PrigenFactoryChainNotAllowed(block.chainid);
        bytes32 salt = accountSalt(config, userSalt);
        account = Create2.computeAddress(salt, keccak256(_initCode(config)));
        if (account.code.length > 0) return account;
        address created = address(
            new PrigenRecoverableAccountPrototype{salt: salt}(
                config.signers,
                config.threshold,
                config.guardians,
                config.guardianThreshold,
                config.recoveryDelay,
                config.hook
            )
        );
        assert(created == account);
        emit AccountCreated(account, salt);
    }

    function predictAddress(AccountConfig calldata config, bytes32 userSalt) external view returns (address) {
        return Create2.computeAddress(accountSalt(config, userSalt), keccak256(_initCode(config)));
    }

    function accountSalt(AccountConfig calldata config, bytes32 userSalt) public pure returns (bytes32) {
        return keccak256(abi.encode(config, userSalt));
    }

    function _initCode(AccountConfig calldata config) private pure returns (bytes memory) {
        return abi.encodePacked(
            type(PrigenRecoverableAccountPrototype).creationCode,
            abi.encode(
                config.signers,
                config.threshold,
                config.guardians,
                config.guardianThreshold,
                config.recoveryDelay,
                config.hook
            )
        );
    }
}
