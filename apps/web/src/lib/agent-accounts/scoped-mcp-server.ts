import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { marketDomains } from "@prigenfi/shared/confidential-policy";
import {
  marketNetworkSchema,
  marketQuerySchema,
  marketPairLookupSchema,
  searchPublicMarkets,
  inspectPublicMarketPair,
} from "@prigenfi/shared/market-research";
import { assessMarketIntegrity } from "@prigenfi/shared/market-integrity";
import {
  cachedConfidentialVaultStatusReader,
  confidentialVaultCatalogView,
  confidentialVaultStatusView,
  vaultStatusForPolicy,
} from "@prigenfi/shared/confidential-vault-status";
import {
  PINNED_CONFIDENTIAL_VAULT_CATALOG,
  PINNED_CONFIDENTIAL_VAULT_SOURCE,
} from "@prigenfi/shared/confidential-vault-pinned";
import {
  APPROVAL_MEANING,
  PROPOSAL_STATUSES,
  proposalStatusQuerySchema,
  strategyProposalSubmissionSchema,
} from "@prigenfi/shared/strategy-proposals";
import {
  readVaultBatchStatus,
  vaultBatchStatusInputSchema,
} from "@prigenfi/shared/vault-batch-status";
import {
  AGENT_SIGNATURE_ALGORITHM,
  hostedProposalSubmissionSchema,
  proposalAttestation,
} from "@prigenfi/shared/agent-provenance";
import { quantumPrivacyPosture } from "@prigenfi/shared/privacy-posture";
import { agentAccountsConfig } from "./config";
import type { RemoteResearchScope } from "./mcp";
import { mandateView } from "./owner-controls";
import {
  agentProposalStatus,
  createAgentProposal,
  listAgentProposals,
  PROPOSAL_LIST_MAX,
} from "./proposals";

const market = z.enum(marketDomains);
const researchSearch = z
  .object({ chain: marketNetworkSchema, market, query: marketQuerySchema })
  .strict();
const researchPair = marketPairLookupSchema.extend({ market }).strict();
const vaultStatusInput = z
  .object({
    vaultId: z
      .string()
      .regex(/^[a-z0-9_]{2,64}$/)
      .optional(),
  })
  .strict();

const proposalListInput = z
  .object({
    cursor: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,80}$/)
      .optional(),
    limit: z.number().int().min(1).max(PROPOSAL_LIST_MAX).optional(),
    status: z.enum(PROPOSAL_STATUSES).optional(),
  })
  .strict();

// Public, non-user data: one memoized live read per server process. The RPC
// is the operator's server-side SEPOLIA_RPC_URL; there is no public fallback.
const readVaultStatus = cachedConfidentialVaultStatusReader(
  PINNED_CONFIDENTIAL_VAULT_CATALOG,
  () => process.env.SEPOLIA_RPC_URL,
);

