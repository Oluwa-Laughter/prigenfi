import { z } from "zod";
import { knownTokenQuery } from "./market-tokens";

/** Provider-specific search identifiers; these are research scopes, not Zama deployments. */
export const publicMarketNetworks = [
  { id: "ethereum", name: "Ethereum", evmChainId: 1 },
  { id: "base", name: "Base", evmChainId: 8453 },
  { id: "arbitrum", name: "Arbitrum", evmChainId: 42161 },
  { id: "optimism", name: "Optimism", evmChainId: 10 },
  { id: "polygon", name: "Polygon", evmChainId: 137 },
  { id: "bsc", name: "BNB Chain", evmChainId: 56 },
] as const;

const networkIds = publicMarketNetworks.map((network) => network.id);
export const marketNetworkSchema = z.enum(
  networkIds as [(typeof networkIds)[number], ...typeof networkIds],
);
export const marketQuerySchema = z
  .string()
  .trim()
  .min(2)
  .max(45)
  .regex(/^(?:0x[a-fA-F0-9]{40}|[a-zA-Z0-9][a-zA-Z0-9./_-]{1,20})$/);
export const marketSearchSchema = z
  .object({
    chain: marketNetworkSchema,
    query: marketQuerySchema,
  })
  .strict();
/**
 * A pool is identified by its contract address (20 bytes) or, for Uniswap v4
 * and other singleton-pool designs, by a 32-byte pool id that is not a
 * contract. Token addresses are always 20 bytes.
 */
export const pairIdPattern = /^0x(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$/;
export function poolIdKind(pairAddress: string): "address" | "pool-id" {
  return pairAddress.length === 66 ? "pool-id" : "address";
}
export const marketPairLookupSchema = z
  .object({
    chain: marketNetworkSchema,
    pairAddress: z.string().regex(pairIdPattern),
  })
  .strict();

const addressPattern = /^0x[a-fA-F0-9]{40}$/;
// Window values are cleaned one by one, so a single odd value shows as
// unavailable instead of dropping the whole pool.
const windowNumbers = z
  .object({
    m5: z.unknown(),
    h1: z.unknown(),
    h6: z.unknown(),
    h24: z.unknown(),
  })
  .partial();
const txnCounts = z.object({ buys: z.unknown(), sells: z.unknown() }).partial();
const tokenSchema = z
  .object({
    address: z.string(),
    name: z.string(),
    symbol: z.string(),
  })
  .passthrough();
const pairSchema = z
  .object({
    chainId: z.string(),
    dexId: z.string(),
    pairAddress: z.string(),
    baseToken: tokenSchema,
    quoteToken: tokenSchema,
    priceNative: z.string().nullish(),
    priceUsd: z.string().nullish(),
    priceChange: windowNumbers.nullish(),
    txns: z.object({ h24: txnCounts.nullish() }).partial().nullish(),
    pairCreatedAt: z.number().optional().nullable(),
    liquidity: z.object({ usd: z.number().optional() }).nullish(),
    volume: windowNumbers.nullish(),
  })
  .passthrough();

/** Price change in percent over the provider's rolling windows. */
export type PriceChangeWindows = {
  m5: number | null;
  h1: number | null;
  h6: number | null;
  h24: number | null;
};

export type MarketPair = {
  chain: string;
  pairAddress: string;
  baseAddress: string;
  quoteAddress: string;
  base: string;
  quote: string;
  baseName: string;
  dex: string;
  priceUsd: string | null;
  /** Quote tokens per base token; absent when the provider omits it. */
  priceNative?: string;
  change24h: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  pairCreatedAtMs: number | null;
  /** "pool-id" for 32-byte singleton pool ids (e.g. Uniswap v4). */
  poolKind: "address" | "pool-id";
  /** Rolling-window price changes from the provider; null when omitted. */
  changes: PriceChangeWindows;
  /** Rolling-window USD volume from the provider; null when omitted. */
  volumes: PriceChangeWindows;
  /** Buy and sell transaction counts over 24 h; null when omitted. */
  txns24h: { buys: number; sells: number } | null;
};
export type MarketFeed = {
  source: "DEX Screener";
  dataClass: "public-market-research";
  network: string;
  chain: string;
  evmChainId: number;
  fetchedAt: string;
  query: string;
  privateTradingAvailable: false;
  searchMethod: "global-symbol" | "chain-token-address" | "chain-known-token";
  pairs: MarketPair[];
};

function finiteNonnegative(value: number | undefined) {
  return value !== undefined && Number.isFinite(value) && value >= 0
    ? value
    : null;
}
function finiteNumber(value: number | undefined) {
  return value !== undefined && Number.isFinite(value) ? value : null;
}
function asNumber(value: unknown) {
  return typeof value === "number" ? value : undefined;
}
function windows(
  input: z.infer<typeof windowNumbers> | null | undefined,
  clean: (value: number | undefined) => number | null,
): PriceChangeWindows {
  return {
    m5: clean(asNumber(input?.m5)),
    h1: clean(asNumber(input?.h1)),
    h6: clean(asNumber(input?.h6)),
    h24: clean(asNumber(input?.h24)),
  };
}
function txnPair(input: z.infer<typeof txnCounts> | null | undefined) {
  const buys = input?.buys;
  const sells = input?.sells;
  return Number.isSafeInteger(buys) &&
    Number.isSafeInteger(sells) &&
    (buys as number) >= 0 &&
    (sells as number) >= 0
    ? { buys: buys as number, sells: sells as number }
    : null;
}
function validPrice(value: string | null | undefined) {
  if (!value || !/^\d+(?:\.\d+)?$/.test(value) || value.length > 60)
    return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? value : null;
}

function cleanProviderLabel(input: string, max: number) {
  const str = input;
  return str.length <= max && /^[A-Za-z0-9][A-Za-z0-9._+/-]*$/.test(str)
    ? str
    : "unverified";
}
function cleanProviderName(input: string, max: number) {
  const str = input;
  return str.length <= max && /^[A-Za-z0-9][A-Za-z0-9 ._+()/-]*$/.test(str)
    ? str
    : "Unverified token";
}
/** Read a bounded provider response. Production fetch has a ReadableStream;
 * allow the json-only test adapter solely in deterministic unit tests. */
export async function boundedProviderJson(
  response: Response,
): Promise<unknown> {
  const limit = 1024 * 1024;
  const length = response.headers?.get("content-length");
  if (length && Number(length) > limit)
    throw new Error("MARKET_PROVIDER_RESPONSE_TOO_LARGE");
  if (!response.body?.getReader) return response.json() as Promise<unknown>;
  const reader = response.body.getReader();
  let size = 0;
  const parts: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error("MARKET_PROVIDER_RESPONSE_TOO_LARGE");
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const payload = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    payload.set(part, offset);
    offset += part.length;
  }
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(payload),
  ) as unknown;
}

