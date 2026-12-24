import type { Config } from "wagmi";
import { getConnection } from "wagmi/actions";

export const SEPOLIA_CHAIN_ID = 11155111;

/** Parse an EIP-1193 `eth_chainId` answer; anything malformed is null. */
export function parseWalletChainId(value: unknown): number | null {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{1,16}$/.test(value))
    return null;
  const id = Number.parseInt(value, 16);
  return Number.isSafeInteger(id) ? id : null;
}

/**
 * Ask the connected wallet itself which chain it is on, right before a
 * signature. Pages only render these actions on Sepolia, but a wallet can
 * switch chains while a page is open; this re-check makes sure nothing is
 * ever signed for another chain (mainnet included). Throws when unsure.
 */
export async function assertWalletOnSepolia(config: Config): Promise<void> {
  const connector = getConnection(config).connector;
  const provider = (await connector?.getProvider()) as
    { request(args: { method: string }): Promise<unknown> } | undefined;
  if (!provider?.request) throw new Error("WALLET_NOT_CONNECTED");
  const id = parseWalletChainId(
    await provider.request({ method: "eth_chainId" }),
  );
  if (id !== SEPOLIA_CHAIN_ID) throw new Error("WALLET_NOT_ON_SEPOLIA");
}

export const WRONG_CHAIN_MESSAGE =
  "Your wallet is not on Sepolia. Switch it to Sepolia and try again. Nothing was signed.";
