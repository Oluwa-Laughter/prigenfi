import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { type Address, getAddress } from "viem";
import {
  assessConfidentialVault,
  assessConfidentialVaultCatalog,
  type ConfidentialVaultCatalogEntry,
  type ConfidentialVaultReader,
  deriveConfidentialVaultCatalog,
  VaultCatalogTimeout,
  VaultReadReverted,
  type ZamaRegistrySnapshot,
} from "../packages/shared/src/confidential-vaults";

async function pinnedRegistry(): Promise<ZamaRegistrySnapshot> {
  const raw = await readFile("infra/zama-registry/testnet.json");
  const manifest = JSON.parse(
    await readFile("infra/zama-registry/manifest.json", "utf8"),
  ) as {
    files_sha256sum: Record<string, string>;
  };
  expect(createHash("sha256").update(raw).digest("hex")).toBe(
    manifest.files_sha256sum["testnet.json"],
  );
  return JSON.parse(raw.toString("utf8")) as ZamaRegistrySnapshot;
}

describe("confidential vault catalog from the pinned Zama registry", () => {
  it("links every Sepolia vault it can and reports the rest", async () => {
    const catalog = deriveConfidentialVaultCatalog(await pinnedRegistry());
    expect(catalog.chainId).toBe(11155111);
    expect(catalog.router).toBe("0xD5BBFF95F3401aeC3B111664F6b72EdAe73814e8");
    expect(catalog.vaults).toHaveLength(15);
    expect(catalog.unlinked.map((item) => item.key).sort()).toEqual([
      "CONFIDENTIAL_WINTERMUTE_WBTC_VAULT",
      "FLOWDESK_AUSD_RWA_VAULT",
    ]);
    const steak = catalog.vaults.find(
      (v) => v.id === "steakhouse_confidential_prime_usdc",
    );
    expect(steak).toMatchObject({
      name: "Steakhouse Confidential Prime USDC",
      vault: "0x3DEcCf4D7C98B573faBA29f695CA06f568E2801f",
      underlying: {
        key: "USDC_MOCK",
        address: "0x9b5Cd13b8eFbB58Dc25A05CF411D8056058aDFfF",
      },
      confidentialAsset: { key: "CONFIDENTIAL_USDC_MOCK", symbol: "cUSDCMock" },
      confidentialShare: {
        key: "CONFIDENTIAL_STEAKCUSDC",
        symbol: "csteakcUSDC",
      },
      whitelistGate: "0x74050Fb3dC7D3c427862Cb3d5bbE0D3Df0c1678d",
    });
    expect(steak?.depositBatchers).toEqual([
      {
        key: "STEAKHOUSE_CONFIDENTIAL_PRIME_USDC_DEPOSIT_VAULT_BATCHER",
        address: "0xF66Fc55060DF981449Fa746e8F58bD003370bE28",
        retired: false,
      },
    ]);
    for (const vault of catalog.vaults) {
      // Asset and share wrappers are distinct, and every vault has both directions.
      expect(vault.confidentialAsset.address).not.toBe(
        vault.confidentialShare.address,
      );
      expect(vault.depositBatchers.length).toBeGreaterThan(0);
      expect(vault.redeemBatchers.length).toBeGreaterThan(0);
      expect(["cUSDCMock", "cUSDTMock", "ctGBP"]).toContain(
        vault.confidentialAsset.symbol,
      );
    }
  });

  it("refuses unknown schemas and a registry without a router", async () => {
    const registry = await pinnedRegistry();
    expect(() =>
      deriveConfidentialVaultCatalog({ ...registry, schema_version: 2 }),
    ).toThrow("REGISTRY_SCHEMA_UNSUPPORTED");
    const contracts = Object.fromEntries(
      Object.entries(registry.contracts).filter(
        ([key]) => key !== "VAULT_BATCHER_ROUTER",
      ),
    );
    expect(() =>
      deriveConfidentialVaultCatalog({ schema_version: 1, contracts }),
    ).toThrow("VAULT_ROUTER_MISSING");
  });

  it("marks retired batcher generations from the registry notes", () => {
    const vault = "0x00000000000000000000000000000000000000a1";
    const underlying = "0x00000000000000000000000000000000000000b1";
    const catalog = deriveConfidentialVaultCatalog({
      schema_version: 1,
      contracts: {
        VAULT_BATCHER_ROUTER: {
          chain: "ethereum_sepolia",
          type: "vault_batcher_router",
          address: "0x00000000000000000000000000000000000000c1",
        },
        X_VAULT: {
          chain: "ethereum_sepolia",
          type: "erc4626_vault",
          address: vault,
          note: "Morpho VaultV2 'X'.",
          underlying_token_address: underlying,
        },
        CX_ASSET: {
          chain: "ethereum_sepolia",
          type: "confidential_wrapper",
          address: "0x00000000000000000000000000000000000000d1",
          underlying_token: underlying,
        },
        CX_SHARE: {
          chain: "ethereum_sepolia",
          type: "confidential_wrapper",
          address: "0x00000000000000000000000000000000000000d2",
          underlying_token_address: vault,
        },
        X_DEPOSIT_VAULT_BATCHER: {
          chain: "ethereum_sepolia",
          type: "vault_batcher",
          address: "0x00000000000000000000000000000000000000e1",
        },
        X_V1_DEPOSIT_VAULT_BATCHER: {
          chain: "ethereum_sepolia",
          type: "vault_batcher",
          address: "0x00000000000000000000000000000000000000e2",
          note: "Generation 1, retired (paused).",
        },
        X_REDEEM_VAULT_BATCHER: {
          chain: "ethereum_sepolia",
          type: "vault_batcher",
          address: "0x00000000000000000000000000000000000000e3",
        },
        // Same prefix on another chain must never be linked.
        X_V9_DEPOSIT_VAULT_BATCHER: {
          chain: "ethereum_hoodi",
          type: "vault_batcher",
          address: "0x00000000000000000000000000000000000000e4",
        },
      },
    });
    expect(
      catalog.vaults[0]?.depositBatchers.map((b) => [b.key, b.retired]),
    ).toEqual([
      ["X_DEPOSIT_VAULT_BATCHER", false],
      ["X_V1_DEPOSIT_VAULT_BATCHER", true],
    ]);
  });
});

