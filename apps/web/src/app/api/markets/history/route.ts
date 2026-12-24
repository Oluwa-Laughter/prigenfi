import { NextResponse } from "next/server";
import {
  fetchMarketHistory,
  MARKET_HISTORY_SOURCE,
  marketHistorySchema,
} from "@prigenfi/shared/market-history";
export const runtime = "nodejs";

// Successful answers are kept for two minutes per pool, token and range, so
// page views do not each call the provider (its free tier is rate limited).
// Bounded; failures are never cached.
const CACHE_MS = 120_000;
const CACHE_MAX = 200;
const cache = new Map<
  string,
  { at: number; value: Awaited<ReturnType<typeof fetchMarketHistory>> }
>();

/**
 * Public price history for one pool (GeckoTerminal). Fetched on the server so
 * the browser never contacts the provider; cached briefly to respect the
 * provider's free-tier limits. No wallets, balances or positions involved.
 */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const input = marketHistorySchema.safeParse({
    chain: params.get("chain") ?? undefined,
    pairAddress: params.get("pair") ?? undefined,
    token: params.get("token") ?? undefined,
    range: params.get("range") ?? undefined,
  });
  if (!input.success)
    return NextResponse.json(
      { error: "Choose a supported network, pool and range.", points: [] },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  try {
    const key = JSON.stringify(input.data).toLowerCase();
    const hit = cache.get(key);
    let history = hit && Date.now() - hit.at < CACHE_MS ? hit.value : null;
    if (!history) {
      history = await fetchMarketHistory(input.data);
      cache.delete(key);
      if (cache.size >= CACHE_MAX) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      cache.set(key, { at: Date.now(), value: history });
    }
    return NextResponse.json(history, {
      headers: {
        "Cache-Control": "public, s-maxage=120, stale-while-revalidate=120",
      },
    });
  } catch {
    return NextResponse.json(
      {
        source: MARKET_HISTORY_SOURCE,
        error: "Price history unavailable.",
        points: [],
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
