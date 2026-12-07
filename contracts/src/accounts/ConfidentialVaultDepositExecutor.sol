// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {
    IERC7579Module,
    IERC7579ModuleConfig,
    IERC7579Execution,
    MODULE_TYPE_EXECUTOR
} from "@openzeppelin/contracts/interfaces/draft-IERC7579.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title Confidential vault deposit executor PROTOTYPE (Anvil + local FHEVM mocks only, UNAUDITED)
 * @notice ERC-7579 executor module that lets an owner-chosen agent join the open deposit
 * batch of a Zama confidential-vault deposit batcher the owner whitelisted, with an
 * ENCRYPTED per-period budget enforced on chain.
 *
 * What the agent can do: call `executeJoin(account, sessionId, batcher, amount, proof)`.
 * The module itself builds the only call the account makes:
 * `batcher.join(account, clampedAmount, "")` (selector 0x52277595, observed on Sepolia),
 * single call, zero value. The beneficiary is always the account, never the agent.
 *
 * Budget: per session an encrypted `budget` (euint64, set by the owner from an encrypted
 * input) and an encrypted `spent` for the current period. For each join:
 *   remaining = spent <= budget ? budget - spent : 0
 *   amount    = requested <= remaining ? requested : 0       (FHE.le + FHE.select)
 *   spent    += amount
 * An over-budget request therefore joins an encrypted zero; nothing reverts and no event
 * depends on the amount, so the outcome is not revealed to the agent or to observers.
 * `spent` counts the clamped request, not the batcher's actual pull: if the account's
 * confidential balance is short, the token moves less (an encrypted zero) but the budget is
 * still consumed. This over-counts, which errs on the safe side.
 *
 * ACL: budget and spent are kept with `FHE.allowThis` and readable only by the account and
 * an optional owner-chosen viewer (never the agent). The clamped amount gets a transient
 * grant to the account (the batcher imports it with an empty proof, which checks
 * `isAllowed(handle, msg.sender = account)`) and to the batcher (which forwards it to the
 * token); nobody receives a persistent grant on it here.
 *
 * Plaintext, public by design: who the agent is, which batcher, when, how many calls,
 * the session window and the period length. Amounts are never plaintext in this contract.
 *
 * Not handled: the router (`VaultBatcherConfidentialRouter`) is refused because its join
 * ABI is not in the pinned SDK 3.7.1; operator grants on the confidential token stay an
 * owner action (the policy hook forbids `setOperator` for executors); compatibility with
 * the real Sepolia batcher bytecode (empty-proof import) is NOT proven.
 */
