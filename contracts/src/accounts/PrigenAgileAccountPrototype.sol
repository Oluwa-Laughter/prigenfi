// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC4337Utils} from "@openzeppelin/contracts/account/utils/draft-ERC4337Utils.sol";
import {IEntryPoint} from "@openzeppelin/contracts/interfaces/draft-IERC4337.sol";
import {AccountERC7579} from "@openzeppelin/contracts/account/extensions/draft-AccountERC7579.sol";
import {AccountERC7579Hooked} from "@openzeppelin/contracts/account/extensions/draft-AccountERC7579Hooked.sol";
import {ERC7579Utils, Mode, CallType} from "@openzeppelin/contracts/account/utils/draft-ERC7579Utils.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {AbstractSigner} from "@openzeppelin/contracts/utils/cryptography/signers/AbstractSigner.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ERC7739} from "@openzeppelin/contracts/utils/cryptography/signers/draft-ERC7739.sol";
import {MultiSignerERC7913} from "@openzeppelin/contracts/utils/cryptography/signers/MultiSignerERC7913.sol";

/**
 * @title PrigenFi crypto-agile smart-account PROTOTYPE (Anvil-only, UNAUDITED)
 * @notice Composition of OpenZeppelin 5.6.1 `AccountERC7579Hooked` and
 * `MultiSignerERC7913`. Owner authority is a threshold set of ERC-7913 signers:
 * a 20-byte signer is an EOA/ERC-1271 address, a longer signer is
 * `verifier || key` and is checked by a stateless verifier contract (P-256,
 * WebAuthn/passkey, RSA today; a reviewed post-quantum verifier later).
 *
 * Why: owner keys can be rotated, recovered by threshold, and migrated to a
 * different signature scheme (for example from secp256k1 ECDSA to a
 * post-quantum scheme) WITHOUT redeploying the account or moving assets.
 *
 * PrigenFi deltas over stock OpenZeppelin: delegatecall execution is refused;
 * signer management is self/EntryPoint-only; signers that are known to be
 * unsafe (zero address, precompiles, this account) are rejected; the signer
 * set is capped; an atomic `rotateSigner` keeps the threshold reachable;
 * ERC-1271 falls back to ERC-7739 nested (replay-safe) signatures by the
 * signer set when no validator module answers, so the owner can sign in with
 * the smart account itself.
 *
 * NOT a production account: no independent audit of this composition, no
 * deployment factory, no post-quantum verifier exists yet. Never deploy to a
 * public chain or hold value with it. See docs/POST_QUANTUM_READINESS.md.
 */
