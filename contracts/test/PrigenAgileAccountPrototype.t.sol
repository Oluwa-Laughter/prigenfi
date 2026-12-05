// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {PrigenAgileAccountPrototype} from "../src/accounts/PrigenAgileAccountPrototype.sol";
import {SessionCallExecutor} from "../src/accounts/SessionCallExecutor.sol";
import {Account} from "@openzeppelin/contracts/account/Account.sol";
import {IERC7579ModuleConfig, MODULE_TYPE_EXECUTOR} from "@openzeppelin/contracts/interfaces/draft-IERC7579.sol";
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
contract PrigenAgileAccountPrototypeTest {
    VmAgile private constant vm = VmAgile(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 private constant ECDSA_KEY = 0xA11CE;
    uint256 private constant ECDSA_KEY_2 = 0xC0FFEE;
    uint256 private constant P256_KEY = 0xBEEF;
    uint256 private constant P256_N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551;
    address private constant OUTSIDER = address(0xBAD0);

    ERC7913P256Verifier private p256Verifier;
    PrigenAgileAccountPrototype private account;
    address private entryPoint;
    bytes private ecdsaSigner;
    bytes private ecdsaSigner2;
    bytes private p256Signer;

    function setUp() public {
        vm.warp(1_800_000_000);
        p256Verifier = new ERC7913P256Verifier();
        ecdsaSigner = abi.encodePacked(vm.addr(ECDSA_KEY));
        ecdsaSigner2 = abi.encodePacked(vm.addr(ECDSA_KEY_2));
        (uint256 qx, uint256 qy) = vm.publicKeyP256(P256_KEY);
        p256Signer = abi.encodePacked(address(p256Verifier), bytes32(qx), bytes32(qy));
        account = new PrigenAgileAccountPrototype(_one(ecdsaSigner), 1);
        entryPoint = address(account.entryPoint());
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

    /// @dev Returns the validateUserOp result, or type(uint256).max if the call reverted.
    function _validate(bytes memory signature, bytes32 hash) internal returns (uint256) {
        PackedUserOperation memory op;
        op.sender = address(account);
        op.signature = signature;
        vm.prank(entryPoint);
        try account.validateUserOp(op, hash, 0) returns (uint256 result) {
            return result;
        } catch {
            return type(uint256).max;
        }
    }

    function _self(bytes memory data) internal {
        vm.prank(entryPoint);
        account.execute(bytes32(0), abi.encodePacked(address(account), uint256(0), data));
    }

    // -------------------------------------------------------------- identity

    function test_identityAndDelegatecallRefusal() public {
        require(
            keccak256(bytes(account.accountId())) == keccak256("prigenfi.agile-account-prototype.0.2.0"), "ACCOUNT_ID"
        );
        require(!account.supportsExecutionMode(bytes32(uint256(0xff) << 248)), "DELEGATECALL_UNSUPPORTED");
        require(account.threshold() == 1 && account.getSignerCount() == 1, "INITIAL_SET");
        vm.prank(entryPoint);
        vm.expectRevert(abi.encodeWithSelector(PrigenAgileAccountPrototype.PrigenDelegatecallForbidden.selector));
        account.execute(bytes32(uint256(0xff) << 248), abi.encodePacked(address(this), bytes("")));
    }

    // ------------------------------------------------------------ signatures

    function test_ecdsaSignerValidatesOnlyWhenEncodedAndAuthorized() public {
        bytes32 hash = keccak256("prigenfi.agile.userop");
        require(_validate(abi.encode(_one(ecdsaSigner), _one(_ecdsaSig(ECDSA_KEY, hash))), hash) == 0, "OWNER_OK");
        // Valid signature from a key that is not a signer.
        require(
            _validate(abi.encode(_one(ecdsaSigner2), _one(_ecdsaSig(ECDSA_KEY_2, hash))), hash) == 1, "OUTSIDER_KEY"
        );
        // Claiming to be the owner with someone else's signature.
        require(_validate(abi.encode(_one(ecdsaSigner), _one(_ecdsaSig(ECDSA_KEY_2, hash))), hash) == 1, "FORGED_CLAIM");
        // A raw 65-byte owner signature is not the agile encoding and never succeeds.
        require(_validate(_ecdsaSig(ECDSA_KEY, hash), hash) != 0, "RAW_ECDSA_NOT_ACCEPTED");
        require(_validate("", hash) == 1, "EMPTY");
    }

    function test_passkeyStyleP256SignerWorksThroughVerifier() public {
        _self(abi.encodeCall(PrigenAgileAccountPrototype.addSigners, (_one(p256Signer))));
        bytes32 hash = keccak256("prigenfi.agile.p256");
        require(_validate(abi.encode(_one(p256Signer), _one(_p256Sig(P256_KEY, hash))), hash) == 0, "P256_OK");
        require(_validate(abi.encode(_one(p256Signer), _one(_p256Sig(P256_KEY + 1, hash))), hash) == 1, "P256_WRONG");
    }

    /// @dev ERC-7739 nested personal-sign hash for `account` (what a wallet signs for ERC-1271).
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

        bytes32 hash = keccak256("prigenfi.agile.after-rotation");
        require(_validate(abi.encode(_one(ecdsaSigner), _one(_ecdsaSig(ECDSA_KEY, hash))), hash) == 1, "OLD_KEY_DEAD");
        require(_validate(abi.encode(_one(p256Signer), _one(_p256Sig(P256_KEY, hash))), hash) == 0, "NEW_KEY_LIVE");
    }

    function test_rotateToUnknownOldSignerRevertsAtomically() public {
        vm.prank(entryPoint);
        vm.expectRevert();
        account.execute(
            bytes32(0),
            abi.encodePacked(
                address(account),
                uint256(0),
                abi.encodeCall(PrigenAgileAccountPrototype.rotateSigner, (ecdsaSigner2, p256Signer))
            )
        );
        require(!account.isSigner(p256Signer) && account.isSigner(ecdsaSigner), "NO_PARTIAL_ROTATION");
    }

    // ---------------------------------------------------- threshold recovery

    function test_twoOfThreeRecoverySet() public {
        _self(abi.encodeCall(PrigenAgileAccountPrototype.addSigners, (_two(ecdsaSigner2, p256Signer))));
        _self(abi.encodeCall(PrigenAgileAccountPrototype.setThreshold, (2)));
        bytes32 hash = keccak256("prigenfi.agile.2of3");

        // One signer alone is insufficient.
        require(_validate(abi.encode(_one(ecdsaSigner), _one(_ecdsaSig(ECDSA_KEY, hash))), hash) == 1, "ONE_OF_THREE");
        // The same signer twice does not count as two.
        require(
            _validate(
                abi.encode(
                    _two(ecdsaSigner, ecdsaSigner), _two(_ecdsaSig(ECDSA_KEY, hash), _ecdsaSig(ECDSA_KEY, hash))
                ),
                hash
            ) == 1,
            "DUPLICATE_SIGNER"
        );
        // Lost primary key: the two remaining signers still authorize.
        require(
            _validate(
                abi.encode(
                    _two(ecdsaSigner2, p256Signer), _two(_ecdsaSig(ECDSA_KEY_2, hash), _p256Sig(P256_KEY, hash))
                ),
                hash
            ) == 0,
            "RECOVERY_QUORUM"
        );
    }

    function test_thresholdCanNeverBecomeUnreachable() public {
        vm.prank(entryPoint);
        vm.expectRevert(abi.encodeWithSelector(MultiSignerERC7913.MultiSignerERC7913ZeroThreshold.selector));
        account.setThreshold(0);

        vm.prank(entryPoint);
        vm.expectRevert(
            abi.encodeWithSelector(MultiSignerERC7913.MultiSignerERC7913UnreachableThreshold.selector, 1, 2)
        );
        account.setThreshold(2);

        vm.prank(entryPoint);
        vm.expectRevert(
            abi.encodeWithSelector(MultiSignerERC7913.MultiSignerERC7913UnreachableThreshold.selector, 0, 1)
        );
        account.removeSigners(_one(ecdsaSigner));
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
            vm.prank(entryPoint);
            vm.expectRevert(abi.encodeWithSelector(PrigenAgileAccountPrototype.PrigenUnsafeSigner.selector, bad[i]));
            account.addSigners(_one(bad[i]));
        }
        bytes memory tooShort = hex"0102030405";
        vm.prank(entryPoint);
        vm.expectRevert(abi.encodeWithSelector(MultiSignerERC7913.MultiSignerERC7913InvalidSigner.selector, tooShort));
        account.addSigners(_one(tooShort));

        vm.prank(entryPoint);
        vm.expectRevert(
            abi.encodeWithSelector(MultiSignerERC7913.MultiSignerERC7913AlreadyExists.selector, ecdsaSigner)
        );
        account.addSigners(_one(ecdsaSigner));
    }

    function test_signerSetIsCapped() public {
        bytes[] memory many = new bytes[](16);
        for (uint256 i = 0; i < many.length; ++i) {
            many[i] = abi.encodePacked(address(uint160(0x10000 + i)));
        }
        vm.prank(entryPoint);
        vm.expectRevert(abi.encodeWithSelector(PrigenAgileAccountPrototype.PrigenTooManySigners.selector, 17));
        account.addSigners(many);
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

    function test_agentSessionCannotTargetSignerManagement() public {
        SessionCallExecutor executor = new SessionCallExecutor();
        _self(abi.encodeCall(IERC7579ModuleConfig.installModule, (MODULE_TYPE_EXECUTOR, address(executor), "")));
        uint48 nowTs = uint48(block.timestamp);
        vm.prank(entryPoint);
        vm.expectRevert();
        account.execute(
            bytes32(0),
            abi.encodePacked(
                address(executor),
                uint256(0),
                abi.encodeCall(
                    SessionCallExecutor.grantSession,
                    (
                        address(0xA6E47),
                        address(account),
                        PrigenAgileAccountPrototype.rotateSigner.selector,
                        nowTs,
                        nowTs + 3600,
                        1
                    )
                )
            )
        );
        // A legitimate session on an ordinary target still works alongside the agile signer set.
        AgileTarget target = new AgileTarget();
        vm.prank(entryPoint);
        account.execute(
            bytes32(0),
            abi.encodePacked(
                address(executor),
                uint256(0),
                abi.encodeCall(
                    SessionCallExecutor.grantSession,
                    (address(0xA6E47), address(target), AgileTarget.ping.selector, nowTs, nowTs + 3600, 1)
                )
            )
        );
    }

    // ---------------------------------------------------------------- fuzz

    function testFuzz_nonSignerKeyNeverValidates(uint256 key, bytes32 hash) public {
        key = 1 + (key % (P256_N - 2));
        vm.assume(key != ECDSA_KEY);
        bytes memory signer = abi.encodePacked(vm.addr(key));
        require(_validate(abi.encode(_one(signer), _one(_ecdsaSig(key, hash))), hash) == 1, "NON_SIGNER");
        require(_validate(abi.encode(_one(ecdsaSigner), _one(_ecdsaSig(key, hash))), hash) == 1, "IMPERSONATION");
    }
}
