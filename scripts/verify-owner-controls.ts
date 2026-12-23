/**
 * Disposable Anvil + Postgres + Next.js integration for the owner mandate and
 * pause switch. Two wallets, real SIWE sessions, real Streamable HTTP MCP.
 * Never run against a live user database, mainnet or real wallets.
 *
 * Deposit proposals go through the server store directly, because the
 * disposable server has no Sepolia RPC; their vault status is a labelled test
 * fixture, not a chain read.
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { createWalletClient, http } from "viem";
import { foundry } from "viem/chains";
import { ephemeralAgentIdentity } from "../tests/helpers/agent-identity";

const base = process.env.AGENT_AUTH_TEST_URL;
if (
  !base ||
  !/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(base) ||
  process.env.PRIGENFI_AUTH_CHAIN_ID !== "31337" ||
  process.env.PRIGENFI_MCP_HTTP_ENABLED !== "true"
)
  throw new Error("Local Anvil, localhost and the MCP test flag are required");

const { agentDb } = await import("../apps/web/src/lib/agent-accounts/db");
const { createAgentProposal, decideOwnerProposal } =
  await import("../apps/web/src/lib/agent-accounts/proposals");
const { PINNED_CONFIDENTIAL_VAULT_CATALOG } =
  await import("../packages/shared/src/confidential-vault-pinned");
const sql = agentDb();
const wallet = createWalletClient({
  chain: foundry,
  transport: http(process.env.LOCAL_RPC_URL ?? "http://127.0.0.1:8545"),
});
const accounts = await wallet.getAddresses();

async function api(
  path: string,
  method = "GET",
  body?: unknown,
  cookie = "",
  origin = base as string,
) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(cookie ? { cookie } : {}),
      origin,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: res.status,
    value: (await res.json()) as Record<string, unknown>,
    cookie: (res.headers.get("set-cookie") ?? "").split(";")[0],
  };
}
async function signedIn(address: (typeof accounts)[number]) {
  const challenge = await api("/api/auth/challenge", "POST", {
    address,
    chainId: 31337,
  });
  assert.equal(challenge.status, 200);
  const message = challenge.value.message as string;
  const signature = await wallet.signMessage({ account: address, message });
  const verified = await api("/api/auth/verify", "POST", {
    message,
    signature,
  });
  assert.equal(verified.status, 200);
  return verified.cookie;
}
async function profile(cookie: string) {
  const created = await api(
    "/api/agents",
    "POST",
    {
      label: "Owner controls agent",
      host: "other",
      allowedNetworks: ["ethereum"],
      allowedMarkets: ["stablecoins", "defi"],
      durationDays: 1,
    },
    cookie,
  );
  assert.equal(created.status, 201);
  return (created.value.agent as { id: string }).id;
}
const issueKey = (cookie: string, id: string) =>
  api(`/api/agents/${id}/access-key`, "POST", {}, cookie);
const mcpStatus = async (token: string) =>
  (
    await fetch(base + "/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    })
  ).status;
async function readMandate(token: string) {
  const client = new Client({ name: "owner-controls", version: "0.1.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + "/api/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  try {
    const result = await client.callTool({
      name: "owner_mandate_get",
      arguments: {},
    });
    return (result.content as { text: string }[])[0].text;
  } finally {
    await client.close().catch(() => {});
  }
}

const ownerA = { address: accounts[9].toLowerCase(), chainId: 31337 };
const ownerB = { address: accounts[2].toLowerCase(), chainId: 31337 };
const cookieA = await signedIn(accounts[9]);
const cookieB = await signedIn(accounts[2]);
const control = (body: unknown, cookie = cookieA, origin?: string) =>
  api("/api/owner-controls", "POST", body, cookie, origin);
// Other suites may have left access behind for this wallet: clear it first.
await control({ action: "pause" });
await control({ action: "resume" });
await control({ action: "remove-mandate" });
const agentA = await profile(cookieA);
const agentA2 = await profile(cookieA);
const agentB = await profile(cookieB);

const vaults = PINNED_CONFIDENTIAL_VAULT_CATALOG.vaults;
const now = Math.floor(Date.now() / 1000);
const common = {
  rationale: "The owner holds this confidential asset and the vault is open.",
  researchReferences: [
    {
      source: "Zama protocol registry",
      url: "https://github.com/zama-ai/protocol-registry",
      observedAt: new Date((now - 60) * 1000).toISOString(),
      summary: "The vault is listed with both batchers on Sepolia.",
    },
  ],
  expiresAt: now + 7200,
  publicFallback: false,
};
async function submit(
  agentId: string,
  owner: typeof ownerA,
  proposal: Record<string, unknown>,
  idempotencyKey = randomUUID(),
) {
  const outcome = await createAgentProposal(
    {
      agentId,
      ownerAddress: owner.address,
      chainId: owner.chainId,
      allowedMarkets: ["stablecoins", "defi"],
    },
    { idempotencyKey, proposal },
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
  return {
    status: outcome.status,
    id: "proposal" in outcome ? outcome.proposal.proposalId : "",
    codes:
      "evaluation" in outcome
        ? (outcome.evaluation as { findings: { code: string }[] }).findings.map(
            (finding) => finding.code,
          )
        : [],
  };
}
const deposit = (index: number, sizingHint = "small") => ({
  ...common,
  kind: "confidential-vault-deposit",
  title: "Deposit idea for the owner",
  chainId: 11155111,
  vaultId: vaults[index].id,
  confidentialAsset: vaults[index].confidentialAsset.address,
  riskNotesAcknowledged: [
    "KEEPER_DEPENDENT_SETTLEMENT",
    "OPERATOR_PAUSABLE_BATCHERS",
    "THIRD_PARTY_CURATED_YIELD",
    "TESTNET_ONLY",
  ],
  sizingHint,
});
const research = {
  ...common,
  kind: "research-only",
  market: "stablecoins",
  title: "Research idea for the owner",
};
// Earlier runs on one disposable database must not count as recent.
await sql`UPDATE prigenfi_strategy_proposals
  SET created_at=created_at-interval '30 days'
  WHERE owner_address IN (${ownerA.address},${ownerB.address})`;

// 1. Access control and strict input.
assert.equal((await api("/api/owner-controls")).status, 401);
assert.equal((await control({ action: "pause" }, "")).status, 401);
assert.equal(
  (await control({ action: "pause" }, cookieA, "https://forged.invalid"))
    .status,
  403,
);
const rules = {
  allowedVaultIds: [vaults[0].id, vaults[1].id],
  maxSizingHint: "small",
  hoursBetweenVaultProposals: 24,
  stopWhenKeeperLate: true,
};
const setMandate = (extra = {}, cookie = cookieA) =>
  control(
    { action: "set-mandate", rules: { ...rules, ...extra }, durationDays: 7 },
    cookie,
  );
assert.equal((await setMandate({ amount: "1" })).status, 400);
assert.equal(
  (await setMandate({ allowedVaultIds: ["made_up"] })).value.error,
  "VAULT_NOT_IN_CATALOG",
);

// 2. The mandate limits proposals of all of A's agents, and only A's.
const saved = await setMandate();
assert.equal(saved.status, 200);
assert.equal(saved.value.mandateStatus, "active");
assert.deepEqual((await submit(agentA, ownerA, deposit(2))).codes, [
  "MANDATE_VAULT_NOT_ALLOWED",
]);
assert.deepEqual((await submit(agentA, ownerA, deposit(0, "medium"))).codes, [
  "MANDATE_SIZE_EXCEEDED",
]);
const retryKey = randomUUID();
const first = await submit(agentA, ownerA, deposit(0), retryKey);
assert.equal(first.status, "created");
// A safe retry is still a replay, but a second agent cannot dodge the limit.
assert.equal(
  (await submit(agentA, ownerA, deposit(0), retryKey)).status,
  "existing",
);
assert.deepEqual((await submit(agentA2, ownerA, deposit(0))).codes, [
  "MANDATE_TOO_FREQUENT",
]);
// Two agents racing for one vault: exactly one gets through.
const race = await Promise.all([
  submit(agentA, ownerA, deposit(1)),
  submit(agentA2, ownerA, deposit(1)),
]);
assert.deepEqual(race.map((r) => r.status).sort(), ["created", "refused"]);
assert.equal((await submit(agentA, ownerA, research)).status, "created");
assert.equal((await submit(agentB, ownerB, deposit(2))).status, "created");

// 3. An overdue batch in one vault stops proposals for that vault only.
await sql`UPDATE prigenfi_strategy_proposals
  SET created_at=created_at-interval '2 days'
  WHERE owner_address=${ownerA.address}`;
const evidence = await sql<{ id: string }[]>`
  INSERT INTO prigenfi_strategy_proposal_evidence
    (proposal_id,step,chain_id,tx_hash,block_number,target_address,batch_id,idempotency_key)
  VALUES (${first.id},'deposit-join',11155111,
    ${"0x" + randomBytes(32).toString("hex")},100,
    ${vaults[0].depositBatchers[0].address.toLowerCase()},7,${randomUUID()})
  RETURNING id`;
await sql`INSERT INTO prigenfi_evidence_reconciliation
    (evidence_id,status,batch_state,block_timestamp)
  VALUES (${evidence[0].id},'confirmed','pending',now()-interval '7 hours')`;
assert.deepEqual((await submit(agentA, ownerA, deposit(0))).codes, [
  "MANDATE_KEEPER_LATE",
]);
await sql`UPDATE prigenfi_evidence_reconciliation SET batch_state='finalized'
  WHERE evidence_id=${evidence[0].id}`;
const settled = await submit(agentA, ownerA, deposit(0));
assert.equal(settled.status, "created");

// 4. Agents read the limits, never the owner's identity.
const keyA = await issueKey(cookieA, agentA);
const keyB = await issueKey(cookieB, agentB);
assert.equal(keyA.status, 201);
const tokenA = keyA.value.bearerToken as string;
const tokenB = keyB.value.bearerToken as string;
const seen = await readMandate(tokenA);
assert.equal(JSON.parse(seen).status, "active");
assert.deepEqual(JSON.parse(seen).mandate.rules, rules);
assert.ok(!seen.toLowerCase().includes(ownerA.address));
assert.equal(JSON.parse(await readMandate(tokenB)).status, "not-set");

// 5. A lapsed mandate blocks deposits instead of lifting the limits.
await sql`UPDATE prigenfi_owner_mandates
  SET created_at=now()-interval '8 days',expires_at=now()-interval '1 day'
  WHERE owner_address=${ownerA.address} AND ended_at IS NULL`;
assert.deepEqual((await submit(agentA, ownerA, deposit(1))).codes, [
  "MANDATE_EXPIRED",
]);
assert.equal((await submit(agentA, ownerA, research)).status, "created");
assert.equal((await control({ action: "remove-mandate" })).status, 200);

// 6. Pause: everything an agent holds ends, even under concurrent writes.
const approved = await decideOwnerProposal(ownerA, settled.id, {
  action: "approve",
  idempotencyKey: randomUUID(),
});
assert.equal(approved.status, "decided");
const hex = () => randomBytes(32).toString("hex");
const resource = `${base}/api/mcp`;
const codeHash = hex();
await sql`INSERT INTO prigenfi_oauth_grants
    (client_id,agent_id,owner_address,chain_id,auth_kind,resource,scope,origin_code_hash,expires_at)
  VALUES ('pfc_test',${agentA},${ownerA.address},31337,'eoa',${resource},
    'prigenfi.research',${hex()},now()+interval '1 hour')`;
await sql`INSERT INTO prigenfi_oauth_codes
    (code_hash,client_id,redirect_uri,code_challenge,resource,scope,agent_id,
     owner_address,chain_id,auth_kind,expires_at)
  VALUES (${codeHash},'pfc_test','http://127.0.0.1/cb',${"a".repeat(43)},
    ${resource},'prigenfi.research',${agentA},${ownerA.address},31337,'eoa',
    now()+interval '1 minute')`;
assert.equal(await mcpStatus(tokenA), 200);
const [paused, ...racing] = await Promise.all([
  control({ action: "pause" }),
  ...Array.from({ length: 6 }, () => submit(agentA2, ownerA, research)),
]);
assert.equal(paused.status, 200);
assert.ok(paused.value.pausedAt);
const stopped = paused.value.stopped as Record<string, number>;
assert.equal(stopped.accessKeys, 1);
assert.equal(stopped.signIns, 1);
assert.ok(racing.every((r) => ["created", "paused"].includes(r.status)));
const open = await sql<{ status: string; count: number }[]>`
  SELECT status,count(*)::int AS count FROM prigenfi_strategy_proposals
  WHERE owner_address=${ownerA.address} AND status IN ('pending','approved')
    AND created_at>now()-interval '29 days' GROUP BY status`;
assert.deepEqual([...open], [{ status: "approved", count: 1 }]);
assert.equal(await mcpStatus(tokenA), 401);
assert.equal((await submit(agentA, ownerA, research)).status, "paused");
assert.equal((await issueKey(cookieA, agentA)).value.error, "AGENTS_PAUSED");
const code = await sql<{ used_at: Date | null }[]>`
  SELECT used_at FROM prigenfi_oauth_codes WHERE code_hash=${codeHash}`;
assert.ok(code[0].used_at);
// Even a credential that slipped past revocation is refused while paused...
await sql`UPDATE prigenfi_agent_mcp_keys SET revoked_at=NULL
  WHERE agent_id=${agentA}`;
assert.equal(await mcpStatus(tokenA), 401);
// ...pausing twice is harmless, and owner B is untouched.
assert.equal((await control({ action: "pause" })).status, 200);
assert.equal(await mcpStatus(tokenB), 200);

// 7. Resume never revives old access; a new key works.
await sql`UPDATE prigenfi_agent_mcp_keys SET revoked_at=NULL
  WHERE agent_id=${agentA}`;
const resumed = await control({ action: "resume" });
assert.equal(resumed.value.pausedAt, null);
assert.equal(await mcpStatus(tokenA), 401);
const fresh = await issueKey(cookieA, agentA);
assert.equal(fresh.status, 201);
assert.equal(await mcpStatus(fresh.value.bearerToken as string), 200);

// 8. PrigenFi's own agent, run by the real job handler with labelled fixture
// chain and market reads (neither is reachable from the test server).
const { runPrigenfiAgent } =
  await import("../apps/web/src/lib/jobs/prigenfi-agent");
let networkReads = 0;
let price = "1.0002";
const agentDeps = {
  sql,
  now: () => new Date(),
  vaultLiveCheck: async () => {
    networkReads++;
    return {
      status: "consistent",
      blockNumber: "1",
      routerHasCode: true,
      checkedAt: new Date().toISOString(),
      results: vaults.map((v) => ({
        id: v.id,
        status: "consistent",
        acceptsDeposits: true,
      })),
    } as never;
  },
  tokenMarkets: async (address: string) =>
    ({
      fetchedAt: new Date().toISOString(),
      pairs: [
        {
          chain: "ethereum",
          pairAddress: "0x3416cF6C708Da44DB2624D63ea0AAef7113527C6",
          baseAddress: address,
          quoteAddress: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
          priceUsd: price,
          priceNative: price,
          liquidityUsd: 5_000_000,
        },
      ],
    }) as never,
};
const runAgent = (key = randomUUID()) => runPrigenfiAgent(agentDeps, key);
const controlsOf = async (cookie: string) =>
  (await api("/api/owner-controls", "GET", undefined, cookie)).value as {
    runtime: {
      lastOutcome: string;
      checks: { vaultId: string; result: string }[];
    } | null;
  };
const drafted = async (owner = ownerA) => sql<
  { id: string; status: string; vault: string }[]
>`
  SELECT p.id,p.status,p.proposal->>'vaultId' AS vault
  FROM prigenfi_strategy_proposals p
  JOIN prigenfi_research_agents a ON a.id=p.agent_id
  WHERE a.host='prigenfi' AND p.owner_address=${owner.address}
    AND p.created_at>now()-interval '29 days' ORDER BY p.created_at DESC`;
await sql`UPDATE prigenfi_strategy_proposals
  SET created_at=created_at-interval '30 days',decided_at=decided_at-interval '30 days',
    expires_at=expires_at-interval '29 days'
  WHERE owner_address=${ownerA.address}`;

// Nobody switched it on: no work and no network reads.
await runAgent();
assert.equal(networkReads, 0);
assert.equal((await drafted()).length, 0);
const start = () => control({ action: "start-agent" });
assert.equal((await start()).value.error, "ACTIVE_MANDATE_REQUIRED");
await setMandate({ allowedVaultIds: [] });
assert.equal((await start()).value.error, "ACTIVE_MANDATE_REQUIRED");
// One vault per coin, so both price readings are exercised.
const pegged = ["cUSDCMock", "cUSDTMock"].map((symbol) => {
  const vault = vaults.find((v) => v.confidentialAsset.symbol === symbol);
  assert.ok(vault);
  return vault;
});
await setMandate({ allowedVaultIds: [pegged[0].id, pegged[1].id] });
assert.equal((await start()).status, 200);
assert.equal((await start()).status, 200);

// Its profile is internal: not listed, and no credential can be issued.
const internal = (
  await sql<{ id: string }[]>`
    SELECT agent_id AS id FROM prigenfi_runtime_agents
    WHERE owner_address=${ownerA.address}`
)[0].id;
const listedAgents = await api("/api/agents", "GET", undefined, cookieA);
assert.ok(
  (listedAgents.value.agents as { id: string }[]).every(
    (a) => a.id !== internal,
  ),
);
assert.equal((await issueKey(cookieA, internal)).status, 404);
assert.equal(
  (
    await api(
      `/api/agents/${internal}/identity-key`,
      "PUT",
      { publicKeyPem: ephemeralAgentIdentity().publicKeyPem },
      cookieA,
    )
  ).status,
  404,
);

// Off-peg asset: nothing suggested, and the owner sees why.
price = "0.97";
await runAgent();
assert.equal((await drafted()).length, 0);
assert.deepEqual(
  (await controlsOf(cookieA)).runtime?.checks.map((c) => c.result),
  ["off-peg", "off-peg"],
);
price = "1.0002";

// Two workers at once, and a retried job: exactly one suggestion.
const jobKey = randomUUID();
await runPrigenfiAgent(
  {
    ...agentDeps,
    // A whole other run finishes after this one saw nothing waiting, so this
    // one would pick the second vault.
    vaultLiveCheck: async () => {
      await Promise.all([runAgent(jobKey), runAgent(), runAgent()]);
      return agentDeps.vaultLiveCheck();
    },
  },
  randomUUID(),
);
await runAgent(jobKey);
let mine = await drafted();
assert.equal(mine.length, 1);
assert.equal(mine[0].status, "pending");
assert.equal(
  (await controlsOf(cookieA)).runtime?.lastOutcome,
  "waiting-for-owner",
);
const shown = await api(
  `/api/proposals/${mine[0].id}`,
  "GET",
  undefined,
  cookieA,
);
assert.equal(
  (shown.value.proposal as { agent: { builtIn: boolean } }).agent.builtIn,
  true,
);
assert.equal((await drafted(ownerB)).length, 0);

// Rejecting one vault moves on to the other, then it leaves the owner alone.
const reject = (id: string) =>
  decideOwnerProposal(ownerA, id, {
    action: "reject",
    idempotencyKey: randomUUID(),
  });
await reject(mine[0].id);
await runAgent();
mine = await drafted();
assert.equal(mine.length, 2);
assert.notEqual(mine[0].vault, mine[1].vault);
await reject(mine[0].id);
await runAgent();
assert.equal((await drafted()).length, 2);
const afterNo = (await controlsOf(cookieA)).runtime;
assert.equal(afterNo?.lastOutcome, "no-eligible-vault");
assert.ok(afterNo?.checks.every((c) => c.result === "recently-rejected"));

// Pause switches it off, resume does not restart it, and a job already in
// flight when the owner turns it off cannot write a proposal.
await sql`UPDATE prigenfi_strategy_proposals
  SET created_at=created_at-interval '30 days',decided_at=decided_at-interval '30 days'
  WHERE owner_address=${ownerA.address}`;
await control({ action: "pause" });
assert.equal((await controlsOf(cookieA)).runtime, null);
assert.equal((await start()).value.error, "AGENTS_PAUSED");
await control({ action: "resume" });
await runAgent();
assert.equal((await drafted()).length, 0);
await start();
await runPrigenfiAgent(
  {
    ...agentDeps,
    vaultLiveCheck: async () => {
      await control({ action: "stop-agent" });
      return agentDeps.vaultLiveCheck();
    },
  },
  randomUUID(),
);
assert.equal((await drafted()).length, 0);
await control({ action: "remove-mandate" });

// 9. The owner sees an append-only trail of their own changes.
const activity = await api("/api/activity", "GET", undefined, cookieA);
const controls = (
  activity.value.items as { type: string; action: string }[]
).filter((item) => item.type === "control");
assert.deepEqual(
  controls.slice(0, 7).map((item) => item.action),
  [
    "mandate-removed",
    "agent-stopped",
    "agent-started",
    "resumed",
    "paused",
    "agent-stopped",
    "agent-started",
  ],
);
await assert.rejects(
  sql`DELETE FROM prigenfi_owner_control_events`,
  /APPEND_ONLY/,
);
await sql.end();
process.stdout.write(
  "Owner controls verified: mandate limits, expiry, two-owner isolation, pause under concurrency, no revival on resume, the PrigenFi agent, append-only trail.\n",
);
