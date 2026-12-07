// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/**
 * @dev TEST-ONLY, NOT Zama or OpenZeppelin code. A minimal ERC-7984-shaped confidential token
 * with the two semantics the deposit executor depends on: an operator must be approved to
 * `confidentialTransferFrom`, and a transfer the holder cannot cover moves an encrypted zero
 * instead of reverting. Runs only against the local cleartext FHEVM mock stack (npm fhevm/forge).
 */
contract LocalConfidentialTokenMock is ZamaEthereumConfig {
    mapping(address holder => euint64) private _balances;
    mapping(address holder => mapping(address spender => uint48)) private _operatorUntil;

    error UnauthorizedSpender(address holder, address spender);
    error UnauthorizedUseOfHandle(bytes32 handle, address user);

    /// @dev Local fixture funding: the plaintext is public, as with any trivial encryption.
    function mintForTest(address to, uint64 amount) external {
        euint64 balance = FHE.add(_balances[to], FHE.asEuint64(amount));
        _balances[to] = balance;
        FHE.allowThis(balance);
        FHE.allow(balance, to);
    }

    function confidentialBalanceOf(address holder) external view returns (euint64) {
        return _balances[holder];
    }

    function setOperator(address operator, uint48 until) external {
        _operatorUntil[msg.sender][operator] = until;
    }

    function isOperator(address holder, address spender) public view returns (bool) {
        return holder == spender || block.timestamp <= _operatorUntil[holder][spender];
    }

    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64 transferred) {
        if (!isOperator(from, msg.sender)) revert UnauthorizedSpender(from, msg.sender);
        if (!FHE.isAllowed(amount, msg.sender)) revert UnauthorizedUseOfHandle(euint64.unwrap(amount), msg.sender);
        euint64 fromBalance = _balances[from];
        ebool covered = FHE.le(amount, fromBalance);
        transferred = FHE.select(covered, amount, FHE.asEuint64(0));
        euint64 newFrom = FHE.sub(fromBalance, transferred);
        euint64 newTo = FHE.add(_balances[to], transferred);
        _balances[from] = newFrom;
        _balances[to] = newTo;
        FHE.allowThis(newFrom);
        FHE.allow(newFrom, from);
        FHE.allowThis(newTo);
        FHE.allow(newTo, to);
        FHE.allowTransient(transferred, msg.sender);
    }
}

/**
 * @dev TEST-ONLY, NOT Zama code. Mimics the deposit side of Zama's
 * `DepositVaultBatcherConfidential` as documented by the Zama SDK 3.7.1:
 * `join(address beneficiary, externalEuint64 encryptedAmount, bytes inputProof)` (selector
 * 0x52277595) imports the amount with `FHE.fromExternal`, pulls it from `msg.sender` through
 * an operator grant and credits the amount actually transferred to `beneficiary`.
 */
contract LocalDepositBatcherMock is ZamaEthereumConfig {
    LocalConfidentialTokenMock public immutable fromToken;
    uint256 public currentBatchId = 1;
    uint256 public joinCount;
    address public lastCaller;
    address public lastBeneficiary;
    mapping(uint256 batchId => mapping(address account => euint64)) private _deposits;

    event Joined(uint256 indexed batchId, address indexed account);

    constructor(LocalConfidentialTokenMock token) {
        fromToken = token;
    }

    function join(address beneficiary, externalEuint64 encryptedAmount, bytes calldata inputProof)
        external
        returns (euint64 joined)
    {
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);
        FHE.allowTransient(amount, address(fromToken));
        joined = fromToken.confidentialTransferFrom(msg.sender, address(this), amount);
        euint64 deposit = FHE.add(_deposits[currentBatchId][beneficiary], joined);
        _deposits[currentBatchId][beneficiary] = deposit;
        FHE.allowThis(deposit);
        FHE.allow(deposit, beneficiary);
        joinCount += 1;
        lastCaller = msg.sender;
        lastBeneficiary = beneficiary;
        emit Joined(currentBatchId, beneficiary);
    }

    function depositOf(uint256 batchId, address account) external view returns (euint64) {
        return _deposits[batchId][account];
    }
}
