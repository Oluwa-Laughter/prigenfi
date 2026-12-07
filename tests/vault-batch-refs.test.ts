import { describe, expect, it } from "vitest";
import type { Address, Hex } from "viem";
import { sdkVaultFromCatalog } from "../packages/shared/src/confidential-vaults";
import { PINNED_CONFIDENTIAL_VAULT_CATALOG } from "../packages/shared/src/confidential-vault-pinned";
import {
  addBatchRefs,
  batchRefsKey,
  readBatchRefs,
  removeBatchRef,
  shareToAssetEstimate,
  type StoredBatchRef,
  vaultPromptPlan,
} from "../apps/web/src/lib/vault-batch-refs";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}
const owner = "0xFcb3C3195dFdB51B41bb7F0e659F05028Aa25AC6" as Address;
const other = "0x667a78aaa41aF7255b48B9836F843fdC6766A0F2" as Address;
const batcher = "0xF66Fc55060DF981449Fa746e8F58bD003370bE28" as Address;
const ref = (batchId: bigint, side: "deposit" | "redeem" = "deposit") =>
  ({
    vaultId: "steakhouse_confidential_prime_usdc",
    side,
    chainId: 11155111,
    batcher,
    batchId,
    txHash: `0x${"ab".repeat(32)}` as Hex,
    joinedAt: "2026-12-07T16:00:00.000Z",
  }) satisfies StoredBatchRef;

describe("browser-only batch references", () => {
  it("round-trips refs per owner and chain, newest first, deduplicated", () => {
    const s = memoryStorage();
    addBatchRefs(s, owner, 11155111, [ref(2121n)]);
    addBatchRefs(s, owner, 11155111, [ref(2122n), ref(2121n)]);
    expect(readBatchRefs(s, owner, 11155111).map((r) => r.batchId)).toEqual([
      2122n,
      2121n,
    ]);
    expect(readBatchRefs(s, other, 11155111)).toEqual([]);
    expect(readBatchRefs(s, owner, 1)).toEqual([]);
    removeBatchRef(s, owner, 11155111, ref(2122n));
    expect(readBatchRefs(s, owner, 11155111)).toHaveLength(1);
  });

  it("stores public facts only: no amount, values as strings", () => {
    const s = memoryStorage();
    addBatchRefs(s, owner, 11155111, [
      { ...ref(2121n), amount: 5_000_000n } as unknown as StoredBatchRef,
    ]);
    const raw = s.data.get(batchRefsKey(owner, 11155111)) as string;
    expect(raw).not.toMatch(/amount|5000000/);
    expect(Object.keys(JSON.parse(raw)[0]).sort()).toEqual([
      "batchId",
      "batcher",
      "chainId",
      "joinedAt",
      "side",
      "txHash",
      "vaultId",
    ]);
  });

  it("drops malformed or tampered entries instead of trusting them", () => {
    const s = memoryStorage();
    s.setItem(
      batchRefsKey(owner, 11155111),
      JSON.stringify([
        { ...ref(1n), batchId: "1", txHash: "0x12" },
        { ...ref(1n), batchId: "-1", txHash: `0x${"ab".repeat(32)}` },
        {
          ...ref(1n),
          batchId: "7",
          txHash: `0x${"ab".repeat(32)}`,
          vaultId: "../x",
        },
        { ...ref(1n), batchId: "8", txHash: `0x${"ab".repeat(32)}` },
      ]),
    );
    expect(readBatchRefs(s, owner, 11155111).map((r) => r.batchId)).toEqual([
      8n,
    ]);
    s.setItem(batchRefsKey(owner, 11155111), "not json");
    expect(readBatchRefs(s, owner, 11155111)).toEqual([]);
  });
});

describe("wallet prompt plan (SDK 3.9.x join shapes)", () => {
  it("single-vault deposit is one transaction, plus a permit if needed", () => {
    expect(
      vaultPromptPlan({
        side: "deposit",
        mode: "single",
        hasPermit: false,
        shareTokensMissingRouterApproval: 3,
      }),
    ).toEqual({
      permitSignatures: 1,
      operatorApprovals: 0,
      joinTransactions: 1,
      total: 2,
    });
  });
  it("group redeem adds one router approval per unapproved share token", () => {
    expect(
      vaultPromptPlan({
        side: "redeem",
        mode: "group",
        hasPermit: true,
        shareTokensMissingRouterApproval: 2,
      }).total,
    ).toBe(3);
    expect(
      vaultPromptPlan({
        side: "deposit",
        mode: "group",
        hasPermit: true,
        shareTokensMissingRouterApproval: 2,
      }).total,
    ).toBe(1);
  });
});

describe("share to asset estimate", () => {
  it("uses a redeem batch rate directly and a deposit batch rate inverted", () => {
    expect(
      shareToAssetEstimate(2_000_000n, {
        side: "redeem",
        rate: 1_050_000n,
        decimals: 6,
      }),
    ).toBe(2_100_000n);
    expect(
      shareToAssetEstimate(2_000_000n, {
        side: "deposit",
        rate: 500_000n,
        decimals: 6,
      }),
    ).toBe(4_000_000n);
    expect(
      shareToAssetEstimate(1n, { side: "deposit", rate: 0n, decimals: 6 }),
    ).toBeNull();
  });
});

describe("pinned catalog to SDK vault", () => {
  it("uses only active batchers on Sepolia", () => {
    const entry = PINNED_CONFIDENTIAL_VAULT_CATALOG.vaults.find(
      (v) => v.id === "steakhouse_confidential_prime_usdc",
    )!;
    expect(sdkVaultFromCatalog(entry)).toEqual({
      id: "steakhouse_confidential_prime_usdc",
      chainId: 11155111,
      batchers: {
        deposit: ["0xF66Fc55060DF981449Fa746e8F58bD003370bE28"],
        redeem: ["0x9f3cF93246cBf333C6BE65fb7277724eC0c38543"],
      },
    });
  });
});