contract PrigenAgileAccountPrototype is EIP712, ERC7739, AccountERC7579Hooked, MultiSignerERC7913 {
    /// @notice Bounds per-signature validation gas and the size of a recovery set.
    uint256 public constant MAX_SIGNERS = 16;

    error PrigenDelegatecallForbidden();
    error PrigenUnsafeSigner(bytes signer);
    error PrigenTooManySigners(uint256 count);

    /// @dev The base constructor calls the overridden `_addSigners`, so the unsafe-signer
    /// and size checks below also apply to the initial set.
    constructor(bytes[] memory initialSigners, uint64 initialThreshold)
        EIP712("PrigenFi Agile Account", "0.2.0")
        MultiSignerERC7913(initialSigners, initialThreshold)
    {}

    /// @notice Pinned to the official ERC-4337 EntryPoint v0.8.0 (canonical CREATE2 address), whose
    /// deployment is reproducibly verified in docs/evidence/entrypoint-v0.8.0.json. OpenZeppelin 5.6.1
    /// defaults to v0.9; moving to it requires the same verification for a v0.9 artifact.
    function entryPoint() public view virtual override returns (IEntryPoint) {
        return ERC4337Utils.ENTRYPOINT_V08;
    }

    function accountId() public view virtual override returns (string memory) {
        return "prigenfi.agile-account-prototype.0.2.0";
    }

    // ----------------------------------------------------------------------
    // Owner signer management (only via an owner-validated UserOperation or
    // a self-call executed by the account itself).
    // ----------------------------------------------------------------------

    function addSigners(bytes[] memory newSigners) external onlyEntryPointOrSelf {
        _addSigners(newSigners);
    }

    function removeSigners(bytes[] memory oldSigners) external onlyEntryPointOrSelf {
        _removeSigners(oldSigners);
    }

    function setThreshold(uint64 newThreshold) external onlyEntryPointOrSelf {
        _setThreshold(newThreshold);
    }

    /// @notice Atomically replace one signer with another (key rotation or
    /// signature-scheme migration). The threshold is unchanged and stays reachable.
    function rotateSigner(bytes memory oldSigner, bytes memory newSigner) external onlyEntryPointOrSelf {
        bytes[] memory added = new bytes[](1);
        added[0] = newSigner;
        _addSigners(added);
        bytes[] memory removed = new bytes[](1);
        removed[0] = oldSigner;
        _removeSigners(removed);
    }

    /// @dev Rejects signers that OpenZeppelin documents as dangerous and caps the set size.
    function _addSigners(bytes[] memory newSigners) internal virtual override {
        for (uint256 i = 0; i < newSigners.length; ++i) {
            bytes memory signer = newSigners[i];
            if (signer.length >= 20) {
                address subject = address(bytes20(signer));
                // Zero address, all precompiles (incl. identity 0x04, P-256 0x100) and self.
                if (uint160(subject) <= 0xffff || subject == address(this)) revert PrigenUnsafeSigner(signer);
            }
        }
        super._addSigners(newSigners);
        uint256 count = getSignerCount();
        if (count > MAX_SIGNERS) revert PrigenTooManySigners(count);
    }

    // ----------------------------------------------------------------------
    // Execution: OpenZeppelin modes minus delegatecall.
    // ----------------------------------------------------------------------

    function supportsExecutionMode(bytes32 encodedMode) public view virtual override returns (bool) {
        if (_callType(Mode.wrap(encodedMode)) == ERC7579Utils.CALLTYPE_DELEGATECALL) return false;
        return super.supportsExecutionMode(encodedMode);
    }

    function _execute(Mode mode, bytes calldata executionCalldata) internal virtual override returns (bytes[] memory) {
        if (_callType(mode) == ERC7579Utils.CALLTYPE_DELEGATECALL) revert PrigenDelegatecallForbidden();
        return super._execute(mode, executionCalldata);
    }

    // ----------------------------------------------------------------------
    // ERC-1271: validator modules first, then ERC-7739 nested signatures by
    // the native signer set. Raw (un-nested) hashes are never accepted, so a
    // signature for one account cannot be replayed on another account that
    // shares a signer.
    // ----------------------------------------------------------------------

    function isValidSignature(bytes32 hash, bytes calldata signature)
        public
        view
        virtual
        override(AccountERC7579, ERC7739)
        returns (bytes4)
    {
        bytes4 moduleResult = AccountERC7579.isValidSignature(hash, signature);
        if (moduleResult == IERC1271.isValidSignature.selector) return moduleResult;
        return ERC7739.isValidSignature(hash, signature);
    }

    function _callType(Mode mode) private pure returns (CallType) {
        return CallType.wrap(bytes1(Mode.unwrap(mode)));
    }

    /// @dev Threshold ERC-7913 signature is the native path when no validator module is selected.
    /// Encoding: abi.encode(bytes[] signers, bytes[] signatures).
    function _rawSignatureValidation(bytes32 hash, bytes calldata signature)
        internal
        view
        virtual
        override(AbstractSigner, AccountERC7579, MultiSignerERC7913)
        returns (bool)
    {
        return MultiSignerERC7913._rawSignatureValidation(hash, signature);
    }
}
