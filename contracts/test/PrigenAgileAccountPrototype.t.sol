// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {PrigenAgileAccountPrototype} from "../src/accounts/PrigenAgileAccountPrototype.sol";
import {SessionCallExecutor} from "../src/accounts/SessionCallExecutor.sol";
import {EntryPointV08Harness} from "./helpers/EntryPointV08Harness.sol";
import {Account} from "@openzeppelin/contracts/account/Account.sol";
import {
    IERC7579Execution,
    IERC7579ModuleConfig,
    MODULE_TYPE_EXECUTOR
} from "@openzeppelin/contracts/interfaces/draft-IERC7579.sol";
import {PackedUserOperation} from "@openzeppelin/contracts/interfaces/draft-IERC4337.sol";
import {MultiSignerERC7913} from "@openzeppelin/contracts/utils/cryptography/signers/MultiSignerERC7913.sol";
import {ERC7739Utils} from "@openzeppelin/contracts/utils/cryptography/draft-ERC7739Utils.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {ERC7913P256Verifier} from "@openzeppelin/contracts/utils/cryptography/verifiers/ERC7913P256Verifier.sol";

interface VmAgile {
    function prank(address) external;
    function warp(uint256) external;
    function expectRevert(bytes calldata) external;
    function expectRevert() external;
    function assume(bool) external pure;
    function addr(uint256) external pure returns (address);
    function sign(uint256, bytes32) external pure returns (uint8, bytes32, bytes32);
    function signP256(uint256, bytes32) external pure returns (bytes32, bytes32);
    function publicKeyP256(uint256) external pure returns (uint256, uint256);
}

contract AgileTarget {
    uint256 public pings;

    function ping() external {
        pings += 1;
    }
}

