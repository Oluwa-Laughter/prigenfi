import type { Hex } from "viem";

/**
 * Chain reconciliation for an owner-linked transaction: where is it now,
 * how many confirmations does it have, is it final, and did a reorg move or
 * drop it? Reads only public chain data; never amounts.
 *
 * A receipt is trusted only if its block hash is the canonical hash at its
 * height (a node can briefly serve a receipt from an orphaned block).
 */
export type ReconcileStatus =
  | "missing" // never seen in a canonical block
  | "reorged" // seen before, but its block is no longer canonical
  | "failed" // included, reverted
  | "confirmed" // included, not yet final
  | "final"; // included at or below finality

export type ReconcilePrior = {
  status: ReconcileStatus | null;
  blockHash: Hex | null;
};

export type ReconcileResult = {
  status: ReconcileStatus;
  blockNumber: bigint | null;
  blockHash: Hex | null;
  blockTimestamp: Date | null;
  confirmations: number;
  /** Included at or below finality (also for a reverted transaction). */
  final: boolean;
  /** True when this check saw the transaction leave its previous block. */
  reorgDetected: boolean;
};

/** Minimal client; a viem PublicClient satisfies it. */
export type ReconcileClient = {
  getBlockNumber(): Promise<bigint>;
  getTransactionReceipt(args: { hash: Hex }): Promise<{
    blockNumber: bigint;
    blockHash: Hex;
    status: "success" | "reverted";
  }>;
  getBlock(
    args: { blockNumber: bigint } | { blockTag: "finalized" },
  ): Promise<{ number: bigint | null; hash: Hex | null; timestamp: bigint }>;
};

export type FinalityRule = {
  /** Confirmations treated as final when the node has no finalized tag. */
  depth: number;
  /** Prefer the node's `finalized` block tag (Sepolia: yes; Anvil: no). */
  useFinalizedTag: boolean;
};

export const SEPOLIA_FINALITY: FinalityRule = {
  depth: 64,
  useFinalizedTag: true,
};

function isNotFound(error: unknown) {
  const name = (error as { name?: string } | null)?.name ?? "";
  return /TransactionReceiptNotFound|TransactionNotFound|BlockNotFound/.test(
    name,
  );
}

/**
 * Classify one transaction. Transport errors propagate (the job retries);
 * "not found" is an answer, not an error.
 */
export async function reconcileTransaction(
  client: ReconcileClient,
  hash: Hex,
  prior: ReconcilePrior,
  finality: FinalityRule,
): Promise<ReconcileResult> {
  if (!Number.isInteger(finality.depth) || finality.depth < 1)
    throw new Error("INVALID_FINALITY_DEPTH");
  const wasIncluded =
    prior.blockHash !== null &&
    (prior.status === "confirmed" ||
      prior.status === "final" ||
      prior.status === "failed");
  const absent = (): ReconcileResult => ({
    status: wasIncluded || prior.status === "reorged" ? "reorged" : "missing",
    blockNumber: null,
    blockHash: null,
    blockTimestamp: null,
    confirmations: 0,
    final: false,
    reorgDetected: wasIncluded,
  });

  let receipt: Awaited<ReturnType<ReconcileClient["getTransactionReceipt"]>>;
  try {
    receipt = await client.getTransactionReceipt({ hash });
  } catch (error) {
    if (isNotFound(error)) return absent();
    throw error;
  }
  const [head, block] = await Promise.all([
    client.getBlockNumber(),
    client.getBlock({ blockNumber: receipt.blockNumber }).catch((error) => {
      if (isNotFound(error)) return null;
      throw error;
    }),
  ]);
  if (!block || block.hash?.toLowerCase() !== receipt.blockHash.toLowerCase())
    return absent();

  const confirmations =
    head >= receipt.blockNumber ? Number(head - receipt.blockNumber + 1n) : 0;
  let final = confirmations >= finality.depth;
  if (finality.useFinalizedTag) {
    try {
      const finalized = await client.getBlock({ blockTag: "finalized" });
      if (finalized.number !== null)
        final = receipt.blockNumber <= finalized.number;
    } catch (error) {
      // No finalized tag on this node: keep the depth rule.
      if (!isNotFound(error) && !/finalized|tag/i.test(String(error)))
        throw error;
    }
  }
  const blockHash = receipt.blockHash.toLowerCase() as Hex;
  return {
    status:
      receipt.status === "reverted" ? "failed" : final ? "final" : "confirmed",
    blockNumber: receipt.blockNumber,
    blockHash,
    blockTimestamp: new Date(Number(block.timestamp) * 1000),
    confirmations,
    final,
    reorgDetected:
      prior.blockHash !== null && prior.blockHash.toLowerCase() !== blockHash,
  };
}
