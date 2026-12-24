import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import {
  PINNED_MAINNET_VAULT_CATALOG,
  PINNED_MAINNET_VAULT_SOURCE,
} from "../packages/shared/src/confidential-vault-mainnet";
import {
  deriveConfidentialVaultCatalog,
  sdkVaultFromCatalog,
  type ZamaRegistrySnapshot,
} from "../packages/shared/src/confidential-vaults";
import registry from "../infra/zama-registry/mainnet.json";

const catalog = PINNED_MAINNET_VAULT_CATALOG;

describe("pinned mainnet vault reference list", () => {
  it("vendors the file the manifest hashes, and imports exactly it", async () => {
    const raw = await readFile("infra/zama-registry/mainnet.json");
    const manifest = JSON.parse(
      await readFile("infra/zama-registry/manifest.json", "utf8"),
    ) as { git_source_commit: string; files_sha256sum: Record<string, string> };
    const sha256 = createHash("sha256").update(raw).digest("hex");
    expect(manifest.files_sha256sum["mainnet.json"]).toBe(sha256);
    expect(registry).toEqual(JSON.parse(raw.toString("utf8")));
    expect(PINNED_MAINNET_VAULT_SOURCE).toEqual({
      repo: "zama-ai/protocol-registry",
      commit: manifest.git_source_commit,
      publicCommit: "944485d168957ae5857e675281eec0329c7fb9ff",
      mainnetJsonSha256: sha256,
    });
  });

  it("links every listed Ethereum vault without inventing any", () => {
    const listed = Object.entries(registry.contracts).filter(
      ([, entry]) =>
        entry.chain === "ethereum" &&
        "type" in entry &&
        entry.type === "erc4626_vault",
    );
    expect(listed).toHaveLength(16);
    expect(catalog.unlinked).toEqual([]);
    expect(catalog.vaults.map((v) => v.id).sort()).toEqual(
      listed.map(([key]) => key.replace(/_VAULT$/, "").toLowerCase()).sort(),
    );
  });

  it("is chain id 1 with checksummed addresses taken from mainnet entries", () => {
    expect(catalog.chainId).toBe(1);
    expect(registry.chains.ethereum.chain_id).toBe(1);
    const mainnetAddresses = new Set(
      Object.values(registry.contracts)
        .filter((entry) => entry.chain === "ethereum")
        .flatMap((entry) => Object.values(entry))
        .filter((value) => /^0x[0-9a-fA-F]{40}$/.test(String(value)))
        .map((value) => getAddress(String(value))),
    );
    const addresses = [
      catalog.router,
      ...catalog.vaults.flatMap((v) => [
        v.vault,
        v.underlying.address,
        v.confidentialAsset.address,
        v.confidentialShare.address,
        ...v.depositBatchers.map((b) => b.address),
        ...v.redeemBatchers.map((b) => b.address),
        ...(v.whitelistGate ? [v.whitelistGate] : []),
      ]),
    ];
    for (const address of addresses) {
      expect(address).toBe(getAddress(address));
      expect(mainnetAddresses).toContain(address);
    }
  });

  it("is reference-only and cannot be turned into an SDK deposit vault", () => {
    for (const item of [catalog, ...catalog.vaults]) {
      expect(item.referenceOnly).toBe(true);
      expect(item.executionAllowed).toBe(false);
    }
    expect(JSON.stringify(catalog)).not.toContain('"executionAllowed":true');
    for (const vault of catalog.vaults)
      expect(() => sdkVaultFromCatalog(vault)).toThrow("REFERENCE_ONLY");
  });

  it("never takes mainnet entries under the Sepolia default", () => {
    expect(() =>
      deriveConfidentialVaultCatalog(registry as ZamaRegistrySnapshot),
    ).toThrow("VAULT_ROUTER_MISSING");
  });
});
