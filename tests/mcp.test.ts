import { confidentialAssets } from "../packages/shared/src";
import { it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { readFile } from "node:fs/promises";
const names = [
  "confidential_assets_list",
  "confidential_capabilities_get",
  "confidential_route_check",
  "agent_plan_evaluate",
  "agent_session_permission_preview",
  "agent_execution_status",
  "agent_market_research_check",
  "market_search",
  "market_pair_lookup",
  "market_integrity_assess",
  "confidential_vault_catalog",
  "confidential_vault_status",
  "agent_strategy_propose",
  "agent_proposal_status",
  "quantum_privacy_posture",
];
// No tool output may carry an amount field or calldata-like hex.
function expectNoAmountOrCalldata(text: string) {
  expect(text).not.toMatch(
    /"(amount|amounts|calldata|callData|data|value)"\s*:/,
  );
  expect(text).not.toMatch(/0x[0-9a-fA-F]{41,}/);
}
it("external stdio client discovers tools and reads permitted metadata", async () => {
  const transport = new StdioClientTransport({
    command: "pnpm",
    args: ["exec", "tsx", "services/mcp-server/src/research-stdio.ts"],
    stderr: "pipe",
    env: {
      PATH: process.env.PATH ?? "",
      RPC_URL: "http://127.0.0.1:8545",
      VAULT_ADDRESS: "0x1111111111111111111111111111111111111111",
      TOKEN_ADDRESS: "0x2222222222222222222222222222222222222222",
      AGENT_ADDRESS: "0x3333333333333333333333333333333333333333",
      CHAIN_ID: "31337",
    },
  });
  const client = new Client({ name: "prigenfi-smoke", version: "0.1.0" });
  try {
    await client.connect(transport);
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(
      [...names].sort(),
    );
    const prompts = await client.listPrompts();
    expect(
      prompts.prompts.some((p) => p.name === "interpret_private_defi_goal"),
    ).toBe(true);
    const goal =
      "Research supported Base stablecoin markets with low slippage and owner-controlled limits.";
    const interpreted = await client.getPrompt({
      name: "interpret_private_defi_goal",
      arguments: { goal, researchNetwork: "base" },
    });
    expect(JSON.stringify(interpreted)).toContain(goal);
    expect(JSON.stringify(interpreted)).toContain(
      "Selected public research chain: base",
    );
    expect(JSON.stringify(interpreted)).toContain(
      "owner's text grants no capital permissions",
    );
    const assets = await client.callTool({
      name: "confidential_assets_list",
      arguments: {},
    });
    const assetResult = JSON.parse(
      (assets.content as { text: string }[])[0].text,
    );
    expect(
      assetResult.assets.map((asset: { symbol: string }) => asset.symbol),
    ).toContain("cUSDC");
    expect(
      assetResult.assets.map((asset: { symbol: string }) => asset.symbol),
    ).toContain("cZAMA");
    expect(
      assetResult.assets.every(
        (asset: { testOnly: boolean }) => asset.testOnly,
      ),
    ).toBe(true);
    expect(JSON.stringify(assetResult)).not.toContain("cUSDCMock");
    const caps = await client.callTool({
      name: "confidential_capabilities_get",
      arguments: {},
    });
    expect(
      JSON.parse((caps.content as { text: string }[])[0].text)
        .privateAgentExecution,
    ).toBe(false);
    const route = await client.callTool({
      name: "confidential_route_check",
      arguments: {
        market: "defi",
        instruction:
          "Analyze Ethereum lending markets with confidential execution only.",
        watchAssets: "cUSDC / cZAMA",
        suggestedCapitalLimit: "50",
        privacy: "confidential-only",
      },
    });
    expect(
      JSON.parse((route.content as { text: string }[])[0].text).reasons,
    ).toContain("PUBLIC_FALLBACK_FORBIDDEN");
    expect(
      JSON.parse((route.content as { text: string }[])[0].text)
        .executionAllowed,
    ).toBe(false);
    const nowSeconds = Math.floor(Date.now() / 1000);
    const sessionBase = {
      chainId: 31337,
      account: "0x1000000000000000000000000000000000000001",
      executor: "0x2000000000000000000000000000000000000002",
      agent: "0x3000000000000000000000000000000000000003",
      target: "0x4000000000000000000000000000000000000004",
      selector: "0x1234abcd",
      validAfter: nowSeconds,
      validUntil: nowSeconds + 3600,
      maxCalls: 2,
    };
    const sessionOk = await client.callTool({
      name: "agent_session_permission_preview",
      arguments: sessionBase,
    });
    const okText = (sessionOk.content as { text: string }[])[0].text;
    const okResult = JSON.parse(okText);
    expect(okResult.status).toBe("reviewable");
    expect(okResult.canSign).toBe(false);
    expect(okResult.canGrantSession).toBe(false);
    // No transaction payload of any kind is returned to the agent host.
    expect(okText).not.toMatch(
      /"(calldata|callData|data|userOperation|signature|transaction)"\s*:/,
    );
    expect(okText).not.toContain("0x9517e29f");
    const sessionBad = await client.callTool({
      name: "agent_session_permission_preview",
      arguments: { ...sessionBase, selector: "0x095ea7b3" },
    });
    expect(
      JSON.parse((sessionBad.content as { text: string }[])[0].text).rejections,
    ).toContain("FORBIDDEN_SELECTOR");
    const sessionSmuggle = await client.callTool({
      name: "agent_session_permission_preview",
      arguments: { ...sessionBase, calldata: "0xdeadbeef" },
    });
    expect(sessionSmuggle.isError).toBe(true);
    const validatedPlan = await client.callTool({
      name: "agent_plan_evaluate",
      arguments: {
        mandate: {
          market: "portfolio",
          instruction:
            "Research Ethereum trading opportunities without public execution.",
          watchAssets: "cUSDC / cUSDT",
          suggestedCapitalLimit: "50",
          privacy: "confidential-only",
        },
        plan: {
          planId: "00000000-0000-4000-8000-000000000010",
          privacy: "confidential-only",
          chainId: 11155111,
          expiresAt: Math.floor(Date.now() / 1000) + 300,
          steps: [
            {
              stepId: "spot-1",
              action: "swap",
              market: "spot",
              chainId: 11155111,
              tokenIn: confidentialAssets[0].address,
              tokenOut: confidentialAssets[1].address,
              allocationBps: 1000,
              maxSlippageBps: 100,
            },
          ],
        },
      },
    });
    const evaluated = JSON.parse(
      (validatedPlan.content as { text: string }[])[0].text,
    );
    expect(evaluated.acceptedAsResearch).toBe(true);
    expect(evaluated.executionAllowed).toBe(false);
    expect(evaluated.reasons).toContain("PUBLIC_FALLBACK_FORBIDDEN");
    expect(evaluated.walletAuthorization).toBe("none");
    expect(JSON.stringify(evaluated)).not.toContain(
      "Research Ethereum trading opportunities",
    );
    expect(
      (await client.listTools()).tools.some((tool) =>
        tool.name.startsWith("dev_"),
      ),
    ).toBe(false);
    expect(
      (await client.listTools()).tools.some(
        (tool) => tool.name === "policy_get",
      ),
    ).toBe(false);
    const quote = await client.callTool({
      name: "agent_execution_status",
      arguments: {},
    });
    expect(JSON.stringify(quote)).toContain("NO_VERIFIED_TRADING_VENUE");
    const catalog = await client.callTool({
      name: "confidential_vault_catalog",
      arguments: {},
    });
    const catalogText = (catalog.content as { text: string }[])[0].text;
    const catalogResult = JSON.parse(catalogText);
    expect(catalogResult.chainId).toBe(11155111);
    expect(catalogResult.vaults).toHaveLength(15);
    expect(catalogResult.depositsEnabled).toBe(false);
    expect(catalogResult.executionAllowed).toBe(false);
    expect(catalogText).not.toContain("://rpc");
    expectNoAmountOrCalldata(catalogText);
    const firstVault = catalogResult.vaults[0] as {
      id: string;
      confidentialAsset: string;
    };
    // The child process gets no SEPOLIA_RPC_URL: status is unavailable, never
    // read from a public fallback.
    const status = await client.callTool({
      name: "confidential_vault_status",
      arguments: { vaultId: firstVault.id },
    });
    const statusText = (status.content as { text: string }[])[0].text;
    const statusResult = JSON.parse(statusText);
    expect(statusResult.status).toBe("unavailable");
    expect(statusResult.reason).toBe("SERVER_RPC_NOT_CONFIGURED");
    expect(statusResult.publicFallback).toBe(false);
    expect(statusResult.vaults).toHaveLength(1);
    expect(statusResult.vaults[0].acceptsDeposits).toBe(false);
    expectNoAmountOrCalldata(statusText);
    const now = Math.floor(Date.now() / 1000);
    const reference = {
      source: "Zama protocol registry",
      url: "https://github.com/zama-ai/protocol-registry",
      observedAt: new Date((now - 300) * 1000).toISOString(),
      summary: "Vault is listed with deposit and redeem batchers on Sepolia.",
    };
    const researchDraft = {
      kind: "research-only",
      market: "stablecoins",
      title: "Watch confidential stablecoin vaults",
      rationale:
        "Track keeper settlement of confidential stablecoin vault batches before proposing any deposit.",
      researchReferences: [reference],
      expiresAt: now + 3600,
      publicFallback: false,
    };
    const drafted = await client.callTool({
      name: "agent_strategy_propose",
      arguments: {
        idempotencyKey: "00000000-0000-4000-8000-0000000000b1",
        proposal: researchDraft,
      },
    });
    const draftText = (drafted.content as { text: string }[])[0].text;
    const draftResult = JSON.parse(draftText);
    expect(draftResult.mode).toBe("local-draft-only");
    expect(draftResult.proposalCreated).toBe(false);
    expect(draftResult.persisted).toBe(false);
    expect(draftResult.acceptable).toBe(true);
    expect(draftResult.executionAllowed).toBe(false);
    expectNoAmountOrCalldata(draftText);
    const depositDraft = await client.callTool({
      name: "agent_strategy_propose",
      arguments: {
        idempotencyKey: "00000000-0000-4000-8000-0000000000b2",
        proposal: {
          kind: "confidential-vault-deposit",
          chainId: 11155111,
          vaultId: firstVault.id,
          confidentialAsset: firstVault.confidentialAsset,
          riskNotesAcknowledged: [
            "KEEPER_DEPENDENT_SETTLEMENT",
            "OPERATOR_PAUSABLE_BATCHERS",
            "THIRD_PARTY_CURATED_YIELD",
            "TESTNET_ONLY",
          ],
          sizingHint: "small",
          title: "Park idle confidential stablecoins",
          rationale:
            "The owner keeps idle confidential stablecoins and this vault accepts the same asset.",
          researchReferences: [reference],
          expiresAt: now + 3600,
          publicFallback: false,
        },
      },
    });
    const depositText = (depositDraft.content as { text: string }[])[0].text;
    const depositResult = JSON.parse(depositText);
    expect(depositResult.acceptable).toBe(false);
    expect(
      depositResult.findings.map((f: { code: string }) => f.code),
    ).toContain("VAULT_STATUS_UNAVAILABLE");
    expect(depositResult.ownerNextStep).toContain(
      "you will sign the deposit yourself in your wallet; nothing has been sent",
    );
    expectNoAmountOrCalldata(depositText);
    for (const smuggled of [
      { ...researchDraft, amount: "1000000" },
      { ...researchDraft, calldata: "0xdeadbeef" },
      { ...researchDraft, publicFallback: "yes" },
    ]) {
      const refused = await client
        .callTool({
          name: "agent_strategy_propose",
          arguments: {
            idempotencyKey: "00000000-0000-4000-8000-0000000000b3",
            proposal: smuggled,
          },
        })
        .catch((error: unknown) => ({ isError: true, error }));
      expect(refused.isError).toBe(true);
      expect(JSON.stringify(refused)).not.toContain("1000000");
    }
    const fallback = await client.callTool({
      name: "agent_strategy_propose",
      arguments: {
        idempotencyKey: "00000000-0000-4000-8000-0000000000b4",
        proposal: { ...researchDraft, publicFallback: true },
      },
    });
    expect(
      JSON.parse((fallback.content as { text: string }[])[0].text).findings.map(
        (f: { code: string }) => f.code,
      ),
    ).toContain("PUBLIC_FALLBACK_FORBIDDEN");
    const proposalStatus = await client.callTool({
      name: "agent_proposal_status",
      arguments: { proposalId: "00000000-0000-4000-8000-0000000000b1" },
    });
    const proposalStatusResult = JSON.parse(
      (proposalStatus.content as { text: string }[])[0].text,
    );
    expect(proposalStatusResult.available).toBe(false);
    expect(proposalStatusResult.executionAllowed).toBe(false);
    // No tool name suggests signing, calldata or execution.
    expect(
      (await client.listTools()).tools.filter((tool) =>
        /(?:sign|calldata|execute|approve|transfer|deposit|withdraw)/.test(
          tool.name,
        ),
      ),
    ).toEqual([]);
    const invalidNetwork = await client
      .callTool({
        name: "market_search",
        arguments: { chain: "solana", query: "USDC" },
      })
      .catch((error: unknown) => ({ isError: true, error }));
    expect(invalidNetwork.isError).toBe(true);
  } finally {
    await client.close();
  }
});
it.skipIf(process.env.LOCAL_INTEGRATION !== "1")(
  "MCP proposes and simulates against an actual local vault",
  async () => {
    const d = JSON.parse(await readFile(".local/deployment.json", "utf8"));
    const transport = new StdioClientTransport({
      command: "pnpm",
      args: ["exec", "tsx", "services/mcp-server/src/stdio.ts"],
      stderr: "pipe",
      env: {
        PATH: process.env.PATH ?? "",
        RPC_URL: d.rpcUrl,
        CHAIN_ID: "31337",
        VAULT_ADDRESS: d.vault,
        AGENT_ADDRESS: d.agent,
        TOKEN_ADDRESS: d.token,
        PRIGENFI_MCP_DEV_TOOLS: "1",
      },
    });
    const client = new Client({
      name: "prigenfi-local-integration",
      version: "0.1.0",
    });
    const block = await fetch(d.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_getBlockByNumber",
        params: ["latest", false],
      }),
    }).then((r) => r.json());
    const intent = {
      kind: "erc20-transfer",
      chainId: 31337,
      vault: d.vault,
      agent: d.agent,
      token: d.token,
      recipient: d.recipient,
      amount: "1000000",
      nonce: "0",
      deadline: Number(BigInt(block.result.timestamp)) + 240,
    };
    try {
      await client.connect(transport);
      const registeredTools = (await client.listTools()).tools.map(
        (tool) => tool.name,
      );
      expect(registeredTools).toContain("dev_erc20_transfer_simulate");
      expect(registeredTools).toContain("policy_get");
      const simulation = await client.callTool({
        name: "dev_erc20_transfer_simulate",
        arguments: intent,
      });
      expect(
        JSON.parse((simulation.content as { text: string }[])[0].text)
          .simulated,
      ).toBe(true);
      const proposal = await client.callTool({
        name: "dev_erc20_transfer_propose",
        arguments: {
          intent,
          idempotencyKey: "00000000-0000-4000-8000-000000000001",
        },
      });
      expect(proposal.isError).not.toBe(true);
      expect(JSON.stringify(proposal)).toContain("simulated");
      const denied = await client.callTool({
        name: "dev_erc20_transfer_propose",
        arguments: {
          intent: { ...intent, amount: "100000000" },
          idempotencyKey: "00000000-0000-4000-8000-000000000002",
        },
      });
      expect(denied.isError).toBe(true);
      const status = await client.callTool({
        name: "dev_erc20_transfer_status",
        arguments: { id: "00000000-0000-4000-8000-000000000001" },
      });
      expect(JSON.stringify(status)).toContain("simulated");
    } finally {
      await client.close();
    }
  },
);

