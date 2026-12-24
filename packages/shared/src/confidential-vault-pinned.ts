import registry from "../../../infra/zama-registry/testnet.json";
import manifest from "../../../infra/zama-registry/manifest.json";
import {
  type ConfidentialVaultCatalog,
  deriveConfidentialVaultCatalog,
  type ZamaRegistrySnapshot,
} from "./confidential-vaults";

/**
 * The confidential vault catalog derived from the pinned Zama registry
 * snapshot, for bundlers that cannot read files at runtime (the web app).
 *
 * The JSON module import cannot be byte-hashed here, so
 * tests/confidential-vault-pinned.test.ts proves it equals the hash-checked
 * `infra/zama-registry/testnet.json` (manifest SHA-256) that
 * `pnpm verify:vaults` uses. Read-only metadata; nothing here touches a chain.
 */
export const PINNED_CONFIDENTIAL_VAULT_SOURCE = {
  repo: "zama-ai/protocol-registry",
  /** Commit of Zama's internal source repo; it does not resolve publicly. */
  commit: manifest.git_source_commit,
  /**
   * The public commit that publishes it ("publish: sync from
   * protocol-registry-internal@93283992cc39").
   */
  publicCommit: "944485d168957ae5857e675281eec0329c7fb9ff",
  testnetJsonSha256: manifest.files_sha256sum["testnet.json"],
} as const;

export const PINNED_CONFIDENTIAL_VAULT_CATALOG: ConfidentialVaultCatalog =
  deriveConfidentialVaultCatalog(registry as ZamaRegistrySnapshot);
