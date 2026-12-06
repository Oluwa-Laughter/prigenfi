import { describe, expect, it } from "vitest";
import { PINNED_CONFIDENTIAL_VAULT_CATALOG as catalog } from "../packages/shared/src/confidential-vault-pinned";
import { VaultCatalogTimeout } from "../packages/shared/src/confidential-vaults";
import {
  cachedConfidentialVaultStatusReader,
  type ConfidentialVaultLiveCheck,
  confidentialVaultRpcProblem,
  confidentialVaultStatusView,
  readConfidentialVaultLiveStatus,
  runConfidentialVaultLiveCheck,
  vaultStatusForPolicy,
} from "../packages/shared/src/confidential-vault-status";

const SECRETISH = "https://rpc.example.invalid/v1/not-a-real-key";

describe("shared confidential vault live status", () => {
  it("never falls back to a public RPC", async () => {
    expect(confidentialVaultRpcProblem(undefined)).toBe(
      "SERVER_RPC_NOT_CONFIGURED",
    );
    expect(confidentialVaultRpcProblem("http://127.0.0.1:8545")).toBe(
      "SERVER_RPC_INVALID",
    );
    expect(confidentialVaultRpcProblem("not a url")).toBe("SERVER_RPC_INVALID");
    expect(confidentialVaultRpcProblem(SECRETISH)).toBeNull();
    expect(await readConfidentialVaultLiveStatus(catalog, undefined)).toEqual({
      status: "unavailable",
      reason: "SERVER_RPC_NOT_CONFIGURED",
    });
  });

  it("reports transport failure without the URL", async () => {
    const live = await readConfidentialVaultLiveStatus(
      catalog,
      "https://127.0.0.1:9/secret-path",
      { timeoutMs: 500 },
    );
    expect(live).toEqual({ status: "unavailable", reason: "RPC_UNAVAILABLE" });
    expect(JSON.stringify(live)).not.toContain("secret-path");
  });

  it("refuses a non-Sepolia chain before reading any vault", async () => {
    let reads = 0;
    const live = await runConfidentialVaultLiveCheck(catalog, {
      getChainId: async () => 1,
      getBlockNumber: async () => {
        reads += 1;
        return 1n;
      },
      getCode: async () => {
        reads += 1;
        return "0x";
      },
      call: async () => {
        reads += 1;
        return {};
      },
    });
    expect(live).toEqual({ status: "unavailable", reason: "WRONG_CHAIN" });
    expect(reads).toBe(0);
  });

  it("uses the bounded catalog assessor and never returns a partial verdict", async () => {
    let inFlight = 0;
    let peak = 0;
    const live = runConfidentialVaultLiveCheck(
      catalog,
      {
        getChainId: async () => 11155111,
        getBlockNumber: async () => 5n,
        // Every code read hangs: the deadline must fire.
        getCode: () => {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          return new Promise(() => {});
        },
        call: () => new Promise(() => {}),
      },
      { concurrency: 3, deadlineMs: 50 },
    );
    await expect(live).rejects.toBeInstanceOf(VaultCatalogTimeout);
    // Router read plus at most three vaults in flight.
    expect(peak).toBeLessThanOrEqual(4);
  });

  it("an unavailable check never reports open deposits", () => {
    const view = confidentialVaultStatusView(catalog, {
      status: "unavailable",
      reason: "SERVER_RPC_NOT_CONFIGURED",
    });
    expect(view.vaults).toHaveLength(15);
    expect(view.vaults.every((v) => !v.acceptsDeposits)).toBe(true);
    expect(view.vaults.every((v) => v.status === "unavailable")).toBe(true);
    expect(view.executionAllowed).toBe(false);
    expect(view.depositsEnabled).toBe(false);
    expect(view.publicFallback).toBe(false);
    const one = confidentialVaultStatusView(
      catalog,
      { status: "unavailable", reason: "RPC_UNAVAILABLE" },
      catalog.vaults[2].id,
    );
    expect(one.vaults.map((v) => v.id)).toEqual([catalog.vaults[2].id]);
    expect(
      confidentialVaultStatusView(
        catalog,
        { status: "unavailable", reason: "RPC_UNAVAILABLE" },
        "unknown_vault",
      ).vaultInCatalog,
    ).toBe(false);
    expect(
      vaultStatusForPolicy(
        { status: "unavailable", reason: "SERVER_RPC_NOT_CONFIGURED" },
        catalog.vaults[0].id,
      ),
    ).toMatchObject({ status: "unavailable", acceptsDeposits: false });
  });

  it("a missing router or unassessed vault is never open for deposits", () => {
    const live: ConfidentialVaultLiveCheck = {
      status: "inconsistent",
      blockNumber: "7",
      routerHasCode: false,
      checkedAt: new Date(0).toISOString(),
      results: [
        {
          id: catalog.vaults[0].id,
          name: catalog.vaults[0].name,
          status: "consistent",
          acceptsDeposits: true,
          vaultHasCode: true,
          vaultAssetMatches: true,
          batchers: [],
          findings: [],
          riskNotes: [],
          executionAllowed: false,
        },
      ],
    };
    expect(vaultStatusForPolicy(live, catalog.vaults[0].id)).toMatchObject({
      status: "inconsistent",
      acceptsDeposits: false,
      reason: "ROUTER_HAS_NO_CODE",
    });
    expect(vaultStatusForPolicy(live, catalog.vaults[1].id)).toMatchObject({
      status: "unavailable",
      acceptsDeposits: false,
      reason: "VAULT_NOT_ASSESSED",
    });
  });

  it("caches completed reads only and re-reads the RPC setting per call", async () => {
    let rpc: string | undefined;
    let calls = 0;
    const completed: ConfidentialVaultLiveCheck = {
      status: "consistent",
      blockNumber: "9",
      routerHasCode: true,
      results: [],
      checkedAt: new Date(0).toISOString(),
    };
    let next: ConfidentialVaultLiveCheck = {
      status: "unavailable",
      reason: "RPC_UNAVAILABLE",
    };
    const read = cachedConfidentialVaultStatusReader(catalog, () => rpc, {
      ttlMs: 60_000,
      read: async () => {
        calls += 1;
        return next;
      },
    });
    expect(await read()).toEqual({
      status: "unavailable",
      reason: "SERVER_RPC_NOT_CONFIGURED",
    });
    expect(calls).toBe(0);
    rpc = SECRETISH;
    expect(await read()).toEqual(next);
    next = completed;
    expect(await read()).toEqual(completed);
    expect(await read()).toEqual(completed);
    expect(calls).toBe(2);
    rpc = undefined;
    expect((await read()).status).toBe("unavailable");
  });
});
