import { describe, expect, it } from "vitest";
import type { Address, Hex } from "viem";
import { PINNED_CONFIDENTIAL_VAULT_CATALOG } from "../packages/shared/src/confidential-vault-pinned";
import {
  CONFIDENTIAL_TRANSFER_TOPIC,
  type EvidenceReceipt,
  JOINED_TOPIC,
  OPERATOR_SET_TOPIC,
  ownerEvidenceSchema,
  verifyDepositEvidence,
} from "../packages/shared/src/proposal-evidence";

const vault = PINNED_CONFIDENTIAL_VAULT_CATALOG.vaults.find(
  (v) => v.id === "steakhouse_confidential_prime_usdc",
);
if (!vault) throw new Error("pinned Steakhouse vault missing");
const owner = "0xFcb3C3195dFdB51B41bb7F0e659F05028Aa25AC6" as Address;
const stranger = "0x667a78aaa41aF7255b48B9836F843fdC6766A0F2" as Address;
const batcher = vault.depositBatchers[0].address;
const asset = vault.confidentialAsset.address;
const share = vault.confidentialShare.address;
const topic = (a: string) =>
  `0x${"0".repeat(24)}${a.slice(2).toLowerCase()}` as Hex;
const handle = `0x${"ab".repeat(32)}` as Hex;
const txHash = `0x${"12".repeat(32)}` as Hex;
const approvedAtSeconds = 1_796_655_000;

// Shapes taken from the real Sepolia join 0x70e2ac8a… (batch 2121) and
// operator grant 0x391f8e05… on 2026-12-07.
const joinReceipt: EvidenceReceipt = {
  status: "success",
  from: owner,
  to: batcher,
  blockNumber: 12289384n,
  blockTimestamp: BigInt(approvedAtSeconds + 60),
  logs: [
    {
      address: asset,
      topics: [
        CONFIDENTIAL_TRANSFER_TOPIC,
        topic(owner),
        topic(batcher),
        handle,
      ],
    },
    {
      address: batcher,
      topics: [
        JOINED_TOPIC,
        `0x${(2121).toString(16).padStart(64, "0")}`,
        topic(owner),
      ],
    },
  ],
};
const grantReceipt: EvidenceReceipt = {
  ...joinReceipt,
  to: asset,
  blockNumber: 12289381n,
  logs: [
    {
      address: asset,
      topics: [OPERATOR_SET_TOPIC, topic(owner), topic(batcher)],
    },
  ],
};
const claimReceipt: EvidenceReceipt = {
  ...joinReceipt,
  from: stranger, // a keeper may claim for the owner
  logs: [
    {
      address: share,
      topics: [
        CONFIDENTIAL_TRANSFER_TOPIC,
        topic(batcher),
        topic(owner),
        handle,
      ],
    },
  ],
};
const check = (
  step: "operator-grant" | "deposit-join" | "claim",
  receipt: EvidenceReceipt,
  chainId = 11155111,
) =>
  verifyDepositEvidence({
    step,
    txHash,
    chainId,
    owner,
    approvedAtSeconds,
    vault,
    receipt,
  });

