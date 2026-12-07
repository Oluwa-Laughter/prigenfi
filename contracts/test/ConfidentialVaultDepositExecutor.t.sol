// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {euint64, externalEuint64} from "encrypted-types/EncryptedTypes.sol";
import {ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ConfidentialVaultDepositExecutor} from "../src/accounts/ConfidentialVaultDepositExecutor.sol";
import {PrigenAccountPolicyHook} from "../src/accounts/PrigenAccountPolicyHook.sol";
import {PrigenAccountFactory} from "../src/accounts/PrigenAccountFactory.sol";
import {PrigenRecoverableAccountPrototype} from "../src/accounts/PrigenRecoverableAccountPrototype.sol";
import {EntryPointV08Harness} from "./helpers/EntryPointV08Harness.sol";
import {LocalConfidentialTokenMock, LocalDepositBatcherMock} from "./helpers/ConfidentialVaultMocks.sol";
import {
    IERC7579Execution,
    IERC7579ModuleConfig,
    MODULE_TYPE_EXECUTOR
} from "@openzeppelin/contracts/interfaces/draft-IERC7579.sol";
import {PackedUserOperation} from "@openzeppelin/contracts/interfaces/draft-IERC4337.sol";

interface IAclView {
    function persistAllowed(bytes32 handle, address account) external view returns (bool);
    function isAllowed(bytes32 handle, address account) external view returns (bool);
}

/**
 * @dev Anvil/Foundry-only. FHE runs on the official Zama cleartext FHEVM mock stack
 * (npm fhevm/forge 0.14.0 and fhevm/solidity 0.13.4): it checks logic and ACL, NOT real
 * ciphertexts, coprocessor latency or HCU cost. Keys are ephemeral Foundry test scalars.
 * Every owner action is a real signed UserOperation through the official EntryPoint v0.8.0,
 * on a `PrigenRecoverableAccountPrototype` created by the factory with the policy hook.
 *
 * `isolate = true` runs each top-level call as its own transaction, so transient ACL grants
 * (EIP-1153) expire between calls exactly as on chain; a missing `allowThis` would fail here.
 */
