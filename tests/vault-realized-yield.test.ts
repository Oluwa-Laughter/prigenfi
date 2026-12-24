import {
  type Address,
  decodeFunctionData,
  encodeFunctionResult,
  type Hex,
  parseAbi,
} from "viem";
import { describe, expect, it } from "vitest";
import {
  measureRealizedYield,
  REALIZED_YIELD_CAVEAT,
  REALIZED_YIELD_TESTNET_CAVEAT,
  type RealizedYieldClient,
} from "../packages/shared/src/vault-realized-yield";

const abi = parseAbi([
  "function decimals() view returns (uint8)",
  "function asset() view returns (address)",
  "function convertToAssets(uint256) view returns (uint256)",
]);
const VAULT: Address = "0x3DEcCf4D7C98B573faBA29f695CA06f568E2801f";
const ASSET: Address = "0x1111111111111111111111111111111111111111";
const OTHER: Address = "0x2222222222222222222222222222222222222222";
const DAY = 86_400n;

type State = {
  price: bigint;
  timestamp: bigint;
  asset?: Address;
  decimals?: number;
};

/** Block 100 is `from`, block 200 is `to`; no network. */
function fake(
  from: State,
  to: State,
  options: { chainId?: number } = {},
): RealizedYieldClient {
  const at = (blockNumber: bigint) => (blockNumber === 100n ? from : to);
  return {
    getChainId: async () => options.chainId ?? 1,
    getBlock: async ({ blockNumber }) => ({
      timestamp: at(blockNumber).timestamp,
    }),
    call: async ({ data, blockNumber }) => {
      const state = at(blockNumber);
      const decimals = state.decimals ?? 18;
      const { functionName, args } = decodeFunctionData({ abi, data });
      let result: Hex;
      if (functionName === "decimals")
        result = encodeFunctionResult({
          abi,
          functionName,
          result: decimals,
        });
      else if (functionName === "asset")
        result = encodeFunctionResult({
          abi,
          functionName,
          result: state.asset ?? ASSET,
        });
      else {
        expect(args?.[0]).toBe(10n ** BigInt(decimals));
        result = encodeFunctionResult({
          abi,
          functionName: "convertToAssets",
          result: state.price,
        });
      }
      return { data: result };
    },
  };
}

const start: State = { price: 1_000_000n, timestamp: 1_000_000n };
const later = (price: bigint, seconds = 30n * DAY): State => ({
  price,
  timestamp: start.timestamp + seconds,
});
const measure = (
  client: RealizedYieldClient,
  range: { fromBlock?: bigint; toBlock?: bigint; deadlineMs?: number } = {},
) =>
  measureRealizedYield({
    client,
    vault: VAULT,
    fromBlock: 100n,
    toBlock: 200n,
    ...range,
  });
const unavailable = (reason: string) => ({
  status: "unavailable",
  reason,
  executionAllowed: false,
});

describe("measureRealizedYield", () => {
  it("measures the change and annualizes it simply", async () => {
    expect(await measure(fake(start, later(1_001_000n)))).toEqual({
      status: "measured",
      sharePriceFrom: "1000000",
      sharePriceTo: "1001000",
      asset: ASSET,
      periodSeconds: 2_592_000,
      realizedChangeBps: 10,
      // 10 * 365 / 30 = 121.666…
      annualizedSimpleBps: 121.67,
      fromBlock: "100",
      toBlock: "200",
      chainId: 1,
      source: "onchain-erc4626",
      caveat: REALIZED_YIELD_CAVEAT,
      executionAllowed: false,
    });
  });

  it("reports a loss, rounding halves away from zero", async () => {
    const from = { ...start, price: 2_000_000n };
    // ∓1 on 2e6 is ∓0.005 bps.
    expect(await measure(fake(from, later(1_999_999n)))).toMatchObject({
      realizedChangeBps: -0.01,
      annualizedSimpleBps: -0.06,
    });
    expect(await measure(fake(from, later(2_000_001n)))).toMatchObject({
      realizedChangeBps: 0.01,
      annualizedSimpleBps: 0.06,
    });
  });

  it("accepts exactly 24h and refuses anything shorter", async () => {
    expect(await measure(fake(start, later(1_000_100n, DAY)))).toMatchObject({
      status: "measured",
      annualizedSimpleBps: 365,
    });
    expect(await measure(fake(start, later(1_000_100n, DAY - 1n)))).toEqual(
      unavailable("PERIOD_TOO_SHORT"),
    );
  });

  it("refuses an empty or reversed block range", async () => {
    const client = fake(start, later(1_001_000n));
    for (const toBlock of [100n, 99n])
      expect(await measure(client, { toBlock })).toEqual(
        unavailable("INVALID_BLOCK_RANGE"),
      );
  });

  it("refuses a zero share price at either block", async () => {
    for (const client of [
      fake({ ...start, price: 0n }, later(1n)),
      fake(start, later(0n)),
    ])
      expect(await measure(client)).toEqual(unavailable("ZERO_SHARE_PRICE"));
  });

  it("refuses a changed asset or share decimals", async () => {
    const to = later(1_001_000n);
    expect(await measure(fake(start, { ...to, asset: OTHER }))).toEqual(
      unavailable("ASSET_CHANGED"),
    );
    expect(await measure(fake(start, { ...to, decimals: 6 }))).toEqual(
      unavailable("DECIMALS_CHANGED"),
    );
  });

  it("is unavailable when the contract is not ERC-4626", async () => {
    const base = fake(start, later(1_001_000n));
    const calls: RealizedYieldClient["call"][] = [
      async () => ({ data: "0x" }),
      async () => ({}),
      async () => ({ data: "0x01" }),
      async () => {
        throw Object.assign(new Error("reverted"), { code: 3 });
      },
    ];
    for (const call of calls)
      expect(await measure({ ...base, call })).toEqual(
        unavailable("NOT_ERC4626_AT_BLOCK"),
      );
  });

  it("is unavailable on RPC failure without leaking the error", async () => {
    const fail = async (): Promise<never> => {
      throw new Error("missing trie node https://rpc.example/secret");
    };
    const base = fake(start, later(1_001_000n));
    for (const client of [
      { ...base, call: fail },
      { ...base, getBlock: fail },
      { ...base, getChainId: fail },
    ])
      expect(await measure(client)).toEqual(unavailable("RPC_UNAVAILABLE"));
  });

  it("is unavailable when a read hangs past the deadline", async () => {
    const client = {
      ...fake(start, later(1_001_000n)),
      call: () => new Promise<never>(() => {}),
    };
    expect(await measure(client, { deadlineMs: 10 })).toEqual(
      unavailable("RPC_TIMEOUT"),
    );
  });

  it("always attaches the testnet caveat on Sepolia", async () => {
    const options = { chainId: 11155111 };
    const measured = await measure(fake(start, later(1_001_000n), options));
    expect(measured.caveat).toContain(REALIZED_YIELD_TESTNET_CAVEAT);
    const refused = await measure(fake(start, later(0n), options));
    expect(refused.caveat).toBe(REALIZED_YIELD_TESTNET_CAVEAT);
  });
});