describe("confidential vault assessment (stub reader)", () => {
  const A = (n: number) =>
    getAddress(`0x${n.toString(16).padStart(40, "0")}`) as Address;
  const entry: ConfidentialVaultCatalogEntry = {
    id: "x",
    name: "X",
    vault: A(1),
    underlying: { key: "U", address: A(2), symbol: null },
    confidentialAsset: { key: "CA", address: A(3), symbol: null },
    confidentialShare: { key: "CS", address: A(4), symbol: null },
    depositBatchers: [{ key: "D", address: A(5), retired: false }],
    redeemBatchers: [{ key: "R", address: A(6), retired: false }],
    whitelistGate: null,
  };
  const state = (): Record<string, Record<string, unknown>> => ({
    [A(1)]: { asset: A(2) },
    [A(5)]: {
      vault: A(1),
      fromToken: A(3),
      toToken: A(4),
      paused: false,
      closed: false,
      currentBatchId: 3n,
      minBatchAge: 60n,
    },
    [A(6)]: {
      vault: A(1),
      fromToken: A(4),
      toToken: A(3),
      paused: false,
      closed: false,
      currentBatchId: 1n,
      minBatchAge: 60n,
    },
  });
  const reader = (
    s: Record<string, Record<string, unknown>>,
    failTransport = false,
  ): ConfidentialVaultReader => ({
    hasCode: async (address) => {
      if (failTransport) throw new Error("fetch failed");
      return address in s;
    },
    read: async (address, name) => {
      const value = s[address]?.[name];
      if (value === undefined) throw new VaultReadReverted();
      return value;
    },
  });

  it("accepts a consistent vault and never allows execution", async () => {
    const result = await assessConfidentialVault(reader(state()), entry);
    expect(result).toMatchObject({
      status: "consistent",
      acceptsDeposits: true,
      findings: [],
      executionAllowed: false,
    });
  });

  it("flags swapped tokens, wrong vault and missing code", async () => {
    const s = state();
    (s[A(5)] as Record<string, unknown>).fromToken = A(4);
    (s[A(6)] as Record<string, unknown>).vault = A(9);
    const result = await assessConfidentialVault(reader(s), entry);
    expect(result.status).toBe("inconsistent");
    expect(result.acceptsDeposits).toBe(false);
    expect(result.findings).toEqual(
      expect.arrayContaining([
        "BATCHER_FROM_TOKEN_MISMATCH:D",
        "BATCHER_VAULT_MISMATCH:R",
      ]),
    );
    const noCode = state();
    delete noCode[A(1)];
    expect(
      (await assessConfidentialVault(reader(noCode), entry)).findings,
    ).toContain("VAULT_HAS_NO_CODE");
  });

  it("treats paused and missing closed() correctly", async () => {
    const paused = state();
    (paused[A(5)] as Record<string, unknown>).paused = true;
    const p = await assessConfidentialVault(reader(paused), entry);
    expect(p.status).toBe("consistent");
    expect(p.acceptsDeposits).toBe(false);

    const old = state();
    delete (old[A(5)] as Record<string, unknown>).closed;
    const o = await assessConfidentialVault(reader(old), entry);
    expect(o.batchers[0]?.closed).toBeNull();
    expect(o.acceptsDeposits).toBe(true);
  });

  it("reports a dead transport as unavailable, not as a finding about the vault", async () => {
    const result = await assessConfidentialVault(reader(state(), true), entry);
    expect(result.status).toBe("unavailable");
    expect(result.acceptsDeposits).toBe(false);
  });
  it("assesses a catalog in order with bounded concurrency", async () => {
    const vaults = Array.from({ length: 7 }, (_, i) => ({
      ...entry,
      id: `v${i}`,
    }));
    let inFlight = 0;
    let peak = 0;
    const base = reader(state());
    const slow: ConfidentialVaultReader = {
      hasCode: async (address) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight -= 1;
        return address === A(9) || base.hasCode(address);
      },
      read: base.read,
    };
    const result = await assessConfidentialVaultCatalog(
      slow,
      { router: A(9), vaults },
      { concurrency: 2 },
    );
    expect(result.results.map((r) => r.id)).toEqual(vaults.map((v) => v.id));
    expect(result.status).toBe("consistent");
    expect(result.routerHasCode).toBe(true);
    expect(result.executionAllowed).toBe(false);
    // Router probe plus at most 2 vault workers (each probes one address at a time).
    expect(peak).toBeLessThanOrEqual(3);

    const noRouter = await assessConfidentialVaultCatalog(reader(state()), {
      router: A(9),
      vaults,
    });
    expect(noRouter.status).toBe("inconsistent");
    await expect(
      assessConfidentialVaultCatalog(
        reader(state()),
        { router: A(9), vaults },
        {
          concurrency: 0,
        },
      ),
    ).rejects.toThrow("INVALID_CONCURRENCY");
  });

  it("times out as a whole instead of returning a partial verdict", async () => {
    const hang: ConfidentialVaultReader = {
      hasCode: () => new Promise(() => {}),
      read: () => new Promise(() => {}),
    };
    await expect(
      assessConfidentialVaultCatalog(
        hang,
        { router: A(9), vaults: [entry] },
        { deadlineMs: 30 },
      ),
    ).rejects.toBeInstanceOf(VaultCatalogTimeout);
  });
});
