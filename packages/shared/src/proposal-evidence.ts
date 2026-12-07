import { z } from "zod";
import { type Address, getAddress, type Hex, toEventSelector } from "viem";
import {
  CONFIDENTIAL_VAULT_CHAIN_ID,
  type ConfidentialVaultCatalogEntry,
} from "./confidential-vaults";

/**
 * Owner-supplied transaction evidence for an APPROVED confidential vault
 * deposit proposal (Milestone 4, Master B S3).
 *
 * The owner signs the deposit themselves, in their own wallet. Afterwards they
 * may link the resulting Sepolia transaction hashes to the proposal's
 * append-only trail. The server never trusts the claim: it fetches the receipt
 * and checks it against the proposal's own vault contracts. Only public facts
 * are kept: the step, hash, block, target contract and batch id. Amounts are
 * encrypted on chain and are never read, decrypted or stored.
 */

export const EVIDENCE_STEPS = [
  "operator-grant",
  "deposit-join",
  "claim",
] as const;
export type EvidenceStep = (typeof EVIDENCE_STEPS)[number];

export const EVIDENCE_STEP_LABEL: Record<EvidenceStep, string> = {
  "operator-grant": "Let the deposit batcher take the asset",
  "deposit-join": "Join the deposit batch",
  claim: "Claim vault shares",
};

export const ownerEvidenceSchema = z
  .object({
    txHash: z
      .string()
      .regex(/^0x[0-9a-fA-F]{64}$/)
      .transform((value) => value.toLowerCase() as Hex),
    step: z.enum(EVIDENCE_STEPS),
    idempotencyKey: z.uuid(),
  })
  .strict();
export type OwnerEvidenceInput = z.infer<typeof ownerEvidenceSchema>;

/** The parts of a mined receipt the verifier needs. */
export type EvidenceReceipt = {
  status: "success" | "reverted";
  from: Address;
  to: Address | null;
  blockNumber: bigint;
  blockTimestamp: bigint;
  logs: readonly { address: Address; topics: readonly Hex[] }[];
};

export const OPERATOR_SET_TOPIC = toEventSelector(
  "OperatorSet(address,address,uint48)",
);
export const JOINED_TOPIC = toEventSelector("Joined(uint256,address,bytes32)");
export const CONFIDENTIAL_TRANSFER_TOPIC = toEventSelector(
  "ConfidentialTransfer(address,address,bytes32)",
);

export type EvidenceRejection =
  | "WRONG_CHAIN"
  | "TX_REVERTED"
  | "TX_BEFORE_APPROVAL"
  | "NOT_SENT_BY_OWNER"
  | "WRONG_TARGET"
  | "EXPECTED_EVENT_MISSING";

export type VerifiedEvidence = {
  step: EvidenceStep;
  txHash: Hex;
  chainId: number;
  blockNumber: bigint;
  target: Address;
  batchId: bigint | null;
};

const topicAddress = (topic: Hex | undefined): Address | null =>
  topic && /^0x0{24}[0-9a-fA-F]{40}$/.test(topic)
    ? getAddress(`0x${topic.slice(26)}`)
    : null;
const same = (a: string | null | undefined, b: string) =>
  !!a && a.toLowerCase() === b.toLowerCase();

/**
 * Check one receipt against an approved deposit proposal's vault. Pure: the
 * caller fetches the receipt and block timestamp from a Sepolia RPC.
 */
export function verifyDepositEvidence(input: {
  step: EvidenceStep;
  txHash: Hex;
  chainId: number;
  owner: Address;
  approvedAtSeconds: number;
  vault: Pick<
    ConfidentialVaultCatalogEntry,
    "confidentialAsset" | "confidentialShare" | "depositBatchers"
  >;
  receipt: EvidenceReceipt;
  /** The pinned vault router; a group or router join targets it. */
  router?: Address;
}):
  | { ok: true; evidence: VerifiedEvidence }
  | { ok: false; reason: EvidenceRejection } {
  const { receipt, owner, vault, step } = input;
  if (input.chainId !== CONFIDENTIAL_VAULT_CHAIN_ID)
    return { ok: false, reason: "WRONG_CHAIN" };
  if (receipt.status !== "success") return { ok: false, reason: "TX_REVERTED" };
  if (receipt.blockTimestamp < BigInt(input.approvedAtSeconds))
    return { ok: false, reason: "TX_BEFORE_APPROVAL" };
  const batchers = vault.depositBatchers.map((b) => b.address);
  const target = receipt.to;
  let batchId: bigint | null = null;

  if (step === "operator-grant" || step === "deposit-join") {
    // The owner's own wallet must have sent these two.
    if (!same(receipt.from, owner))
      return { ok: false, reason: "NOT_SENT_BY_OWNER" };
  }
  if (step === "operator-grant") {
    if (!same(target, vault.confidentialAsset.address))
      return { ok: false, reason: "WRONG_TARGET" };
    const granted = receipt.logs.some(
      (log) =>
        same(log.address, vault.confidentialAsset.address) &&
        same(log.topics[0], OPERATOR_SET_TOPIC) &&
        same(topicAddress(log.topics[1]), owner) &&
        batchers.some((b) => same(topicAddress(log.topics[2]), b)),
    );
    if (!granted) return { ok: false, reason: "EXPECTED_EVENT_MISSING" };
  } else if (step === "deposit-join") {
    // SDK 3.7: batcher.join after an operator grant. SDK 3.9: one
    // confidentialTransferAndCall on the confidential asset (single vault)
    // or the pinned router (group). Either way the deposit batcher must emit
    // Joined for the owner in this receipt.
    const joinTargets = [
      ...batchers,
      vault.confidentialAsset.address,
      ...(input.router ? [input.router] : []),
    ];
    if (!joinTargets.some((t) => same(target, t)))
      return { ok: false, reason: "WRONG_TARGET" };
    const joined = receipt.logs.find(
      (log) =>
        batchers.some((b) => same(log.address, b)) &&
        same(log.topics[0], JOINED_TOPIC) &&
        same(topicAddress(log.topics[2]), owner),
    );
    if (!joined?.topics[1])
      return { ok: false, reason: "EXPECTED_EVENT_MISSING" };
    batchId = BigInt(joined.topics[1]);
  } else {
    // Claims are permissionless: a keeper may claim for the owner, often
    // through a multicall (seen on Sepolia 2026-12-07 via Multicall3). So the
    // call target is not checked; the shares must move from this vault's
    // deposit batcher to the owner in this transaction.
    if (!target) return { ok: false, reason: "WRONG_TARGET" };
    const paid = receipt.logs.some(
      (log) =>
        same(log.address, vault.confidentialShare.address) &&
        same(log.topics[0], CONFIDENTIAL_TRANSFER_TOPIC) &&
        batchers.some((b) => same(topicAddress(log.topics[1]), b)) &&
        same(topicAddress(log.topics[2]), owner),
    );
    if (!paid) return { ok: false, reason: "EXPECTED_EVENT_MISSING" };
  }
  return {
    ok: true,
    evidence: {
      step,
      txHash: input.txHash,
      chainId: input.chainId,
      blockNumber: receipt.blockNumber,
      target: getAddress(target as string),
      batchId,
    },
  };
}
