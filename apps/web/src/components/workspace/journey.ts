/**
 * The six-step first-time path shown on /dashboard. Pure data and rules, so
 * it can be tested without a browser.
 */
export type StepState = "done" | "current" | "todo";
export type JourneyFacts = {
  connected: boolean;
  signedIn: boolean;
  mandate: "not-set" | "active" | "expired" | null;
  agentOn: boolean;
  ownAgents: number;
  proposalsWaiting: number;
  proposalsApproved: number;
  deposits: number;
};

type Step = {
  id: string;
  title: string;
  does: string;
  privacy: string;
  action: { label: string; href: string } | null;
  done: (f: JourneyFacts) => boolean;
};

export const JOURNEY_STEPS: Step[] = [
  {
    id: "connect",
    title: "Connect a wallet",
    does: "Press Connect wallet at the top of the page and choose Sepolia. Use a test wallet with a little test ETH for gas.",
    privacy:
      "Your address and its public history are visible on chain. PrigenFi never asks for a seed phrase or private key.",
    action: null,
    done: (f) => f.connected,
  },
  {
    id: "sign-in",
    title: "Sign in",
    does: "Your wallet signs a one-time message so PrigenFi knows the account is yours. It is not a transaction and costs nothing.",
    privacy:
      "The server keeps a hashed session cookie. The signature never grants an agent any spending power.",
    action: { label: "Sign in on My agents", href: "/agents" },
    done: (f) => f.signedIn,
  },
  {
    id: "mandate",
    title: "Set your mandate",
    does: "Pick the vaults agents may suggest, the largest size hint and how often. Agents cannot propose outside it.",
    privacy:
      "The mandate holds vault names and limits only, never an amount or a balance.",
    action: { label: "Set a mandate", href: "/settings#agent-mandate" },
    done: (f) => f.mandate === "active",
  },
  {
    id: "agent",
    title: "Choose an agent",
    does: "Turn on PrigenFi's rule-based agent, or connect your own agent through MCP for research and suggestions.",
    privacy:
      "Agents see public market data and your mandate. They never see balances, sign, or move funds.",
    action: {
      label: "Turn on the PrigenFi agent",
      href: "/settings#prigenfi-agent",
    },
    done: (f) => f.agentOn || f.ownAgents > 0,
  },
  {
    id: "review",
    title: "Review a proposal",
    does: "An agent suggests a vault with its reasons, sources and risks. You approve or reject it.",
    privacy:
      "Approving records your agreement only. It is not a signature or a transaction.",
    action: { label: "Open proposals", href: "/agents#agent-proposals" },
    done: (f) => f.proposalsApproved > 0 || f.deposits > 0,
  },
  {
    id: "deposit",
    title: "Deposit privately",
    does: "From an approved proposal, shield test tokens and sign the deposit in your own wallet. PrigenFi tracks the batch until it settles.",
    privacy:
      "Your amount is encrypted in the browser before it leaves. Which vault you joined is public; how much is not.",
    action: { label: "Go to Vaults", href: "/vaults" },
    done: (f) => f.deposits > 0,
  },
];

/** Steps in order; the first step that is not done is the current one. */
export function journeyStates(facts: JourneyFacts): StepState[] {
  let currentSet = false;
  return JOURNEY_STEPS.map((step) => {
    if (step.done(facts)) return "done";
    if (!currentSet) {
      currentSet = true;
      return "current";
    }
    return "todo";
  });
}
