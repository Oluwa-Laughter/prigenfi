import type { ConfidentialVaultLiveCheck } from "./confidential-vault-status";
import { vaultStatusForPolicy } from "./confidential-vault-status";
import type { ConfidentialVaultCatalog } from "./confidential-vaults";
import type { MarketFeed } from "./market-research";
import { evaluateMandate, type StoredMandate } from "./owner-mandate";
import {
  type StrategyProposalDraft,
  VAULT_RISK_CODES,
} from "./strategy-proposals";

/**
 * The PrigenFi agent's decision rules. Deterministic and pure: no language
 * model, no network and no randomness. It can only draft a deposit PROPOSAL
 * for the owner, inside an active mandate. It never sees a balance or amount,
 * and never claims a yield, because PrigenFi has no yield data.
 */
export const RUNTIME_PROPOSAL_LIFETIME_SECONDS = 24 * 60 * 60;
/** After the owner says no to a vault, leave it alone this long. */
export const RUNTIME_REJECTION_COOLDOWN_SECONDS = 7 * 24 * 60 * 60;
export const PEG_MAX_DEVIATION_BPS = 100;
/** Thin pools give unreliable prices; below this there is no reference. */
export const PEG_MIN_LIQUIDITY_USD = 1_000_000;

/** Ethereum mainnet coins the Sepolia test assets stand for. */
const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
/** One request covers both coins: the pools of this token. */
export const PEG_FEED_TOKEN = USDC;

export type PegReference = {
  symbol: string;
  deviationBps: number;
  pairAddress: string;
  observedAt: string;
};

const bps = (value: number) => Math.round(Math.abs(value - 1) * 10_000);

/**
 * Peg readings for USDC and USDT from the deepest USDC/USDT pool in the feed,
 * keyed by confidential asset. The feed holds only pools with a standard
 * 20-byte address, so larger Curve or Uniswap v4 pools can be missing. Each coin must be near one dollar AND near the other
 * coin, so either one slipping stops suggestions for both. Empty when there
 * is no deep, fully priced pool.
 */
export function pegReferences(feed: MarketFeed): Record<string, PegReference> {
  const is = (address: string, token: string) =>
    address.toLowerCase() === token.toLowerCase();
  const pool = feed.pairs
    .filter(
      (pair) =>
        pair.chain === "ethereum" &&
        is(pair.baseAddress, USDC) &&
        is(pair.quoteAddress, USDT) &&
        (pair.liquidityUsd ?? 0) >= PEG_MIN_LIQUIDITY_USD &&
        Number(pair.priceUsd) > 0 &&
        Number(pair.priceNative) > 0,
    )
    .sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))[0];
  if (!pool) return {};
  const usdcUsd = Number(pool.priceUsd);
  const rate = Number(pool.priceNative);
  const reading = (symbol: string, usd: number): PegReference => ({
    symbol,
    deviationBps: Math.max(bps(usd), bps(rate)),
    pairAddress: pool.pairAddress,
    observedAt: feed.fetchedAt,
  });
  return {
    cUSDCMock: reading("USDC", usdcUsd),
    cUSDTMock: reading("USDT", usdcUsd / rate),
  };
}

export type RuntimeVaultResult =
  | "selected"
  | "eligible"
  | "vault-unavailable"
  | "vault-unreadable"
  | "deposits-closed"
  | "price-unavailable"
  | "off-peg"
  | "too-soon"
  | "recently-rejected"
  | "already-open"
  | "keeper-late"
  | "not-allowed";

export type RuntimeVaultHistory = {
  /** Unix seconds; null when it never happened. */
  lastProposalAt: number | null;
  lastRejectedAt: number | null;
  hasOpenProposal: boolean;
  keeperLate: boolean;
};

