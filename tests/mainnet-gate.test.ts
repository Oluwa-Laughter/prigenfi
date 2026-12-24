import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { chainIdSchema } from "../packages/shared/src/index";
import {
  MAINNET_EVIDENCE,
  assertSepoliaOnly,
  evaluateMainnetGate,
} from "../packages/shared/src/mainnet-gate";

const ids = MAINNET_EVIDENCE.map((entry) => entry.id);

describe("mainnet gate", () => {
  it("is closed with no input", () => {
    expect(evaluateMainnetGate()).toEqual({
      open: false,
      reason: "invalid or missing gate input",
      missing: ids,
      executionAllowed: false,
    });
  });

  it("is closed with malformed input", () => {
    const inputs: unknown[] = [
      null,
      true,
      "open",
      [],
      {},
      { satisfied: true },
      { satisfied: ["unknown-item"] },
      { satisfied: [ids[0], ids[0]] },
      { satisfied: ids, open: true },
      { satisfied: ids, executionAllowed: true },
    ];
    for (const input of inputs)
      expect(evaluateMainnetGate(input)).toEqual({
        open: false,
        reason: "invalid or missing gate input",
        missing: ids,
        executionAllowed: false,
      });
  });

  it("stays closed with every evidence item marked satisfied", () => {
    expect(evaluateMainnetGate({ satisfied: ids })).toEqual({
      open: false,
      reason: "mainnet is not enabled in this build",
      missing: [],
      executionAllowed: false,
    });
  });

  it("lists exactly the unsatisfied ids", () => {
    expect(evaluateMainnetGate({ satisfied: [] }).missing).toEqual(ids);
    for (const absent of ids) {
      const result = evaluateMainnetGate({
        satisfied: ids.filter((id) => id !== absent),
      });
      expect(result.missing).toEqual([absent]);
      expect(result.open).toBe(false);
      expect(result.executionAllowed).toBe(false);
    }
  });

  it("has unique, complete evidence entries with existing references", () => {
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("owner-written-approval");
    for (const entry of MAINNET_EVIDENCE) {
      expect(Object.isFrozen(entry)).toBe(true);
      expect(entry.description.length).toBeGreaterThan(0);
      const files = entry.reference.match(/[\w/]+\.md/g) ?? [];
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) expect(existsSync(resolve(file))).toBe(true);
    }
  });
});

describe("assertSepoliaOnly", () => {
  it("accepts Sepolia and local Anvil", () => {
    for (const chainId of [11155111, 31337]) {
      expect(() => assertSepoliaOnly(chainId)).not.toThrow();
      expect(chainIdSchema.safeParse(chainId).success).toBe(true);
    }
  });

  it("rejects mainnets and malformed values", () => {
    const rejected: unknown[] = [
      1,
      10,
      8453,
      42161,
      0,
      NaN,
      "11155111",
      11155111n,
      undefined,
      null,
    ];
    for (const chainId of rejected)
      expect(() => assertSepoliaOnly(chainId)).toThrow("CHAIN_NOT_ALLOWED");
  });
});
