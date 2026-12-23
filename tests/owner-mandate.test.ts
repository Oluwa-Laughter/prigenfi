import { describe, expect, it } from "vitest";
import { PINNED_CONFIDENTIAL_VAULT_CATALOG as catalog } from "../packages/shared/src/confidential-vault-pinned";
import {
  evaluateMandate,
  type MandateRules,
  mandateRulesSchema,
  mandateStatus,
  ownerControlSchema,
  unknownMandateVaults,
} from "../packages/shared/src/owner-mandate";
import type { StrategyProposalDraft } from "../packages/shared/src/strategy-proposals";

const now = 1_800_000_000;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const [vault, other] = catalog.vaults;
const rules: MandateRules = {
  allowedVaultIds: [vault.id],
  maxSizingHint: "small",
  hoursBetweenVaultProposals: 24,
  stopWhenKeeperLate: true,
};
const mandate = { rules, expiresAt: iso(now + 86_400) };
const deposit = {
  kind: "confidential-vault-deposit",
  vaultId: vault.id,
  sizingHint: "small",
} as StrategyProposalDraft;
const clean = { nowSeconds: now, lastVaultProposalAt: null, keeperLate: false };
const codes = (...args: Parameters<typeof evaluateMandate>) =>
  evaluateMandate(...args).map((finding) => finding.code);

describe("owner mandate", () => {
  it("accepts a proposal inside every limit", () => {
    expect(codes(mandate, deposit, clean)).toEqual([]);
  });

  it.each([
    [
      "vault",
      { ...deposit, vaultId: other.id },
      clean,
      "MANDATE_VAULT_NOT_ALLOWED",
    ],
    [
      "size",
      { ...deposit, sizingHint: "medium" },
      clean,
      "MANDATE_SIZE_EXCEEDED",
    ],
    [
      "frequency",
      deposit,
      { ...clean, lastVaultProposalAt: now - 86_399 },
      "MANDATE_TOO_FREQUENT",
    ],
    [
      "late keeper",
      deposit,
      { ...clean, keeperLate: true },
      "MANDATE_KEEPER_LATE",
    ],
  ])(
    "blocks a proposal outside the %s limit",
    (_name, draft, context, code) => {
      const findings = evaluateMandate(
        mandate,
        draft as StrategyProposalDraft,
        context,
      );
      expect(findings.map((finding) => finding.code)).toEqual([code]);
      expect(findings[0].severity).toBe("blocking");
    },
  );

  it("allows the next proposal exactly when the interval has passed", () => {
    expect(
      codes(mandate, deposit, { ...clean, lastVaultProposalAt: now - 86_400 }),
    ).toEqual([]);
  });

  it("treats an empty vault list as no deposits, not all deposits", () => {
    expect(
      codes(
        { ...mandate, rules: { ...rules, allowedVaultIds: [] } },
        deposit,
        clean,
      ),
    ).toEqual(["MANDATE_VAULT_NOT_ALLOWED"]);
  });

  it("fails closed once expired and never limits research", () => {
    const expired = { rules, expiresAt: iso(now) };
    expect(mandateStatus(expired, now)).toBe("expired");
    expect(codes(expired, deposit, clean)).toEqual(["MANDATE_EXPIRED"]);
    const research = { kind: "research-only" } as StrategyProposalDraft;
    expect(codes(expired, research, clean)).toEqual([]);
    expect(codes(null, deposit, clean)).toEqual([]);
  });

  it("only knows vaults from the pinned catalog", () => {
    expect(unknownMandateVaults(rules, catalog)).toEqual([]);
    expect(
      unknownMandateVaults({ ...rules, allowedVaultIds: ["made_up"] }, catalog),
    ).toEqual(["made_up"]);
  });

  it("strictly rejects amounts, extra fields and invalid choices", () => {
    expect(mandateRulesSchema.safeParse(rules).success).toBe(true);
    for (const bad of [
      { ...rules, amount: "1000" },
      { ...rules, budget: 5 },
      { ...rules, maxSizingHint: "large" },
      { ...rules, hoursBetweenVaultProposals: 0 },
      { ...rules, allowedVaultIds: [vault.id, vault.id] },
      { ...rules, stopWhenKeeperLate: undefined },
    ])
      expect(mandateRulesSchema.safeParse(bad).success).toBe(false);
    expect(
      ownerControlSchema.safeParse({ action: "pause", force: true }).success,
    ).toBe(false);
    expect(
      ownerControlSchema.safeParse({
        action: "set-mandate",
        rules,
        durationDays: 365,
      }).success,
    ).toBe(false);
  });
});
