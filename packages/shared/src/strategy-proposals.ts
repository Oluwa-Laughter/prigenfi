import { z } from "zod";
import { getAddress, isAddress } from "viem";
import { marketDomains } from "./confidential-policy";
import {
  CONFIDENTIAL_VAULT_CHAIN_ID,
  CONFIDENTIAL_VAULT_RISK_NOTES,
  type ConfidentialVaultCatalog,
} from "./confidential-vaults";
import type { ConfidentialVaultStatusForPolicy } from "./confidential-vault-status";

/**
 * Typed strategy proposals an agent may put in front of the wallet OWNER.
 *
 * A proposal is a request for the owner's agreement, never an authorization:
 * it holds no plaintext amount, calldata, signature, approval or key. The
 * owner chooses the exact amount only at signing time, in their own browser
 * wallet; that amount is never stored server-side or sent to MCP. A deposit
 * proposal may carry only a coarse sizing hint.
 *
 * Every evaluation result carries `executionAllowed:false`. "Approved" means
 * only that the owner agreed; nothing is signed, sent or executed by PrigenFi.
 */

export const PROPOSAL_KINDS = [
  "research-only",
  "confidential-vault-deposit",
] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

export const PROPOSAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "expired",
  "withdrawn",
] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

/** Codes of `CONFIDENTIAL_VAULT_RISK_NOTES`; the owner sees each one. */
export const VAULT_RISK_CODES = [
  "KEEPER_DEPENDENT_SETTLEMENT",
  "OPERATOR_PAUSABLE_BATCHERS",
  "THIRD_PARTY_CURATED_YIELD",
  "TESTNET_ONLY",
] as const;

/**
 * Coarse, non-binding size as a share of the owner's portfolio. It is never a
 * token amount and never becomes one on the server.
 */
export const PROPOSAL_SIZING_HINTS = {
  small: "a small share of the portfolio (up to about 5%)",
  medium: "a medium share of the portfolio (up to about 15%)",
} as const;

export const MAX_PROPOSAL_LIFETIME_SECONDS = 7 * 24 * 60 * 60;
export const MIN_PROPOSAL_LIFETIME_SECONDS = 5 * 60;
export const MAX_RESEARCH_AGE_SECONDS = 24 * 60 * 60;
const FUTURE_CLOCK_SKEW_SECONDS = 5 * 60;

// Longer than an address: calldata, signatures, ciphertext handles, keys.
const LONG_HEX = /0x[0-9a-fA-F]{41,}/;
// Bare 32-byte hex, e.g. private-key or seed material pasted into text.
const BARE_HEX_32 = /(?:^|[^0-9a-fA-F])[0-9a-fA-F]{64}(?:[^0-9a-fA-F]|$)/;
// Plain-language money amounts. Heuristic defence in depth; the schema has no
// amount field at all. Agents must use `sizingHint` instead.
const MONEY_AMOUNT =
  /(?:[$€£]\s?\d)|(?:\d[\d,.]*\s?(?:k|m|bn)?\s?(?:c?usd[ct]?|dai|c?w?eth|c?zama|w?btc|tokens?|dollars?|euros?)\b)/i;

const safeText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine(
      (value) =>
        [...value].every((character) => {
          const code = character.charCodeAt(0);
          return (code >= 32 && code !== 127) || code === 10;
        }) &&
        !value.includes("<") &&
        !value.includes(">"),
      "Text must not contain control characters or markup",
    )
    .refine(
      (value) => !LONG_HEX.test(value) && !BARE_HEX_32.test(value),
      "Text must not contain calldata, signatures or key material",
    )
    .refine(
      (value) => !MONEY_AMOUNT.test(value),
      "Text must not contain money amounts; use sizingHint",
    );

const checksummedAddress = z
  .string()
  .refine((value) => isAddress(value), "Invalid EVM address")
  .transform((value) => getAddress(value));

export const researchReferenceSchema = z
  .object({
    source: safeText(2, 60),
    url: z
      .url()
      .max(300)
      .refine((value) => {
        try {
          const url = new URL(value);
          return url.protocol === "https:" && !url.username && !url.password;
        } catch {
          return false;
        }
      }, "Research references must be https URLs without credentials"),
    observedAt: z.iso.datetime({ offset: true }),
    summary: safeText(8, 280),
  })
  .strict();
export type ResearchReference = z.infer<typeof researchReferenceSchema>;

