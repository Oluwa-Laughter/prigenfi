import registry from "../../../infra/zama-registry/mainnet.json";
import manifest from "../../../infra/zama-registry/manifest.json";
import {
  type ConfidentialVaultCatalog,
  type ConfidentialVaultCatalogEntry,
  deriveConfidentialVaultCatalog,
  type ZamaRegistrySnapshot,
} from "./confidential-vaults";

/**
 * Zama's Ethereum mainnet confidential vaults as listed in the pinned registry
 * snapshot. REFERENCE ONLY: PrigenFi cannot deposit to, redeem from or propose
 * any of them. Listing is not an audit, an endorsement or a liveness claim.
 * See docs/MAINNET_VAULTS.md.
 */
export const MAINNET_VAULT_CHAIN = {
  key: "ethereum",
  id: 1,
  underlyingAddressInToken: true,
} as const;

export const PINNED_MAINNET_VAULT_SOURCE = {
  repo: "zama-ai/protocol-registry",
  /** Commit of Zama's internal source repo (manifest `git_source_commit`). */
  commit: manifest.git_source_commit,
  /**
   * The public commit that publishes it ("publish: sync from
   * protocol-registry-internal@93283992cc39"). Fetch files from this one.
   */
  publicCommit: "944485d168957ae5857e675281eec0329c7fb9ff",
  mainnetJsonSha256: manifest.files_sha256sum["mainnet.json"],
} as const;

type ReferenceOnly = { referenceOnly: true; executionAllowed: false };

export type MainnetVaultReferenceCatalog = Omit<
  ConfidentialVaultCatalog,
  "vaults"
> &
  ReferenceOnly & {
    vaults: (ConfidentialVaultCatalogEntry & ReferenceOnly)[];
  };

const derived = deriveConfidentialVaultCatalog(
  registry as ZamaRegistrySnapshot,
  MAINNET_VAULT_CHAIN,
);

export const PINNED_MAINNET_VAULT_CATALOG: MainnetVaultReferenceCatalog = {
  ...derived,
  vaults: derived.vaults.map((vault) => ({
    ...vault,
    referenceOnly: true,
    executionAllowed: false,
  })),
  referenceOnly: true,
  executionAllowed: false,
};
