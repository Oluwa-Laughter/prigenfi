"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Check } from "lucide-react";
import { useConnection } from "wagmi";
import {
  JOURNEY_STEPS,
  type JourneyFacts,
  journeyStates,
  type StepState,
} from "./journey";
import { useOwnerJson } from "./use-owner-json";

type Controls = {
  owner: { address: string; chainId: number };
  pausedAt: string | null;
  runtime: { startedAt: string } | null;
  mandateStatus: "not-set" | "active" | "expired";
};
type Activity = {
  owner: { address: string; chainId: number };
  summary: {
    proposals: { pending: number; approved: number };
    transactions: { linked: number };
  };
};
type Overview = {
  owner: { address: string; chainId: number };
  agents: { active: number };
};

const STATE_LABEL: Record<StepState, string> = {
  done: "Done",
  current: "Next",
  todo: "Later",
};

/**
 * First-time path on /dashboard. Every state comes from the owner's own
 * records (or the wallet connection); nothing is assumed or sampled.
 */
export function GettingStarted() {
  const { isConnected, chainId } = useConnection();
  const controls = useOwnerJson<Controls>("/api/owner-controls");
  const activity = useOwnerJson<Activity>("/api/activity");
  const overview = useOwnerJson<Overview>("/api/workspace/overview");
  const facts: JourneyFacts = {
    connected: isConnected && chainId === 11155111,
    signedIn: controls.phase === "ready",
    mandate: controls.data?.mandateStatus ?? null,
    agentOn: Boolean(controls.data?.runtime),
    ownAgents: overview.data?.agents.active ?? 0,
    proposalsWaiting: activity.data?.summary.proposals.pending ?? 0,
    proposalsApproved: activity.data?.summary.proposals.approved ?? 0,
    deposits: activity.data?.summary.transactions.linked ?? 0,
  };
  const states = journeyStates(facts);
  const current = Math.max(0, states.indexOf("current"));
  const allDone = states.every((s) => s === "done");
  const [selected, setSelected] = useState(current);
  // Follow the owner's progress until they pick a step themselves.
  const [picked, setPicked] = useState(false);
  useEffect(() => {
    if (!picked) setSelected(current);
  }, [current, picked]);
  const step = JOURNEY_STEPS[selected] ?? JOURNEY_STEPS[0];
  const loading =
    isConnected &&
    (controls.phase === "loading" || activity.phase === "loading");
  const paused = Boolean(controls.data?.pausedAt);

  return (
    <section
      className="journey"
      aria-labelledby="journey-heading"
      data-journey={loading ? "loading" : "ready"}
    >
      <div className="journey-intro">
        <h2 id="journey-heading">
          {allDone ? "Your agent loop is running" : "Get started"}
        </h2>
        <p>
          {allDone
            ? "You have a mandate, an agent and a private deposit. Keep an eye on proposals and batches below."
            : "Six steps from wallet to a private vault deposit. You sign every transaction yourself; agents only suggest."}
        </p>
        {paused && (
          <p className="journey-paused">
            Your agents are paused. Resume them in{" "}
            <Link href="/settings">Safety &amp; settings</Link>.
          </p>
        )}
      </div>
      <ol className="journey-steps">
        {JOURNEY_STEPS.map((item, index) => {
          const state = states[index] ?? "todo";
          return (
            <li key={item.id} data-state={state}>
              <button
                type="button"
                className="journey-step"
                aria-controls="journey-detail"
                aria-expanded={selected === index}
                aria-current={state === "current" ? "step" : undefined}
                onClick={() => {
                  setSelected(index);
                  setPicked(true);
                }}
              >
                <span className="journey-marker" aria-hidden="true">
                  {state === "done" ? <Check size={14} /> : index + 1}
                </span>
                <span className="journey-step-title">{item.title}</span>
                <span className="journey-step-state">{STATE_LABEL[state]}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <section
        id="journey-detail"
        className="journey-detail"
        aria-live="polite"
        aria-label={`Step ${selected + 1}: ${step.title}`}
      >
        <div>
          <h3>What happens</h3>
          <p>{step.does}</p>
        </div>
        <div>
          <h3>What stays private</h3>
          <p>{step.privacy}</p>
        </div>
        {step.action && states[selected] !== "done" && (
          <Link className="journey-action" href={step.action.href}>
            {step.action.label} <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        )}
        {selected === 1 && states[selected] !== "done" && !facts.connected && (
          <p className="journey-hint">Connect a wallet on Sepolia first.</p>
        )}
      </section>
    </section>
  );
}
