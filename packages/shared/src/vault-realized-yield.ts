import {
  type Address,
  decodeFunctionResult,
  encodeFunctionData,
  type Hex,
} from "viem";
import { isExecutionRevert } from "./erc7579-assessment";

/**
 * Realized share-price change of a public ERC-4626 vault between two blocks.
 *
 * Backward-looking only: it reports what `convertToAssets(one share)` did
 * between `fromBlock` and `toBlock`. It is not a forecast or a quoted rate, and
 * it ignores any depositor's own entry time, fees at exit or batch settlement
 * delay. Read-only: nothing is signed, sent or stored, no user amount is
 * involved, and every result carries `executionAllowed:false`. Anything that
 * cannot be measured is `unavailable` with a reason and no number.
 */

const SEPOLIA_CHAIN_ID = 11155111;
/** Shorter periods are not annualized. */
export const MIN_YIELD_PERIOD_SECONDS = 86_400;
/** Annualization year: 365 days. */
const YEAR_SECONDS = 31_536_000n;
const DEFAULT_DEADLINE_MS = 30_000;

export const REALIZED_YIELD_CAVEAT =
  "BACKWARD_LOOKING: realized share-price change over the stated period only; not a forecast";
export const REALIZED_YIELD_TESTNET_CAVEAT =
  "TESTNET_ONLY: mock assets; says nothing about mainnet yield";

