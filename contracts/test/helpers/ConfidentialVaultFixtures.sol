// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @dev Anvil-only read stubs with the view surface of Zama's vault batchers and an
/// ERC-4626 vault. They hold no assets and are NOT Zama code; they exist only so the
/// read-only assessor can be tested against real deployed bytecode locally.
contract LocalVaultStub {
    address public asset;

    constructor(address asset_) {
        asset = asset_;
    }
}

contract LocalBatcherStub {
    address public vault;
    address public fromToken;
    address public toToken;
    bool public paused;
    bool public closed;
    uint256 public currentBatchId = 7;
    uint256 public minBatchAge = 3600;

    constructor(address vault_, address from_, address to_) {
        vault = vault_;
        fromToken = from_;
        toToken = to_;
    }

    function setPaused(bool value) external {
        paused = value;
    }

    function setClosed(bool value) external {
        closed = value;
    }
}

/// @dev Older batcher generation without closed().
contract LocalBatcherWithoutClosed {
    address public vault;
    address public fromToken;
    address public toToken;
    bool public paused;
    uint256 public currentBatchId = 1;
    uint256 public minBatchAge = 60;

    constructor(address vault_, address from_, address to_) {
        vault = vault_;
        fromToken = from_;
        toToken = to_;
    }
}
