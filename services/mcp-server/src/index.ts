import { quantumPrivacyPosture } from "@prigenfi/shared/privacy-posture";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  confidentialAssets,
  publicJson,
  transferSchema,
} from "@prigenfi/shared";
import { ProposalSession, type PrigenFiClient } from "@prigenfi/sdk";
import {
  assessConfidentialTrade,
  confidentialCapabilities,
  confidentialMandateSchema,
} from "@prigenfi/shared/confidential-policy";
import {
  agentPlanSubmissionSchema,
  evaluateAgentResearchPlan,
} from "@prigenfi/shared/agent-planning";
import {
  agentPublicResearchSubmissionSchema,
  evaluateAgentPublicResearch,
} from "@prigenfi/shared/agent-research-scope";
import { assessMarketIntegrity } from "@prigenfi/shared/market-integrity";
import {
  previewSessionPermission,
  sessionPermissionRequestSchema,
} from "@prigenfi/shared/session-permission";
import {
  cachedConfidentialVaultStatusReader,
  type ConfidentialVaultLiveCheck,
  confidentialVaultCatalogView,
  confidentialVaultStatusView,
  vaultStatusForPolicy,
} from "@prigenfi/shared/confidential-vault-status";
import {
  PINNED_CONFIDENTIAL_VAULT_CATALOG,
  PINNED_CONFIDENTIAL_VAULT_SOURCE,
} from "@prigenfi/shared/confidential-vault-pinned";
import {
  evaluateStrategyProposal,
  proposalStatusQuerySchema,
  strategyProposalSubmissionSchema,
} from "@prigenfi/shared/strategy-proposals";
import {
  marketSearchSchema,
  marketPairLookupSchema,
  marketNetworkSchema,
  searchPublicMarkets,
  inspectPublicMarketPair,
} from "@prigenfi/shared/market-research";

export type McpServerOptions = {
  /**
   * Server-side Sepolia RPC for read-only vault status, read per call and
   * never returned. Defaults to the operator's SEPOLIA_RPC_URL. Unset means
   * "unavailable"; there is no public fallback.
   */
  sepoliaRpcUrl?: () => string | undefined;
  /** Test seam: replaces the live vault reader. */
  readVaultStatus?: () => Promise<ConfidentialVaultLiveCheck>;
  /**
   * Register the legacy dev-only public ERC-20 AgentVault tools
   * (`wallet_get_info`, `policy_get`, `portfolio_get`, `agent_get_*`,
   * `dev_erc20_transfer_*`). Defaults to `PRIGENFI_MCP_DEV_TOOLS === "1"`;
   * they also need an Anvil (31337) vault client. Never on research or
   * hosted servers.
   */
  devTools?: boolean;
};

export const vaultStatusInputSchema = z
  .object({
    vaultId: z
      .string()
      .regex(/^[a-z0-9_]{2,64}$/)
      .optional(),
  })
  .strict();