function extractPairs(
  input: unknown,
  chain: z.infer<typeof marketNetworkSchema>,
  requiredTokenAddress?: string,
): MarketPair[] {
  const arrayResult = z.array(z.unknown()).safeParse(input);
  const wrapped = z
    .object({ pairs: z.array(z.unknown()).nullish() })
    .safeParse(input);
  if (!arrayResult.success && !wrapped.success)
    throw new Error("UNEXPECTED_MARKET_PROVIDER_RESPONSE");
  const candidatePairs = arrayResult.success
    ? arrayResult.data
    : wrapped.success
      ? (wrapped.data.pairs ?? [])
      : [];
  const seen = new Set<string>();
  const output: MarketPair[] = [];
  for (const row of candidatePairs.slice(0, 350)) {
    const result = pairSchema.safeParse(row);
    if (!result.success) continue;
    const pair = result.data;
    if (
      pair.chainId !== chain ||
      !pairIdPattern.test(pair.pairAddress) ||
      !addressPattern.test(pair.baseToken.address) ||
      !addressPattern.test(pair.quoteToken.address) ||
      (requiredTokenAddress !== undefined &&
        ![
          pair.baseToken.address.toLowerCase(),
          pair.quoteToken.address.toLowerCase(),
        ].includes(requiredTokenAddress.toLowerCase()))
    )
      continue;
    const key = pair.pairAddress.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const change = asNumber(pair.priceChange?.h24);
    output.push({
      chain,
      pairAddress: pair.pairAddress,
      baseAddress: pair.baseToken.address,
      quoteAddress: pair.quoteToken.address,
      // Provider-controlled labels are untrusted model/HTML inputs: allow
      // identifiers, NOT markup, control text, URLs or instructions.
      base: cleanProviderLabel(pair.baseToken.symbol, 24),
      quote: cleanProviderLabel(pair.quoteToken.symbol, 24),
      baseName: cleanProviderName(pair.baseToken.name, 55),
      dex: cleanProviderLabel(pair.dexId, 30),
      priceUsd: validPrice(pair.priceUsd),
      ...(validPrice(pair.priceNative)
        ? { priceNative: validPrice(pair.priceNative) as string }
        : {}),
      change24h:
        change !== undefined && Number.isFinite(change) ? change : null,
      liquidityUsd: finiteNonnegative(pair.liquidity?.usd),
      volume24hUsd: finiteNonnegative(asNumber(pair.volume?.h24)),
      pairCreatedAtMs:
        pair.pairCreatedAt !== undefined &&
        pair.pairCreatedAt !== null &&
        Number.isSafeInteger(pair.pairCreatedAt) &&
        pair.pairCreatedAt > 0
          ? pair.pairCreatedAt
          : null,
      poolKind: poolIdKind(pair.pairAddress),
      changes: windows(pair.priceChange, finiteNumber),
      volumes: windows(pair.volume, finiteNonnegative),
      txns24h: txnPair(pair.txns?.h24),
    });
    // The provider returns at most 30 pools for one token, in no useful order;
    // keep them all so the deepest pool is never dropped.
    if (output.length === (requiredTokenAddress ? 30 : 24)) break;
  }
  return output;
}

