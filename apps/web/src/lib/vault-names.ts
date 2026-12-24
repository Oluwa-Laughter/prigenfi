import { PINNED_CONFIDENTIAL_VAULT_CATALOG } from "@prigenfi/shared/confidential-vault-pinned";

const NAMES = new Map(
  PINNED_CONFIDENTIAL_VAULT_CATALOG.vaults.map((v) => [v.id, v.name]),
);

/** The pinned catalog's display name for a vault id; the id if unknown. */
export function vaultName(vaultId: string): string {
  return NAMES.get(vaultId) ?? vaultId;
}
