import { describe, expect, it } from "vitest";
import {
  type Address,
  decodeFunctionData,
  encodeFunctionResult,
  type Hex,
} from "viem";
import { PINNED_CONFIDENTIAL_VAULT_CATALOG } from "../packages/shared/src/confidential-vault-pinned";
import {
  readVaultBatchStates,
  readVaultBatchStatus,
  resolveBatchRefs,
  vaultBatchReadAbi,
  vaultBatchStatusInputSchema,
  type VaultBatchClient,
} from "../packages/shared/src/vault-batch-status";

const catalog = PINNED_CONFIDENTIAL_VAULT_CATALOG;
const steakhouse = catalog.vaults.find(
  (v) => v.id === "steakhouse_confidential_prime_usdc",
);
if (!steakhouse) throw new Error("pinned vault missing");

/** Fake Sepolia batcher: current batch 2122, states keyed by batch id. */
function fakeClient(
  states: Record<string, number>,
  options: { chainId?: number; current?: bigint; failCalls?: boolean } = {},
) {
  const calls: { to: Address; fn: string }[] = [];
  const client: VaultBatchClient = {
    getChainId: async () => options.chainId ?? 11155111,
    getBlockNumber: async () => 12289999n,
    call: async ({ to, data }) => {
      if (options.failCalls) throw new Error("socket hang up");
      const decoded = decodeFunctionData({ abi: vaultBatchReadAbi, data });
      calls.push({ to, fn: decoded.functionName });
      if (decoded.functionName === "currentBatchId")
        return {
          data: encodeFunctionResult({
            abi: vaultBatchReadAbi,
            functionName: "currentBatchId",
            result: options.current ?? 2122n,
          }) as Hex,
        };
      const id = String(decoded.args[0]);
      return {
        data: encodeFunctionResult({
          abi: vaultBatchReadAbi,
          functionName: "batchState",
          result: states[id] ?? 0,
        }) as Hex,
      };
    },
  };
  return { client, calls };
}

describe("vault_batch_status reader", () => {
  it("validates refs against the pinned catalog before any read", () => {
    const resolved = resolveBatchRefs(catalog, [
      { vaultId: steakhouse.id, side: "deposit", batchId: "2121" },
      { vaultId: "not_a_vault", side: "deposit", batchId: "1" },
    ]);
    expect(resolved[0]).toEqual({
      ref: { vaultId: steakhouse.id, side: "deposit", batchId: "2121" },
      batcher: steakhouse.depositBatchers[0].address,
    });
    expect(resolved[1]).toMatchObject({
      reason: "VAULT_NOT_IN_PINNED_CATALOG",
    });
  });

  it("returns only lifecycle states, never amounts, and never calls a pending future batch open", async () => {
    const { client, calls } = fakeClient({ "2120": 2, "2121": 3, "2122": 0 });
    const result = await readVaultBatchStates(
      catalog,
      [
        { vaultId: steakhouse.id, side: "deposit", batchId: "2120" },
        { vaultId: steakhouse.id, side: "deposit", batchId: "2121" },
        { vaultId: steakhouse.id, side: "deposit", batchId: "2122" },
        { vaultId: steakhouse.id, side: "deposit", batchId: "9999" },
        { vaultId: "nope_vault", side: "redeem", batchId: "1" },
      ],
      client,
      () => new Date("2026-12-07T00:00:00Z"),
    );
    expect(result.status).toBe("available");
    expect(result.batches.map((b) => [b.batchId, b.state, b.reason])).toEqual([
      ["2120", "finalized", null],
      ["2121", "canceled", null],
      ["2122", "pending", null],
      ["9999", "not-yet-opened", null],
      ["1", "unknown", "VAULT_NOT_IN_PINNED_CATALOG"],
    ]);
    expect(result.amountsIncluded).toBe(false);
    expect(result.executionAllowed).toBe(false);
    // One currentBatchId per batcher, then one batchState per known open id.
    expect(calls.filter((c) => c.fn === "currentBatchId")).toHaveLength(1);
    expect(calls.filter((c) => c.fn === "batchState")).toHaveLength(3);
    expect(JSON.stringify(result)).not.toMatch(
      /"(?:amount|amounts|balance|calldata|data|handle)"\s*:|0x[0-9a-fA-F]{40}/,
    );
  });

  it("reports unknown enum values and the wrong chain as unavailable states", async () => {
    const odd = await readVaultBatchStates(
      catalog,
      [{ vaultId: steakhouse.id, side: "redeem", batchId: "5" }],
      fakeClient({ "5": 9 }).client,
    );
    expect(odd.batches[0]).toMatchObject({
      state: "unknown",
      reason: "UNRECOGNIZED_STATE",
    });
    const wrong = await readVaultBatchStates(
      catalog,
      [{ vaultId: steakhouse.id, side: "redeem", batchId: "5" }],
      fakeClient({}, { chainId: 1 }).client,
    );
    expect(wrong).toMatchObject({
      status: "unavailable",
      reason: "WRONG_CHAIN",
    });
  });

  it("is unavailable without an https server RPC and never echoes the RPC", async () => {
    const refs = [
      { vaultId: steakhouse.id, side: "deposit" as const, batchId: "1" },
    ];
    expect(await readVaultBatchStatus(catalog, refs, undefined)).toMatchObject({
      status: "unavailable",
      reason: "SERVER_RPC_NOT_CONFIGURED",
    });
    const invalid = await readVaultBatchStatus(
      catalog,
      refs,
      "http://secret-rpc.internal/key",
    );
    expect(invalid).toMatchObject({
      status: "unavailable",
      reason: "SERVER_RPC_INVALID",
    });
    expect(JSON.stringify(invalid)).not.toContain("secret-rpc");
  });

  it("rejects malformed refs at the input schema", () => {
    const parse = (batches: unknown) =>
      vaultBatchStatusInputSchema.safeParse({ batches }).success;
    expect(
      parse([{ vaultId: steakhouse.id, side: "deposit", batchId: "1" }]),
    ).toBe(true);
    expect(parse([])).toBe(false);
    expect(
      parse([{ vaultId: steakhouse.id, side: "withdraw", batchId: "1" }]),
    ).toBe(false);
    expect(
      parse([{ vaultId: steakhouse.id, side: "deposit", batchId: "-1" }]),
    ).toBe(false);
    expect(
      parse([{ vaultId: steakhouse.id, side: "deposit", batchId: "01" }]),
    ).toBe(false);
    expect(
      parse([
        { vaultId: steakhouse.id, side: "deposit", batchId: "1", amount: "5" },
      ]),
    ).toBe(false);
    expect(
      parse([
        {
          vaultId: steakhouse.id,
          side: "deposit",
          batchId: (1n << 256n).toString(),
        },
      ]),
    ).toBe(false);
    expect(
      parse(
        Array.from({ length: 11 }, () => ({
          vaultId: steakhouse.id,
          side: "deposit",
          batchId: "1",
        })),
      ),
    ).toBe(false);
  });
});
