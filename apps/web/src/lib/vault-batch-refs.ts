import { getAddress, isAddress, type Address, type Hex } from "viem";

/**
 * Batch references the owner's own browser keeps after a vault join. They
 * live only in this browser's localStorage, keyed by owner and chain, and are
 * never sent to the PrigenFi server. A ref holds public facts only (vault id,
 * side, batcher, batch id, tx hash, time); never an amount.
 */
export type StoredBatchRef = {
  vaultId: string;
  side: "deposit" | "redeem";
  chainId: number;
  batcher: Address;
  batchId: bigint;
  txHash: Hex;
  joinedAt: string;
  /** Proposal this join was made for, when started from an approved proposal. */
  proposalId?: string;
};

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

const VERSION = 1;
const MAX_REFS = 200;

export function batchRefsKey(owner: Address, chainId: number) {
  return `prigenfi:vault-batches:v${VERSION}:${chainId}:${owner.toLowerCase()}`;
}

function parseRef(value: unknown): StoredBatchRef | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.vaultId !== "string" || !/^[a-z0-9_]{2,64}$/.test(v.vaultId))
    return null;
  if (v.side !== "deposit" && v.side !== "redeem") return null;
  if (typeof v.chainId !== "number" || !Number.isInteger(v.chainId))
    return null;
  if (typeof v.batcher !== "string" || !isAddress(v.batcher)) return null;
  if (typeof v.batchId !== "string" || !/^\d{1,30}$/.test(v.batchId))
    return null;
  if (typeof v.txHash !== "string" || !/^0x[0-9a-f]{64}$/.test(v.txHash))
    return null;
  if (typeof v.joinedAt !== "string" || Number.isNaN(Date.parse(v.joinedAt)))
    return null;
  if (
    v.proposalId !== undefined &&
    (typeof v.proposalId !== "string" || !/^[0-9a-f-]{36}$/.test(v.proposalId))
  )
    return null;
  return {
    vaultId: v.vaultId,
    side: v.side,
    chainId: v.chainId,
    batcher: getAddress(v.batcher),
    batchId: BigInt(v.batchId),
    txHash: v.txHash as Hex,
    joinedAt: v.joinedAt,
    ...(typeof v.proposalId === "string" ? { proposalId: v.proposalId } : {}),
  };
}

/** Stored refs for one owner and chain; malformed entries are dropped. */
export function readBatchRefs(
  storage: StorageLike,
  owner: Address,
  chainId: number,
): StoredBatchRef[] {
  let raw: unknown;
  try {
    raw = JSON.parse(storage.getItem(batchRefsKey(owner, chainId)) ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  return raw
    .map(parseRef)
    .filter((r): r is StoredBatchRef => r !== null && r.chainId === chainId);
}

const sameRef = (a: StoredBatchRef, b: StoredBatchRef) =>
  a.chainId === b.chainId &&
  a.batcher.toLowerCase() === b.batcher.toLowerCase() &&
  a.batchId === b.batchId &&
  a.side === b.side;

/** Add refs (deduplicated by batcher + batch), newest first, bounded. */
export function addBatchRefs(
  storage: StorageLike,
  owner: Address,
  chainId: number,
  refs: StoredBatchRef[],
): StoredBatchRef[] {
  const existing = readBatchRefs(storage, owner, chainId);
  const merged = [
    ...refs.filter((r) => r.chainId === chainId),
    ...existing.filter((e) => !refs.some((r) => sameRef(r, e))),
  ].slice(0, MAX_REFS);
  writeBatchRefs(storage, owner, chainId, merged);
  return merged;
}

export function removeBatchRef(
  storage: StorageLike,
  owner: Address,
  chainId: number,
  ref: StoredBatchRef,
): StoredBatchRef[] {
  const kept = readBatchRefs(storage, owner, chainId).filter(
    (e) => !sameRef(e, ref),
  );
  writeBatchRefs(storage, owner, chainId, kept);
  return kept;
}

function writeBatchRefs(
  storage: StorageLike,
  owner: Address,
  chainId: number,
  refs: StoredBatchRef[],
) {
  storage.setItem(
    batchRefsKey(owner, chainId),
    JSON.stringify(
      refs.map((r) => ({
        vaultId: r.vaultId,
        side: r.side,
        chainId: r.chainId,
        batcher: r.batcher,
        batchId: r.batchId.toString(),
        txHash: r.txHash.toLowerCase(),
        joinedAt: r.joinedAt,
        ...(r.proposalId ? { proposalId: r.proposalId } : {}),
      })),
    ),
  );
}

/**
 * Wallet prompts a join will ask for, shown before the owner starts.
 * Matches SDK 3.9.x: a single-vault join (deposit or redeem) and a router
 * group deposit are one transaction; a router group redeem first asks for an
 * operator approval on each share token not yet approved for the router. The
 * SDK's balance check decrypts the balance, which needs a decryption permit
 * signature when none is active.
 */
export function vaultPromptPlan(input: {
  side: "deposit" | "redeem";
  mode: "single" | "group";
  hasPermit: boolean;
  shareTokensMissingRouterApproval: number;
}) {
  const permitSignatures = input.hasPermit ? 0 : 1;
  const operatorApprovals =
    input.side === "redeem" && input.mode === "group"
      ? input.shareTokensMissingRouterApproval
      : 0;
  const joinTransactions = 1;
  return {
    permitSignatures,
    operatorApprovals,
    joinTransactions,
    total: permitSignatures + operatorApprovals + joinTransactions,
  };
}

/**
 * Estimate the asset value of a share balance from one finalized batch's
 * exchange rate. A finalized batch pays `input × rate / 10^decimals`: a
 * deposit batch converts assets to shares, a redeem batch shares to assets.
 * This is an estimate at that batch, not a live price.
 */
export function shareToAssetEstimate(
  shares: bigint,
  batch: {
    side: "deposit" | "redeem";
    rate: bigint;
    decimals: number;
  },
): bigint | null {
  if (shares < 0n || batch.rate <= 0n || batch.decimals < 0) return null;
  const scale = 10n ** BigInt(batch.decimals);
  return batch.side === "redeem"
    ? (shares * batch.rate) / scale
    : (shares * scale) / batch.rate;
}
