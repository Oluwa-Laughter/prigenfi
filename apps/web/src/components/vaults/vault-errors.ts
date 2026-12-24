/**
 * Plain-language reasons for a failed vault action, keyed by the Zama SDK
 * error class name (3.9.x) or the wallet's EIP-1193 code. The returned text
 * never repeats the raw error message, which can hold URLs or values; only a
 * short code is shown so the owner can report it.
 */
const BY_NAME: Record<string, string> = {
  SigningRejectedError:
    "You declined the request in your wallet. Nothing was sent.",
  UserRejectedRequestError:
    "You declined the request in your wallet. Nothing was sent.",
  VaultJoinUnconfirmedError:
    "The transaction was mined but its receipt did not confirm the join. Check it in a block explorer before trying again.",
  InsufficientConfidentialBalanceError:
    "Your confidential balance is lower than this amount. Shield more test tokens first, or enter a smaller amount.",
  NoCiphertextError:
    "You have no confidential balance of this token yet. Shield test tokens first.",
  BalanceCheckUnavailableError:
    "Your confidential balance could not be checked. Sign the decryption permit, then try again.",
  PermitCheckUnavailableError:
    "Your decryption permit could not be checked. Sign it again, then retry.",
  DecryptionFailedError:
    "Zama could not decrypt your balance for this check. Try again in a minute.",
  EncryptionFailedError:
    "Your amount could not be encrypted. Zama's relayer may be busy; try again in a minute.",
  RelayerRequestFailedError:
    "Zama's relayer did not answer. Nothing was sent; try again in a minute.",
  EncryptOffloadUnavailableError:
    "Encryption is unavailable in this browser session. Reload the page and try again.",
  RpcRateLimitError:
    "The Sepolia RPC is rate-limiting requests. Wait a minute and try again.",
  ChainMismatchError: "Switch your wallet to Sepolia, then try again.",
  WalletNotConnectedError: "Connect your wallet, then try again.",
  WalletAccountNotReadyError:
    "Your wallet account is not ready. Unlock it, then try again.",
  SignerRequiredError: "Connect your wallet, then try again.",
  SigningFailedError: "Your wallet could not sign the request. Try again.",
  VaultBatcherPausedError:
    "Deposits into this vault are paused by its batcher owner. Nothing was sent.",
  VaultBatcherReadFailedError:
    "The vault's batcher could not be read on Sepolia. Nothing was sent; try again.",
  TransactionRevertedError:
    "The transaction was rejected on chain (it reverted). Check it in a block explorer.",
  TransactionOutcomeUnknownError:
    "The transaction was sent but its outcome is unknown. Check your wallet's activity before trying again.",
  InsufficientAllowanceError:
    "The token approval is too low for this amount. Approve again, then retry.",
  HcuBlockLimitExceededError:
    "Sepolia's encrypted-computation limit for this block was reached. Try again in a minute.",
  HcuTransactionLimitExceededError:
    "This action needs more encrypted computation than one transaction allows. Try a single vault instead of a group.",
  AclPausedError: "Zama's access-control contract is paused. Try again later.",
};

const SAFE_CODE = /^[A-Za-z][A-Za-z0-9_]{1,63}$/;

export function describeVaultError(error: unknown): {
  code: string;
  message: string;
} {
  const chain: unknown[] = [];
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
    chain.push(current);
    current = (current as { cause?: unknown }).cause;
  }
  for (const item of chain) {
    const name = item instanceof Error ? item.name : "";
    if (name && BY_NAME[name]) return { code: name, message: BY_NAME[name] };
    const code = (item as { code?: unknown } | null)?.code;
    if (code === 4001 || code === "ACTION_REJECTED")
      return {
        code: "USER_REJECTED",
        message: BY_NAME.UserRejectedRequestError as string,
      };
  }
  const first = chain[0];
  const name = first instanceof Error ? first.name : "";
  const code = SAFE_CODE.test(name) && name !== "Error" ? name : "UNKNOWN";
  return {
    code,
    message:
      "Not completed. Your wallet, Zama's relayer or the vault refused the request.",
  };
}