function keepCounterpart(pairs: MarketPair[], counterpart?: string) {
  if (!counterpart) return pairs;
  const other = counterpart.toLowerCase();
  return pairs.filter(
    (pair) =>
      pair.baseAddress.toLowerCase() === other ||
      pair.quoteAddress.toLowerCase() === other,
  );
}

function network(chain: z.infer<typeof marketNetworkSchema>) {
  const result = publicMarketNetworks.find((item) => item.id === chain);
  if (!result) throw new Error("UNSUPPORTED_PUBLIC_MARKET_NETWORK");
  return result;
}

export async function searchPublicMarkets(
  input: unknown,
  request: typeof fetch = fetch,
): Promise<MarketFeed> {
  const { chain, query } = marketSearchSchema.parse(input);
  const source = network(chain);
  const addressSearch = addressPattern.test(query);
  // A common symbol maps to its listed address on this network, so the
  // search returns this network's pools rather than a global top 30.
  const known = addressSearch ? null : knownTokenQuery(chain, query);
  const token = addressSearch ? query : known?.token;
  const endpoint = token
    ? `https://api.dexscreener.com/token-pairs/v1/${chain}/${token}`
    : "https://api.dexscreener.com/latest/dex/search?q=" +
      encodeURIComponent(query);
  const response = await request(endpoint, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(7000),
  });
  if (!response.ok) throw new Error("MARKET_PROVIDER_UNAVAILABLE");
  const raw = await boundedProviderJson(response);
  return {
    source: "DEX Screener",
    dataClass: "public-market-research",
    chain,
    network: source.name,
    evmChainId: source.evmChainId,
    query,
    fetchedAt: new Date().toISOString(),
    privateTradingAvailable: false,
    searchMethod: addressSearch
      ? "chain-token-address"
      : known
        ? "chain-known-token"
        : "global-symbol",
    pairs: keepCounterpart(extractPairs(raw, chain, token), known?.counterpart),
  };
}

/** Verify a concrete public pool on one selected chain; never produces an executable quote. */
export async function inspectPublicMarketPair(
  input: unknown,
  request: typeof fetch = fetch,
) {
  const { chain, pairAddress } = marketPairLookupSchema.parse(input);
  const source = network(chain);
  const response = await request(
    `https://api.dexscreener.com/latest/dex/pairs/${chain}/${pairAddress}`,
    {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(7000),
    },
  );
  if (!response.ok) throw new Error("MARKET_PROVIDER_UNAVAILABLE");
  const raw = await boundedProviderJson(response);
  const pairs = extractPairs(raw, chain);
  return {
    source: "DEX Screener" as const,
    dataClass: "public-market-research" as const,
    chain,
    network: source.name,
    evmChainId: source.evmChainId,
    fetchedAt: new Date().toISOString(),
    privateTradingAvailable: false as const,
    pair:
      pairs.find(
        (pair) => pair.pairAddress.toLowerCase() === pairAddress.toLowerCase(),
      ) ?? null,
  };
}
