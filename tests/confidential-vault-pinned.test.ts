import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  PINNED_CONFIDENTIAL_VAULT_CATALOG,
  PINNED_CONFIDENTIAL_VAULT_SOURCE,
} from "../packages/shared/src/confidential-vault-pinned";
import {
  deriveConfidentialVaultCatalog,
  type ZamaRegistrySnapshot,
} from "../packages/shared/src/confidential-vaults";

describe("bundled confidential vault catalog", () => {
  it("is derived from the hash-checked pinned registry snapshot", async () => {
    const raw = await readFile("infra/zama-registry/testnet.json");
    const manifest = JSON.parse(
      await readFile("infra/zama-registry/manifest.json", "utf8"),
    ) as { git_source_commit: string; files_sha256sum: Record<string, string> };
    const sha256 = createHash("sha256").update(raw).digest("hex");
    expect(manifest.files_sha256sum["testnet.json"]).toBe(sha256);
    expect(PINNED_CONFIDENTIAL_VAULT_SOURCE).toEqual({
      repo: "zama-ai/protocol-registry",
      commit: manifest.git_source_commit,
      publicCommit: "944485d168957ae5857e675281eec0329c7fb9ff",
      testnetJsonSha256: sha256,
    });
    expect(PINNED_CONFIDENTIAL_VAULT_CATALOG).toEqual(
      deriveConfidentialVaultCatalog(
        JSON.parse(raw.toString("utf8")) as ZamaRegistrySnapshot,
      ),
    );
    expect(PINNED_CONFIDENTIAL_VAULT_CATALOG.vaults).toHaveLength(15);
  });
});