describe("owner deposit evidence", () => {
  it("uses the canonical event topics seen on Sepolia", () => {
    expect(OPERATOR_SET_TOPIC.slice(0, 10)).toBe("0x921a218a");
    expect(JOINED_TOPIC).toBe(
      "0x5f8ebbb209d7895cbfe5cf5a2dfcaedee39eb27774f2986578a70eb7e43031e8",
    );
    expect(CONFIDENTIAL_TRANSFER_TOPIC.slice(0, 10)).toBe("0x67500e8d");
  });

  it("accepts a real-shaped join and extracts only public facts", () => {
    const result = check("deposit-join", joinReceipt);
    expect(result).toEqual({
      ok: true,
      evidence: {
        step: "deposit-join",
        txHash,
        chainId: 11155111,
        blockNumber: 12289384n,
        target: batcher,
        batchId: 2121n,
      },
    });
    expect(
      JSON.stringify(result, (_k, v) =>
        typeof v === "bigint" ? v.toString() : v,
      ),
    ).not.toMatch(/amount/i);
  });

  it("accepts an SDK 3.9 join: confidentialTransferAndCall on the asset", () => {
    // 3.9.x single-vault deposits call the confidential asset, which calls
    // the batcher; the batcher's Joined event still names the owner.
    expect(check("deposit-join", { ...joinReceipt, to: asset })).toMatchObject({
      ok: true,
      evidence: { target: asset, batchId: 2121n },
    });
  });

  it("accepts a router join only when the pinned router is passed", () => {
    const router = PINNED_CONFIDENTIAL_VAULT_CATALOG.router;
    const viaRouter = { ...joinReceipt, to: router };
    expect(check("deposit-join", viaRouter)).toEqual({
      ok: false,
      reason: "WRONG_TARGET",
    });
    expect(
      verifyDepositEvidence({
        step: "deposit-join",
        txHash,
        chainId: 11155111,
        owner,
        approvedAtSeconds,
        vault,
        receipt: viaRouter,
        router,
      }),
    ).toMatchObject({ ok: true, evidence: { batchId: 2121n } });
  });

  it("rejects a join whose Joined event comes from another contract", () => {
    expect(
      check("deposit-join", {
        ...joinReceipt,
        to: asset,
        logs: [
          {
            address: share,
            topics: [
              JOINED_TOPIC,
              `0x${(2121).toString(16).padStart(64, "0")}`,
              topic(owner),
            ],
          },
        ],
      }),
    ).toEqual({ ok: false, reason: "EXPECTED_EVENT_MISSING" });
  });

  it("accepts the operator grant to the vault's deposit batcher", () => {
    expect(check("operator-grant", grantReceipt).ok).toBe(true);
  });

  it("accepts a keeper claim through Multicall3 (real shape, 0x1f4a29df…)", () => {
    const multicall = "0xcA11bde05977b3631167028862bE2a173976CA11" as Address;
    expect(check("claim", { ...claimReceipt, to: multicall })).toMatchObject({
      ok: true,
      evidence: { target: multicall, batchId: null },
    });
  });

  it("rejects a claim whose shares come from another sender", () => {
    expect(
      check("claim", {
        ...claimReceipt,
        logs: [
          {
            address: share,
            topics: [
              CONFIDENTIAL_TRANSFER_TOPIC,
              topic(stranger),
              topic(owner),
              handle,
            ],
          },
        ],
      }),
    ).toEqual({ ok: false, reason: "EXPECTED_EVENT_MISSING" });
  });

  it("accepts a claim sent by a keeper when shares reach the owner", () => {
    expect(check("claim", claimReceipt)).toMatchObject({
      ok: true,
      evidence: { batchId: null },
    });
  });

  it.each([
    [
      "wrong chain",
      () => check("deposit-join", joinReceipt, 31337),
      "WRONG_CHAIN",
    ],
    [
      "reverted",
      () => check("deposit-join", { ...joinReceipt, status: "reverted" }),
      "TX_REVERTED",
    ],
    [
      "mined before approval",
      () =>
        check("deposit-join", {
          ...joinReceipt,
          blockTimestamp: BigInt(approvedAtSeconds - 1),
        }),
      "TX_BEFORE_APPROVAL",
    ],
    [
      "join sent by someone else",
      () => check("deposit-join", { ...joinReceipt, from: stranger }),
      "NOT_SENT_BY_OWNER",
    ],
    [
      "grant sent by someone else",
      () => check("operator-grant", { ...grantReceipt, from: stranger }),
      "NOT_SENT_BY_OWNER",
    ],
    [
      "join to another contract",
      () => check("deposit-join", { ...joinReceipt, to: share }),
      "WRONG_TARGET",
    ],
    [
      "grant on another token",
      () => check("operator-grant", { ...grantReceipt, to: share }),
      "WRONG_TARGET",
    ],
    [
      "join for someone else",
      () =>
        check("deposit-join", {
          ...joinReceipt,
          logs: [
            {
              address: batcher,
              topics: [JOINED_TOPIC, `0x${"0".repeat(63)}1`, topic(stranger)],
            },
          ],
        }),
      "EXPECTED_EVENT_MISSING",
    ],
    [
      "grant to another operator",
      () =>
        check("operator-grant", {
          ...grantReceipt,
          logs: [
            {
              address: asset,
              topics: [OPERATOR_SET_TOPIC, topic(owner), topic(stranger)],
            },
          ],
        }),
      "EXPECTED_EVENT_MISSING",
    ],
    [
      "claim paying someone else",
      () =>
        check("claim", {
          ...claimReceipt,
          logs: [
            {
              address: share,
              topics: [
                CONFIDENTIAL_TRANSFER_TOPIC,
                topic(batcher),
                topic(stranger),
                handle,
              ],
            },
          ],
        }),
      "EXPECTED_EVENT_MISSING",
    ],
    [
      "contract creation",
      () => check("deposit-join", { ...joinReceipt, to: null }),
      "WRONG_TARGET",
    ],
  ] as const)("rejects %s", (_name, run, reason) => {
    expect(run()).toEqual({ ok: false, reason });
  });

  it("accepts only a strict hash, step and idempotency key", () => {
    const key = "7f1c3c56-8b2e-4a8e-9a41-6a0f1f5b2c3d";
    expect(
      ownerEvidenceSchema.parse({
        txHash: txHash.toUpperCase().replace("0X", "0x"),
        step: "claim",
        idempotencyKey: key,
      }).txHash,
    ).toBe(txHash);
    for (const bad of [
      { txHash: "0x12", step: "claim", idempotencyKey: key },
      { txHash, step: "withdraw", idempotencyKey: key },
      { txHash, step: "claim", idempotencyKey: key, amount: "1000000" },
    ])
      expect(ownerEvidenceSchema.safeParse(bad).success).toBe(false);
  });
});
