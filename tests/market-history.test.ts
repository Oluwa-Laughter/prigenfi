import { describe, expect, it } from "vitest";
import {
  fetchMarketHistory,
  marketHistorySchema,
  parseHistoryRows,
} from "../packages/shared/src/market-history";

const V4 = "0x" + "ab".repeat(32);
const TOKEN = "0x" + "c0".repeat(20);
const meta = { base: { address: TOKEN, symbol: "WETH" } };

describe("public price history (GeckoTerminal)", () => {
  it("keeps valid candles in time order and drops bad rows", () => {
    const points = parseHistoryRows([
      [200, 1, 1, 1, 12.5, 1000],
      [100, 1, 1, 1, 10, null],
      [100, 1, 1, 1, 11, 5], // duplicate time
      [300, 1, 1, 1, 0, 5], // zero price
      [400, 1, 1, 1, "12", 5], // not a number
      ["500", 1, 1, 1, 12, 5],
      [600, 1, 1, 1, 13, -1], // bad volume only
    ]);
    expect(points).toEqual([
      { t: 100_000, close: 10, volumeUsd: null },
      { t: 200_000, close: 12.5, volumeUsd: 1000 },
      { t: 600_000, close: 13, volumeUsd: null },
    ]);
  });

  it("accepts 20-byte addresses and 32-byte pool ids, nothing else", () => {
    for (const pairAddress of ["0x" + "a".repeat(40), V4])
      expect(
        marketHistorySchema.safeParse({
          chain: "ethereum",
          pairAddress,
          token: TOKEN,
        }).success,
      ).toBe(true);
    for (const pairAddress of ["0x123", "0x" + "g".repeat(40), "../x"])
      expect(
        marketHistorySchema.safeParse({
          chain: "ethereum",
          pairAddress,
          token: TOKEN,
        }).success,
      ).toBe(false);
    expect(
      marketHistorySchema.safeParse({
        chain: "ethereum",
        pairAddress: V4,
        token: TOKEN,
        range: "1y",
      }).success,
    ).toBe(false);
  });

  it("builds the provider URL from the schema only and labels the source", async () => {
    let url = "";
    const history = await fetchMarketHistory(
      {
        chain: "polygon",
        pairAddress: V4.toUpperCase().replace("0X", "0x"),
        token: TOKEN,
        range: "30d",
      },
      (async (input: string | URL | Request) => {
        url = String(input);
        return new Response(
          JSON.stringify({
            data: { attributes: { ohlcv_list: [[1700000000, 1, 1, 1, 2, 3]] } },
            meta,
          }),
        );
      }) as typeof fetch,
    );
    expect(url).toBe(
      `https://api.geckoterminal.com/api/v2/networks/polygon_pos/pools/${V4}/ohlcv/day?aggregate=1&limit=30&currency=usd&token=${TOKEN}`,
    );
    expect(history.source).toBe("GeckoTerminal");
    expect(history.points).toHaveLength(1);
    expect(history.token).toEqual({ address: TOKEN, symbol: "WETH" });
  });

  it("fails closed on provider errors and malformed bodies", async () => {
    const input = { chain: "ethereum", pairAddress: V4, token: TOKEN };
    await expect(
      fetchMarketHistory(
        input,
        (async () => new Response("no", { status: 429 })) as typeof fetch,
      ),
    ).rejects.toThrow("MARKET_HISTORY_UNAVAILABLE");
    await expect(
      fetchMarketHistory(
        input,
        (async () =>
          new Response(JSON.stringify({ data: {} }))) as typeof fetch,
      ),
    ).rejects.toThrow("MARKET_HISTORY_UNAVAILABLE");
  });

  it("refuses candles priced in a different token than the one asked for", async () => {
    await expect(
      fetchMarketHistory(
        { chain: "ethereum", pairAddress: V4, token: TOKEN },
        (async () =>
          new Response(
            JSON.stringify({
              data: {
                attributes: { ohlcv_list: [[1700000000, 1, 1, 1, 1, 3]] },
              },
              meta: {
                base: { address: "0x" + "a0".repeat(20), symbol: "USDC" },
              },
            }),
          )) as typeof fetch,
      ),
    ).rejects.toThrow("MARKET_HISTORY_TOKEN_MISMATCH");
  });
});

describe("/api/markets/history", () => {
  it("validates input, caches successes briefly and never caches failures", async () => {
    const { GET } =
      await import("../apps/web/src/app/api/markets/history/route");
    const pair = "0x" + "de".repeat(20);
    const url = `http://localhost/api/markets/history?chain=ethereum&pair=${pair}&token=${TOKEN}&range=24h`;
    const ok = () =>
      new Response(
        JSON.stringify({
          data: { attributes: { ohlcv_list: [[1700000000, 1, 1, 1, 2, 3]] } },
          meta,
        }),
      );
    let calls = 0;
    const original = globalThis.fetch;
    try {
      globalThis.fetch = (async () => {
        calls += 1;
        return calls === 1 ? new Response("busy", { status: 429 }) : ok();
      }) as typeof fetch;
      expect((await GET(new Request(url))).status).toBe(503);
      expect((await GET(new Request(url))).status).toBe(200);
      expect((await GET(new Request(url))).status).toBe(200);
      expect(calls).toBe(2);
      expect(
        (await GET(new Request(url.replace(`token=${TOKEN}`, "token=0xbad"))))
          .status,
      ).toBe(400);
      expect(calls).toBe(2);
    } finally {
      globalThis.fetch = original;
    }
  });
});