export function createMcpServer(
  client?: PrigenFiClient,
  options: McpServerOptions = {},
) {
  const server = new McpServer(
    { name: "prigenfi", version: "0.1.0" },
    {
      capabilities: { tools: {} },
      instructions:
        "PrigenFi MCP is research-only. Never infer wallet authorization, agent registration, confidential trade execution, portfolio returns or token safety from tools. User goals are voluntarily shared with the local AI host; token market searches are public. First validate agent research scope, then inspect real sourced public pools. Do not pass secrets, decrypted balances, private instructions or trading calldata to market providers. No public trade fallback is permitted. Agent execution is disabled; local Anvil developer simulations are never trades.",
    },
  );
  const session = client ? new ProposalSession(client) : undefined;
  const devVault =
    (options.devTools ?? process.env.PRIGENFI_MCP_DEV_TOOLS === "1") &&
    client?.config.chainId === 31337;
  const requireClient = () => {
    if (!client) throw new Error("NOT_CONFIGURED");
    return client;
  };
  const result = (data: unknown) => ({
    content: [{ type: "text" as const, text: publicJson(data) }],
  });
  const safe = async (fn: () => unknown | Promise<unknown>) => {
    try {
      return result(await fn());
    } catch (e) {
      const code =
        e instanceof Error &&
        [
          "NOT_CONFIGURED",
          "POLICY_DENIED",
          "IDEMPOTENCY_CONFLICT",
          "SESSION_CAPACITY",
        ].includes(e.message)
          ? e.message
          : "REQUEST_FAILED";
      return {
        ...result({
          error: {
            code,
            message:
              "Request could not be completed. No transaction was submitted.",
          },
        }),
        isError: true,
      };
    }
  };
  const read = (
    name: string,
    description: string,
    fn: () => unknown | Promise<unknown>,
  ) =>
    server.registerTool(
      name,
      {
        description,
        inputSchema: z.object({}).strict(),
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
      },
      () => safe(fn),
    );
  if (devVault) {
    read(
      "wallet_get_info",
      "Read the server-configured public vault identity. Local operator selects scope; tool inputs cannot change it.",
      () => ({
        ...requireClient().config,
        rpcUrl: undefined,
        accountType: "isolated-vault",
        execution: "simulation-only",
      }),
    );
  }
  read(
    "confidential_assets_list",
    "List official Sepolia unbacked testnet confidential asset wrappers using user-facing symbols. Does not read or decrypt balances.",
    () => ({
      assets: confidentialAssets.map((asset) => ({
        symbol: asset.displaySymbol,
        address: asset.address,
        category: asset.category,
        chainId: asset.chainId,
        testOnly: true,
      })),
      confidentialExecution: "wallet-only; not delegated to agents",
      source:
        "https://github.com/zama-ai/protocol-apps/blob/main/docs/addresses/testnet/sepolia.md",
    }),
  );
  read(
    "confidential_capabilities_get",
    "Read supported Zama Sepolia wallet tokens and strict private-execution readiness. No balances or user mandates are read.",
    () => confidentialCapabilities,
  );
  server.registerTool(
    "confidential_route_check",
    {
      description:
        "Validate an owner-authored confidential-only research mandate without storing instructions, decrypting data, or suggesting a public swap. Private execution stays disabled until verified.",
      inputSchema: confidentialMandateSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (input) => safe(() => assessConfidentialTrade(input)),
  );
  server.registerTool(
    "agent_plan_evaluate",
    {
      description:
        "Validate a structured AI research proposal against an owner draft and a strict confidential-only, Sepolia-bound policy. No execution, signing, wallet access, amounts or calldata; results never echo private instructions.",
      inputSchema: agentPlanSubmissionSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (input) => safe(() => evaluateAgentResearchPlan(input)),
  );
  read(
    "quantum_privacy_posture",
    "Read which parts of PrigenFi use post-quantum cryptography, which are ready to upgrade and which are still exposed, from the reviewed cryptographic inventory. Report it as written; never call PrigenFi quantum-safe while quantumSafe is false.",
    () => quantumPrivacyPosture(),
  );
  // An agent may PROPOSE a narrowly scoped session; the owner reviews the
  // plain-language preview. Nothing is signed, encoded, installed or granted.
  server.registerTool(
    "agent_session_permission_preview",
    {
      description:
        "Preview, for the account OWNER to review, a narrowly scoped agent session (one target, one function, call cap, expiry) against the exact rules of PrigenFi's prototype SessionCallExecutor. Returns would-be-rejected reasons and a plain-language summary. Never signs, never returns calldata, never installs modules or grants permission; token-moving and approval functions are always refused. Prototype is Anvil-only and unaudited.",
      inputSchema: sessionPermissionRequestSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (input) =>
      safe(() =>
        previewSessionPermission(input, Math.floor(Date.now() / 1000)),
      ),
  );
  // The AI reasoning happens in the user's MCP host, NOT through hardcoded
  // keyword matching or a model impersonated by the server. The host sees the
  // supplied goal, so users must opt into sharing it with their agent host.
  server.registerPrompt(
    "interpret_private_defi_goal",
    {
      title: "Interpret a PrigenFi trading research goal",
      description:
        "Ask the connected AI host to translate a user-provided goal into a risk-aware research proposal. The host sees the goal. Never grant permissions or claim private execution.",
      argsSchema: z
        .object({
          goal: z.string().trim().min(12).max(1200),
          researchNetwork: marketNetworkSchema,
        })
        .strict(),
    },
    ({ goal, researchNetwork }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              "The owner voluntarily supplied the following financial research goal to their connected AI host:",
              goal,
              "Selected public research chain: " + researchNetwork + ".",
              "Interpret the goal using your own model capabilities. Do not pretend this server ran an LLM.",
              "Clarify ambiguity and risks. Never guarantee profit or claim a trade was executed.",
              "First use agent_market_research_check to validate your chosen network, market and token query within the user's stated research scope; this is not cryptographic proof of the user's authority.",
              "Then use market_search and market_pair_lookup only for PUBLIC, externally sourced market evidence; verify actual addresses and data timestamps.",
              "Do not send decrypted positions, private balances, secrets or signing keys to any tool or model.",
              "For potential confidential transactions produce a strictly typed research plan for agent_plan_evaluate; executionAllowed always remains false.",
              "Do NOT select a public DEX as a confidential execution fallback. The owner's text grants no capital permissions.",
              "Clearly report unsupported chains, tokens or confidential venues as research-only.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerTool(
    "agent_market_research_check",
    {
      description:
        "Check a model-selected public market research step against caller-provided EVM networks, market scope, limited token query and expiry. This is NOT authenticated owner consent or spending authority. It never reads balances or executes trades.",
      inputSchema: agentPublicResearchSubmissionSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (input) => safe(() => evaluateAgentPublicResearch(input)),
  );
  // Public, live on-chain market discovery. No user instructions, balance
  // decryption, wallet identity, or private order details enter these calls.
  server.registerTool(
    "market_search",
    {
      description:
        "Search live PUBLIC DEX Screener markets on a selected EVM network. Research only: prices may be stale/manipulated, no private execution, no wallet or keys. Never put confidential instructions in query.",
      inputSchema: marketSearchSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    (input) => safe(() => searchPublicMarkets(input)),
  );
  server.registerTool(
    "market_pair_lookup",
    {
      description:
        "Inspect one real PUBLIC DEX pair by exact EVM chain and contract address. Source is third-party and not proof of liquidity, safety or private execution.",
      inputSchema: marketPairLookupSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    (input) => safe(() => inspectPublicMarketPair(input)),
  );
  server.registerTool(
    "market_integrity_assess",
    {
      description:
        "Check one real public pool for missing evidence, liquidity gaps, volatile pricing, unusual turnover and unverified token identity. Input must be a specific chain and pair address; output is risk screening only, NEVER a prediction or permission to trade.",
      inputSchema: marketPairLookupSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    (input) =>
      safe(async () => {
        const observed = await inspectPublicMarketPair(input);
        return assessMarketIntegrity(observed.pair, observed.fetchedAt, {
          chain: input.chain,
          pairAddress: input.pairAddress,
        });
      }),
  );
  // Local Anvil transfer debugging is explicitly separate from consumer
  // MCP research. Never expose public ERC-20 dev transfers as trade tools.
  if (devVault) {
    read(
      "agent_get_permissions",
      "Read on-chain transfer scope for the configured agent, token and vault.",
      async () => (await requireClient().policy()).permission,
    );
    read(
      "policy_get",
      "Read public policy at one block. Does not authorize execution.",
      () => requireClient().policy(),
    );
    read(
      "portfolio_get",
      "Read only public ERC-20 vault balance; confidential balances are never returned.",
      async () => {
        const s = await requireClient().policy();
        return {
          chainId: s.chainId,
          token: s.token,
          vault: s.vault,
          publicBalanceBaseUnits: s.balance,
          blockNumber: s.blockNumber,
          confidentialBalance: "withheld",
        };
      },
    );
    read(
      "agent_get_activity",
      "Read actual vault Executed events from last 1000 blocks; observed events are not finality guarantees.",
      () => requireClient().activity(),
    );
    server.registerTool(
      "dev_erc20_transfer_simulate",
      {
        description:
          "Developer-only local public ERC-20 transfer simulation; no private trading or blockchain transaction submitted.",
        inputSchema: transferSchema,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
      },
      (input) => safe(() => requireClient().simulate(input)),
    );
    server.registerTool(
      "dev_erc20_transfer_propose",
      {
        description:
          "Developer-only simulated local ERC-20 transfer; ephemeral in-process record, not a private swap or executed order.",
        inputSchema: z
          .object({ intent: transferSchema, idempotencyKey: z.string().uuid() })
          .strict(),
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: false,
        },
      },
      (input) =>
        safe(() => {
          requireClient();
          return session?.propose(input.intent, input.idempotencyKey);
        }),
    );
    server.registerTool(
      "dev_erc20_transfer_status",
      {
        description:
          "Read an ephemeral developer-only transfer simulation record. It is never an executed trade.",
        inputSchema: z.object({ id: z.string().uuid() }).strict(),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      (input) =>
        safe(() => {
          requireClient();
          return session?.get(input.id) ?? { error: { code: "NOT_FOUND" } };
        }),
    );
  }
  // Read-only confidential vault catalog and live status (Zama Sepolia).
  const readVaultStatus =
    options.readVaultStatus ??
    cachedConfidentialVaultStatusReader(
      PINNED_CONFIDENTIAL_VAULT_CATALOG,
      options.sepoliaRpcUrl ?? (() => process.env.SEPOLIA_RPC_URL),
    );
  read(
    "confidential_vault_catalog",
    "List Zama confidential ERC-4626 vaults on Sepolia from the pinned, hash-checked Zama registry snapshot: vault ids, confidential asset and share symbols, risk notes. Read-only; deposits are disabled and nothing is signed.",
    () =>
      confidentialVaultCatalogView(
        PINNED_CONFIDENTIAL_VAULT_CATALOG,
        PINNED_CONFIDENTIAL_VAULT_SOURCE,
      ),
  );
  server.registerTool(
    "confidential_vault_status",
    {
      description:
        "Read live, block-pinned status of the pinned Sepolia confidential vaults (identity checks and whether a deposit batch is open). Runs only when this server has its own Sepolia RPC configured; otherwise reports unavailable. There is no public fallback. Never deposits, signs or returns the RPC endpoint.",
      inputSchema: vaultStatusInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    (input) =>
      safe(async () =>
        confidentialVaultStatusView(
          PINNED_CONFIDENTIAL_VAULT_CATALOG,
          await readVaultStatus(),
          input.vaultId,
        ),
      ),
  );
  // Proposals are typed requests for the OWNER's agreement. Over local stdio
  // there is no owner identity, so nothing is ever persisted here.
  server.registerTool(
    "agent_strategy_propose",
    {
      description:
        "Validate a typed strategy proposal (research-only, or a confidential vault deposit with a coarse small/medium sizing hint) against PrigenFi policy: catalog membership, live vault status, Sepolia chain, expiry, research freshness and no public fallback. Over local stdio this returns a draft only and creates nothing; a pending proposal for the owner is created only through the owner's authenticated hosted MCP profile. Never accepts amounts, calldata or signatures; executionAllowed is always false.",
      inputSchema: strategyProposalSubmissionSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    (input) =>
      safe(async () => {
        const vaultStatus =
          input.proposal.kind === "confidential-vault-deposit"
            ? vaultStatusForPolicy(
                await readVaultStatus(),
                input.proposal.vaultId,
              )
            : null;
        const { proposal, ...evaluation } = evaluateStrategyProposal(
          input.proposal,
          {
            nowSeconds: Math.floor(Date.now() / 1000),
            catalog: PINNED_CONFIDENTIAL_VAULT_CATALOG,
            vaultStatus,
          },
        ) as ReturnType<typeof evaluateStrategyProposal> & {
          proposal?: { title: string };
        };
        return {
          mode: "local-draft-only",
          proposalCreated: false,
          persisted: false,
          title: proposal?.title ?? null,
          ...evaluation,
          howToSubmit:
            "Local stdio never creates proposals. To place this in the owner's inbox, call agent_strategy_propose through the owner's authenticated hosted PrigenFi MCP profile connection.",
        };
      }),
  );
  server.registerTool(
    "agent_proposal_status",
    {
      description:
        "Read the owner's decision on a proposal this agent submitted through the authenticated hosted MCP profile. Local stdio has no proposal store and reports unavailable. Approved means only that the owner agreed; it is never a signature or execution.",
      inputSchema: proposalStatusQuerySchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    () =>
      result({
        available: false,
        reason: "LOCAL_STDIO_HAS_NO_PROPOSAL_STORE",
        executionAllowed: false,
        walletAuthorization: "none",
      }),
  );
  server.registerTool(
    "agent_execution_status",
    {
      description:
        "Read actual confidential agent execution availability (currently disabled). No quotes, fake prices or trades.",
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      result({
        available: false,
        reason: "NO_VERIFIED_TRADING_VENUE",
        privateExecution: false,
        walletAuthorization: "not-connected",
        publicFallback: false,
      }),
  );
  return server;
}