/// forge-config: default.isolate = true
/// forge-config: default.fuzz.runs = 48
contract ConfidentialVaultDepositExecutorTest is TestFhevm, EntryPointV08Harness {
    uint256 private constant OWNER_KEY = 0xA11CE;
    uint48 private constant DAY = 1 days;
    uint64 private constant BUDGET = 100;
    uint64 private constant FUNDED = 1_000;

    PrigenAccountPolicyHook private hook;
    PrigenRecoverableAccountPrototype private account;
    ConfidentialVaultDepositExecutor private executor;
    LocalConfidentialTokenMock private token;
    LocalDepositBatcherMock private batcher;
    LocalDepositBatcherMock private otherBatcher;
    IAclView private acl;
    bytes private ownerSigner;
    address private agent;
    uint256 private agentKey;
    address private viewer;
    uint256 private viewerKey;
    address private outsider;

    function setUp() public override {
        super.setUp();
        vm.warp(1_800_000_000);
        _deployEntryPointV08();
        acl = IAclView(ZamaConfig.getEthereumCoprocessorConfig().ACLAddress);
        (agent, agentKey) = makeAddrAndKey("agent");
        (viewer, viewerKey) = makeAddrAndKey("viewer");
        outsider = makeAddr("outsider");
        ownerSigner = abi.encodePacked(vm.addr(OWNER_KEY));

        hook = new PrigenAccountPolicyHook();
        PrigenAccountFactory factory = new PrigenAccountFactory();
        account = PrigenRecoverableAccountPrototype(payable(factory.createAccount(_config(), bytes32("c4"))));
        _fundAccount(address(account));

        token = new LocalConfidentialTokenMock();
        batcher = new LocalDepositBatcherMock(token);
        otherBatcher = new LocalDepositBatcherMock(token);
        executor = new ConfidentialVaultDepositExecutor();
        token.mintForTest(address(account), FUNDED);

        _ownerSelf(abi.encodeCall(IERC7579ModuleConfig.installModule, (MODULE_TYPE_EXECUTOR, address(executor), "")));
        _ownerCall(address(executor), abi.encodeCall(executor.setBatcherAllowed, (address(batcher), true)));
        // The operator grant is an OWNER action (the policy hook forbids setOperator for executors).
        _ownerCall(
            address(token), abi.encodeCall(token.setOperator, (address(batcher), uint48(block.timestamp + 365 days)))
        );
    }

    // ------------------------------------------------------------ helpers

    function _config() private view returns (PrigenAccountFactory.AccountConfig memory config) {
        config.signers = new bytes[](1);
        config.signers[0] = ownerSigner;
        config.threshold = 1;
        config.guardians = new bytes[](0);
        config.guardianThreshold = 0;
        config.recoveryDelay = 2 days;
        config.hook = address(hook);
    }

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

    function _exec(address to, bytes memory data) private pure returns (bytes memory) {
        return abi.encodeCall(IERC7579Execution.execute, (bytes32(0), abi.encodePacked(to, uint256(0), data)));
    }

    function _ownerSelf(bytes memory data) private {
        _expectOpSuccess(_ownerOp(_exec(address(account), data)));
    }

    function _ownerCall(address to, bytes memory data) private {
        _expectOpSuccess(_ownerOp(_exec(to, data)));
    }

    function _ownerCallReverts(address to, bytes memory data, bytes memory reason) private {
        _expectOpExecutionRevert(_ownerOp(_exec(to, data)), reason);
    }

    function _grant(address batcher_, uint48 validUntil, uint48 period, uint32 maxCalls)
        private
        view
        returns (ConfidentialVaultDepositExecutor.Grant memory)
    {
        return ConfidentialVaultDepositExecutor.Grant({
            agent: agent,
            batcher: batcher_,
            viewer: viewer,
            validAfter: uint48(block.timestamp),
            validUntil: validUntil,
            period: period,
            maxCalls: maxCalls
        });
    }

    /// @dev Owner grants a session with an encrypted budget (encrypted for the executor, user = account).
    function _grantSession(uint64 budget, uint48 period, uint32 maxCalls) private returns (bytes32 sessionId) {
        (externalEuint64 encBudget, bytes memory proof) = encryptUint64(budget, address(executor), address(account));
        uint256 before = _nonce();
        _ownerCall(
            address(executor),
            abi.encodeCall(
                executor.grantSession,
                (_grant(address(batcher), uint48(block.timestamp) + 20 days, period, maxCalls), encBudget, proof)
            )
        );
        sessionId = keccak256(
            abi.encode(
                block.chainid, address(executor), address(account), executor.epochOf(address(account)), before + 1
            )
        );
        require(executor.isSessionActive(address(account), sessionId), "SESSION_ACTIVE");
    }

    uint256 private _grants;

    function _nonce() private returns (uint256 n) {
        n = _grants;
        _grants += 1;
    }

    /// @dev Agent joins with an amount encrypted for the executor, user = agent.
    function _join(bytes32 sessionId, uint64 amount) private {
        (externalEuint64 enc, bytes memory proof) = encryptUint64(amount, address(executor), agent);
        vm.prank(agent);
        executor.executeJoin(address(account), sessionId, address(batcher), enc, proof);
    }

    function _deposited() private returns (uint64) {
        return plaintextOf(batcher.depositOf(1, address(account)));
    }

    function _balance() private returns (uint64) {
        return plaintextOf(token.confidentialBalanceOf(address(account)));
    }

    function _spent(bytes32 sessionId) private returns (uint64) {
        return decrypt(executor.getSession(address(account), sessionId).spent, address(executor), viewerKey);
    }

    // ------------------------------------------------------ encrypted budget

    function test_withinBudgetJoinMovesTheEncryptedAmountToTheAccountsBatch() public {
        bytes32 sessionId = _grantSession(BUDGET, DAY, 10);
        _join(sessionId, 60);
        assertEq(_deposited(), 60, "joined 60");
        assertEq(_balance(), FUNDED - 60, "pulled from the account");
        assertEq(_spent(sessionId), 60, "spent 60");
        assertEq(batcher.lastCaller(), address(account), "batcher called by the account");
        assertEq(batcher.lastBeneficiary(), address(account), "beneficiary is always the account");
    }

    function test_overBudgetJoinMovesEncryptedZeroAndDoesNotRevert() public {
        bytes32 sessionId = _grantSession(BUDGET, DAY, 10);
        _join(sessionId, 60);
        _join(sessionId, 50); // 110 > 100: must not revert, must move nothing
        assertEq(batcher.joinCount(), 2, "the over-budget join still ran");
        assertEq(_deposited(), 60, "encrypted zero joined");
        assertEq(_balance(), FUNDED - 60, "nothing pulled");
        assertEq(_spent(sessionId), 60, "budget not consumed");
        assertEq(executor.getSession(address(account), sessionId).callsUsed, 2, "call counted");
        _join(sessionId, 40); // exactly the remainder
        assertEq(_deposited(), 100, "remainder fits");
        assertEq(_spent(sessionId), 100, "budget exhausted");
        _join(sessionId, 1);
        assertEq(_deposited(), 100, "exhausted budget moves zero");
    }

    function test_singleRequestAboveBudgetMovesZero() public {
        bytes32 sessionId = _grantSession(BUDGET, DAY, 10);
        _join(sessionId, BUDGET + 1);
        assertEq(_deposited(), 0, "nothing joined");
        assertEq(_balance(), FUNDED, "nothing pulled");
        _join(sessionId, type(uint64).max);
        assertEq(_deposited(), 0, "max uint64 cannot wrap the budget");
        assertEq(_spent(sessionId), 0, "nothing spent");
    }

    function test_budgetResetsEachPeriodAndAlignsToWholePeriods() public {
        bytes32 sessionId = _grantSession(BUDGET, DAY, 20);
        uint48 start = executor.getSession(address(account), sessionId).periodStart;
        _join(sessionId, 100);
        vm.warp(block.timestamp + DAY - 1);
        _join(sessionId, 1);
        assertEq(_deposited(), 100, "same period: exhausted");
        vm.warp(start + DAY);
        _join(sessionId, 100);
        assertEq(_deposited(), 200, "new period: full budget");
        vm.warp(start + 3 * DAY + DAY / 2);
        _join(sessionId, 70);
        assertEq(_deposited(), 270, "skipped periods do not accumulate");
        assertEq(executor.getSession(address(account), sessionId).periodStart, start + 3 * DAY, "aligned");
        _join(sessionId, 31);
        assertEq(_deposited(), 270, "still capped inside the period");
        assertEq(_spent(sessionId), 70, "spent restarts per period");
    }

    /// @dev Documented over-count: a join the account's balance cannot cover moves zero at the token,
    /// but the clamped request is still booked against the budget (fails safe, never under-counts).
    function test_balanceShortfallMovesZeroButConsumesBudget() public {
        bytes32 sessionId = _grantSession(5_000, DAY, 10);
        _join(sessionId, 1_500);
        assertEq(_deposited(), 0, "token moved an encrypted zero");
        assertEq(_balance(), FUNDED, "balance untouched");
        assertEq(_spent(sessionId), 1_500, "budget consumed by the request");
    }

    function testFuzz_joinsMatchPlaintextBudgetModel(uint64 budget, uint64 a, uint64 b, uint64 c) public {
        budget = uint64(bound(budget, 0, FUNDED));
        bytes32 sessionId = _grantSession(budget, DAY, 10);
        uint64[3] memory requests = [a % (FUNDED + 1), b % (FUNDED + 1), c % (FUNDED + 1)];
        uint64 spent;
        for (uint256 i = 0; i < requests.length; ++i) {
            _join(sessionId, requests[i]);
            if (requests[i] <= budget - spent) spent += requests[i];
            assertEq(_deposited(), spent, "deposits follow the model");
        }
        assertEq(_balance(), FUNDED - spent, "balance follows the model");
        assertLe(_spent(sessionId), budget, "never above budget");
    }

    // ------------------------------------------------------------------- ACL

    function test_aclBudgetAndSpentReadableByAccountAndViewerOnlyNeverTheAgent() public {
        bytes32 sessionId = _grantSession(BUDGET, DAY, 10);
        _join(sessionId, 30);
        ConfidentialVaultDepositExecutor.Session memory session = executor.getSession(address(account), sessionId);
        bytes32 budgetHandle = euint64.unwrap(session.budget);
        bytes32 spentHandle = euint64.unwrap(session.spent);

        assertTrue(acl.persistAllowed(budgetHandle, address(executor)), "executor keeps budget");
        assertTrue(acl.persistAllowed(spentHandle, address(executor)), "executor keeps spent");
        assertTrue(acl.persistAllowed(budgetHandle, address(account)), "account reads budget");
        assertTrue(acl.persistAllowed(spentHandle, address(account)), "account reads spent");
        assertTrue(acl.persistAllowed(budgetHandle, viewer), "viewer reads budget");
        assertFalse(acl.isAllowed(budgetHandle, agent), "agent never reads budget");
        assertFalse(acl.isAllowed(spentHandle, agent), "agent never reads spent");
        assertFalse(acl.isAllowed(spentHandle, address(batcher)), "batcher never reads spent");

        assertEq(decrypt(session.budget, address(executor), viewerKey), BUDGET, "viewer decrypts budget");
        vm.expectRevert();
        this.decryptAs(session.spent, agentKey);

        // The joined deposit is the account's; neither the agent nor the executor can read it.
        bytes32 depositHandle = euint64.unwrap(batcher.depositOf(1, address(account)));
        assertTrue(acl.persistAllowed(depositHandle, address(account)), "account owns its deposit");
        assertFalse(acl.isAllowed(depositHandle, agent), "agent cannot read the deposit");
        assertFalse(acl.isAllowed(depositHandle, address(executor)), "executor cannot read the deposit");
    }

    function decryptAs(euint64 handle, uint256 key) external returns (uint64) {
        return decrypt(handle, address(executor), key);
    }

    function test_agentInputMustBeEncryptedForTheExecutorByTheAgent() public {
        bytes32 sessionId = _grantSession(BUDGET, DAY, 10);
        // Encrypted for the batcher instead of the executor.
        (externalEuint64 wrongContract, bytes memory proof1) = encryptUint64(10, address(batcher), agent);
        vm.prank(agent);
        vm.expectRevert();
        executor.executeJoin(address(account), sessionId, address(batcher), wrongContract, proof1);
        // Encrypted by someone else.
        (externalEuint64 wrongUser, bytes memory proof2) = encryptUint64(10, address(executor), outsider);
        vm.prank(agent);
        vm.expectRevert();
        executor.executeJoin(address(account), sessionId, address(batcher), wrongUser, proof2);
        // Reusing the stored budget handle with an empty proof: the agent is not allowed on it.
        externalEuint64 budgetAsInput =
            externalEuint64.wrap(euint64.unwrap(executor.getSession(address(account), sessionId).budget));
        vm.prank(agent);
        vm.expectRevert();
        executor.executeJoin(address(account), sessionId, address(batcher), budgetAsInput, "");
        assertEq(batcher.joinCount(), 0, "nothing joined");
    }

    // ------------------------------------------------------- session limits

    function test_onlyTheAgentAndOnlyTheSessionBatcher() public {
        bytes32 sessionId = _grantSession(BUDGET, DAY, 10);
        (externalEuint64 enc, bytes memory proof) = encryptUint64(10, address(executor), outsider);
        vm.prank(outsider);
        vm.expectRevert(ConfidentialVaultDepositExecutor.NotSessionAgent.selector);
        executor.executeJoin(address(account), sessionId, address(batcher), enc, proof);

        (enc, proof) = encryptUint64(10, address(executor), agent);
        vm.prank(agent);
        vm.expectRevert(ConfidentialVaultDepositExecutor.BatcherMismatch.selector);
        executor.executeJoin(address(account), sessionId, address(otherBatcher), enc, proof);

        // The agent cannot drive the module for a different account.
        vm.prank(agent);
        vm.expectRevert(ConfidentialVaultDepositExecutor.UnknownSession.selector);
        executor.executeJoin(outsider, sessionId, address(batcher), enc, proof);
    }

    function test_removingTheBatcherFromTheWhitelistStopsTheSessionImmediately() public {
        bytes32 sessionId = _grantSession(BUDGET, DAY, 10);
        _ownerCall(address(executor), abi.encodeCall(executor.setBatcherAllowed, (address(batcher), false)));
        assertFalse(executor.isSessionActive(address(account), sessionId), "inactive");
        (externalEuint64 enc, bytes memory proof) = encryptUint64(10, address(executor), agent);
        vm.prank(agent);
        vm.expectRevert(
            abi.encodeWithSelector(ConfidentialVaultDepositExecutor.BatcherNotAllowed.selector, address(batcher))
        );
        executor.executeJoin(address(account), sessionId, address(batcher), enc, proof);
    }

    function test_expiryAndCallLimit() public {
        bytes32 sessionId = _grantSession(BUDGET, DAY, 2);
        _join(sessionId, 1);
        _join(sessionId, 1);
        (externalEuint64 enc, bytes memory proof) = encryptUint64(1, address(executor), agent);
        vm.prank(agent);
        vm.expectRevert(ConfidentialVaultDepositExecutor.CallLimitReached.selector);
        executor.executeJoin(address(account), sessionId, address(batcher), enc, proof);

        bytes32 second = _grantSession(BUDGET, DAY, 5);
        vm.warp(block.timestamp + 20 days);
        (enc, proof) = encryptUint64(1, address(executor), agent);
        vm.prank(agent);
        vm.expectRevert(ConfidentialVaultDepositExecutor.SessionNotActive.selector);
        executor.executeJoin(address(account), second, address(batcher), enc, proof);
    }

    function test_revocationIsImmediate() public {
        bytes32 first = _grantSession(BUDGET, DAY, 10);
        bytes32 second = _grantSession(BUDGET, DAY, 10);
        _ownerCall(address(executor), abi.encodeCall(executor.revokeSession, (first)));
        (externalEuint64 enc, bytes memory proof) = encryptUint64(1, address(executor), agent);
        vm.prank(agent);
        vm.expectRevert(ConfidentialVaultDepositExecutor.SessionNotActive.selector);
        executor.executeJoin(address(account), first, address(batcher), enc, proof);
        _join(second, 1);

        _ownerCall(address(executor), abi.encodeCall(executor.revokeAllSessions, ()));
        (enc, proof) = encryptUint64(1, address(executor), agent);
        vm.prank(agent);
        vm.expectRevert(ConfidentialVaultDepositExecutor.SessionNotActive.selector);
        executor.executeJoin(address(account), second, address(batcher), enc, proof);

        // Uninstall + reinstall never resurrects a session.
        bytes32 third = _grantSession(BUDGET, DAY, 10);
        _ownerSelf(abi.encodeCall(IERC7579ModuleConfig.uninstallModule, (MODULE_TYPE_EXECUTOR, address(executor), "")));
        _ownerSelf(abi.encodeCall(IERC7579ModuleConfig.installModule, (MODULE_TYPE_EXECUTOR, address(executor), "")));
        assertFalse(executor.isSessionActive(address(account), third), "not resurrected");
        assertEq(_deposited(), 1, "only the one allowed join landed");
    }

    // --------------------------------------------------------- grant checks

    function test_grantAndWhitelistValidation() public {
        uint48 until = uint48(block.timestamp) + 1 days;
        (externalEuint64 enc, bytes memory proof) = encryptUint64(BUDGET, address(executor), address(account));
        ConfidentialVaultDepositExecutor.Grant memory g = _grant(address(otherBatcher), until, DAY, 1);
        _ownerCallReverts(
            address(executor),
            abi.encodeCall(executor.grantSession, (g, enc, proof)),
            abi.encodeWithSelector(ConfidentialVaultDepositExecutor.BatcherNotAllowed.selector, address(otherBatcher))
        );

        g = _grant(address(batcher), until, DAY, 1);
        g.agent = address(account);
        _expectGrantError(g, ConfidentialVaultDepositExecutor.InvalidAgent.selector);
        g.agent = address(0);
        _expectGrantError(g, ConfidentialVaultDepositExecutor.InvalidAgent.selector);
        g = _grant(address(batcher), until, DAY, 1);
        g.viewer = agent;
        _expectGrantError(g, ConfidentialVaultDepositExecutor.InvalidViewer.selector);
        g = _grant(address(batcher), uint48(block.timestamp), DAY, 1);
        _expectGrantError(g, ConfidentialVaultDepositExecutor.InvalidWindow.selector);
        g = _grant(address(batcher), uint48(block.timestamp) + 31 days, DAY, 1);
        _expectGrantError(g, ConfidentialVaultDepositExecutor.InvalidWindow.selector);
        g = _grant(address(batcher), until, 59 minutes, 1);
        _expectGrantError(g, ConfidentialVaultDepositExecutor.InvalidPeriod.selector);
        g = _grant(address(batcher), until, 31 days, 1);
        _expectGrantError(g, ConfidentialVaultDepositExecutor.InvalidPeriod.selector);
        g = _grant(address(batcher), until, DAY, 0);
        _expectGrantError(g, ConfidentialVaultDepositExecutor.InvalidCallLimit.selector);
        g = _grant(address(batcher), until, DAY, 101);
        _expectGrantError(g, ConfidentialVaultDepositExecutor.InvalidCallLimit.selector);

        // Whitelist: only contracts, never the account or the module.
        _ownerCallReverts(
            address(executor),
            abi.encodeCall(executor.setBatcherAllowed, (agent, true)),
            abi.encodeWithSelector(ConfidentialVaultDepositExecutor.InvalidBatcher.selector, agent)
        );
        _ownerCallReverts(
            address(executor),
            abi.encodeCall(executor.setBatcherAllowed, (address(account), true)),
            abi.encodeWithSelector(ConfidentialVaultDepositExecutor.InvalidBatcher.selector, address(account))
        );
        // A caller that has not installed the module cannot configure anything.
        vm.prank(outsider);
        vm.expectRevert(abi.encodeWithSelector(ConfidentialVaultDepositExecutor.ModuleNotInstalled.selector, outsider));
        executor.setBatcherAllowed(address(batcher), true);
    }

    function _expectGrantError(ConfidentialVaultDepositExecutor.Grant memory g, bytes4 selector) private {
        (externalEuint64 enc, bytes memory proof) = encryptUint64(BUDGET, address(executor), address(account));
        _ownerCallReverts(
            address(executor), abi.encodeCall(executor.grantSession, (g, enc, proof)), abi.encodeWithSelector(selector)
        );
    }

    function test_identityAndModuleType() public view {
        assertEq(executor.BATCHER_JOIN_SELECTOR(), bytes4(keccak256("join(address,bytes32,bytes)")), "join selector");
        assertEq(executor.BATCHER_JOIN_SELECTOR(), bytes4(0x52277595), "observed on Sepolia");
        assertTrue(executor.isModuleType(MODULE_TYPE_EXECUTOR) && !executor.isModuleType(4), "executor only");
        assertEq(account.hook(), address(hook), "policy hook installed by the factory");
        assertFalse(hook.isForbiddenSelector(executor.BATCHER_JOIN_SELECTOR()), "join passes the hook");
    }
}
