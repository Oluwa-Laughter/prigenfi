// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {MODULE_TYPE_HOOK} from "@openzeppelin/contracts/interfaces/draft-IERC7579.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";
import {PrigenAgileAccountPrototype} from "./PrigenAgileAccountPrototype.sol";

/**
 * @title PrigenFi recoverable smart-account PROTOTYPE (Anvil-only, UNAUDITED)
 * @notice `PrigenAgileAccountPrototype` (threshold ERC-7913 owner signers) plus
 * time-delayed guardian recovery and an optional policy hook installed at construction.
 *
 * Recovery:
 * 1. A threshold of guardians (ERC-7913 signers: EOA, ERC-1271 contract or
 *    `verifier || key`) signs an EIP-712 `PrigenRecovery` request naming the new owner
 *    signer set, its threshold and the current recovery nonce.
 * 2. Anyone submits the signatures with `initiateRecovery`. Nothing changes yet: the
 *    request waits `recoveryDelay` seconds.
 * 3. During the delay the current owner can `cancelRecovery` (owner-validated
 *    UserOperation or account self-call). Cancelling bumps the nonce, so the same
 *    guardian signatures can never be replayed.
 * 4. After the delay anyone may call `executeRecovery`. It replaces the owner signer set
 *    and threshold atomically; the result must keep the threshold reachable and pass the
 *    v0.2 unsafe-signer checks and the 16-signer cap, or the whole call reverts.
 *
 * Trade-offs, stated plainly: an attacker holding the owner key can cancel every
 * recovery (the owner veto is the point of the delay); a guardian quorum that colludes
 * can take the account if the owner does not react within the delay. Recovery does not
 * touch modules or sessions: the recovered owner should revoke sessions it did not grant.
 *
 * NOT a production account: no independent audit, no Sepolia deployment. Never hold value.
 */
