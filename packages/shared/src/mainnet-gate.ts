import { z } from "zod";

/**
 * Mainnet gate, CLOSED BY DEFAULT. See docs/MAINNET_GATE.md.
 *
 * This build has no open state. `evaluateMainnetGate` returns `open: false`
 * even when every evidence item is claimed. Opening the gate needs a
 * deliberate code change that the owner reviews and approves. No environment
 * variable, database row, request body or agent can open it.
 *
 * The gate reads claims, it does not verify them. It never grants authority.
 */

export type MainnetEvidenceSatisfier = "owner" | "engineering" | "external";

export type MainnetEvidenceItem = Readonly<{
  id: string;
  description: string;
  satisfiedBy: MainnetEvidenceSatisfier;
  reference: string;
}>;

const item = <const Id extends string>(
  id: Id,
  satisfiedBy: MainnetEvidenceSatisfier,
  description: string,
  reference: string,
) => Object.freeze({ id, satisfiedBy, description, reference });

export const MAINNET_EVIDENCE = Object.freeze([
  item(
    "independent-security-review",
    "external",
    "An independent security review of the contracts and the backend is complete, and its findings are resolved.",
    "docs/SECURITY_AND_UPGRADES.md (Hard requirements before live agent finance)",
  ),
  item(
    "smart-account-session-review",
    "external",
    "One smart-account and session stack is selected and reviewed, with on-chain limits, expiry, replay protection, revocation and recovery.",
    "docs/SECURITY_AND_UPGRADES.md (Hard requirements before live agent finance)",
  ),
  item(
    "confidential-settlement-proven",
    "engineering",
    "A confidential order or deposit, its settlement and its failure or refund path are proven end to end on testnet, with no public fallback.",
    "AGENTS.md (Confidential-first trading rule)",
  ),
  item(
    "upgrade-governance-reviewed",
    "external",
    "Upgrade and emergency-pause governance (multisig or timelock) is configured and reviewed.",
    "docs/SECURITY_AND_UPGRADES.md (Governance and upgrade design)",
  ),
  item(
    "zama-patent-licence",
    "owner",
    "The owner has obtained Zama's commercial patent licence.",
    "docs/NEXT_STEPS.md (Post-quantum and licensing); THIRD_PARTY_NOTICES.md",
  ),
  item(
    "legal-review",
    "external",
    "A lawyer engaged by the owner has reviewed the terms, privacy and risk pages for mainnet use.",
    "docs/LAUNCH_CHECKLIST.md (Before announcing the preview)",
  ),
  item(
    "mainnet-registry-pinned",
    "engineering",
    "The mainnet vault, token and relayer list is pinned from official sources and hash-checked.",
    "docs/PRODUCT_GAP_MAP.md (Mainnet configuration); docs/CONFIDENTIAL_VAULTS.md",
  ),
  item(
    "mainnet-rpc-monitoring",
    "engineering",
    "Mainnet RPC, health checks, job monitoring and alerting are configured and tested.",
    "docs/LAUNCH_CHECKLIST.md (Monitoring)",
  ),
  item(
    "incident-runbook-rehearsed",
    "engineering",
    "The incident response, pause and rollback runbook has been written and rehearsed.",
    "docs/SECURITY_AND_UPGRADES.md (Emergency-stop guardian); docs/LAUNCH_CHECKLIST.md (Rollback)",
  ),
  item(
    "staged-limits",
    "engineering",
    "Staged mainnet limits are defined and enforced independently of any agent or model.",
    "docs/PRODUCT_GAP_MAP.md (Mainnet readiness); AGENTS.md (Authority and safety)",
  ),
  item(
    "mainnet-only-wallet",
    "owner",
    "The owner has set up a wallet used only for mainnet, never shared with testing. PrigenFi never holds its keys.",
    "docs/PRODUCT_GAP_MAP.md (Mainnet configuration)",
  ),
  item(
    "owner-written-approval",
    "owner",
    "The owner has approved mainnet explicitly and in writing.",
    "docs/LAUNCH_CHECKLIST.md (introduction); AGENTS.md (Authority and safety)",
  ),
]);

export type MainnetEvidenceId = (typeof MAINNET_EVIDENCE)[number]["id"];

const evidenceIds = MAINNET_EVIDENCE.map((entry) => entry.id);

/** Ids the caller claims are done. Unknown ids or extra keys reject the whole input. */
export const mainnetGateInputSchema = z
  .object({
    satisfied: z
      .array(z.enum(evidenceIds))
      .max(evidenceIds.length)
      .refine((ids) => new Set(ids).size === ids.length, "Duplicate evidence"),
  })
  .strict();
export type MainnetGateInput = z.infer<typeof mainnetGateInputSchema>;

export type MainnetGateResult = Readonly<{
  open: false;
  reason: string;
  missing: MainnetEvidenceId[];
  executionAllowed: false;
}>;

const closed = (
  reason: string,
  missing: MainnetEvidenceId[],
): MainnetGateResult => ({
  open: false as const,
  reason,
  missing,
  executionAllowed: false as const,
});

export function evaluateMainnetGate(input?: unknown): MainnetGateResult {
  const parsed = mainnetGateInputSchema.safeParse(input);
  // Malformed input counts for nothing: every item is reported missing.
  if (!parsed.success)
    return closed("invalid or missing gate input", [...evidenceIds]);
  const satisfied = new Set(parsed.data.satisfied);
  const missing = evidenceIds.filter((id) => !satisfied.has(id));
  return closed(
    missing.length > 0
      ? "required mainnet evidence is missing"
      : "mainnet is not enabled in this build",
    missing,
  );
}

/**
 * Chains this build may write to: Sepolia, plus local Anvil for development.
 * Deliberately its own list, so widening another schema cannot widen this one.
 */
const WRITE_CHAINS = [11155111, 31337] as const;

export function assertSepoliaOnly(
  chainId: unknown,
): asserts chainId is (typeof WRITE_CHAINS)[number] {
  if (!WRITE_CHAINS.some((allowed) => allowed === chainId))
    throw new Error("CHAIN_NOT_ALLOWED");
}
