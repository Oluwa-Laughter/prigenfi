import { describe, expect, it } from "vitest";
import { describeVaultError } from "../apps/web/src/components/vaults/vault-errors";

const named = (name: string, message = "boom https://rpc.example/key 0xabc") =>
  Object.assign(new Error(message), { name });

describe("vault error reasons", () => {
  it("names known SDK errors in plain language", () => {
    expect(describeVaultError(named("SigningRejectedError")).code).toBe(
      "SigningRejectedError",
    );
    expect(
      describeVaultError(named("InsufficientConfidentialBalanceError")).message,
    ).toMatch(/Shield more/);
    expect(
      describeVaultError(named("RelayerRequestFailedError")).message,
    ).toMatch(/relayer/);
  });

  it("finds a known error in the cause chain and wallet code 4001", () => {
    const wrapped = Object.assign(new Error("outer"), {
      cause: named("VaultBatcherPausedError"),
    });
    expect(describeVaultError(wrapped).code).toBe("VaultBatcherPausedError");
    expect(describeVaultError({ code: 4001 }).code).toBe("USER_REJECTED");
  });

  it("never repeats the raw message, URL or values", () => {
    for (const error of [
      named("SomethingNew"),
      named("Error"),
      "string error https://rpc.example/key",
      { message: "0xdeadbeef https://rpc.example" },
    ]) {
      const out = JSON.stringify(describeVaultError(error));
      expect(out).not.toContain("rpc.example");
      expect(out).not.toContain("0xabc");
      expect(out).not.toContain("boom");
    }
    expect(describeVaultError(named("SomethingNew")).code).toBe("SomethingNew");
    expect(describeVaultError(named("bad name; with spaces")).code).toBe(
      "UNKNOWN",
    );
  });
});