export function planRuntimeProposal(input: {
  nowSeconds: number;
  mandate: StoredMandate;
  catalog: ConfidentialVaultCatalog;
  live: ConfidentialVaultLiveCheck;
  /** Peg readings by confidential asset symbol; missing means unavailable. */
  pegs: Record<string, PegReference>;
  history: Record<string, RuntimeVaultHistory>;
}): {
  checks: { vaultId: string; result: RuntimeVaultResult }[];
  proposal: StrategyProposalDraft | null;
} {
  const { nowSeconds: now, mandate, live } = input;
  const none: RuntimeVaultHistory = {
    lastProposalAt: null,
    lastRejectedAt: null,
    hasOpenProposal: false,
    keeperLate: false,
  };
  const mandateExpiry = Math.floor(Date.parse(mandate.expiresAt) / 1000);
  const candidates = input.catalog.vaults
    .filter((vault) => mandate.rules.allowedVaultIds.includes(vault.id))
    .map((vault) => {
      const history = input.history[vault.id] ?? none;
      const status = vaultStatusForPolicy(live, vault.id);
      const peg = input.pegs[vault.confidentialAsset.symbol ?? ""] ?? null;
      const draft: StrategyProposalDraft = {
        kind: "confidential-vault-deposit",
        chainId: input.catalog.chainId,
        vaultId: vault.id,
        confidentialAsset: vault.confidentialAsset.address,
        riskNotesAcknowledged: [...VAULT_RISK_CODES],
        sizingHint: "small",
        title: `Consider a small deposit: ${vault.name}`.slice(0, 100),
        rationale: [
          "Drafted by PrigenFi's own agent from fixed rules, not by an AI model.",
          "This vault is in your mandate, its Sepolia contracts match Zama's registry, deposits are open, and the coin its test asset stands for trades near its dollar peg on Ethereum.",
          "It was chosen because it has gone longest without a suggestion, not because of its yield: PrigenFi has no yield data.",
          "Say no if you do not hold this asset, or do not want funds waiting for a keeper to settle the batch. The Sepolia asset is an unbacked test token.",
        ].join(" "),
        researchReferences: [
          {
            source: "Live vault check on Sepolia",
            url: `https://sepolia.etherscan.io/address/${vault.vault}`,
            observedAt: status.checkedAt ?? "",
            summary: `At block ${status.blockNumber}, the vault and its batchers match the pinned Zama registry and deposits are open.`,
          },
          {
            source: "DEX Screener",
            url: `https://dexscreener.com/ethereum/${peg?.pairAddress ?? ""}`,
            observedAt: peg?.observedAt ?? "",
            summary: `In a deep USDC/USDT pool on Ethereum, ${peg?.symbol} is within ${((peg?.deviationBps ?? 0) / 100).toFixed(2)}% of its dollar peg.`,
          },
        ],
        expiresAt: Math.min(
          now + RUNTIME_PROPOSAL_LIFETIME_SECONDS,
          mandateExpiry,
        ),
        publicFallback: false,
      };
      const limits = evaluateMandate(mandate, draft, {
        nowSeconds: now,
        lastVaultProposalAt: history.lastProposalAt,
        keeperLate: history.keeperLate,
      }).map((finding) => finding.code);
      const result = ((): RuntimeVaultResult => {
        if (history.hasOpenProposal) return "already-open";
        if (limits.includes("MANDATE_KEEPER_LATE")) return "keeper-late";
        if (
          history.lastRejectedAt !== null &&
          now - history.lastRejectedAt < RUNTIME_REJECTION_COOLDOWN_SECONDS
        )
          return "recently-rejected";
        if (limits.includes("MANDATE_TOO_FREQUENT")) return "too-soon";
        if (limits.length) return "not-allowed";
        // A failed read is retried next run; a mismatch is a real warning.
        if (status.status === "unavailable") return "vault-unreadable";
        if (status.status !== "consistent") return "vault-unavailable";
        if (!status.acceptsDeposits) return "deposits-closed";
        if (!peg) return "price-unavailable";
        if (peg.deviationBps > PEG_MAX_DEVIATION_BPS) return "off-peg";
        return "eligible";
      })();
      return { draft, result, vaultId: vault.id, last: history.lastProposalAt };
    });
  // Longest without a suggestion first; catalog order breaks ties.
  const chosen = candidates
    .filter((candidate) => candidate.result === "eligible")
    .sort((a, b) => (a.last ?? 0) - (b.last ?? 0))[0];
  return {
    checks: candidates.map(({ vaultId, result }) => ({
      vaultId,
      result: chosen?.vaultId === vaultId ? "selected" : result,
    })),
    proposal: chosen?.draft ?? null,
  };
}