contract ConfidentialVaultDepositExecutor is IERC7579Module, ReentrancyGuard, ZamaEthereumConfig {
    /// @notice `join(address beneficiary, externalEuint64 encryptedAmount, bytes inputProof)` of the
    /// Zama deposit batcher (Zama SDK 3.7.1 vaults ABI).
    bytes4 public constant BATCHER_JOIN_SELECTOR = 0x52277595;
    uint48 public constant MAX_SESSION_DURATION = 30 days;
    uint48 public constant MIN_PERIOD = 1 hours;
    uint48 public constant MAX_PERIOD = 30 days;
    uint32 public constant MAX_SESSION_CALLS = 100;

    struct Session {
        address agent;
        address batcher;
        address viewer;
        uint48 validAfter;
        uint48 validUntil;
        uint48 period;
        uint48 periodStart;
        uint32 maxCalls;
        uint32 callsUsed;
        uint64 epoch;
        bool revoked;
        euint64 budget;
        euint64 spent;
    }

    struct Grant {
        address agent;
        address batcher;
        address viewer;
        uint48 validAfter;
        uint48 validUntil;
        uint48 period;
        uint32 maxCalls;
    }

    mapping(address account => uint64) public epochOf;
    mapping(address account => mapping(address batcher => bool)) public isBatcherAllowed;
    mapping(address account => uint256) private _nonceOf;
    mapping(address account => mapping(bytes32 sessionId => Session)) private _sessions;

    event BatcherAllowed(address indexed account, address indexed batcher, bool allowed);
    event DepositSessionGranted(
        address indexed account,
        bytes32 indexed sessionId,
        address indexed agent,
        address batcher,
        uint48 validAfter,
        uint48 validUntil,
        uint48 period,
        uint32 maxCalls
    );
    event DepositSessionRevoked(address indexed account, bytes32 indexed sessionId);
    event AllDepositSessionsRevoked(address indexed account, uint64 newEpoch);
    /// @dev Deliberately carries no amount and no over-budget flag.
    event DepositJoinExecuted(
        address indexed account, bytes32 indexed sessionId, address indexed batcher, uint32 callNumber
    );

    error ModuleNotInstalled(address account);
    error InvalidBatcher(address batcher);
    error BatcherNotAllowed(address batcher);
    error InvalidAgent();
    error InvalidViewer();
    error InvalidWindow();
    error InvalidPeriod();
    error InvalidCallLimit();
    error UnknownSession();
    error SessionNotActive();
    error NotSessionAgent();
    error BatcherMismatch();
    error CallLimitReached();

    // ---------------------------------------------------------------- module

    function onInstall(bytes calldata) external {}

    /// @dev Invalidate every session of the uninstalling account.
    function onUninstall(bytes calldata) external {
        _revokeAll(msg.sender);
    }

    function isModuleType(uint256 moduleTypeId) external pure returns (bool) {
        return moduleTypeId == MODULE_TYPE_EXECUTOR;
    }

    // ---------------------------------------------------------- owner config

    /// @notice Whitelist (or remove) a deposit batcher for the calling account. The owner picks
    /// it from the pinned Zama registry catalog off-chain; on chain only "is a contract and is
    /// not the account/module" can be checked. Removal takes effect for the next call.
    function setBatcherAllowed(address batcher, bool allowed) external {
        address account = msg.sender;
        _requireInstalled(account);
        if (batcher == account || batcher == address(this) || batcher.code.length == 0) revert InvalidBatcher(batcher);
        isBatcherAllowed[account][batcher] = allowed;
        emit BatcherAllowed(account, batcher, allowed);
    }

    /**
     * @notice Grant an agent a deposit session for the calling account with an encrypted
     * per-period budget. `encryptedBudget` must be encrypted for this module with the account as
     * the user (the account is `msg.sender` here); an empty proof accepts a handle the account
     * is already allowed to use.
     */
    function grantSession(Grant calldata grant, externalEuint64 encryptedBudget, bytes calldata budgetProof)
        external
        returns (bytes32 sessionId)
    {
        address account = msg.sender;
        _requireInstalled(account);
        if (grant.agent == address(0) || grant.agent == account || grant.agent == address(this)) revert InvalidAgent();
        if (grant.viewer == grant.agent || grant.viewer == address(this)) revert InvalidViewer();
        if (!isBatcherAllowed[account][grant.batcher]) revert BatcherNotAllowed(grant.batcher);
        if (
            grant.validUntil <= block.timestamp || grant.validUntil <= grant.validAfter
                || grant.validUntil - grant.validAfter > MAX_SESSION_DURATION
                || grant.validUntil > block.timestamp + MAX_SESSION_DURATION
        ) revert InvalidWindow();
        if (grant.period < MIN_PERIOD || grant.period > MAX_PERIOD) revert InvalidPeriod();
        if (grant.maxCalls == 0 || grant.maxCalls > MAX_SESSION_CALLS) revert InvalidCallLimit();

        euint64 budget = FHE.fromExternal(encryptedBudget, budgetProof);
        euint64 spent = FHE.asEuint64(0);
        _grantRead(budget, account, grant.viewer);
        _grantRead(spent, account, grant.viewer);
        sessionId = _storeSession(account, grant, budget, spent);
        _emitGranted(account, sessionId, grant);
    }

    function revokeSession(bytes32 sessionId) external {
        Session storage session = _sessions[msg.sender][sessionId];
        if (session.agent == address(0)) revert UnknownSession();
        session.revoked = true;
        emit DepositSessionRevoked(msg.sender, sessionId);
    }

    function revokeAllSessions() external {
        _revokeAll(msg.sender);
    }

    // ------------------------------------------------------------- agent use

    /**
     * @notice Join `batcher`'s open deposit batch from `account`, clamped to the encrypted budget.
     * `encryptedAmount` must be encrypted for this module with the agent as the user.
     * Reverts only on public facts (caller, window, revocation, batcher, call count); never on
     * the encrypted amount.
     */
    function executeJoin(
        address account,
        bytes32 sessionId,
        address batcher,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) external nonReentrant {
        Session storage session = _sessions[account][sessionId];
        if (session.agent == address(0)) revert UnknownSession();
        if (msg.sender != session.agent) revert NotSessionAgent();
        if (
            session.revoked || session.epoch != epochOf[account] || block.timestamp < session.validAfter
                || block.timestamp >= session.validUntil
        ) revert SessionNotActive();
        if (batcher != session.batcher) revert BatcherMismatch();
        if (!isBatcherAllowed[account][batcher]) revert BatcherNotAllowed(batcher);
        if (session.callsUsed >= session.maxCalls) revert CallLimitReached();
        uint32 callNumber = ++session.callsUsed;

        euint64 amount = _clampToBudget(session, account, FHE.fromExternal(encryptedAmount, inputProof));
        _join(account, batcher, amount);
        emit DepositJoinExecuted(account, sessionId, batcher, callNumber);
    }

    // ------------------------------------------------------------------ views

    function getSession(address account, bytes32 sessionId) external view returns (Session memory) {
        return _sessions[account][sessionId];
    }

    function isSessionActive(address account, bytes32 sessionId) external view returns (bool) {
        Session storage session = _sessions[account][sessionId];
        return session.agent != address(0) && !session.revoked && session.epoch == epochOf[account]
            && block.timestamp >= session.validAfter && block.timestamp < session.validUntil
            && session.callsUsed < session.maxCalls && isBatcherAllowed[account][session.batcher];
    }

    // -------------------------------------------------------------- internal

    /// @dev Encrypted budget check. Returns `requested` when it fits the remaining budget of the
    /// current period, else an encrypted zero, and books it in `spent`. Never branches on secrets.
    function _clampToBudget(Session storage session, address account, euint64 requested)
        private
        returns (euint64 amount)
    {
        // Roll the period forward in whole periods; a new period starts from an encrypted zero.
        if (block.timestamp >= uint256(session.periodStart) + session.period) {
            uint256 elapsed = (block.timestamp - session.periodStart) / session.period;
            session.periodStart = uint48(session.periodStart + elapsed * session.period);
            session.spent = FHE.asEuint64(0);
        }
        euint64 zero = FHE.asEuint64(0);
        euint64 budget = session.budget;
        euint64 spent = session.spent;
        // spent can exceed budget only if a future budget update lowers it; never underflow.
        euint64 remaining = FHE.select(FHE.le(spent, budget), FHE.sub(budget, spent), zero);
        ebool fits = FHE.le(requested, remaining);
        amount = FHE.select(fits, requested, zero);
        euint64 newSpent = FHE.add(spent, amount);
        session.spent = newSpent;
        _grantRead(newSpent, account, session.viewer);
    }

    /// @dev The only call the account makes for an agent: `batcher.join(account, amount, "")`.
    function _join(address account, address batcher, euint64 amount) private {
        // The batcher imports `amount` with an empty proof (checks the account) and forwards it to
        // the token (needs its own access). Transient: valid for this transaction only.
        FHE.allowTransient(amount, account);
        FHE.allowTransient(amount, batcher);
        bytes memory callData = abi.encodeWithSelector(BATCHER_JOIN_SELECTOR, account, amount, bytes(""));
        // mode 0x00..: CALLTYPE_SINGLE + EXECTYPE_DEFAULT; payload = target | value(0) | calldata
        IERC7579Execution(account).executeFromExecutor(bytes32(0), abi.encodePacked(batcher, uint256(0), callData));
    }

    function _storeSession(address account, Grant calldata grant, euint64 budget, euint64 spent)
        private
        returns (bytes32 sessionId)
    {
        uint64 epoch = epochOf[account];
        sessionId = keccak256(abi.encode(block.chainid, address(this), account, epoch, ++_nonceOf[account]));
        Session storage session = _sessions[account][sessionId];
        session.agent = grant.agent;
        session.batcher = grant.batcher;
        session.viewer = grant.viewer;
        session.validAfter = grant.validAfter;
        session.validUntil = grant.validUntil;
        session.period = grant.period;
        session.periodStart = grant.validAfter > block.timestamp ? grant.validAfter : uint48(block.timestamp);
        session.maxCalls = grant.maxCalls;
        session.epoch = epoch;
        session.budget = budget;
        session.spent = spent;
    }

    function _emitGranted(address account, bytes32 sessionId, Grant calldata grant) private {
        emit DepositSessionGranted(
            account,
            sessionId,
            grant.agent,
            grant.batcher,
            grant.validAfter,
            grant.validUntil,
            grant.period,
            grant.maxCalls
        );
    }

    function _grantRead(euint64 handle, address account, address viewer) private {
        FHE.allowThis(handle);
        FHE.allow(handle, account);
        if (viewer != address(0)) FHE.allow(handle, viewer);
    }

    function _requireInstalled(address account) private view {
        if (account.code.length == 0) revert ModuleNotInstalled(account);
        try IERC7579ModuleConfig(account).isModuleInstalled(MODULE_TYPE_EXECUTOR, address(this), "") returns (
            bool installed
        ) {
            if (!installed) revert ModuleNotInstalled(account);
        } catch {
            revert ModuleNotInstalled(account);
        }
    }

    function _revokeAll(address account) private {
        uint64 next = ++epochOf[account];
        emit AllDepositSessionsRevoked(account, next);
    }
}