/// @dev Anvil/Foundry-only tests. Keys below are ephemeral Foundry test scalars, not secrets.
/// Every owner action goes through the official EntryPoint v0.8.0 (`handleOps`) with a real,
/// signed PackedUserOperation; the EntryPoint is never impersonated.
contract PrigenAgileAccountPrototypeTest is EntryPointV08Harness {
    VmAgile private constant vm = VmAgile(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 private constant ECDSA_KEY = 0xA11CE;
    uint256 private constant ECDSA_KEY_2 = 0xC0FFEE;
    uint256 private constant P256_KEY = 0xBEEF;
    uint256 private constant P256_N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551;
    address private constant OUTSIDER = address(0xBAD0);
    address private constant AGENT = address(0xA6E47);
    string private constant AA24 = "AA24 signature error";
    string private constant AA23 = "AA23 reverted";
    string private constant AA25 = "AA25 invalid account nonce";

    ERC7913P256Verifier private p256Verifier;
    PrigenAgileAccountPrototype private account;
    AgileTarget private target;
    bytes private ecdsaSigner;
    bytes private ecdsaSigner2;
    bytes private p256Signer;

    function setUp() public {
        vm.warp(1_800_000_000);
        _deployEntryPointV08();
        p256Verifier = new ERC7913P256Verifier();
        target = new AgileTarget();
        ecdsaSigner = abi.encodePacked(vm.addr(ECDSA_KEY));
        ecdsaSigner2 = abi.encodePacked(vm.addr(ECDSA_KEY_2));
        (uint256 qx, uint256 qy) = vm.publicKeyP256(P256_KEY);
        p256Signer = abi.encodePacked(address(p256Verifier), bytes32(qx), bytes32(qy));
        account = new PrigenAgileAccountPrototype(_one(ecdsaSigner), 1);
        _fundAccount(address(account));
    }

    // ------------------------------------------------------------ helpers

    function _one(bytes memory a) internal pure returns (bytes[] memory out) {
        out = new bytes[](1);
        out[0] = a;
    }

    function _two(bytes memory a, bytes memory b) internal pure returns (bytes[] memory out) {
        out = new bytes[](2);
        out[0] = a;
        out[1] = b;
    }

    function _keys(uint256 a) internal pure returns (uint256[] memory out) {
        out = new uint256[](1);
        out[0] = a;
    }

    function _keys(uint256 a, uint256 b) internal pure returns (uint256[] memory out) {
        out = new uint256[](2);
        out[0] = a;
        out[1] = b;
    }

    function _ecdsaSig(uint256 key, bytes32 hash) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, hash);
        return abi.encodePacked(r, s, v);
    }

    function _p256Sig(uint256 key, bytes32 hash) internal pure returns (bytes memory) {
        (bytes32 r, bytes32 s) = vm.signP256(key, hash);
        // OpenZeppelin P256 accepts only low-s signatures.
        if (uint256(s) > P256_N / 2) s = bytes32(P256_N - uint256(s));
        return abi.encodePacked(r, s);
    }

    /// @dev Agile encoding abi.encode(bytes[] signers, bytes[] signatures); a 20-byte signer is
    /// signed with ECDSA, a longer (verifier || key) signer with P-256.
    function _agileSig(bytes32 hash, bytes[] memory signers, uint256[] memory keys)
        internal
        pure
        returns (bytes memory)
    {
        bytes[] memory sigs = new bytes[](signers.length);
        for (uint256 i = 0; i < signers.length; ++i) {
            sigs[i] = signers[i].length == 20 ? _ecdsaSig(keys[i], hash) : _p256Sig(keys[i], hash);
        }
        return abi.encode(signers, sigs);
    }

    function _executeCall(address to, bytes memory data) internal pure returns (bytes memory) {
        return abi.encodeCall(IERC7579Execution.execute, (bytes32(0), abi.encodePacked(to, uint256(0), data)));
    }

    /// @dev A ping UserOperation for the account, signed by `signers`/`keys` over the real userOpHash.
    function _pingOp(bytes[] memory signers, uint256[] memory keys)
        internal
        view
        returns (PackedUserOperation memory op)
    {
        bytes32 userOpHash;
        (op, userOpHash) =
            _draftUserOp(address(account), _executeCall(address(target), abi.encodeCall(AgileTarget.ping, ())));
        op.signature = _agileSig(userOpHash, signers, keys);
    }

    /// @dev True when the EntryPoint accepts and executes the signed ping; false on a signature
    /// rejection (AA24) or a validation revert (AA23). Any other EntryPoint error fails the test.
    function _accepts(PackedUserOperation memory op) internal returns (bool) {
        uint256 before = target.pings();
        string memory err = _validationError(op);
        bytes32 errHash = keccak256(bytes(err));
        if (errHash == keccak256("")) {
            require(target.pings() == before + 1, "ACCEPTED_BUT_NOT_EXECUTED");
            return true;
        }
        require(errHash == keccak256(bytes(AA24)) || errHash == keccak256(bytes(AA23)), err);
        require(target.pings() == before, "REJECTED_BUT_EXECUTED");
        return false;
    }

    function _accepts(bytes[] memory signers, uint256[] memory keys) internal returns (bool) {
        return _accepts(_pingOp(signers, keys));
    }

    /// @dev An owner-signed (current ECDSA owner) UserOperation with arbitrary account calldata.
    function _ownerOp(bytes memory callData) internal view returns (PackedUserOperation memory op) {
        bytes32 userOpHash;
        (op, userOpHash) = _draftUserOp(address(account), callData);
        op.signature = _agileSig(userOpHash, _one(ecdsaSigner), _keys(ECDSA_KEY));
    }

    function _self(bytes memory data) internal {
        _expectOpSuccess(_ownerOp(_executeCall(address(account), data)));
    }

    // -------------------------------------------------------------- identity

    function test_entryPointIsPinnedOfficialV08() public view {
        require(address(account.entryPoint()) == address(ENTRYPOINT_V08), "ACCOUNT_USES_V08");
        require(address(ENTRYPOINT_V08).codehash == ENTRYPOINT_V08_RUNTIME_CODEHASH_31337, "PINNED_CODEHASH");
        require(ENTRYPOINT_V08.senderCreator().code.length > 0, "SENDER_CREATOR_DEPLOYED_BY_CONSTRUCTOR");
    }

    function test_identityAndDelegatecallRefusal() public {
        require(
            keccak256(bytes(account.accountId())) == keccak256("prigenfi.agile-account-prototype.0.2.0"), "ACCOUNT_ID"
        );
        require(!account.supportsExecutionMode(bytes32(uint256(0xff) << 248)), "DELEGATECALL_UNSUPPORTED");
        require(account.threshold() == 1 && account.getSignerCount() == 1, "INITIAL_SET");
        _expectOpExecutionRevert(
            _ownerOp(
                abi.encodeCall(
                    IERC7579Execution.execute,
                    (bytes32(uint256(0xff) << 248), abi.encodePacked(address(target), bytes("")))
                )
            ),
            abi.encodeWithSelector(PrigenAgileAccountPrototype.PrigenDelegatecallForbidden.selector)
        );
    }

    // ------------------------------------------------------ real UserOperations

    function test_ecdsaSignedUserOperationExecutes() public {
        _expectOpSuccess(_pingOp(_one(ecdsaSigner), _keys(ECDSA_KEY)));
        require(target.pings() == 1, "PINGED_ONCE");
        require(ENTRYPOINT_V08.getNonce(address(account), 0) == 1, "NONCE_CONSUMED");
    }

    function test_wrongSignerIsRejectedByEntryPoint() public {
        _expectValidationError(_pingOp(_one(ecdsaSigner2), _keys(ECDSA_KEY_2)), AA24);
        _expectValidationError(_pingOp(_one(ecdsaSigner), _keys(ECDSA_KEY_2)), AA24);
        require(target.pings() == 0 && ENTRYPOINT_V08.getNonce(address(account), 0) == 0, "NOTHING_HAPPENED");
    }

    function test_replayedUserOperationIsRejected() public {
        PackedUserOperation memory op = _pingOp(_one(ecdsaSigner), _keys(ECDSA_KEY));
        _expectOpSuccess(op);
        _expectValidationError(op, AA25);
        require(target.pings() == 1, "EXECUTED_ONCE");
    }

    function test_p256SignedUserOperationExecutesAfterMigration() public {
        _self(abi.encodeCall(PrigenAgileAccountPrototype.rotateSigner, (ecdsaSigner, p256Signer)));
        _expectOpSuccess(_pingOp(_one(p256Signer), _keys(P256_KEY)));
        require(target.pings() == 1, "P256_PING");
        _expectValidationError(_pingOp(_one(ecdsaSigner), _keys(ECDSA_KEY)), AA24);
    }

    // ------------------------------------------------------------ signatures

    function test_ecdsaSignerValidatesOnlyWhenEncodedAndAuthorized() public {
        require(_accepts(_one(ecdsaSigner), _keys(ECDSA_KEY)), "OWNER_OK");
        // Valid signature from a key that is not a signer.
        require(!_accepts(_one(ecdsaSigner2), _keys(ECDSA_KEY_2)), "OUTSIDER_KEY");
        // Claiming to be the owner with someone else's signature.
        require(!_accepts(_one(ecdsaSigner), _keys(ECDSA_KEY_2)), "FORGED_CLAIM");
        // A raw 65-byte owner signature is not the agile encoding and never succeeds.
        (PackedUserOperation memory op, bytes32 userOpHash) =
            _draftUserOp(address(account), _executeCall(address(target), abi.encodeCall(AgileTarget.ping, ())));
        op.signature = _ecdsaSig(ECDSA_KEY, userOpHash);
        require(!_accepts(op), "RAW_ECDSA_NOT_ACCEPTED");
        op.signature = "";
        _expectValidationError(op, AA24);
    }

    function test_passkeyStyleP256SignerWorksThroughVerifier() public {
        _self(abi.encodeCall(PrigenAgileAccountPrototype.addSigners, (_one(p256Signer))));
        require(_accepts(_one(p256Signer), _keys(P256_KEY)), "P256_OK");
        require(!_accepts(_one(p256Signer), _keys(P256_KEY + 1)), "P256_WRONG");
    }

    /// @dev ERC-7739 nested personal-sign hash for `acct` (what a wallet signs for ERC-1271).
    function _nested(PrigenAgileAccountPrototype acct, bytes32 hash) internal view returns (bytes32) {
        (, string memory name, string memory version, uint256 chainId, address verifying,,) = acct.eip712Domain();
        bytes32 separator = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                keccak256(bytes(version)),
                chainId,
                verifying
            )
        );
        return MessageHashUtils.toTypedDataHash(separator, ERC7739Utils.personalSignStructHash(hash));
    }

    function test_erc1271UsesReplaySafeNestedSignatures() public {
        bytes32 hash = keccak256("prigenfi.agile.siwe-message");
        bytes4 ok = account.isValidSignature.selector;
        // Nested signature by the signer set is accepted (smart-account sign-in works).
        require(
            account.isValidSignature(
                hash, abi.encode(_one(ecdsaSigner), _one(_ecdsaSig(ECDSA_KEY, _nested(account, hash))))
            ) == ok,
            "NESTED_OK"
        );
        // A raw signature over the bare hash is refused.
        require(
            account.isValidSignature(hash, abi.encode(_one(ecdsaSigner), _one(_ecdsaSig(ECDSA_KEY, hash)))) != ok,
            "RAW_HASH_REFUSED"
        );
        // A signature made for this account cannot be replayed on a sibling account with the same signer.
        PrigenAgileAccountPrototype sibling = new PrigenAgileAccountPrototype(_one(ecdsaSigner), 1);
        bytes memory forFirst = abi.encode(_one(ecdsaSigner), _one(_ecdsaSig(ECDSA_KEY, _nested(account, hash))));
        require(sibling.isValidSignature(hash, forFirst) != ok, "CROSS_ACCOUNT_REPLAY_REFUSED");
        // Non-signer key is refused even when nested correctly.
        require(
            account.isValidSignature(
                hash, abi.encode(_one(ecdsaSigner2), _one(_ecdsaSig(ECDSA_KEY_2, _nested(account, hash))))
            ) != ok,
            "NON_SIGNER_REFUSED"
        );
        // After migration to a P-256 key, sign-in follows the new key.
        _self(abi.encodeCall(PrigenAgileAccountPrototype.rotateSigner, (ecdsaSigner, p256Signer)));
        require(
            account.isValidSignature(
                    hash, abi.encode(_one(p256Signer), _one(_p256Sig(P256_KEY, _nested(account, hash))))
                ) == ok,
            "P256_NESTED_OK"
        );
        require(account.isValidSignature(hash, forFirst) != ok, "OLD_KEY_SIGNIN_DEAD");
    }

    function test_rotateMigratesOwnerFromEcdsaToP256WithoutRedeploy() public {
        address before = address(account);
        _self(abi.encodeCall(PrigenAgileAccountPrototype.rotateSigner, (ecdsaSigner, p256Signer)));
        require(address(account) == before, "SAME_ACCOUNT");
        require(!account.isSigner(ecdsaSigner) && account.isSigner(p256Signer), "ROTATED");
        require(account.getSignerCount() == 1 && account.threshold() == 1, "SET_SIZE");

        require(!_accepts(_one(ecdsaSigner), _keys(ECDSA_KEY)), "OLD_KEY_DEAD");
        require(_accepts(_one(p256Signer), _keys(P256_KEY)), "NEW_KEY_LIVE");
    }

    function test_rotateToUnknownOldSignerRevertsAtomically() public {
        _expectOpExecutionRevert(
            _ownerOp(
                _executeCall(
                    address(account),
                    abi.encodeCall(PrigenAgileAccountPrototype.rotateSigner, (ecdsaSigner2, p256Signer))
                )
            ),
            abi.encodeWithSelector(MultiSignerERC7913.MultiSignerERC7913NonexistentSigner.selector, ecdsaSigner2)
        );
        require(!account.isSigner(p256Signer) && account.isSigner(ecdsaSigner), "NO_PARTIAL_ROTATION");
    }

    // ---------------------------------------------------- threshold recovery

    function test_twoOfThreeRecoverySet() public {
        _self(abi.encodeCall(PrigenAgileAccountPrototype.addSigners, (_two(ecdsaSigner2, p256Signer))));
        _self(abi.encodeCall(PrigenAgileAccountPrototype.setThreshold, (2)));

        // One signer alone is insufficient.
        require(!_accepts(_one(ecdsaSigner), _keys(ECDSA_KEY)), "ONE_OF_THREE");
        // The same signer twice does not count as two.
        require(!_accepts(_two(ecdsaSigner, ecdsaSigner), _keys(ECDSA_KEY, ECDSA_KEY)), "DUPLICATE_SIGNER");
        // Lost primary key: the two remaining signers still authorize.
        require(_accepts(_two(ecdsaSigner2, p256Signer), _keys(ECDSA_KEY_2, P256_KEY)), "RECOVERY_QUORUM");
    }

    function test_thresholdCanNeverBecomeUnreachable() public {
        _expectOpExecutionRevert(
            _ownerOp(abi.encodeCall(PrigenAgileAccountPrototype.setThreshold, (0))),
            abi.encodeWithSelector(MultiSignerERC7913.MultiSignerERC7913ZeroThreshold.selector)
        );
        _expectOpExecutionRevert(
            _ownerOp(abi.encodeCall(PrigenAgileAccountPrototype.setThreshold, (2))),
            abi.encodeWithSelector(MultiSignerERC7913.MultiSignerERC7913UnreachableThreshold.selector, 1, 2)
        );
        _expectOpExecutionRevert(
            _ownerOp(abi.encodeCall(PrigenAgileAccountPrototype.removeSigners, (_one(ecdsaSigner)))),
            abi.encodeWithSelector(MultiSignerERC7913.MultiSignerERC7913UnreachableThreshold.selector, 0, 1)
        );
        require(account.isSigner(ecdsaSigner), "LAST_SIGNER_KEPT");
    }

    // ----------------------------------------------------- unsafe signers

    function test_rejectsUnsafeSigners() public {
        bytes[5] memory bad = [
            abi.encodePacked(address(0)),
            abi.encodePacked(address(0x04)), // identity precompile echoes the magic value
            abi.encodePacked(address(0x100), bytes32(uint256(1)), bytes32(uint256(2))), // P-256 precompile as verifier
            abi.encodePacked(address(account)),
            abi.encodePacked(address(account), bytes32(uint256(1)))
        ];
        for (uint256 i = 0; i < bad.length; ++i) {
            _expectOpExecutionRevert(
                _ownerOp(abi.encodeCall(PrigenAgileAccountPrototype.addSigners, (_one(bad[i])))),
                abi.encodeWithSelector(PrigenAgileAccountPrototype.PrigenUnsafeSigner.selector, bad[i])
            );
        }
        bytes memory tooShort = hex"0102030405";
        _expectOpExecutionRevert(
            _ownerOp(abi.encodeCall(PrigenAgileAccountPrototype.addSigners, (_one(tooShort)))),
            abi.encodeWithSelector(MultiSignerERC7913.MultiSignerERC7913InvalidSigner.selector, tooShort)
        );
        _expectOpExecutionRevert(
            _ownerOp(abi.encodeCall(PrigenAgileAccountPrototype.addSigners, (_one(ecdsaSigner)))),
            abi.encodeWithSelector(MultiSignerERC7913.MultiSignerERC7913AlreadyExists.selector, ecdsaSigner)
        );
    }

    function test_signerSetIsCapped() public {
        bytes[] memory many = new bytes[](16);
        for (uint256 i = 0; i < many.length; ++i) {
            many[i] = abi.encodePacked(address(uint160(0x10000 + i)));
        }
        _expectOpExecutionRevert(
            _ownerOp(abi.encodeCall(PrigenAgileAccountPrototype.addSigners, (many))),
            abi.encodeWithSelector(PrigenAgileAccountPrototype.PrigenTooManySigners.selector, 17)
        );
    }

    function test_constructorRejectsUnsafeAndUnreachable() public {
        vm.expectRevert(
            abi.encodeWithSelector(
                PrigenAgileAccountPrototype.PrigenUnsafeSigner.selector, abi.encodePacked(address(0))
            )
        );
        new PrigenAgileAccountPrototype(_one(abi.encodePacked(address(0))), 1);
        vm.expectRevert(
            abi.encodeWithSelector(MultiSignerERC7913.MultiSignerERC7913UnreachableThreshold.selector, 1, 2)
        );
        new PrigenAgileAccountPrototype(_one(ecdsaSigner), 2);
        vm.expectRevert(abi.encodeWithSelector(MultiSignerERC7913.MultiSignerERC7913ZeroThreshold.selector));
        new PrigenAgileAccountPrototype(_one(ecdsaSigner), 0);
    }

    // ------------------------------------------------------- authorization

    function test_onlyEntryPointOrSelfManagesSigners() public {
        vm.prank(OUTSIDER);
        vm.expectRevert(abi.encodeWithSelector(Account.AccountUnauthorized.selector, OUTSIDER));
        account.addSigners(_one(ecdsaSigner2));

        address ownerEoa = vm.addr(ECDSA_KEY);
        vm.prank(ownerEoa);
        vm.expectRevert(abi.encodeWithSelector(Account.AccountUnauthorized.selector, ownerEoa));
        account.rotateSigner(ecdsaSigner, ecdsaSigner2);
        require(account.isSigner(ecdsaSigner) && !account.isSigner(ecdsaSigner2), "UNCHANGED");
    }

    function _grantCall(address to, bytes4 selector, uint48 validUntil, uint32 maxCalls)
        internal
        view
        returns (bytes memory)
    {
        return abi.encodeCall(
            SessionCallExecutor.grantSession, (AGENT, to, selector, uint48(block.timestamp), validUntil, maxCalls)
        );
    }

    function test_agentSessionCannotTargetSignerManagement() public {
        SessionCallExecutor executor = new SessionCallExecutor();
        _self(abi.encodeCall(IERC7579ModuleConfig.installModule, (MODULE_TYPE_EXECUTOR, address(executor), "")));
        uint48 until = uint48(block.timestamp) + 3600;
        // An owner-signed grant that would let an agent call rotateSigner on the account is refused on chain.
        _expectOpExecutionRevert(
            _ownerOp(
                _executeCall(
                    address(executor),
                    _grantCall(address(account), PrigenAgileAccountPrototype.rotateSigner.selector, until, 1)
                )
            ),
            abi.encodeWithSelector(SessionCallExecutor.InvalidTarget.selector)
        );
        // A legitimate session on an ordinary target still works alongside the agile signer set.
        _expectOpSuccess(
            _ownerOp(_executeCall(address(executor), _grantCall(address(target), AgileTarget.ping.selector, until, 1)))
        );
        bytes32 sessionId =
            keccak256(abi.encode(block.chainid, address(executor), address(account), uint64(0), uint256(1)));
        vm.prank(AGENT);
        executor.executeSession(address(account), sessionId, abi.encodeCall(AgileTarget.ping, ()));
        require(target.pings() == 1, "SESSION_PING");
    }

    function test_expiredSessionGrantedByUserOperationCannotExecute() public {
        SessionCallExecutor executor = new SessionCallExecutor();
        _self(abi.encodeCall(IERC7579ModuleConfig.installModule, (MODULE_TYPE_EXECUTOR, address(executor), "")));
        _expectOpSuccess(
            _ownerOp(
                _executeCall(
                    address(executor),
                    _grantCall(address(target), AgileTarget.ping.selector, uint48(block.timestamp) + 1 hours, 5)
                )
            )
        );
        bytes32 sessionId =
            keccak256(abi.encode(block.chainid, address(executor), address(account), uint64(0), uint256(1)));
        require(executor.isSessionActive(address(account), sessionId), "ACTIVE_BEFORE_EXPIRY");
        vm.warp(block.timestamp + 1 hours);
        vm.prank(AGENT);
        vm.expectRevert(abi.encodeWithSelector(SessionCallExecutor.SessionNotActive.selector));
        executor.executeSession(address(account), sessionId, abi.encodeCall(AgileTarget.ping, ()));
        require(target.pings() == 0, "NO_PING_AFTER_EXPIRY");
    }

    // ---------------------------------------------------------------- fuzz

    function testFuzz_nonSignerKeyNeverValidates(uint256 key) public {
        key = 1 + (key % (P256_N - 2));
        vm.assume(key != ECDSA_KEY);
        bytes memory signer = abi.encodePacked(vm.addr(key));
        require(!_accepts(_one(signer), _keys(key)), "NON_SIGNER");
        require(!_accepts(_one(ecdsaSigner), _keys(key)), "IMPERSONATION");
    }
}
