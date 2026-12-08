import { describe, expect, it } from "vitest";
import type { Hex } from "viem";
import {
  assertNoAmountKeys,
  BACKOFF_CAP_SECONDS,
  backoffSeconds,
  jobErrorCode,
  periodicDedupeKey,
  signWebhook,
  validWebhookUrl,
  verifyWebhookSignature,
} from "../apps/web/src/lib/jobs/policy";
import {
  decryptWebhookSecret,
  encryptWebhookSecret,
  newWebhookSecret,
} from "../apps/web/src/lib/jobs/webhook-secret";
import {
  type ReconcileClient,
  reconcileTransaction,
} from "../packages/shared/src/tx-reconciliation";

describe("job policy", () => {
  it("backs off exponentially with bounded jitter and a cap", () => {
    expect(backoffSeconds(1, () => 0)).toBe(30);
    expect(backoffSeconds(2, () => 0)).toBe(60);
    expect(backoffSeconds(3, () => 0)).toBe(120);
    expect(backoffSeconds(3, () => 1)).toBe(144);
    expect(backoffSeconds(30, () => 1)).toBe(BACKOFF_CAP_SECONDS);
    expect(backoffSeconds(0, () => 0)).toBe(30);
  });

  it("gives one dedupe key per periodic bucket", () => {
    const a = periodicDedupeKey("proposal-sweep", 60, new Date(120_000));
    const b = periodicDedupeKey("proposal-sweep", 60, new Date(179_999));
    const c = periodicDedupeKey("proposal-sweep", 60, new Date(180_000));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("stores only short error codes, never exception text", () => {
    expect(jobErrorCode(new Error("WEBHOOK_HTTP_500"))).toBe(
      "WEBHOOK_HTTP_500",
    );
    expect(
      jobErrorCode(new Error("connect ECONNREFUSED postgres://u:p@h/db")),
    ).toBe("JOB_FAILED");
    expect(jobErrorCode("x")).toBe("JOB_FAILED");
  });

  it("refuses amount, calldata and secret keys at any depth", () => {
    expect(() =>
      assertNoAmountKeys({ vaultId: "x", batchId: "1" }),
    ).not.toThrow();
    for (const key of [
      "amount",
      "amounts",
      "calldata",
      "data",
      "secret",
      "value",
    ])
      expect(() => assertNoAmountKeys({ nested: { [key]: 1 } })).toThrow(
        "PAYLOAD_KEY_FORBIDDEN",
      );
  });
});

describe("owner webhooks", () => {
  const app = "https://app.prigenfi.example";
  it("accepts https URLs and loopback http only for a localhost app", () => {
    expect(validWebhookUrl("https://hooks.example.com/p", app)).toBe(true);
    expect(validWebhookUrl("http://hooks.example.com/p", app)).toBe(false);
    expect(validWebhookUrl("https://u:p@hooks.example.com/p", app)).toBe(false);
    expect(validWebhookUrl("https://hooks.example.com/p#x", app)).toBe(false);
    expect(validWebhookUrl("https://localhost/p", app)).toBe(false);
    expect(validWebhookUrl("http://127.0.0.1:9/p", app)).toBe(false);
    expect(
      validWebhookUrl("http://127.0.0.1:9/p", "http://127.0.0.1:3000"),
    ).toBe(true);
    expect(
      validWebhookUrl("http://example.com/p", "http://127.0.0.1:3000"),
    ).toBe(false);
    expect(validWebhookUrl(`https://x.example/${"a".repeat(300)}`, app)).toBe(
      false,
    );
  });

  it("signs with HMAC-SHA256 over timestamp and body; verifies within 5 minutes", () => {
    const secret = newWebhookSecret();
    const body = JSON.stringify({ kind: "proposal-new" });
    const header = signWebhook(secret, body, 1_800_000_000);
    expect(header).toMatch(/^t=1800000000,v1=[0-9a-f]{64}$/);
    expect(verifyWebhookSignature(secret, body, header, 1_800_000_100)).toBe(
      true,
    );
    expect(
      verifyWebhookSignature(secret, `${body} `, header, 1_800_000_100),
    ).toBe(false);
    expect(verifyWebhookSignature(secret, body, header, 1_800_000_400)).toBe(
      false,
    );
    expect(
      verifyWebhookSignature(newWebhookSecret(), body, header, 1_800_000_000),
    ).toBe(false);
  });

  it("encrypts the secret bound to owner and chain; fails closed", () => {
    const key = "11".repeat(32);
    const owner = `0x${"a".repeat(40)}`;
    const secret = newWebhookSecret();
    const enc = encryptWebhookSecret(secret, key, owner, 31337);
    expect(enc).not.toContain(secret.slice(4));
    expect(decryptWebhookSecret(enc, key, owner, 31337)).toBe(secret);
    expect(decryptWebhookSecret(enc, key, owner, 11155111)).toBeNull();
    expect(
      decryptWebhookSecret(enc, key, `0x${"b".repeat(40)}`, 31337),
    ).toBeNull();
    expect(decryptWebhookSecret(enc, "22".repeat(32), owner, 31337)).toBeNull();
    expect(decryptWebhookSecret(enc, undefined, owner, 31337)).toBeNull();
    expect(() => encryptWebhookSecret(secret, undefined, owner, 31337)).toThrow(
      "WEBHOOK_KEY_UNAVAILABLE",
    );
  });
});

describe("transaction reconciliation", () => {
  const hash = `0x${"cd".repeat(32)}` as Hex;
  const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
  function chain(opts: {
    head: bigint;
    receipt?: { block: bigint; hash: Hex; status?: "success" | "reverted" };
    canonical?: Record<string, Hex>;
    finalized?: bigint | "unsupported";
  }): ReconcileClient {
    const notFound = (name: string) =>
      Object.assign(new Error("not found"), { name });
    return {
      getBlockNumber: async () => opts.head,
      getTransactionReceipt: async () => {
        if (!opts.receipt) throw notFound("TransactionReceiptNotFoundError");
        return {
          blockNumber: opts.receipt.block,
          blockHash: opts.receipt.hash,
          status: opts.receipt.status ?? "success",
        };
      },
      getBlock: async (args) => {
        if ("blockTag" in args) {
          if (opts.finalized === "unsupported" || opts.finalized === undefined)
            throw new Error("Unknown block tag finalized");
          return { number: opts.finalized, hash: h(999), timestamp: 1n };
        }
        const canonical = opts.canonical?.[args.blockNumber.toString()];
        if (!canonical) throw notFound("BlockNotFoundError");
        return {
          number: args.blockNumber,
          hash: canonical,
          timestamp: 1_700_000_000n,
        };
      },
    };
  }
  const depth = { depth: 5, useFinalizedTag: false };

  it("reports missing, never a fabricated inclusion", async () => {
    const r = await reconcileTransaction(
      chain({ head: 10n }),
      hash,
      { status: null, blockHash: null },
      depth,
    );
    expect(r).toMatchObject({
      status: "missing",
      confirmations: 0,
      final: false,
      reorgDetected: false,
    });
  });

  it("counts confirmations and applies the depth rule", async () => {
    const c = chain({
      head: 12n,
      receipt: { block: 10n, hash: h(10) },
      canonical: { "10": h(10) },
    });
    const r = await reconcileTransaction(
      c,
      hash,
      { status: null, blockHash: null },
      depth,
    );
    expect(r).toMatchObject({
      status: "confirmed",
      confirmations: 3,
      final: false,
    });
    expect(r.blockTimestamp?.toISOString()).toBe("2023-11-14T22:13:20.000Z");
    const later = chain({
      head: 14n,
      receipt: { block: 10n, hash: h(10) },
      canonical: { "10": h(10) },
    });
    expect(
      (
        await reconcileTransaction(
          later,
          hash,
          { status: "confirmed", blockHash: h(10) },
          depth,
        )
      ).status,
    ).toBe("final");
  });

  it("prefers the finalized tag and falls back to depth when unsupported", async () => {
    const base = {
      head: 100n,
      receipt: { block: 99n, hash: h(99) },
      canonical: { "99": h(99) },
    };
    const tag = { depth: 64, useFinalizedTag: true };
    expect(
      (
        await reconcileTransaction(
          chain({ ...base, finalized: 99n }),
          hash,
          { status: null, blockHash: null },
          tag,
        )
      ).status,
    ).toBe("final");
    expect(
      (
        await reconcileTransaction(
          chain({ ...base, finalized: 98n }),
          hash,
          { status: null, blockHash: null },
          tag,
        )
      ).status,
    ).toBe("confirmed");
    expect(
      (
        await reconcileTransaction(
          chain({ ...base, finalized: "unsupported" }),
          hash,
          { status: null, blockHash: null },
          { depth: 2, useFinalizedTag: true },
        )
      ).status,
    ).toBe("final");
  });

  it("detects a reorg: orphaned receipt, dropped transaction, moved block", async () => {
    const prior = { status: "confirmed" as const, blockHash: h(10) };
    // The node still serves a receipt from the orphaned block.
    const orphan = chain({
      head: 12n,
      receipt: { block: 10n, hash: h(10) },
      canonical: { "10": h(1010) },
    });
    expect(
      await reconcileTransaction(orphan, hash, prior, depth),
    ).toMatchObject({ status: "reorged", reorgDetected: true });
    // Gone entirely.
    expect(
      await reconcileTransaction(chain({ head: 12n }), hash, prior, depth),
    ).toMatchObject({ status: "reorged", reorgDetected: true });
    // Still reorged on the next check, but not counted twice.
    expect(
      await reconcileTransaction(
        chain({ head: 12n }),
        hash,
        { status: "reorged", blockHash: null },
        depth,
      ),
    ).toMatchObject({ status: "reorged", reorgDetected: false });
    // Re-included in another block.
    const moved = chain({
      head: 13n,
      receipt: { block: 11n, hash: h(11) },
      canonical: { "11": h(11) },
    });
    expect(await reconcileTransaction(moved, hash, prior, depth)).toMatchObject(
      { status: "confirmed", reorgDetected: true, blockNumber: 11n },
    );
  });

  it("reports a reverted transaction as failed, final at depth", async () => {
    const c = chain({
      head: 20n,
      receipt: { block: 10n, hash: h(10), status: "reverted" },
      canonical: { "10": h(10) },
    });
    expect(
      await reconcileTransaction(
        c,
        hash,
        { status: null, blockHash: null },
        depth,
      ),
    ).toMatchObject({ status: "failed", final: true });
  });

  it("lets transport errors propagate so the job retries", async () => {
    const c = chain({ head: 1n });
    c.getTransactionReceipt = async () => {
      throw new Error("fetch failed");
    };
    await expect(
      reconcileTransaction(c, hash, { status: null, blockHash: null }, depth),
    ).rejects.toThrow("fetch failed");
  });
});
