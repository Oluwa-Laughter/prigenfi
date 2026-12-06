/**
 * Browser-test helper (run with tsx): create one research-only and one
 * deposit proposal for an EXISTING research profile in the disposable
 * Postgres configured by PRIGENFI_DATABASE_URL. Local chain 31337 only.
 *
 * The deposit's vault status is a TEST FIXTURE input to the pure policy (the
 * disposable server has no Sepolia RPC) and is labelled as such in the stored
 * policy. No amount exists anywhere in a proposal.
 *
 * Usage: tsx tests/helpers/seed-browser-proposals.ts <agentId> <owner> <tag>
 */
import { randomUUID } from "node:crypto";
import { PINNED_CONFIDENTIAL_VAULT_CATALOG } from "../../packages/shared/src/confidential-vault-pinned";
import { agentDb } from "../../apps/web/src/lib/agent-accounts/db";
import { createAgentProposal } from "../../apps/web/src/lib/agent-accounts/proposals";

const [agentId, owner, tag] = process.argv.slice(2);
if (
  process.env.PRIGENFI_AUTH_CHAIN_ID !== "31337" ||
  !agentId ||
  !/^0x[0-9a-fA-F]{40}$/.test(owner ?? "") ||
  !tag
)
  throw new Error("Local chain 31337, agent id, owner and tag are required");

const vault = PINNED_CONFIDENTIAL_VAULT_CATALOG.vaults[0];
const now = Math.floor(Date.now() / 1000);
const reference = {
  source: "Zama protocol registry",
  url: "https://github.com/zama-ai/protocol-registry",
  observedAt: new Date((now - 300) * 1000).toISOString(),
  summary: "Vault is listed with deposit and redeem batchers on Sepolia.",
};
const agent = {
  agentId,
  ownerAddress: owner.toLowerCase(),
  chainId: 31337,
  allowedMarkets: ["stablecoins", "defi"],
};
const research = await createAgentProposal(agent, {
  idempotencyKey: randomUUID(),
  proposal: {
    kind: "research-only",
    market: "stablecoins",
    title: `Watch vault batches ${tag}`,
    rationale:
      "Track keeper settlement of confidential stablecoin vault batches before proposing any deposit.",
    researchReferences: [reference],
    expiresAt: now + 2 * 3600,
    publicFallback: false,
  },
});
const deposit = await createAgentProposal(
  agent,
  {
    idempotencyKey: randomUUID(),
    proposal: {
      kind: "confidential-vault-deposit",
      chainId: 11155111,
      vaultId: vault.id,
      confidentialAsset: vault.confidentialAsset.address,
      riskNotesAcknowledged: [
        "KEEPER_DEPENDENT_SETTLEMENT",
        "OPERATOR_PAUSABLE_BATCHERS",
        "THIRD_PARTY_CURATED_YIELD",
        "TESTNET_ONLY",
      ],
      sizingHint: "small",
      title: `Park idle stablecoins ${tag}`,
      rationale:
        "The owner keeps idle confidential stablecoins and this vault accepts the same asset.",
      researchReferences: [reference],
      expiresAt: now + 2 * 3600,
      publicFallback: false,
    },
  },
  {
    vaultStatus: {
      status: "consistent",
      acceptsDeposits: true,
      blockNumber: "1",
      checkedAt: new Date().toISOString(),
      reason: "TEST_FIXTURE_NOT_A_SEPOLIA_READ",
    },
  },
);
await agentDb().end();
if (research.status !== "created" || deposit.status !== "created")
  throw new Error("SEED_FAILED");
process.stdout.write(JSON.stringify({ seeded: 2 }) + "\n");
