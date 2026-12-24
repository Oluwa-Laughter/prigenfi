import { describe, expect, it } from "vitest";
import { PINNED_CONFIDENTIAL_VAULT_CATALOG as catalog } from "../packages/shared/src/confidential-vault-pinned";
import {
  type ConfidentialVaultLiveCheck,
  vaultStatusForPolicy,
} from "../packages/shared/src/confidential-vault-status";
import type { MarketFeed } from "../packages/shared/src/market-research";
import {
  pegReferences,
  planRuntimeProposal,
  type RuntimeVaultHistory,
} from "../packages/shared/src/runtime-agent";
import { evaluateStrategyProposal } from "../packages/shared/src/strategy-proposals";

const now = Math.floor(Date.UTC(2027, 0, 5) / 1000);
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const usdc = catalog.vaults.filter(
  (v) => v.confidentialAsset.symbol === "cUSDCMock",
);
const [first, second] = usdc;
const liveWith = (
  change: Record<string, { status?: string; acceptsDeposits?: boolean }> = {},
) =>
  ({
    status: "consistent",
    blockNumber: "12345678",
    routerHasCode: true,
    checkedAt: iso(now - 5),
    results: catalog.vaults.map((v) => ({
      id: v.id,
      status: "consistent",
      acceptsDeposits: true,
      ...change[v.id],
    })),
  }) as unknown as ConfidentialVaultLiveCheck;
const peg = {
  symbol: "USDC",
  deviationBps: 4,
  pairAddress: "0x3416cF6C708Da44DB2624D63ea0AAef7113527C6",
  observedAt: iso(now - 3),
};
const past = (change: Partial<RuntimeVaultHistory>): RuntimeVaultHistory => ({
  lastProposalAt: null,
  lastRejectedAt: null,
  hasOpenProposal: false,
  keeperLate: false,
  ...change,
});
const base = {
  nowSeconds: now,
  catalog,
  live: liveWith(),
  pegs: { cUSDCMock: peg },
  history: {},
  mandate: {
    rules: {
      allowedVaultIds: [first.id, second.id],
      maxSizingHint: "medium" as const,
      hoursBetweenVaultProposals: 24 as const,
      stopWhenKeeperLate: true,
    },
    expiresAt: iso(now + 7 * 86_400),
  },
};
const resultOf = (change: Partial<typeof base>, id = first.id) =>
  planRuntimeProposal({ ...base, ...change } as typeof base).checks.find(
    (check) => check.vaultId === id,
  )?.result;

