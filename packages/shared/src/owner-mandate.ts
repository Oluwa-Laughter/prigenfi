import { z } from "zod";
import type { ConfidentialVaultCatalog } from "./confidential-vaults";
import type {
  ProposalFinding,
  StrategyProposalDraft,
} from "./strategy-proposals";

/**
 * Owner mandate: the standing limits a wallet owner sets on what agents may
 * PROPOSE. It only ever narrows proposals. It is not a budget, a signature,
 * an approval or permission for an agent to move funds, and it holds no
 * amount or balance.
 */
export const MANDATE_INTERVAL_HOURS = [1, 24, 168] as const;
export const MANDATE_DURATION_DAYS = [7, 30, 90] as const;

const vaultId = z.string().regex(/^[a-z0-9_]{2,64}$/);

export const mandateRulesSchema = z
  .object({
    /** Vaults agents may propose. Empty means no deposit proposals at all. */
    allowedVaultIds: z
      .array(vaultId)
      .max(64)
      .refine((ids) => new Set(ids).size === ids.length, "Duplicate vaults"),
    maxSizingHint: z.enum(["small", "medium"]),
    /** Minimum time between two proposals for one vault, across all agents. */
    hoursBetweenVaultProposals: z.union([
      z.literal(1),
      z.literal(24),
      z.literal(168),
    ]),
    /** Refuse more proposals for a vault while a joined batch is overdue. */
    stopWhenKeeperLate: z.boolean(),
  })
  .strict();
export type MandateRules = z.infer<typeof mandateRulesSchema>;

export const ownerControlSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pause") }).strict(),
  z.object({ action: z.literal("resume") }).strict(),
  z.object({ action: z.literal("remove-mandate") }).strict(),
  z.object({ action: z.literal("start-agent") }).strict(),
  z.object({ action: z.literal("stop-agent") }).strict(),
  z
    .object({
      action: z.literal("set-mandate"),
      rules: mandateRulesSchema,
      durationDays: z.union([z.literal(7), z.literal(30), z.literal(90)]),
    })
    .strict(),
]);

export type StoredMandate = { rules: MandateRules; expiresAt: string };

export function mandateStatus(
  mandate: StoredMandate | null,
  nowSeconds: number,
): "not-set" | "active" | "expired" {
  if (!mandate) return "not-set";
  return Date.parse(mandate.expiresAt) / 1000 > nowSeconds
    ? "active"
    : "expired";
}

/** Ids that are not in the pinned catalog can never be allowed. */
export function unknownMandateVaults(
  rules: MandateRules,
  catalog: ConfidentialVaultCatalog,
) {
  const known = new Set(catalog.vaults.map((vault) => vault.id));
  return rules.allowedVaultIds.filter((id) => !known.has(id));
}

/**
 * Blocking findings for a proposal under the owner's mandate. Research-only
 * proposals involve no funds and are not limited. A lapsed mandate blocks
 * deposit proposals until the owner renews or removes it: limits the owner
 * chose never silently become "no limits".
 */
export function evaluateMandate(
  mandate: StoredMandate | null,
  proposal: StrategyProposalDraft,
  context: {
    nowSeconds: number;
    /** Unix seconds of the newest proposal for this vault, any agent. */
    lastVaultProposalAt: number | null;
    keeperLate: boolean;
  },
): ProposalFinding[] {
  if (!mandate || proposal.kind !== "confidential-vault-deposit") return [];
  const block = (code: string, detail: string): ProposalFinding => ({
    code,
    severity: "blocking",
    detail,
  });
  if (mandateStatus(mandate, context.nowSeconds) === "expired")
    return [
      block(
        "MANDATE_EXPIRED",
        "The owner's mandate has expired. Deposit proposals stop until the owner renews or removes it.",
      ),
    ];
  const { rules } = mandate;
  const findings: ProposalFinding[] = [];
  if (!rules.allowedVaultIds.includes(proposal.vaultId))
    findings.push(
      block(
        "MANDATE_VAULT_NOT_ALLOWED",
        "The owner's mandate does not include this vault.",
      ),
    );
  if (rules.maxSizingHint === "small" && proposal.sizingHint !== "small")
    findings.push(
      block(
        "MANDATE_SIZE_EXCEEDED",
        "The owner's mandate allows only the small sizing hint.",
      ),
    );
  if (
    context.lastVaultProposalAt !== null &&
    context.nowSeconds - context.lastVaultProposalAt <
      rules.hoursBetweenVaultProposals * 3600
  )
    findings.push(
      block(
        "MANDATE_TOO_FREQUENT",
        `The owner allows one proposal for a vault every ${rules.hoursBetweenVaultProposals} hours, across all agents.`,
      ),
    );
  if (rules.stopWhenKeeperLate && context.keeperLate)
    findings.push(
      block(
        "MANDATE_KEEPER_LATE",
        "A batch the owner joined in this vault is overdue, and the mandate pauses new proposals until it settles.",
      ),
    );
  return findings;
}
