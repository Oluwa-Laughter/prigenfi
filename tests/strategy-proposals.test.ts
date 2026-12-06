import { describe, expect, it } from "vitest";
import { CONFIDENTIAL_VAULT_RISK_NOTES } from "../packages/shared/src/confidential-vaults";
import { PINNED_CONFIDENTIAL_VAULT_CATALOG as catalog } from "../packages/shared/src/confidential-vault-pinned";
import type { ConfidentialVaultStatusForPolicy } from "../packages/shared/src/confidential-vault-status";
import {
  evaluateStrategyProposal,
  nextProposalStatus,
  ownerDecisionSchema,
  OWNER_NEXT_STEP,
  PROPOSAL_STATUSES,
  strategyProposalSubmissionSchema,
  VAULT_RISK_CODES,
} from "../packages/shared/src/strategy-proposals";

const NOW = 1_800_000_000;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const vault = catalog.vaults[0];
// Test input to the PURE policy: what a live read would report. Nothing here
// claims a real Sepolia observation.
const openStatus: ConfidentialVaultStatusForPolicy = {
  status: "consistent",
  acceptsDeposits: true,
  blockNumber: "1",
  checkedAt: iso(NOW),
  reason: null,
};
const reference = {
  source: "Zama protocol registry",
  url: "https://github.com/zama-ai/protocol-registry",
  observedAt: iso(NOW - 600),
  summary: "Vault is listed with deposit and redeem batchers on Sepolia.",
};
const deposit = {
  kind: "confidential-vault-deposit" as const,
  chainId: 11155111,
  vaultId: vault.id,
  confidentialAsset: vault.confidentialAsset.address,
  riskNotesAcknowledged: [...VAULT_RISK_CODES],
  sizingHint: "small" as const,
  title: "Park idle confidential stablecoins",
  rationale:
    "The owner keeps idle confidential stablecoins; this curated vault accepts the same confidential asset.",
  researchReferences: [reference],
  expiresAt: NOW + 3600,
  publicFallback: false,
};
const research = {
  kind: "research-only" as const,
  market: "stablecoins" as const,
  title: "Watch stablecoin vault batches",
  rationale:
    "Track keeper settlement times of confidential stablecoin vault batches before any deposit proposal.",
  researchReferences: [reference],
  expiresAt: NOW + 3600,
  publicFallback: false,
};
const evaluate = (
  input: unknown,
  vaultStatus: ConfidentialVaultStatusForPolicy | null = openStatus,
) => evaluateStrategyProposal(input, { nowSeconds: NOW, catalog, vaultStatus });
const codes = (
  input: unknown,
  status?: ConfidentialVaultStatusForPolicy | null,
) => evaluate(input, status).findings.map((f) => f.code);

