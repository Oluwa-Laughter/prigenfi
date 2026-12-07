import {
  type Address,
  createPublicClient,
  decodeFunctionResult,
  encodeFunctionData,
  type Hex,
  http,
} from "viem";
import { sepolia } from "viem/chains";
import {
  CONFIDENTIAL_VAULT_CHAIN_ID,
  type ConfidentialVaultCatalog,
} from "./confidential-vaults";
import {
  type ConfidentialVaultUnavailableReason,
  confidentialVaultRpcProblem,
} from "./confidential-vault-status";
import { isExecutionRevert } from "./erc7579-assessment";
import { z } from "zod";

/**
 * Read-only batch lifecycle states for owner-supplied batch references
 * ({vaultId, side, batchId}) on the pinned Zama Sepolia vault catalog.
 *
 * A reference is validated against the pinned catalog first: unknown vaults
 * and sides without exactly one active batcher are rejected without any RPC
 * call. Reads use only the operator's server-side https Sepolia RPC, pinned
 * to one block. Only the public state enum is returned: never an amount, a
 * balance, an encrypted handle, an address list or calldata.
 */

export const BATCH_STATES = [
  "pending",
  "dispatched",
  "finalized",
  "canceled",
] as const;
export type BatchStateName = (typeof BATCH_STATES)[number];