const erc4626ReadAbi = [
  {
    type: "function",
    name: "decimals",
    inputs: [],
    outputs: [{ type: "uint8" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "asset",
    inputs: [],
    outputs: [{ type: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "convertToAssets",
    inputs: [{ name: "shares", type: "uint256" }],
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
  },
] as const;

/** Minimal client surface; a viem PublicClient satisfies it. */
export type RealizedYieldClient = {
  getChainId(): Promise<number>;
  getBlock(args: { blockNumber: bigint }): Promise<{ timestamp: bigint }>;
  call(args: {
    to: Address;
    data: Hex;
    blockNumber: bigint;
  }): Promise<{ data?: Hex }>;
};

export type RealizedYieldUnavailableReason =
  | "INVALID_BLOCK_RANGE"
  | "RPC_UNAVAILABLE"
  | "RPC_TIMEOUT"
  | "NOT_ERC4626_AT_BLOCK"
  | "ASSET_CHANGED"
  | "DECIMALS_CHANGED"
  | "PERIOD_TOO_SHORT"
  | "ZERO_SHARE_PRICE"
  | "CHANGE_OUT_OF_RANGE";

export type RealizedYield =
  | {
      status: "measured";
      /**
       * `convertToAssets(10**decimals())` at `fromBlock`: one whole share in
       * base units of `asset`, as an integer string.
       */
      sharePriceFrom: string;
      /** The same read at `toBlock`. */
      sharePriceTo: string;
      asset: Address;
      /** Block timestamp at `toBlock` minus the one at `fromBlock`. */
      periodSeconds: number;
      /**
       * Realized change over the period in basis points; negative for a loss.
       * Rounded to 0.01 bps, halves away from zero.
       */
      realizedChangeBps: number;
      /**
       * The realized change scaled linearly to 365 days (simple, not
       * compounded). Computed from the unrounded change, then rounded the same
       * way. A restatement of the past, not an expected return.
       */
      annualizedSimpleBps: number;
      fromBlock: string;
      toBlock: string;
      chainId: number;
      source: "onchain-erc4626";
      caveat: string;
      executionAllowed: false;
    }
  | {
      status: "unavailable";
      reason: RealizedYieldUnavailableReason;
      /** Present when the chain is known to be Sepolia. */
      caveat?: string;
      executionAllowed: false;
    };

class Unavailable extends Error {
  constructor(readonly reason: RealizedYieldUnavailableReason) {
    super(reason);
  }
}

/** Integer division, halves away from zero. `denominator` must be positive. */
function divRound(numerator: bigint, denominator: bigint): bigint {
  const magnitude = numerator < 0n ? -numerator : numerator;
  const rounded = (magnitude * 2n + denominator) / (denominator * 2n);
  return numerator < 0n ? -rounded : rounded;
}

async function readAt(
  client: RealizedYieldClient,
  vault: Address,
  blockNumber: bigint,
) {
  const call = async (data: Hex): Promise<Hex> => {
    let result: Hex | undefined;
    try {
      result = (await client.call({ to: vault, data, blockNumber })).data;
    } catch (error) {
      // A missing archive state is a transport error, not a revert.
      if (isExecutionRevert(error))
        throw new Unavailable("NOT_ERC4626_AT_BLOCK");
      throw error;
    }
    if (!result || result === "0x")
      throw new Unavailable("NOT_ERC4626_AT_BLOCK");
    return result;
  };
  const decode = <T>(read: () => T): T => {
    try {
      return read();
    } catch {
      throw new Unavailable("NOT_ERC4626_AT_BLOCK");
    }
  };
  const [decimalsData, assetData, block] = await Promise.all([
    call(encodeFunctionData({ abi: erc4626ReadAbi, functionName: "decimals" })),
    call(encodeFunctionData({ abi: erc4626ReadAbi, functionName: "asset" })),
    client.getBlock({ blockNumber }),
  ]);
  const decimals = decode(() =>
    decodeFunctionResult({
      abi: erc4626ReadAbi,
      functionName: "decimals",
      data: decimalsData,
    }),
  );
  const asset = decode(() =>
    decodeFunctionResult({
      abi: erc4626ReadAbi,
      functionName: "asset",
      data: assetData,
    }),
  );
  // 10**decimals has to stay a sensible uint256 argument.
  if (decimals > 36) throw new Unavailable("NOT_ERC4626_AT_BLOCK");
  const priceData = await call(
    encodeFunctionData({
      abi: erc4626ReadAbi,
      functionName: "convertToAssets",
      args: [10n ** BigInt(decimals)],
    }),
  );
  const price = decode(() =>
    decodeFunctionResult({
      abi: erc4626ReadAbi,
      functionName: "convertToAssets",
      data: priceData,
    }),
  );
  return { decimals, asset, price, timestamp: block.timestamp };
}

/**
 * Measure the realized share-price change of `vault` from `fromBlock` to
 * `toBlock`. Past blocks need an RPC that still serves their state. The whole
 * measurement is bounded by `deadlineMs`. Never throws on RPC or contract
 * failure, and never returns exception text.
 */
export async function measureRealizedYield({
  client,
  vault,
  fromBlock,
  toBlock,
  deadlineMs = DEFAULT_DEADLINE_MS,
}: {
  client: RealizedYieldClient;
  vault: Address;
  fromBlock: bigint;
  toBlock: bigint;
  deadlineMs?: number;
}): Promise<RealizedYield> {
  let chainId: number | undefined;
  const unavailable = (
    reason: RealizedYieldUnavailableReason,
  ): RealizedYield => ({
    status: "unavailable",
    reason,
    ...(chainId === SEPOLIA_CHAIN_ID
      ? { caveat: REALIZED_YIELD_TESTNET_CAVEAT }
      : {}),
    executionAllowed: false,
  });
  const run = async (): Promise<RealizedYield> => {
    chainId = await client.getChainId();
    if (fromBlock < 0n || toBlock <= fromBlock)
      return unavailable("INVALID_BLOCK_RANGE");
    const [from, to] = await Promise.all([
      readAt(client, vault, fromBlock),
      readAt(client, vault, toBlock),
    ]);
    if (from.asset !== to.asset) return unavailable("ASSET_CHANGED");
    if (from.decimals !== to.decimals) return unavailable("DECIMALS_CHANGED");
    const period = to.timestamp - from.timestamp;
    if (period < BigInt(MIN_YIELD_PERIOD_SECONDS))
      return unavailable("PERIOD_TOO_SHORT");
    if (from.price === 0n || to.price === 0n)
      return unavailable("ZERO_SHARE_PRICE");
    // Hundredths of a basis point: 1 = 0.01 bps = 1e-6.
    const scaled = (to.price - from.price) * 1_000_000n;
    const change = Number(divRound(scaled, from.price));
    const annualized = Number(
      divRound(scaled * YEAR_SECONDS, from.price * period),
    );
    if (
      !Number.isSafeInteger(change) ||
      !Number.isSafeInteger(annualized) ||
      !Number.isSafeInteger(Number(period))
    )
      return unavailable("CHANGE_OUT_OF_RANGE");
    return {
      status: "measured",
      sharePriceFrom: from.price.toString(),
      sharePriceTo: to.price.toString(),
      asset: to.asset,
      periodSeconds: Number(period),
      realizedChangeBps: change / 100,
      annualizedSimpleBps: annualized / 100,
      fromBlock: fromBlock.toString(),
      toBlock: toBlock.toString(),
      chainId,
      source: "onchain-erc4626",
      caveat:
        chainId === SEPOLIA_CHAIN_ID
          ? `${REALIZED_YIELD_CAVEAT}. ${REALIZED_YIELD_TESTNET_CAVEAT}`
          : REALIZED_YIELD_CAVEAT,
      executionAllowed: false,
    };
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Unavailable("RPC_TIMEOUT")),
          deadlineMs,
        );
      }),
    ]);
  } catch (error) {
    return unavailable(
      error instanceof Unavailable ? error.reason : "RPC_UNAVAILABLE",
    );
  } finally {
    clearTimeout(timer);
  }
}
