import { describe, expect, it } from "vitest";
import {
  JOURNEY_STEPS,
  type JourneyFacts,
  journeyStates,
} from "../apps/web/src/components/workspace/journey";

const none: JourneyFacts = {
  connected: false,
  signedIn: false,
  mandate: null,
  agentOn: false,
  ownAgents: 0,
  proposalsWaiting: 0,
  proposalsApproved: 0,
  deposits: 0,
};

describe("first-time journey", () => {
  it("starts at connect and moves one step at a time", () => {
    expect(journeyStates(none)).toEqual([
      "current",
      "todo",
      "todo",
      "todo",
      "todo",
      "todo",
    ]);
    expect(journeyStates({ ...none, connected: true })[1]).toBe("current");
    expect(journeyStates({ ...none, connected: true, signedIn: true })[2]).toBe(
      "current",
    );
  });

  it("does not count an expired mandate", () => {
    const states = journeyStates({
      ...none,
      connected: true,
      signedIn: true,
      mandate: "expired",
    });
    expect(states[2]).toBe("current");
  });

  it("accepts either PrigenFi's agent or the owner's own agent", () => {
    const base = {
      ...none,
      connected: true,
      signedIn: true,
      mandate: "active" as const,
    };
    expect(journeyStates({ ...base, agentOn: true })[3]).toBe("done");
    expect(journeyStates({ ...base, ownAgents: 1 })[3]).toBe("done");
    expect(journeyStates(base)[3]).toBe("current");
  });

  it("is all done after a linked deposit, and every step says what stays private", () => {
    expect(
      journeyStates({
        connected: true,
        signedIn: true,
        mandate: "active",
        agentOn: true,
        ownAgents: 0,
        proposalsWaiting: 0,
        proposalsApproved: 1,
        deposits: 1,
      }).every((s) => s === "done"),
    ).toBe(true);
    for (const step of JOURNEY_STEPS) {
      expect(step.privacy.length).toBeGreaterThan(20);
      expect(`${step.does} ${step.privacy}`).not.toMatch(
        /\d+(\.\d+)?\s?(USDC|USDT|ETH|%)/,
      );
    }
  });
});