/** `BatcherConfidential.batchState(uint256) -> uint8` and `currentBatchId()`. */
export const vaultBatchReadAbi = [
  {
    type: "function",
    name: "batchState",
    inputs: [{ name: "batchId", type: "uint256" }],
    outputs: [{ name: "", type: "uint8" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "currentBatchId",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
    stateMutability: "view",
  },
] as const;

const UINT256_MAX = (1n << 256n) - 1n;
export const batchRefSchema = z
  .object({
    vaultId: z.string().regex(/^[a-z0-9_]{2,64}$/),
    side: z.enum(["deposit", "redeem"]),
    batchId: z
      .string()
      .regex(/^(0|[1-9][0-9]{0,77})$/)
      .refine((value) => BigInt(value) <= UINT256_MAX),
  })
  .strict();
export type BatchRef = z.infer<typeof batchRefSchema>;
export const vaultBatchStatusInputSchema = z
  .object({ batches: z.array(batchRefSchema).min(1).max(10) })
  .strict();

export type BatchRefResult = BatchRef & {
  state: BatchStateName | "not-yet-opened" | "unknown";
  reason: string | null;
};

export type VaultBatchStatus =
  | {
      status: "available";
      chainId: number;
      blockNumber: string;
      checkedAt: string;
      batches: BatchRefResult[];
      amountsIncluded: false;
      executionAllowed: false;
    }
  | {
      status: "unavailable";
      chainId: number;
      reason: ConfidentialVaultUnavailableReason;
      batches: BatchRefResult[];
      amountsIncluded: false;
      executionAllowed: false;
    };

export type VaultBatchClient = {
  getChainId(): Promise<number>;
  getBlockNumber(): Promise<bigint>;
  call(args: {
    to: Address;
    data: Hex;
    blockNumber: bigint;
  }): Promise<{ data?: Hex }>;
};

type Resolved =
  { ref: BatchRef; batcher: Address } | { ref: BatchRef; reason: string };

/** Map each reference to its single active batcher in the pinned catalog. */
export function resolveBatchRefs(
  catalog: ConfidentialVaultCatalog,
  refs: BatchRef[],
): Resolved[] {
  return refs.map((ref) => {
    const vault = catalog.vaults.find((entry) => entry.id === ref.vaultId);
    if (!vault) return { ref, reason: "VAULT_NOT_IN_PINNED_CATALOG" };
    const batchers = (
      ref.side === "deposit" ? vault.depositBatchers : vault.redeemBatchers
    ).filter((batcher) => !batcher.retired);
    if (batchers.length !== 1)
      return {
        ref,
        reason:
          batchers.length === 0
            ? "NO_ACTIVE_BATCHER"
            : "AMBIGUOUS_ACTIVE_BATCHER",
      };
    return { ref, batcher: batchers[0].address };
  });
}

async function read(
  client: VaultBatchClient,
  to: Address,
  blockNumber: bigint,
  call:
    | { functionName: "currentBatchId" }
    | { functionName: "batchState"; args: [bigint] },
): Promise<bigint | number | null> {
  try {
    const { data } = await client.call({
      to,
      data: encodeFunctionData({ abi: vaultBatchReadAbi, ...call }),
      blockNumber,
    });
    if (!data || data === "0x") return null;
    return decodeFunctionResult({
      abi: vaultBatchReadAbi,
      functionName: call.functionName,
      data,
    }) as bigint | number;
  } catch (error) {
    // A revert is reported per reference; transport errors abort the read.
    if (isExecutionRevert(error)) return null;
    throw error;
  }
}

/** Read batch states at one pinned block. Throws only on transport failure. */
export async function readVaultBatchStates(
  catalog: ConfidentialVaultCatalog,
  refs: BatchRef[],
  client: VaultBatchClient,
  now: () => Date = () => new Date(),
): Promise<VaultBatchStatus> {
  const resolved = resolveBatchRefs(catalog, refs);
  const base = {
    chainId: CONFIDENTIAL_VAULT_CHAIN_ID,
    amountsIncluded: false as const,
    executionAllowed: false as const,
  };
  if ((await client.getChainId()) !== CONFIDENTIAL_VAULT_CHAIN_ID)
    return {
      ...base,
      status: "unavailable",
      reason: "WRONG_CHAIN",
      batches: refs.map((ref) => ({ ...ref, state: "unknown", reason: null })),
    };
  const blockNumber = await client.getBlockNumber();
  const currentIds = new Map<Address, bigint | null>();
  const batches: BatchRefResult[] = [];
  for (const entry of resolved) {
    if ("reason" in entry) {
      batches.push({ ...entry.ref, state: "unknown", reason: entry.reason });
      continue;
    }
    if (!currentIds.has(entry.batcher)) {
      const current = await read(client, entry.batcher, blockNumber, {
        functionName: "currentBatchId",
      });
      currentIds.set(
        entry.batcher,
        typeof current === "bigint" ? current : null,
      );
    }
    const current = currentIds.get(entry.batcher);
    const batchId = BigInt(entry.ref.batchId);
    if (current === null || current === undefined) {
      batches.push({
        ...entry.ref,
        state: "unknown",
        reason: "BATCHER_READ_FAILED",
      });
      continue;
    }
    // Unopened batch ids read as the default enum value; never report them
    // as an open "pending" batch.
    if (batchId > current) {
      batches.push({ ...entry.ref, state: "not-yet-opened", reason: null });
      continue;
    }
    const raw = await read(client, entry.batcher, blockNumber, {
      functionName: "batchState",
      args: [batchId],
    });
    const index = typeof raw === "number" ? raw : Number(raw ?? -1);
    const state = BATCH_STATES[index];
    batches.push(
      state
        ? { ...entry.ref, state, reason: null }
        : { ...entry.ref, state: "unknown", reason: "UNRECOGNIZED_STATE" },
    );
  }
  return {
    ...base,
    status: "available",
    blockNumber: blockNumber.toString(),
    checkedAt: now().toISOString(),
    batches,
  };
}

/**
 * Server entry point: validates the operator RPC (https only, never
 * returned), then reads. Configuration or transport problems give
 * `unavailable` with catalog validation still applied per reference.
 */
export async function readVaultBatchStatus(
  catalog: ConfidentialVaultCatalog,
  refs: BatchRef[],
  rpcUrl: string | undefined,
  options: { timeoutMs?: number } = {},
): Promise<VaultBatchStatus> {
  const unavailable = (
    reason: ConfidentialVaultUnavailableReason,
  ): VaultBatchStatus => ({
    status: "unavailable",
    chainId: CONFIDENTIAL_VAULT_CHAIN_ID,
    reason,
    batches: resolveBatchRefs(catalog, refs).map((entry) => ({
      ...entry.ref,
      state: "unknown",
      reason: "reason" in entry ? entry.reason : null,
    })),
    amountsIncluded: false,
    executionAllowed: false,
  });
  const problem = confidentialVaultRpcProblem(rpcUrl);
  if (problem !== null || rpcUrl === undefined)
    return unavailable(problem ?? "SERVER_RPC_NOT_CONFIGURED");
  try {
    const client = createPublicClient({
      chain: sepolia,
      transport: http(rpcUrl, {
        timeout: options.timeoutMs ?? 8000,
        retryCount: 1,
      }),
    });
    return await readVaultBatchStates(catalog, refs, client);
  } catch {
    return unavailable("RPC_UNAVAILABLE");
  }
}