export function createProfileScopedMcp(scope: RemoteResearchScope) {
  const server = new McpServer(
    { name: "prigenfi-scoped-research", version: "0.1.0" },
    {
      capabilities: { tools: {} },
      instructions:
        "This PrigenFi server provides public research for one wallet-owned, expiring profile, and lets the agent put typed strategy proposals in that owner's inbox for review, list its own proposals and read public vault batch states. Networks and market categories are enforced in each tool. Never expose secrets, balances or private instructions to public-data providers. Proposals carry no amounts, calldata or signatures; an owner's approval is agreement only, and the owner signs any deposit themselves in their own wallet. No encrypted trade, wallet signature, decryption, order execution or profit guarantee exists here. A valid token is NOT consent to spend funds.",
    },
  );
  const respond = (data: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
  });
  function allowed(chain: string, domain: string) {
    return (
      scope.allowedNetworks.includes(chain) &&
      scope.allowedMarkets.includes(domain)
    );
  }
  const denied = () => ({
    ...respond({
      error: "RESEARCH_SCOPE_DENIED",
      executionAllowed: false,
      permissionType: "research-only",
    }),
    isError: true,
  });
  const unexpected = () => ({
    ...respond({
      error: "PUBLIC_PROVIDER_UNAVAILABLE",
      executionAllowed: false,
    }),
    isError: true,
  });
  const annotations = {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false,
  };
  server.registerTool(
    "research_scope_get",
    {
      description:
        "Inspect the exact saved research networks and markets, expiry and explicit disabled trading boundary of this authenticated MCP profile.",
      inputSchema: z.object({}).strict(),
      annotations,
    },
    () =>
      respond({
        id: scope.agentId,
        label: scope.label,
        host: scope.host,
        allowedNetworks: scope.allowedNetworks,
        allowedMarkets: scope.allowedMarkets,
        expiresAt: scope.expiresAt,
        permissionType: "public-market-research-only",
        executionAllowed: false,
        ownerWalletAccess: false,
        confidentialTradeEnabled: false,
      }),
  );
  server.registerTool(
    "research_market_search",
    {
      description:
        "Public EVM token or pair research through DEX Screener; chain AND market must match the wallet owner's saved profile. No wallet access or execution.",
      inputSchema: researchSearch,
      annotations: { ...annotations, openWorldHint: true },
    },
    async (input) => {
      if (!allowed(input.chain, input.market)) return denied();
      try {
        return respond(
          await searchPublicMarkets({ chain: input.chain, query: input.query }),
        );
      } catch {
        return unexpected();
      }
    },
  );
  server.registerTool(
    "research_pair_lookup",
    {
      description:
        "Public DEX pool inspection; both chain and market category are checked against owner-saved profile. Not an executable quote.",
      inputSchema: researchPair,
      annotations: { ...annotations, openWorldHint: true },
    },
    async (input) => {
      if (!allowed(input.chain, input.market)) return denied();
      try {
        return respond(
          await inspectPublicMarketPair({
            chain: input.chain,
            pairAddress: input.pairAddress,
          }),
        );
      } catch {
        return unexpected();
      }
    },
  );
  server.registerTool(
    "research_market_integrity_check",
    {
      description:
        "Screen one real public pair against deterministic conservative data-quality and market-integrity limits. BOTH the chain and market category must match the owner's stored profile. Never a safe token certificate, quote, profit signal or trading authorization.",
      inputSchema: researchPair,
      annotations: { ...annotations, openWorldHint: true },
    },
    async (input) => {
      if (!allowed(input.chain, input.market)) return denied();
      try {
        const observation = await inspectPublicMarketPair({
          chain: input.chain,
          pairAddress: input.pairAddress,
        });
        return respond(
          assessMarketIntegrity(observation.pair, observation.fetchedAt, {
            chain: input.chain,
            pairAddress: input.pairAddress,
          }),
        );
      } catch {
        return unexpected();
      }
    },
  );
  server.registerTool(
    "agent_execution_status",
    {
      description:
        "Confirm that wallet spending, confidential swaps and trade execution are unavailable even with this access token.",
      inputSchema: z.object({}).strict(),
      annotations,
    },
    () =>
      respond({
        privateExecution: false,
        publicTradeFallback: false,
        walletAuthorization: "none",
        registeredProfileIsTradingConsent: false,
        reason: "NO_VERIFIED_CONFIDENTIAL_EXECUTION_OR_WALLET_POLICY",
      }),
  );
  server.registerTool(
    "confidential_vault_catalog",
    {
      description:
        "List Zama confidential ERC-4626 vaults on Sepolia from the pinned, hash-checked Zama registry snapshot. Read-only; deposits are disabled here.",
      inputSchema: z.object({}).strict(),
      annotations,
    },
    () =>
      respond(
        confidentialVaultCatalogView(
          PINNED_CONFIDENTIAL_VAULT_CATALOG,
          PINNED_CONFIDENTIAL_VAULT_SOURCE,
        ),
      ),
  );
  server.registerTool(
    "confidential_vault_status",
    {
      description:
        "Live, block-pinned read-only status of the pinned Sepolia confidential vaults, only when the operator configured a server-side Sepolia RPC; otherwise unavailable. No public fallback, no deposits, no RPC endpoint in output.",
      inputSchema: vaultStatusInput,
      annotations: { ...annotations, openWorldHint: true },
    },
    async (input) =>
      respond(
        confidentialVaultStatusView(
          PINNED_CONFIDENTIAL_VAULT_CATALOG,
          await readVaultStatus(),
          input.vaultId,
        ),
      ),
  );
  server.registerTool(
    "agent_strategy_propose",
    {
      description:
        "Put a typed strategy proposal (research-only, or a confidential vault deposit with a coarse small/medium sizing hint) into the profile owner's inbox as PENDING, after PrigenFi policy checks. Never accepts amounts, calldata, transactions or wallet signatures. If the owner registered a post-quantum identity key for this profile, `provenance` is required: the ML-DSA-65 signature of the text from agent_proposal_attestation_message. Approval by the owner is agreement only; the owner signs any deposit themselves. Repeat the same idempotencyKey to retry safely.",
      inputSchema: hostedProposalSubmissionSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (input) => {
      try {
        const vaultStatus =
          input.proposal.kind === "confidential-vault-deposit"
            ? vaultStatusForPolicy(
                await readVaultStatus(),
                input.proposal.vaultId,
              )
            : null;
        const outcome = await createAgentProposal(
          {
            agentId: scope.agentId,
            ownerAddress: scope.ownerAddress,
            chainId: scope.chainId,
            allowedMarkets: scope.allowedMarkets,
          },
          input,
          { vaultStatus },
        );
        if (outcome.status === "created" || outcome.status === "existing")
          return respond({
            proposalCreated: outcome.status === "created",
            idempotentReplay: outcome.status === "existing",
            proposal: outcome.proposal,
            findings: (outcome.evaluation as { findings: unknown[] }).findings,
            ownerReview:
              "The wallet owner reviews this on /agents. " + APPROVAL_MEANING,
            executionAllowed: false,
          });
        if (outcome.status === "scope_denied") return denied();
        if (outcome.status === "provenance_refused")
          return {
            ...respond({
              error: outcome.reason,
              proposalCreated: false,
              requiredAlgorithm: AGENT_SIGNATURE_ALGORITHM,
              nextStep:
                outcome.reason === "NO_IDENTITY_KEY_REGISTERED"
                  ? "Submit without provenance, or ask the owner to register this agent's public key on /agents."
                  : "Call agent_proposal_attestation_message with the same submission, have the agent's own key sign that exact text, and submit again with provenance.",
              executionAllowed: false,
            }),
            isError: true,
          };
        const error = {
          paused: "AGENTS_PAUSED_BY_OWNER",
          agent_off: "PROPOSAL_STORE_UNAVAILABLE",
          invalid: "INVALID_PROPOSAL",
          refused: "PROPOSAL_REFUSED_BY_POLICY",
          conflict: "IDEMPOTENCY_CONFLICT",
          full: "PENDING_PROPOSAL_LIMIT",
        }[outcome.status];
        const evaluation =
          "evaluation" in outcome
            ? (outcome.evaluation as {
                findings?: unknown[];
                issues?: unknown[];
              })
            : null;
        return {
          ...respond({
            error,
            proposalCreated: false,
            findings: evaluation?.findings ?? [],
            issues: evaluation?.issues ?? [],
            executionAllowed: false,
          }),
          isError: true,
        };
      } catch {
        return {
          ...respond({
            error: "PROPOSAL_STORE_UNAVAILABLE",
            proposalCreated: false,
            executionAllowed: false,
          }),
          isError: true,
        };
      }
    },
  );
  server.registerTool(
    "agent_proposal_attestation_message",
    {
      description:
        "Return the exact text an agent with a registered ML-DSA-65 identity key attests for one submission. It binds this server, profile, idempotencyKey and the SHA-256 of the normalized proposal. Pure computation: nothing is stored or submitted, no key is involved, and policy checks run only in agent_strategy_propose. Never send a private key to any tool.",
      inputSchema: strategyProposalSubmissionSchema,
      annotations,
    },
    (input) => {
      const { message, proposalSha256 } = proposalAttestation(
        {
          origin: agentAccountsConfig().origin,
          profileId: scope.agentId,
          idempotencyKey: input.idempotencyKey,
        },
        input.proposal,
      );
      return respond({
        algorithm: AGENT_SIGNATURE_ALGORITHM,
        encoding: "UTF-8 text, no trailing newline; pure ML-DSA, empty context",
        message,
        proposalSha256,
        meaning:
          "Proves which agent wrote the proposal. Never a wallet signature or permission to move funds.",
        executionAllowed: false,
      });
    },
  );
  server.registerTool(
    "quantum_privacy_posture",
    {
      description:
        "Read which parts of PrigenFi use post-quantum cryptography, which are ready to upgrade and which are still exposed, from the reviewed cryptographic inventory. Report it as written; never call PrigenFi quantum-safe while quantumSafe is false.",
      inputSchema: z.object({}).strict(),
      annotations,
    },
    () => respond(quantumPrivacyPosture()),
  );
  server.registerTool(
    "agent_proposal_status",
    {
      description:
        "Read the owner's decision on a proposal THIS profile submitted: pending, approved, rejected, expired or withdrawn. Approved means only that the owner agreed; it is never a signature, transaction or execution.",
      inputSchema: proposalStatusQuerySchema,
      annotations,
    },
    async (input) => {
      try {
        const found = await agentProposalStatus(
          {
            agentId: scope.agentId,
            ownerAddress: scope.ownerAddress,
            chainId: scope.chainId,
            allowedMarkets: scope.allowedMarkets,
          },
          input.proposalId,
        );
        if (!found)
          return {
            ...respond({
              error: "PROPOSAL_NOT_FOUND",
              executionAllowed: false,
            }),
            isError: true,
          };
        return respond(found);
      } catch {
        return {
          ...respond({
            error: "PROPOSAL_STORE_UNAVAILABLE",
            executionAllowed: false,
          }),
          isError: true,
        };
      }
    },
  );
  server.registerTool(
    "proposal_list",
    {
      description:
        "List the proposals THIS profile put in its owner's inbox, newest first, with their decision status. Cursor-paginated: pass nextCursor back to read the next page. Never returns amounts, calldata, owner identity or other agents' proposals. Approved means only that the owner agreed.",
      inputSchema: proposalListInput,
      annotations,
    },
    async (input) => {
      try {
        const page = await listAgentProposals(
          {
            agentId: scope.agentId,
            ownerAddress: scope.ownerAddress,
            chainId: scope.chainId,
            allowedMarkets: scope.allowedMarkets,
          },
          input,
        );
        if (page.status === "invalid_cursor")
          return {
            ...respond({ error: "INVALID_CURSOR", executionAllowed: false }),
            isError: true,
          };
        return respond({
          proposals: page.proposals,
          nextCursor: page.nextCursor,
          approvalMeaning: APPROVAL_MEANING,
          executionAllowed: false,
        });
      } catch {
        return {
          ...respond({
            error: "PROPOSAL_STORE_UNAVAILABLE",
            executionAllowed: false,
          }),
          isError: true,
        };
      }
    },
  );
  server.registerTool(
    "owner_mandate_get",
    {
      description:
        "Read the standing limits the owner set on what agents may propose: allowed vaults, largest sizing hint, time between proposals per vault, and expiry. Status is active, expired (deposit proposals are refused) or not-set (no owner limits; still propose conservatively). Never a budget, an approval or permission to move funds.",
      inputSchema: z.object({}).strict(),
      annotations,
    },
    async () => {
      try {
        return respond(
          await mandateView({
            address: scope.ownerAddress,
            chainId: scope.chainId,
          }),
        );
      } catch {
        return {
          ...respond({
            status: "unavailable",
            error: "MANDATE_UNAVAILABLE",
            mandate: null,
            executionAllowed: false,
          }),
          isError: true,
        };
      }
    },
  );
  server.registerTool(
    "vault_batch_status",
    {
      description:
        "Read-only lifecycle state (pending, dispatched, finalized, canceled, or not-yet-opened) of up to ten confidential vault batches the owner referenced as {vaultId, side, batchId}. Each reference is checked against the pinned Sepolia catalog. Uses only the operator's server-side Sepolia RPC; unavailable when unset. Never returns amounts, balances or calldata.",
      inputSchema: vaultBatchStatusInputSchema,
      annotations: { ...annotations, openWorldHint: true },
    },
    async (input) =>
      respond(
        await readVaultBatchStatus(
          PINNED_CONFIDENTIAL_VAULT_CATALOG,
          input.batches,
          process.env.SEPOLIA_RPC_URL,
        ),
      ),
  );
  server.registerPrompt(
    "interpret_scoped_research_goal",
    {
      title:
        "Interpret a user-provided research goal within a wallet-owned profile",
      description:
        "Connected AI host interprets a goal the user explicitly shares; profile network and market limits cannot be overridden by prompt text.",
      argsSchema: z
        .object({
          goal: z.string().trim().min(12).max(1200),
          network: marketNetworkSchema,
          market,
        })
        .strict(),
    },
    ({ goal, network, market }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: allowed(network, market)
              ? [
                  "The user voluntarily shared this public market research goal with the AI host:",
                  goal,
                  "Network: " + network,
                  "Market: " + market,
                  "Use only this profile's scoped public research tools. Do not share any private information with DEX Screener.",
                  "Explain risks and uncertainty; never claim execution, ownership of tokens, profits or wallet authorizations.",
                ].join("\n")
              : "RESEARCH_SCOPE_DENIED: The selected network or market is outside the owner-approved research profile. Do not analyze or run tools for it.",
          },
        },
      ],
    }),
  );
  return server;
}