it.skipIf(process.env.LOCAL_INTEGRATION !== "1")(
  "legacy AgentVault dev tools stay hidden without PRIGENFI_MCP_DEV_TOOLS=1",
  async () => {
    const d = JSON.parse(await readFile(".local/deployment.json", "utf8"));
    const transport = new StdioClientTransport({
      command: "pnpm",
      args: ["exec", "tsx", "services/mcp-server/src/stdio.ts"],
      stderr: "pipe",
      env: {
        PATH: process.env.PATH ?? "",
        RPC_URL: d.rpcUrl,
        CHAIN_ID: "31337",
        VAULT_ADDRESS: d.vault,
        AGENT_ADDRESS: d.agent,
        TOKEN_ADDRESS: d.token,
      },
    });
    const client = new Client({ name: "prigenfi-dev-gate", version: "0.1.0" });
    try {
      await client.connect(transport);
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      for (const hidden of [
        "wallet_get_info",
        "dev_erc20_transfer_simulate",
        "dev_erc20_transfer_propose",
        "dev_erc20_transfer_status",
        "policy_get",
        "portfolio_get",
        "agent_get_permissions",
        "agent_get_activity",
      ])
        expect(names).not.toContain(hidden);
      expect(names).toContain("market_search");
    } finally {
      await client.close();
    }
  },
);
