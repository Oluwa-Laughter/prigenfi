import { describe, expect, it } from "vitest";
import {
  appendObservationHistory,
  mergeAddressEvidence,
  readJsonIfPresent,
  wantsEvidenceWrite,
} from "../scripts/lib/evidence";

describe("evidence files are written only on request and keep history", () => {
  it("requires the explicit --write-evidence flag", () => {
    expect(wantsEvidenceWrite(["node", "script.ts"])).toBe(false);
    expect(wantsEvidenceWrite(["node", "script.ts", "--source-only"])).toBe(
      false,
    );
    expect(wantsEvidenceWrite(["node", "script.ts", "--write-evidence"])).toBe(
      true,
    );
  });

  it("retains asset records that the current run no longer observes", () => {
    const previous = {
      results: [
        { address: "0xAAA", symbol: "cA", blockNumber: "1" },
        { address: "0xBBB", symbol: "cBRON", blockNumber: "1" },
      ],
      retainedRecords: [
        { address: "0xCCC", symbol: "old", notReobservedSince: "2026-01-01" },
      ],
    };
    const merged = mergeAddressEvidence(
      previous,
      {
        chainId: 1,
        results: [{ address: "0xaaa", symbol: "cA", blockNumber: "9" }],
      },
      "2026-12-06T00:00:00.000Z",
    );
    expect(merged.chainId).toBe(1);
    expect(merged.results).toEqual([
      { address: "0xaaa", symbol: "cA", blockNumber: "9" },
    ]);
    expect(merged.retainedRecords).toEqual([
      { address: "0xCCC", symbol: "old", notReobservedSince: "2026-01-01" },
      {
        address: "0xBBB",
        symbol: "cBRON",
        blockNumber: "1",
        notReobservedSince: "2026-12-06T00:00:00.000Z",
      },
    ]);
    // A record observed again leaves the retained list.
    const back = mergeAddressEvidence(
      merged,
      { results: [{ address: "0xBBB", symbol: "cBRON", blockNumber: "10" }] },
      "2026-12-07T00:00:00.000Z",
    );
    expect(back.retainedRecords.map((r) => r.address)).toEqual([
      "0xCCC",
      "0xaaa",
    ]);
  });

  it("appends the previous observation to history", () => {
    const first = appendObservationHistory(null, {
      measuredAt: "t1",
      block: 1,
    });
    expect(first.history).toEqual([]);
    const second = appendObservationHistory(first, {
      measuredAt: "t2",
      block: 2,
    });
    expect(second).toEqual({
      measuredAt: "t2",
      block: 2,
      history: [{ measuredAt: "t1", block: 1 }],
    });
    const third = appendObservationHistory(second, {
      measuredAt: "t3",
      block: 3,
    });
    expect(third.history.map((h) => h.measuredAt)).toEqual(["t1", "t2"]);
  });

  it("treats only a missing file as absent", async () => {
    const missing = Object.assign(new Error("nope"), { code: "ENOENT" });
    await expect(
      readJsonIfPresent("x", async () => {
        throw missing;
      }),
    ).resolves.toBeNull();
    await expect(
      readJsonIfPresent("x", async () => {
        throw Object.assign(new Error("denied"), { code: "EACCES" });
      }),
    ).rejects.toThrow("denied");
    await expect(readJsonIfPresent("x", async () => "{bad")).rejects.toThrow();
  });
});
