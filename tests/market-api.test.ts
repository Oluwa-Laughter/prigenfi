import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../apps/web/src/app/api/markets/route";
import {
  searchPublicMarkets,
  inspectPublicMarketPair,
  marketSearchSchema,
} from "../packages/shared/src/market-research";

// Deterministic test-only API fixtures. Production never serves these prices.
const contract = "0x" + "1".repeat(40);
const token2 = "0x" + "2".repeat(40);
const pairAddress = "0x" + "3".repeat(40);
const pool = (chainId: string, address: string) => ({
  chainId,
  pairAddress: address,
  dexId: "uniswap",
  baseToken: { address: contract, name: "ETH", symbol: "ETH" },
  quoteToken: { address: token2, name: "USD Coin", symbol: "USDC" },
  priceUsd: "2000",
  priceChange: { h24: 2.25 },
  liquidity: { usd: 100000 },
  volume: { h24: 50000 },
});
const fakeJson = (value: unknown): Promise<Response> =>
  Promise.resolve({
    ok: true,
    json: async () => value,
  } as Response);
afterEach(() => vi.unstubAllGlobals());

describe("real public EVM market feed boundary", () => {
  it("rejects unknown networks and prompt-like input before calling upstream", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const url of [
      "http://localhost/api/markets?q=%3Cscript%3E",
      "http://localhost/api/markets?chain=solana&q=ETH",
      "http://localhost/api/markets?chain=javascript%3Aevil&q=ETH",
    ]) {
      expect((await GET(new Request(url))).status).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      marketSearchSchema.safeParse({
        chain: "base",
        query: "USDC",
        rpc: "https://evil",
      }).success,
    ).toBe(false);
  });
  it("returns only correctly scoped on-chain EVM pairs, with real source metadata", async () => {
    const rows = [
      pool("base", pairAddress),
      pool("ethereum", contract),
      pool("base", "javascript:bad"),
      pool("base", pairAddress.toUpperCase().replace("0X", "0x")),
    ];
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ pairs: rows }) });
    vi.stubGlobal("fetch", fetchMock);
    const response = await GET(
      new Request("http://localhost/api/markets?chain=base&q=PEPE"),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      source: "DEX Screener",
      dataClass: "public-market-research",
      network: "Base",
      chain: "base",
      evmChainId: 8453,
      privateTradingAvailable: false,
      searchMethod: "global-symbol",
    });
    expect(body.pairs).toHaveLength(1);
    expect(body.pairs[0].baseAddress).toBe(contract);
    expect(body.pairs[0].pairAddress).toBe(pairAddress);
    expect(fetchMock.mock.calls[0][0]).toContain(
      "api.dexscreener.com/latest/dex/search?q=PEPE",
    );
  });
  it("uses chain-specific token address lookup, never a guessed global pool", async () => {
    const query = token2;
    const calls: string[] = [];
    const request = async (url: string | URL | Request) => {
      calls.push(String(url));
      return fakeJson([
        pool("arbitrum", pairAddress),
        pool("ethereum", contract),
      ]);
    };
    const output = await searchPublicMarkets(
      { chain: "arbitrum", query },
      request as typeof fetch,
    );
    expect(output.searchMethod).toBe("chain-token-address");
    expect(output.pairs).toHaveLength(1);
    expect(calls[0]).toContain(`/token-pairs/v1/arbitrum/${query}`);
    expect(output.privateTradingAvailable).toBe(false);
  });
  it("verifies a particular network pair with no trade capability", async () => {
    const urls: string[] = [];
    const request = async (url: string | URL | Request) => {
      urls.push(String(url));
      return fakeJson({ pairs: [pool("polygon", pairAddress)] });
    };
    const result = await inspectPublicMarketPair(
      { chain: "polygon", pairAddress },
      request as typeof fetch,
    );
    expect(result.pair?.pairAddress).toBe(pairAddress);
    expect(result.privateTradingAvailable).toBe(false);
    expect(urls[0]).toContain(`/latest/dex/pairs/polygon/${pairAddress}`);
  });
  it("drops invalid provider prices, symbols and network identities", async () => {
    const invalid = {
      ...pool("bsc", pairAddress),
      priceUsd: "Infinity",
      liquidity: { usd: -7 },
      baseToken: {
        address: contract,
        name: "long".repeat(30),
        symbol: "BAD".repeat(50),
      },
    };
    const result = await searchPublicMarkets(
      { chain: "bsc", query: "PEPE" },
      (async () =>
        fakeJson({
          pairs: [invalid, pool("solana", contract)],
        })) as typeof fetch,
    );
    expect(result.pairs).toHaveLength(1);
    expect(result.pairs[0].priceUsd).toBeNull();
    expect(result.pairs[0].liquidityUsd).toBeNull();
    expect(result.pairs[0].base.length).toBeLessThanOrEqual(24);
    expect(result.pairs[0].baseName.length).toBeLessThanOrEqual(55);
  });
  it("reports upstream failures instead of fabricating prices", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("network down")),
    );
    const response = await GET(
      new Request("http://localhost/api/markets?chain=base&q=USDC"),
    );
    expect(response.status).toBe(503);
    expect((await response.json()).pairs).toEqual([]);
  });
});