describe("PrigenFi agent plan", () => {
  it("drafts a small, sourced proposal that the shared policy accepts", () => {
    const plan = planRuntimeProposal(base);
    expect(plan.checks).toEqual([
      { vaultId: first.id, result: "selected" },
      { vaultId: second.id, result: "eligible" },
    ]);
    const evaluation = evaluateStrategyProposal(plan.proposal, {
      nowSeconds: now,
      catalog,
      vaultStatus: vaultStatusForPolicy(base.live, first.id),
    });
    expect(evaluation).toMatchObject({ valid: true, acceptable: true });
    expect(plan.proposal).toMatchObject({
      vaultId: first.id,
      sizingHint: "small",
      expiresAt: now + 86_400,
    });
    expect(plan.proposal?.rationale).toContain("not by an AI model");
    expect(plan.proposal?.rationale).toContain("no yield data");
  });

  it("produces an acceptable draft for every vault it could choose", () => {
    for (const vault of catalog.vaults) {
      const symbol = vault.confidentialAsset.symbol ?? "";
      const plan = planRuntimeProposal({
        ...base,
        pegs: { [symbol]: peg },
        mandate: {
          ...base.mandate,
          rules: { ...base.mandate.rules, allowedVaultIds: [vault.id] },
        },
      });
      expect(
        evaluateStrategyProposal(plan.proposal, {
          nowSeconds: now,
          catalog,
          vaultStatus: vaultStatusForPolicy(base.live, vault.id),
        }),
        vault.id,
      ).toMatchObject({ valid: true, acceptable: true });
    }
  });

  it.each<[string, string, Partial<typeof base>]>([
    [
      "deposits-closed",
      "closed deposits",
      {
        live: liveWith({ [first.id]: { acceptsDeposits: false } }),
      },
    ],
    [
      "vault-unavailable",
      "contracts that do not match",
      {
        live: liveWith({ [first.id]: { status: "inconsistent" } }),
      },
    ],
    [
      "vault-unreadable",
      "a failed Sepolia read",
      {
        live: liveWith({ [first.id]: { status: "unavailable" } }),
      },
    ],
    ["price-unavailable", "no price", { pegs: {} as never }],
    [
      "off-peg",
      "a broken peg",
      {
        pegs: { cUSDCMock: { ...peg, deviationBps: 101 } },
      },
    ],
    [
      "already-open",
      "an open proposal",
      {
        history: { [first.id]: past({ hasOpenProposal: true }) },
      },
    ],
    [
      "too-soon",
      "a recent suggestion",
      {
        history: { [first.id]: past({ lastProposalAt: now - 3600 }) },
      },
    ],
    [
      "recently-rejected",
      "a recent rejection",
      {
        history: {
          [first.id]: past({
            lastProposalAt: now - 6 * 86_400,
            lastRejectedAt: now - 6 * 86_400,
          }),
        },
      },
    ],
    [
      "keeper-late",
      "an overdue batch",
      {
        history: { [first.id]: past({ keeperLate: true }) },
      },
    ],
  ])(
    "reports %s for %s and picks nothing for that vault",
    (code, _why, change) => {
      expect(resultOf(change)).toBe(code);
      expect(
        planRuntimeProposal({ ...base, ...change } as typeof base).proposal,
      ).not.toMatchObject({ vaultId: first.id });
    },
  );

  it("accepts a deviation of exactly the limit", () => {
    expect(
      resultOf({ pegs: { cUSDCMock: { ...peg, deviationBps: 100 } } }),
    ).toBe("selected");
  });

  it("picks the vault that has waited longest", () => {
    const history = {
      [first.id]: past({ lastProposalAt: now - 2 * 86_400 }),
      [second.id]: past({ lastProposalAt: now - 5 * 86_400 }),
    };
    expect(resultOf({ history }, second.id)).toBe("selected");
  });

  it("never looks outside the mandate or outlives it", () => {
    const plan = planRuntimeProposal({
      ...base,
      mandate: { ...base.mandate, expiresAt: iso(now + 3600) },
    });
    expect(plan.checks).toHaveLength(2);
    expect(plan.proposal?.expiresAt).toBe(now + 3600);
    expect(
      planRuntimeProposal({
        ...base,
        mandate: { ...base.mandate, expiresAt: iso(now - 1) },
      }).proposal,
    ).toBeNull();
  });
});

describe("peg references", () => {
  // Shape and prices as observed on DEX Screener on 2026-12-23.
  const pool = {
    chain: "ethereum",
    pairAddress: "0x3416cF6C708Da44DB2624D63ea0AAef7113527C6",
    baseAddress: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    quoteAddress: "0xdac17f958d2ee523a2206206994597c13d831ec7",
    priceUsd: "1.00081",
    priceNative: "1.0008193",
    liquidityUsd: 136_673_170,
  };
  const read = (...pairs: object[]) =>
    pegReferences({ fetchedAt: iso(now), pairs } as unknown as MarketFeed);

  it("reads both coins from the deepest USDC/USDT pool", () => {
    const readings = read(
      { ...pool, liquidityUsd: 2_000_000, priceUsd: "0.5" },
      pool,
      { ...pool, quoteAddress: `0x${"1".repeat(40)}`, liquidityUsd: 9e9 },
    );
    expect(readings.cUSDCMock).toMatchObject({
      symbol: "USDC",
      deviationBps: 8,
    });
    expect(readings.cUSDTMock).toMatchObject({
      symbol: "USDT",
      deviationBps: 8,
    });
  });

  it("stops both coins when either one slips", () => {
    for (const change of [
      // USDT at $0.95 while USDC holds: the dollar price alone looks fine.
      { priceUsd: "1.0", priceNative: "1.0526" },
      // USDC at $0.95 while USDT holds.
      { priceUsd: "0.95", priceNative: "0.95" },
      // Both at $0.95: the exchange rate alone looks fine.
      { priceUsd: "0.95", priceNative: "1.0" },
    ])
      for (const reading of Object.values(read({ ...pool, ...change })))
        expect(reading.deviationBps).toBeGreaterThan(400);
  });

  it("gives no reading for thin, unpriced, reversed or foreign pools", () => {
    for (const bad of [
      { liquidityUsd: 999_999 },
      { liquidityUsd: null },
      { priceUsd: null },
      { priceNative: undefined },
      { chain: "base" },
      { baseAddress: pool.quoteAddress, quoteAddress: pool.baseAddress },
    ])
      expect(read({ ...pool, ...bad })).toEqual({});
  });
});