contract PrigenRecoverableAccountPrototype is PrigenAgileAccountPrototype {
    using EnumerableSet for EnumerableSet.BytesSet;

    uint48 public constant MIN_RECOVERY_DELAY = 1 days;
    uint48 public constant MAX_RECOVERY_DELAY = 30 days;
    uint256 public constant MAX_GUARDIANS = 16;

    bytes32 public constant RECOVERY_TYPEHASH =
        keccak256("PrigenRecovery(bytes32 signersHash,uint64 threshold,uint256 nonce)");

    struct PendingRecovery {
        bytes32 signersHash;
        uint64 threshold;
        uint48 executeAfter;
    }

    EnumerableSet.BytesSet private _guardians;
    uint64 private _guardianThreshold;
    uint48 private _recoveryDelay;
    uint256 private _recoveryNonce;
    PendingRecovery private _pending;
    bytes[] private _pendingSigners;

    event GuardiansSet(uint256 count, uint64 threshold, uint256 nonce);
    event RecoveryDelaySet(uint48 delay);
    event RecoveryInitiated(uint256 indexed nonce, bytes32 signersHash, uint64 threshold, uint48 executeAfter);
    event RecoveryCancelled(uint256 indexed nonce);
    event RecoveryExecuted(uint256 indexed nonce, bytes32 signersHash, uint64 threshold);

    error PrigenRecoveryDisabled();
    error PrigenRecoveryPending();
    error PrigenNoPendingRecovery();
    error PrigenRecoveryNotReady(uint48 executeAfter);
    error PrigenRecoveryUnauthorized();
    error PrigenInvalidRecoveryRequest();
    error PrigenInvalidGuardians();
    error PrigenInvalidRecoveryDelay(uint48 delay);

    constructor(
        bytes[] memory initialSigners,
        uint64 initialThreshold,
        bytes[] memory initialGuardians,
        uint64 initialGuardianThreshold,
        uint48 initialRecoveryDelay,
        address initialHook
    ) PrigenAgileAccountPrototype(initialSigners, initialThreshold) {
        _setRecoveryDelay(initialRecoveryDelay);
        _setGuardians(initialGuardians, initialGuardianThreshold);
        // The hook is live from the first block: no window in which an executor runs unchecked.
        if (initialHook != address(0)) _installModule(MODULE_TYPE_HOOK, initialHook, "");
    }

    function accountId() public view virtual override returns (string memory) {
        return "prigenfi.recoverable-account-prototype.0.3.0";
    }

    // ---------------------------------------------------------------- views

    function getGuardians() external view returns (bytes[] memory) {
        return _guardians.values();
    }

    function isGuardian(bytes memory guardian) public view returns (bool) {
        return _guardians.contains(guardian);
    }

    function guardianThreshold() external view returns (uint64) {
        return _guardianThreshold;
    }

    function recoveryDelay() external view returns (uint48) {
        return _recoveryDelay;
    }

    function recoveryNonce() external view returns (uint256) {
        return _recoveryNonce;
    }

    function pendingRecovery() external view returns (PendingRecovery memory, bytes[] memory) {
        return (_pending, _pendingSigners);
    }

    /// @notice EIP-712 digest the guardians sign for `newSigners`/`newThreshold` at the current nonce.
    function recoveryDigest(bytes[] memory newSigners, uint64 newThreshold) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(abi.encode(RECOVERY_TYPEHASH, keccak256(abi.encode(newSigners)), newThreshold, _recoveryNonce))
        );
    }

    // ---------------------------------------------------------- owner config

    /// @notice Replace the guardian set. An empty set with threshold 0 disables recovery.
    /// Any pending recovery is cancelled, because it was approved by the old set.
    function setGuardians(bytes[] memory guardians, uint64 threshold_) external onlyEntryPointOrSelf {
        _cancelPending();
        // Unsubmitted approvals by the previous set die with it.
        ++_recoveryNonce;
        _setGuardians(guardians, threshold_);
    }

    function setRecoveryDelay(uint48 delay) external onlyEntryPointOrSelf {
        _setRecoveryDelay(delay);
    }

    /// @notice Owner veto during the delay.
    function cancelRecovery() external onlyEntryPointOrSelf {
        if (_pending.executeAfter == 0) revert PrigenNoPendingRecovery();
        _cancelPending();
    }

    // -------------------------------------------------------------- recovery

    /// @notice Submit a guardian-approved recovery. `guardianSigners` must be distinct guardians,
    /// at least `guardianThreshold` of them, each with a valid ERC-7913 signature over `recoveryDigest`.
    function initiateRecovery(
        bytes[] memory newSigners,
        uint64 newThreshold,
        bytes[] memory guardianSigners,
        bytes[] memory signatures
    ) external {
        if (_guardianThreshold == 0) revert PrigenRecoveryDisabled();
        if (_pending.executeAfter != 0) revert PrigenRecoveryPending();
        _validateRecoveryRequest(newSigners, newThreshold);

        if (guardianSigners.length < _guardianThreshold) revert PrigenRecoveryUnauthorized();
        for (uint256 i = 0; i < guardianSigners.length; ++i) {
            if (!_guardians.contains(guardianSigners[i])) revert PrigenRecoveryUnauthorized();
        }
        bytes32 digest = recoveryDigest(newSigners, newThreshold);
        // Rejects mismatched lengths, any invalid signature and duplicate signers.
        if (!SignatureChecker.areValidSignaturesNow(digest, guardianSigners, signatures)) {
            revert PrigenRecoveryUnauthorized();
        }

        uint256 nonce = _recoveryNonce++;
        uint48 executeAfter = uint48(block.timestamp) + _recoveryDelay;
        bytes32 signersHash = keccak256(abi.encode(newSigners));
        _pending = PendingRecovery({signersHash: signersHash, threshold: newThreshold, executeAfter: executeAfter});
        delete _pendingSigners;
        for (uint256 i = 0; i < newSigners.length; ++i) {
            _pendingSigners.push(newSigners[i]);
        }
        emit RecoveryInitiated(nonce, signersHash, newThreshold, executeAfter);
    }

    /// @notice Apply a pending recovery once its delay has passed. Callable by anyone.
    function executeRecovery() external {
        PendingRecovery memory pending = _pending;
        if (pending.executeAfter == 0) revert PrigenNoPendingRecovery();
        if (block.timestamp < pending.executeAfter) revert PrigenRecoveryNotReady(pending.executeAfter);
        bytes[] memory newSigners = _pendingSigners;
        delete _pending;
        delete _pendingSigners;

        _replaceSigners(newSigners, pending.threshold);
        emit RecoveryExecuted(_recoveryNonce - 1, pending.signersHash, pending.threshold);
    }

    // -------------------------------------------------------------- internal

    /// @dev Replaces the owner set without ever passing through an unreachable threshold or the cap:
    /// threshold 1 first, add the new signers (evicting old ones only when the cap is hit), remove
    /// the remaining old ones, then set the final threshold, which is checked against the final set.
    function _replaceSigners(bytes[] memory newSigners, uint64 newThreshold) private {
        bytes[] memory current = getSigners(0, type(uint64).max);
        bytes[] memory toRemove = new bytes[](current.length);
        uint256 removeCount = 0;
        for (uint256 i = 0; i < current.length; ++i) {
            if (!_contains(newSigners, current[i])) toRemove[removeCount++] = current[i];
        }

        _setThreshold(1);
        uint256 removed = 0;
        for (uint256 i = 0; i < newSigners.length; ++i) {
            if (isSigner(newSigners[i])) continue;
            if (getSignerCount() == MAX_SIGNERS && removed < removeCount) _removeSigners(_single(toRemove[removed++]));
            _addSigners(_single(newSigners[i]));
        }
        while (removed < removeCount) {
            _removeSigners(_single(toRemove[removed++]));
        }
        _setThreshold(newThreshold);
    }

    /// @dev Fails early on requests `executeRecovery` would refuse: empty or oversized set, duplicate or
    /// unsafe signers, zero or unreachable threshold.
    function _validateRecoveryRequest(bytes[] memory newSigners, uint64 newThreshold) private view {
        if (newSigners.length == 0 || newSigners.length > MAX_SIGNERS) revert PrigenInvalidRecoveryRequest();
        if (newThreshold == 0 || newThreshold > newSigners.length) revert PrigenInvalidRecoveryRequest();
        for (uint256 i = 0; i < newSigners.length; ++i) {
            bytes memory signer = newSigners[i];
            if (signer.length < 20) revert PrigenInvalidRecoveryRequest();
            address subject = address(bytes20(signer));
            if (uint160(subject) <= 0xffff || subject == address(this)) revert PrigenUnsafeSigner(signer);
            for (uint256 j = 0; j < i; ++j) {
                if (keccak256(newSigners[j]) == keccak256(signer)) revert PrigenInvalidRecoveryRequest();
            }
        }
    }

    function _setGuardians(bytes[] memory guardians, uint64 threshold_) private {
        if (guardians.length > MAX_GUARDIANS || threshold_ > guardians.length) revert PrigenInvalidGuardians();
        if ((guardians.length == 0) != (threshold_ == 0)) revert PrigenInvalidGuardians();
        _guardians.clear();
        for (uint256 i = 0; i < guardians.length; ++i) {
            bytes memory guardian = guardians[i];
            if (guardian.length < 20) revert PrigenInvalidGuardians();
            address subject = address(bytes20(guardian));
            // Same unsafe set as owner signers: zero, precompiles (identity echoes ERC-1271 magic), self.
            if (uint160(subject) <= 0xffff || subject == address(this)) revert PrigenUnsafeSigner(guardian);
            if (!_guardians.add(guardian)) revert PrigenInvalidGuardians();
        }
        _guardianThreshold = threshold_;
        emit GuardiansSet(guardians.length, threshold_, _recoveryNonce);
    }

    function _setRecoveryDelay(uint48 delay) private {
        if (delay < MIN_RECOVERY_DELAY || delay > MAX_RECOVERY_DELAY) revert PrigenInvalidRecoveryDelay(delay);
        _recoveryDelay = delay;
        emit RecoveryDelaySet(delay);
    }

    function _cancelPending() private {
        if (_pending.executeAfter == 0) return;
        delete _pending;
        delete _pendingSigners;
        // initiateRecovery already consumed the nonce the cancelled request was signed for.
        emit RecoveryCancelled(_recoveryNonce - 1);
    }

    function _contains(bytes[] memory set, bytes memory item) private pure returns (bool) {
        bytes32 id = keccak256(item);
        for (uint256 i = 0; i < set.length; ++i) {
            if (keccak256(set[i]) == id) return true;
        }
        return false;
    }

    function _single(bytes memory item) private pure returns (bytes[] memory out) {
        out = new bytes[](1);
        out[0] = item;
    }
}