describe("Uniswap v4 and other 32-byte pool ids", () => {
  const v4Pool = "0x" + "ab".repeat(32);
  it("keeps v4 pools, labels them, and carries the provider's windows", async () => {
    const row = {
      ...pool("ethereum", v4Pool),
      labels: ["v4"],
      priceChange: { m5: 0.1, h1: -0.4, h6: 1.2, h24: 2.25 },
      volume: { m5: 10, h1: 900, h6: 5000, h24: 50000 },
      txns: { h24: { buys: 120, sells: 95 } },
    };
    const result = await searchPublicMarkets(
      { chain: "ethereum", query: "PEPE" },
      () => fakeJson({ pairs: [row] }),
    );
    expect(result.pairs).toHaveLength(1);
    const [pair] = result.pairs;
    expect(pair?.poolKind).toBe("pool-id");
    expect(pair?.changes).toEqual({ m5: 0.1, h1: -0.4, h6: 1.2, h24: 2.25 });
    expect(pair?.volumes.h1).toBe(900);
    expect(pair?.txns24h).toEqual({ buys: 120, sells: 95 });
  });
  it("still rejects malformed ids and bad window values", async () => {
    const rows = [
      pool("ethereum", "0x" + "ab".repeat(31)),
      pool("ethereum", "0x" + "zz".repeat(32)),
      {
        ...pool("ethereum", "0x" + "cd".repeat(32)),
        priceChange: { h1: "not a number" },
        volume: { h24: -5 },
        txns: { h24: { buys: 1.5, sells: 2 } },
      },
    ];
    const result = await searchPublicMarkets(
      { chain: "ethereum", query: "PEPE" },
      () => fakeJson({ pairs: rows }),
    );
    expect(result.pairs.map((p) => p.pairAddress)).toEqual([
      "0x" + "cd".repeat(32),
    ]);
    const [pair] = result.pairs;
    expect(pair?.changes.h1).toBeNull();
    expect(pair?.volumes.h24).toBeNull();
    expect(pair?.txns24h).toBeNull();
  });
  it("looks up a v4 pool by id", async () => {
    const fetchMock = vi.fn(() =>
      fakeJson({ pairs: [pool("ethereum", v4Pool)] }),
    );
    const result = await inspectPublicMarketPair(
      { chain: "ethereum", pairAddress: v4Pool },
      fetchMock as unknown as typeof fetch,
    );
    expect(result.pair?.poolKind).toBe("pool-id");
    expect(fetchMock).toHaveBeenCalledWith(
      `https://api.dexscreener.com/latest/dex/pairs/ethereum/${v4Pool}`,
      expect.anything(),
    );
  });
});

describe("common symbols use the selected network's pools", () => {
  const WETH = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";
  const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
  const USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
  const row = (id: string, base: string, quote: string) => ({
    chainId: "ethereum",
    dexId: "uniswap",
    url: "https://dexscreener.com/ethereum/" + id,
    pairAddress: id,
    baseToken: { address: base, name: "Base", symbol: "WETH" },
    quoteToken: { address: quote, name: "Quote", symbol: "USD" },
    priceUsd: "1500",
    liquidity: { usd: 1000 },
    volume: { h24: 10 },
  });
  const rows = [
    row("0x" + "1".repeat(40), WETH, USDC),
    row("0x" + "2".repeat(64), WETH, USDT),
    row("0x" + "3".repeat(40), USDC, USDT), // does not include WETH
  ];

  it("maps ETH to WETH's address on Ethereum and keeps only its pools", async () => {
    const calls: string[] = [];
    const result = await searchPublicMarkets(
      { chain: "ethereum", query: "eth" },
      (async (url: string | URL | Request) => {
        calls.push(String(url));
        return fakeJson(rows);
      }) as typeof fetch,
    );
    expect(calls).toEqual([
      `https://api.dexscreener.com/token-pairs/v1/ethereum/${WETH}`,
    ]);
    expect(result.searchMethod).toBe("chain-known-token");
    expect(result.pairs.map((p) => p.pairAddress)).toEqual([
      "0x" + "1".repeat(40),
      "0x" + "2".repeat(64),
    ]);
  });

  it("filters a known pair query to pools with both tokens", async () => {
    const result = await searchPublicMarkets(
      { chain: "ethereum", query: "ETH/USDT" },
      (async () => fakeJson(rows)) as typeof fetch,
    );
    expect(result.pairs.map((p) => p.pairAddress)).toEqual([
      "0x" + "2".repeat(64),
    ]);
  });

  it("falls back to the global search for unlisted symbols and networks", async () => {
    const calls: string[] = [];
    const request = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return fakeJson({ pairs: [] });
    }) as typeof fetch;
    await searchPublicMarkets({ chain: "ethereum", query: "PEPE" }, request);
    await searchPublicMarkets({ chain: "base", query: "WBTC" }, request);
    await searchPublicMarkets(
      { chain: "ethereum", query: "ETH/PEPE" },
      request,
    );
    expect(calls.every((c) => c.includes("/latest/dex/search?q="))).toBe(true);
  });
});
