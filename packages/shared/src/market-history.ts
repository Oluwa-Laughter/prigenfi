import { z } from "zod";
import {
  boundedProviderJson,
  marketNetworkSchema,
  pairIdPattern,
} from "./market-research";

/**
 * Public price history for one pool, from GeckoTerminal's free public API.
 * Read-only research data with its source and fetch time. Never a quote, a
 * position or a performance record; gaps stay gaps.
 */
export const MARKET_HISTORY_SOURCE = "GeckoTerminal" as const;

const NETWORK_IDS: Record<z.infer<typeof marketNetworkSchema>, string> = {
  ethereum: "eth",
  base: "base",
  arbitrum: "arbitrum",
  optimism: "optimism",
  polygon: "polygon_pos",
  bsc: "bsc",
};

export const MARKET_HISTORY_RANGES = {
  "24h": { timeframe: "hour", aggregate: 1, limit: 24 },
  "7d": { timeframe: "hour", aggregate: 4, limit: 42 },
  "30d": { timeframe: "day", aggregate: 1, limit: 30 },
} as const;
export type MarketHistoryRange = keyof typeof MARKET_HISTORY_RANGES;

export const marketHistorySchema = z
  .object({
    chain: marketNetworkSchema,
    pairAddress: z.string().regex(pairIdPattern),
    /** The token whose USD price to chart (the page's base token). */
    token: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
    range: z.enum(["24h", "7d", "30d"]).default("7d"),
  })
  .strict();

export type MarketHistoryPoint = {
  /** Candle open time, epoch milliseconds (UTC). */
  t: number;
  /** Closing USD price of the requested token. */
  close: number;
  /** USD volume in the candle; null when the provider gives none. */
  volumeUsd: number | null;
};
export type MarketHistory = {
  source: typeof MARKET_HISTORY_SOURCE;
  dataClass: "public-market-research";
  chain: string;
  pairAddress: string;
  /** The token the prices are for, as the provider confirmed it. */
  token: { address: string; symbol: string };
  range: MarketHistoryRange;
  fetchedAt: string;
  points: MarketHistoryPoint[];
};

const responseSchema = z.object({
  data: z.object({
    attributes: z.object({ ohlcv_list: z.array(z.array(z.unknown())) }),
  }),
  meta: z.object({
    base: z.object({ address: z.string(), symbol: z.string().max(40) }),
  }),
});

export function parseHistoryRows(rows: unknown[][]): MarketHistoryPoint[] {
  const seen = new Set<number>();
  const points: MarketHistoryPoint[] = [];
  for (const row of rows.slice(0, 500)) {
    const [t, , , , close, volume] = row;
    if (
      typeof t !== "number" ||
      !Number.isSafeInteger(t) ||
      t <= 0 ||
      typeof close !== "number" ||
      !Number.isFinite(close) ||
      close <= 0 ||
      seen.has(t)
    )
      continue;
    seen.add(t);
    points.push({
      t: t * 1000,
      close,
      volumeUsd:
        typeof volume === "number" && Number.isFinite(volume) && volume >= 0
          ? volume
          : null,
    });
  }
  return points.sort((a, b) => a.t - b.t);
}

export async function fetchMarketHistory(
  input: unknown,
  request: typeof fetch = fetch,
): Promise<MarketHistory> {
  const { chain, pairAddress, token, range } = marketHistorySchema.parse(input);
  const spec = MARKET_HISTORY_RANGES[range];
  const url =
    `https://api.geckoterminal.com/api/v2/networks/${NETWORK_IDS[chain]}` +
    `/pools/${pairAddress.toLowerCase()}/ohlcv/${spec.timeframe}` +
    `?aggregate=${spec.aggregate}&limit=${spec.limit}&currency=usd&token=${token.toLowerCase()}`;
  const response = await request(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("MARKET_HISTORY_UNAVAILABLE");
  const parsed = responseSchema.safeParse(await boundedProviderJson(response));
  if (!parsed.success) throw new Error("MARKET_HISTORY_UNAVAILABLE");
  // Prices for any other token than the one asked for would mislabel the
  // chart, so they are refused rather than shown.
  const base = parsed.data.meta.base;
  if (base.address.toLowerCase() !== token.toLowerCase())
    throw new Error("MARKET_HISTORY_TOKEN_MISMATCH");
  return {
    source: MARKET_HISTORY_SOURCE,
    dataClass: "public-market-research",
    chain,
    pairAddress,
    token: { address: token, symbol: base.symbol },
    range,
    fetchedAt: new Date().toISOString(),
    points: parseHistoryRows(parsed.data.data.attributes.ohlcv_list),
  };
}