const common = {
  title: safeText(4, 100),
  rationale: safeText(20, 1200),
  researchReferences: z.array(researchReferenceSchema).min(1).max(8),
  /** Unix seconds. */
  expiresAt: z.number().int().positive(),
  /** Must be false: a public trade is never a fallback for a confidential one. */
  publicFallback: z.boolean(),
};

export const researchOnlyProposalSchema = z
  .object({
    kind: z.literal("research-only"),
    market: z.enum(marketDomains),
    ...common,
  })
  .strict();

export const confidentialVaultDepositProposalSchema = z
  .object({
    kind: z.literal("confidential-vault-deposit"),
    chainId: z.number().int().positive(),
    vaultId: z.string().regex(/^[a-z0-9_]{2,64}$/),
    confidentialAsset: checksummedAddress,
    riskNotesAcknowledged: z.array(z.enum(VAULT_RISK_CODES)).min(1).max(4),
    sizingHint: z.enum(["small", "medium"]),
    ...common,
  })
  .strict();

export const strategyProposalDraftSchema = z.discriminatedUnion("kind", [
  researchOnlyProposalSchema,
  confidentialVaultDepositProposalSchema,
]);
export type StrategyProposalDraft = z.infer<typeof strategyProposalDraftSchema>;

/** MCP / API submission: the draft plus a caller idempotency key. */
export const strategyProposalSubmissionSchema = z
  .object({
    idempotencyKey: z.uuid(),
    proposal: strategyProposalDraftSchema,
  })
  .strict();

export const proposalStatusQuerySchema = z
  .object({ proposalId: z.uuid() })
  .strict();

export const ownerDecisionSchema = z
  .object({
    action: z.enum(["approve", "reject", "withdraw"]),
    idempotencyKey: z.uuid(),
  })
  .strict();
export type OwnerDecisionAction = z.infer<typeof ownerDecisionSchema>["action"];

/**
 * Owner transitions. approve/reject decide a pending proposal; withdraw lets
 * the owner take back an approval before they sign anything themselves.
 * Expiry is applied by the system, never chosen by a caller.
 */
export function nextProposalStatus(
  current: ProposalStatus,
  action: OwnerDecisionAction,
): ProposalStatus | null {
  if (current === "pending" && action === "approve") return "approved";
  if (current === "pending" && action === "reject") return "rejected";
  if (current === "approved" && action === "withdraw") return "withdrawn";
  return null;
}

export type ProposalFinding = {
  code: string;
  severity: "blocking" | "warning";
  detail: string;
};

export type ProposalPolicyContext = {
  nowSeconds: number;
  catalog: ConfidentialVaultCatalog;
  /** Live read-only assessment of the proposed vault, or null if none ran. */
  vaultStatus?: ConfidentialVaultStatusForPolicy | null;
  maxResearchAgeSeconds?: number;
};

export const OWNER_NEXT_STEP = {
  "confidential-vault-deposit":
    "If you approve, you will sign the deposit yourself in your wallet; nothing has been sent. You choose the amount at that moment, and it is never stored by PrigenFi or shared with the agent.",
  "research-only":
    "Approving records only that you agree with this research. Nothing has been sent and there is nothing to sign.",
} as const satisfies Record<ProposalKind, string>;

export const APPROVAL_MEANING =
  "Approval records your agreement only. It is not a signature, not a transaction and not permission for an agent to move funds.";

const EXECUTION_BLOCKERS = [
  "OWNER_SIGNS_IN_OWN_WALLET",
  "NO_AGENT_EXECUTION_AUTHORITY",
  "PUBLIC_FALLBACK_FORBIDDEN",
] as const;

const resultBase = {
  executionAllowed: false as const,
  walletAuthorization: "none" as const,
  publicFallback: false as const,
  amountIncluded: false as const,
  executionBlockers: EXECUTION_BLOCKERS,
};

/**
 * Pure policy evaluation of an untrusted agent proposal. It never reads a
 * chain; the live vault assessment is passed in. Returns findings, and is
 * acceptable for the owner's inbox only when no finding is blocking.
 */