describe("typed strategy proposals", () => {
  it("risk codes mirror the vault risk notes", () => {
    expect(
      CONFIDENTIAL_VAULT_RISK_NOTES.map((note) => note.split(":")[0]),
    ).toEqual([...VAULT_RISK_CODES]);
  });

  it("accepts a catalog vault deposit with an open live batch, never execution", () => {
    const result = evaluate(deposit);
    expect(result.valid).toBe(true);
    expect(result.acceptable).toBe(true);
    expect(result.findings).toEqual([]);
    expect(result.executionAllowed).toBe(false);
    expect(result.walletAuthorization).toBe("none");
    expect(result.publicFallback).toBe(false);
    expect(result.amountIncluded).toBe(false);
    expect(result.ownerNextStep).toBe(
      OWNER_NEXT_STEP["confidential-vault-deposit"],
    );
    expect(result.ownerNextStep).toContain(
      "you will sign the deposit yourself in your wallet; nothing has been sent",
    );
    expect(JSON.stringify(result)).not.toMatch(/"amount"\s*:/);
  });

  it("accepts a research-only proposal without any vault status", () => {
    const result = evaluate(research, null);
    expect(result.acceptable).toBe(true);
    expect(result.ownerNextStep).toContain("Nothing has been sent");
  });

  it("rejects plaintext amounts, calldata and unknown fields at the schema", () => {
    for (const smuggled of [
      { ...deposit, amount: "1000000" },
      { ...deposit, calldata: "0xdeadbeef" },
      { ...deposit, signature: "0x" + "ab".repeat(65) },
      { ...deposit, sizingHint: "all-in" },
      { ...deposit, rationale: `${deposit.rationale} Deposit 2500 USDC now.` },
      { ...deposit, rationale: `${deposit.rationale} Put $40 in.` },
      { ...deposit, rationale: `${deposit.rationale} 0x${"12".repeat(36)}` },
      { ...deposit, rationale: `${deposit.rationale} ${"cd".repeat(32)}` },
      { ...research, title: "<script>alert(1)</script>" },
      {
        ...research,
        researchReferences: [{ ...reference, url: "http://example.com/x" }],
      },
      {
        ...research,
        researchReferences: [
          { ...reference, url: "https://user:pass@example.com/x" },
        ],
      },
      { ...research, researchReferences: [] },
      { ...research, kind: "public-swap" },
    ]) {
      const result = evaluate(smuggled);
      expect(result.valid).toBe(false);
      expect(result.acceptable).toBe(false);
      expect(result.executionAllowed).toBe(false);
      expect(result.findings[0].code).toBe("INVALID_PROPOSAL");
      // Issues carry paths and fixed messages, never submitted values.
      expect(JSON.stringify(result)).not.toContain("2500");
      expect(JSON.stringify(result)).not.toContain("deadbeef");
    }
  });

  it("refuses vaults outside the pinned catalog and wrong assets", () => {
    expect(codes({ ...deposit, vaultId: "not_a_real_vault" })).toContain(
      "VAULT_NOT_IN_CATALOG",
    );
    expect(
      codes({ ...deposit, confidentialAsset: "0x" + "1".repeat(40) }),
    ).toContain("CONFIDENTIAL_ASSET_MISMATCH");
  });

  it("refuses any chain other than Sepolia", () => {
    for (const chainId of [1, 31337, 8453])
      expect(codes({ ...deposit, chainId })).toContain("CHAIN_NOT_SUPPORTED");
  });

  it("requires every risk note to be acknowledged", () => {
    expect(
      codes({ ...deposit, riskNotesAcknowledged: ["TESTNET_ONLY"] }),
    ).toContain("RISK_NOTES_NOT_ACKNOWLEDGED");
  });

  it("fails closed when the live vault status is missing, inconsistent or closed", () => {
    expect(codes(deposit, null)).toContain("VAULT_STATUS_UNAVAILABLE");
    expect(
      codes(deposit, {
        ...openStatus,
        status: "unavailable",
        acceptsDeposits: false,
        reason: "SERVER_RPC_NOT_CONFIGURED",
      }),
    ).toContain("VAULT_STATUS_UNAVAILABLE");
    expect(
      codes(deposit, {
        ...openStatus,
        status: "inconsistent",
        acceptsDeposits: false,
      }),
    ).toContain("VAULT_STATUS_INCONSISTENT");
    expect(codes(deposit, { ...openStatus, acceptsDeposits: false })).toContain(
      "VAULT_NOT_ACCEPTING_DEPOSITS",
    );
  });

  it("enforces expiry windows", () => {
    expect(codes({ ...deposit, expiresAt: NOW })).toContain("PROPOSAL_EXPIRED");
    expect(codes({ ...deposit, expiresAt: NOW + 60 })).toContain(
      "EXPIRY_TOO_SOON",
    );
    expect(codes({ ...deposit, expiresAt: NOW + 8 * 86400 })).toContain(
      "EXPIRY_TOO_FAR",
    );
  });

  it("enforces research freshness", () => {
    const stale = { ...reference, observedAt: iso(NOW - 2 * 86400) };
    const future = { ...reference, observedAt: iso(NOW + 3600) };
    expect(codes({ ...research, researchReferences: [stale] })).toContain(
      "RESEARCH_STALE",
    );
    expect(codes({ ...research, researchReferences: [future] })).toContain(
      "RESEARCH_TIMESTAMP_IN_FUTURE",
    );
  });

  it("forbids a public fallback for both kinds", () => {
    expect(codes({ ...deposit, publicFallback: true })).toContain(
      "PUBLIC_FALLBACK_FORBIDDEN",
    );
    expect(codes({ ...research, publicFallback: true })).toContain(
      "PUBLIC_FALLBACK_FORBIDDEN",
    );
    expect(evaluate({ ...research, publicFallback: true }).acceptable).toBe(
      false,
    );
  });

  it("submission and decision schemas are strict", () => {
    const key = "00000000-0000-4000-8000-0000000000a1";
    expect(
      strategyProposalSubmissionSchema.safeParse({
        idempotencyKey: key,
        proposal: research,
      }).success,
    ).toBe(true);
    expect(
      strategyProposalSubmissionSchema.safeParse({
        idempotencyKey: key,
        proposal: research,
        amount: "1",
      }).success,
    ).toBe(false);
    expect(
      ownerDecisionSchema.safeParse({ action: "execute", idempotencyKey: key })
        .success,
    ).toBe(false);
    expect(
      ownerDecisionSchema.safeParse({ action: "approve", idempotencyKey: "x" })
        .success,
    ).toBe(false);
  });

  it("only owner-allowed transitions exist", () => {
    const allowed: string[] = [];
    for (const status of PROPOSAL_STATUSES)
      for (const action of ["approve", "reject", "withdraw"] as const) {
        const next = nextProposalStatus(status, action);
        if (next) allowed.push(`${status}:${action}->${next}`);
      }
    expect(allowed.sort()).toEqual([
      "approved:withdraw->withdrawn",
      "pending:approve->approved",
      "pending:reject->rejected",
    ]);
  });
});
