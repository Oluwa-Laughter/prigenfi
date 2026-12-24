/**
 * Canonical addresses of a few widely used tokens per public research
 * network, so a symbol search ("ETH", "USDC/ETH") can ask the provider for
 * that network's pools instead of its global, 30-result symbol search.
 *
 * Each entry was checked against DEX Screener's token-pairs endpoint on
 * 2026-12-24 (the provider reported the expected symbol for that address).
 * Research lookup only: never a trading allowlist or a token safety claim.
 */
export const KNOWN_MARKET_TOKENS = {
  ethereum: {
    WETH: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    USDC: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
    USDT: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
    DAI: "0x6B175474E89094C44Da98b954EedeAC495271d0F",
    WBTC: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599",
  },
  base: {
    WETH: "0x4200000000000000000000000000000000000006",
    USDC: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  },
  arbitrum: {
    WETH: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
    USDC: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    USDT: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9",
    WBTC: "0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f",
  },
  optimism: {
    WETH: "0x4200000000000000000000000000000000000006",
    USDC: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85",
  },
  polygon: {
    WETH: "0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619",
    USDC: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
    WPOL: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270",
  },
  bsc: {
    WBNB: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
    USDT: "0x55d398326f99059fF775485246999027B3197955",
    USDC: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
    ETH: "0x2170Ed0880ac9A755fd29B2688956BD959F933F8",
  },
} as const satisfies Record<string, Record<string, `0x${string}`>>;

type Chain = keyof typeof KNOWN_MARKET_TOKENS;

/** Everyday names people type, mapped to the listed symbol per network. */
const ALIASES: Record<string, string> = {
  ETH: "WETH",
  BTC: "WBTC",
  BNB: "WBNB",
  POL: "WPOL",
  MATIC: "WPOL",
  WMATIC: "WPOL",
  "USD₮0": "USDT",
};

/** The listed address for a typed symbol on one network, if any. */
export function knownTokenAddress(
  chain: Chain,
  symbol: string,
): `0x${string}` | undefined {
  const tokens: Record<string, `0x${string}`> = KNOWN_MARKET_TOKENS[chain];
  const upper = symbol.trim().toUpperCase();
  return tokens[upper] ?? tokens[ALIASES[upper] ?? ""];
}

/**
 * Plan a chain-specific lookup for a symbol query: "ETH" or "USDC/ETH"
 * (also "-" or a space as the separator). Returns the token to fetch pools
 * for and, for a pair, the other side's address to keep.
 */
export function knownTokenQuery(
  chain: Chain,
  query: string,
): { token: `0x${string}`; counterpart?: `0x${string}` } | null {
  const parts = query
    .trim()
    .split(/\s*[/\-\s]\s*/)
    .filter(Boolean);
  if (parts.length === 1) {
    const token = knownTokenAddress(chain, parts[0]);
    return token ? { token } : null;
  }
  if (parts.length !== 2) return null;
  const a = knownTokenAddress(chain, parts[0]);
  const b = knownTokenAddress(chain, parts[1]);
  if (!a || !b || a === b) return null;
  return { token: a, counterpart: b };
}