export function evaluateStrategyProposal(
  input: unknown,
  context: ProposalPolicyContext,
) {
  const parsed = strategyProposalDraftSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ...resultBase,
      valid: false as const,
      acceptable: false as const,
      ownerNextStep: null,
      approvalMeaning: APPROVAL_MEANING,
      findings: [
        {
          code: "INVALID_PROPOSAL",
          severity: "blocking",
          detail: "The proposal does not match the strict schema.",
        },
      ] satisfies ProposalFinding[],
      // Paths and messages only; submitted values are never echoed.
      issues: parsed.error.issues.slice(0, 12).map((issue) => ({
        path: issue.path.map(String).join("."),
        message: issue.message,
      })),
    };
  }
  const proposal = parsed.data;
  const findings: ProposalFinding[] = [];
  const block = (code: string, detail: string) =>
    findings.push({ code, severity: "blocking", detail });
  const now = context.nowSeconds;

  if (proposal.expiresAt <= now)
    block("PROPOSAL_EXPIRED", "The proposal expiry is in the past.");
  else if (proposal.expiresAt < now + MIN_PROPOSAL_LIFETIME_SECONDS)
    block("EXPIRY_TOO_SOON", "The owner needs at least five minutes.");
  else if (proposal.expiresAt > now + MAX_PROPOSAL_LIFETIME_SECONDS)
    block("EXPIRY_TOO_FAR", "Proposals may stay open for at most seven days.");

  const maxAge = context.maxResearchAgeSeconds ?? MAX_RESEARCH_AGE_SECONDS;
  const observed = proposal.researchReferences.map(
    (reference) => Date.parse(reference.observedAt) / 1000,
  );
  if (observed.some((seconds) => seconds > now + FUTURE_CLOCK_SKEW_SECONDS))
    block(
      "RESEARCH_TIMESTAMP_IN_FUTURE",
      "A research reference claims a future observation time.",
    );
  if (observed.some((seconds) => seconds < now - maxAge))
    block(
      "RESEARCH_STALE",
      "Every research reference must have been observed within the last 24 hours.",
    );

  if (proposal.publicFallback)
    block(
      "PUBLIC_FALLBACK_FORBIDDEN",
      "A public trade is never a fallback for a confidential action.",
    );

  let vault: { id: string; name: string; confidentialAsset: string } | null =
    null;
  let vaultStatus: ConfidentialVaultStatusForPolicy | null = null;
  if (proposal.kind === "confidential-vault-deposit") {
    if (
      proposal.chainId !== CONFIDENTIAL_VAULT_CHAIN_ID ||
      proposal.chainId !== context.catalog.chainId
    )
      block(
        "CHAIN_NOT_SUPPORTED",
        "Confidential vault deposits are only proposed on Ethereum Sepolia (11155111).",
      );
    const entry = context.catalog.vaults.find((v) => v.id === proposal.vaultId);
    if (!entry)
      block(
        "VAULT_NOT_IN_CATALOG",
        "The vault is not in the pinned Zama registry catalog.",
      );
    else {
      vault = {
        id: entry.id,
        name: entry.name,
        confidentialAsset: entry.confidentialAsset.symbol ?? "unknown",
      };
      if (entry.confidentialAsset.address !== proposal.confidentialAsset)
        block(
          "CONFIDENTIAL_ASSET_MISMATCH",
          "The confidential asset is not the one this vault accepts.",
        );
    }
    const acknowledged = new Set(proposal.riskNotesAcknowledged);
    if (VAULT_RISK_CODES.some((code) => !acknowledged.has(code)))
      block(
        "RISK_NOTES_NOT_ACKNOWLEDGED",
        "Every vault risk note must be acknowledged in the proposal.",
      );
    vaultStatus = context.vaultStatus ?? null;
    if (!vaultStatus || vaultStatus.status === "unavailable")
      block(
        "VAULT_STATUS_UNAVAILABLE",
        "No live read-only vault check is available, so deposits cannot be confirmed open.",
      );
    else if (vaultStatus.status === "inconsistent")
      block(
        "VAULT_STATUS_INCONSISTENT",
        "The live vault contracts do not match the pinned registry.",
      );
    else if (!vaultStatus.acceptsDeposits)
      block(
        "VAULT_NOT_ACCEPTING_DEPOSITS",
        "No live, unpaused deposit batcher was found for this vault.",
      );
  }

  return {
    ...resultBase,
    valid: true as const,
    acceptable: !findings.some((finding) => finding.severity === "blocking"),
    kind: proposal.kind,
    findings,
    vault,
    vaultStatus,
    riskNotes:
      proposal.kind === "confidential-vault-deposit"
        ? [...CONFIDENTIAL_VAULT_RISK_NOTES]
        : [],
    ownerNextStep: OWNER_NEXT_STEP[proposal.kind],
    approvalMeaning: APPROVAL_MEANING,
    proposal,
  };
}
export type StrategyProposalEvaluation = ReturnType<
  typeof evaluateStrategyProposal
>;
