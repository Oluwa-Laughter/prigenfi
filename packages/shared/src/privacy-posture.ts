import {
  CRYPTO_INVENTORY,
  CRYPTO_INVENTORY_REVIEWED_AT,
  type CryptoInventoryEntry,
  type QuantumStatus,
} from "./crypto-inventory";

/**
 * Plain-language view of the cryptographic inventory for owners and agents.
 * Derived only from CRYPTO_INVENTORY, so it cannot drift into a better claim
 * than the reviewed inventory supports.
 */
export const POSTURE_GROUPS = [
  "resistant",
  "ready-to-upgrade",
  "exposed",
  "unknown",
] as const;
export type PostureGroup = (typeof POSTURE_GROUPS)[number];

const GROUP: Record<QuantumStatus, PostureGroup> = {
  "quantum-resistant-lattice": "resistant",
  "quantum-resistant-symmetric": "resistant",
  "crypto-agile": "ready-to-upgrade",
  "quantum-vulnerable": "exposed",
  "vendor-undocumented": "unknown",
  "host-dependent": "unknown",
};

export function quantumPrivacyPosture(
  inventory: readonly CryptoInventoryEntry[] = CRYPTO_INVENTORY,
) {
  const groups: Record<
    PostureGroup,
    {
      id: string;
      primitive: string;
      protects: string;
      controlledBy: string;
      recordedDataAtRisk: boolean;
      nextStep: string;
    }[]
  > = { resistant: [], "ready-to-upgrade": [], exposed: [], unknown: [] };
  for (const entry of inventory)
    groups[GROUP[entry.status]].push({
      id: entry.id,
      primitive: entry.primitive,
      protects: entry.use,
      controlledBy: entry.owner,
      recordedDataAtRisk: entry.harvestNowDecryptLater,
      nextStep: entry.migration,
    });
  return {
    reviewedAt: CRYPTO_INVENTORY_REVIEWED_AT,
    // One exposed or unknown link is enough: never a "quantum-safe" product.
    quantumSafe: !groups.exposed.length && !groups.unknown.length,
    summary:
      "Encrypted amounts and agent proposal signatures use post-quantum schemes. Wallet signatures, Ethereum transactions and Zama's on-chain attestations do not yet, so PrigenFi is not quantum-safe end to end.",
    groups,
    executionAllowed: false as const,
  };
}
