/**
 * Disposable Anvil + Postgres + Next.js integration for owner strategy
 * proposals. Two wallets, real SIWE sessions, real Streamable HTTP MCP.
 * Never run against a live user database, mainnet or real wallets.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createWalletClient, http } from "viem";
import { foundry } from "viem/chains";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

import { ephemeralAgentIdentity } from "../tests/helpers/agent-identity";

const base = process.env.AGENT_AUTH_TEST_URL;
if (
  !base ||
  !/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(base) ||
  process.env.PRIGENFI_AUTH_CHAIN_ID !== "31337" ||
  process.env.PRIGENFI_MCP_HTTP_ENABLED !== "true"
)
  throw new Error(
    "Local Anvil, localhost and remote MCP test flag are required",
  );
const wallet = createWalletClient({
  chain: foundry,
  transport: http(process.env.LOCAL_RPC_URL ?? "http://127.0.0.1:8545"),
});
const accounts = await wallet.getAddresses();
if (accounts.length < 8) throw new Error("Eight local Anvil wallets needed");

type Json = { status: number; value: Record<string, unknown>; cookie: string };
async function api(
  path: string,
  method = "GET",
  body?: unknown,
  cookie = "",
  origin: string | undefined = base,
): Promise<Json> {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(cookie ? { cookie } : {}),
      ...(origin ? { origin } : {}),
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
async function profileWithKey(cookie: string, markets: string[]) {
  const created = await api(
    "/api/agents",
    "POST",
    {
      label: "Proposal integration agent",
      host: "claude",
      allowedNetworks: ["base"],
      allowedMarkets: markets,
      durationDays: 1,
    },
    cookie,
  );
  assert.equal(created.status, 201);
  const id = (created.value.agent as { id: string }).id;
  const key = await api(`/api/agents/${id}/access-key`, "POST", {}, cookie);
  assert.equal(key.status, 201);
  return { id, token: key.value.bearerToken as string };
}
async function mcp(token: string) {
  const client = new Client({
    name: "prigenfi-proposal-integration",
    version: "0.1.0",
  });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + "/api/mcp"), {
      requestInit: { headers: { authorization: "Bearer " + token } },
    }),
  );
  return client;
}
const outputs: string[] = [];
async function tool(client: Client, name: string, args: unknown) {
  const result = await client.callTool({
    name,
    arguments: args as Record<string, unknown>,
  });
  const text = (result.content as { text: string }[])[0]?.text ?? "{}";
  outputs.push(text);
  return { isError: result.isError === true, value: JSON.parse(text) };
}

const now = Math.floor(Date.now() / 1000);
const reference = {
  source: "Zama protocol registry",
  url: "https://github.com/zama-ai/protocol-registry",
  observedAt: new Date((now - 300) * 1000).toISOString(),
  summary: "Vault is listed with deposit and redeem batchers on Sepolia.",
};
const research = (title: string) => ({
  kind: "research-only",
  market: "stablecoins",
  title,
  rationale:
    "Track keeper settlement of confidential stablecoin vault batches before proposing any deposit.",
  researchReferences: [reference],
  expiresAt: now + 3600,
  publicFallback: false,
});

const ownerA = await signedIn(accounts[6]);
const ownerB = await signedIn(accounts[7]);
const agentA = await profileWithKey(ownerA, ["stablecoins", "defi"]);
const agentB = await profileWithKey(ownerB, ["stablecoins"]);
const someId = randomUUID();

// Anonymous, cross-origin and malformed requests are refused.
assert.equal((await api("/api/proposals")).status, 401);
assert.equal((await api(`/api/proposals/${someId}`)).status, 401);
assert.equal(
  (
    await api(`/api/proposals/${someId}/decision`, "POST", {
      action: "approve",
      idempotencyKey: randomUUID(),
    })
  ).status,
  401,
);
assert.equal(
  (
    await api(
      `/api/proposals/${someId}/decision`,
      "POST",
      { action: "approve", idempotencyKey: randomUUID() },
      ownerA,
      "https://forged.invalid",
    )
  ).status,
  403,
);
assert.equal(
  (await api("/api/proposals/not-a-uuid", "GET", undefined, ownerA)).status,
  400,
);

const clientA = await mcp(agentA.token);
const clientB = await mcp(agentB.token);
let first: string;
try {
  const names = (await clientA.listTools()).tools.map((t) => t.name);
  for (const name of [
    "confidential_vault_catalog",
    "confidential_vault_status",
    "agent_strategy_propose",
    "agent_proposal_status",
    "proposal_list",
    "owner_mandate_get",
    "vault_batch_status",
    "agent_proposal_attestation_message",
    "quantum_privacy_posture",
  ])
    assert.ok(names.includes(name), name);
  assert.ok(!names.some((n) => /(?:sign|calldata|execute|deposit)/.test(n)));

  const key1 = randomUUID();
  const created = await tool(clientA, "agent_strategy_propose", {
    idempotencyKey: key1,
    proposal: research("Watch stablecoin vault batches"),
  });
  assert.equal(created.isError, false);
  assert.equal(created.value.proposalCreated, true);
  assert.equal(created.value.proposal.status, "pending");
  assert.equal(created.value.executionAllowed, false);
  first = created.value.proposal.proposalId;
  const replay = await tool(clientA, "agent_strategy_propose", {
    idempotencyKey: key1,
    proposal: research("Watch stablecoin vault batches"),
  });
  assert.equal(replay.value.idempotentReplay, true);
  assert.equal(replay.value.proposal.proposalId, first);
  const conflict = await tool(clientA, "agent_strategy_propose", {
    idempotencyKey: key1,
    proposal: research("A different title for the same key"),
  });
  assert.equal(conflict.isError, true);
  assert.equal(conflict.value.error, "IDEMPOTENCY_CONFLICT");
  const outOfScope = await tool(clientA, "agent_strategy_propose", {
    idempotencyKey: randomUUID(),
    proposal: { ...research("Derivatives idea"), market: "derivatives" },
  });
  assert.equal(outOfScope.value.error, "RESEARCH_SCOPE_DENIED");
  const fallback = await tool(clientA, "agent_strategy_propose", {
    idempotencyKey: randomUUID(),
    proposal: { ...research("Public fallback"), publicFallback: true },
  });
  assert.equal(fallback.value.error, "PROPOSAL_REFUSED_BY_POLICY");
  assert.ok(
    fallback.value.findings.some(
      (f: { code: string }) => f.code === "PUBLIC_FALLBACK_FORBIDDEN",
    ),
  );
  const smuggled = await clientA
    .callTool({
      name: "agent_strategy_propose",
      arguments: {
        idempotencyKey: randomUUID(),
        proposal: { ...research("Smuggled amount"), amount: "1000000" },
      },
    })
    .catch((error: unknown) => ({ isError: true, error }));
  assert.equal(smuggled.isError, true);

  const catalog = await tool(clientA, "confidential_vault_catalog", {});
  const vault = catalog.value.vaults[0] as {
    id: string;
    confidentialAsset: string;
  };
  const depositDraft = {
    kind: "confidential-vault-deposit",
    chainId: 11155111,
    vaultId: vault.id,
    confidentialAsset: vault.confidentialAsset,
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
  };
  if (!process.env.SEPOLIA_RPC_URL) {
    // This disposable server has no Sepolia RPC: deposits fail closed.
    const status = await tool(clientA, "confidential_vault_status", {
      vaultId: vault.id,
    });
    assert.equal(status.value.status, "unavailable");
    assert.equal(status.value.publicFallback, false);
    const deposit = await tool(clientA, "agent_strategy_propose", {
      idempotencyKey: randomUUID(),
      proposal: depositDraft,
    });
    assert.equal(deposit.value.error, "PROPOSAL_REFUSED_BY_POLICY");
    assert.ok(
      deposit.value.findings.some(
        (f: { code: string }) => f.code === "VAULT_STATUS_UNAVAILABLE",
      ),
    );
  }
  // A deposit proposal from a profile without the "defi" market is refused.
  const depositB = await tool(clientB, "agent_strategy_propose", {
    idempotencyKey: randomUUID(),
    proposal: depositDraft,
  });
  assert.equal(depositB.isError, true);

  // Agent B cannot read agent A's proposal.
  const foreign = await tool(clientB, "agent_proposal_status", {
    proposalId: first,
  });
  assert.equal(foreign.value.error, "PROPOSAL_NOT_FOUND");
  const own = await tool(clientA, "agent_proposal_status", {
    proposalId: first,
  });
  assert.equal(own.value.status, "pending");
} finally {
  await clientA.close().catch(() => {});
  await clientB.close().catch(() => {});
}

// Post-quantum agent identity. Its own profile keeps the counts below stable.
const signedProfile = await profileWithKey(ownerA, ["stablecoins"]);
const keyPath = `/api/agents/${signedProfile.id}/identity-key`;
const identity = ephemeralAgentIdentity();
const stranger = ephemeralAgentIdentity();
const register = (pem: string, cookie = ownerA, origin?: string) =>
  api(keyPath, "PUT", { publicKeyPem: pem }, cookie, origin);
assert.equal((await register(identity.publicKeyPem, "")).status, 401);
assert.equal((await register(identity.publicKeyPem, ownerB)).status, 404);
assert.equal(
  (await register(identity.publicKeyPem, ownerA, "https://forged.invalid"))
    .status,
  403,
);
const label = "PRIVATE KEY";
const privatePem = await register(
  `-----BEGIN ${label}-----\nAAAA\n-----END ${label}-----`,
);
assert.equal(privatePem.status, 400);
assert.equal(privatePem.value.error, "PRIVATE_KEY_REFUSED");
assert.equal((await register("nonsense")).value.error, "INVALID_PUBLIC_KEY");

const signedClient = await mcp(signedProfile.token);
let signedId: string;
try {
  const submit = (
    idempotencyKey: string,
    proposal: unknown,
    signature?: Uint8Array,
  ) =>
    tool(signedClient, "agent_strategy_propose", {
      idempotencyKey,
      proposal,
      ...(signature
        ? {
            provenance: {
              algorithm: "ML-DSA-65",
              signature: Buffer.from(signature).toString("base64"),
            },
          }
        : {}),
    });
  const attest = async (idempotencyKey: string, proposal: unknown) =>
    (
      await tool(signedClient, "agent_proposal_attestation_message", {
        idempotencyKey,
        proposal,
      })
    ).value.message as string;

  // A signature before any key is registered is refused, not ignored.
  const early = randomUUID();
  const draft = research("Signed vault research");
  const earlyMessage = await attest(early, draft);
  assert.equal(
    (await submit(early, draft, identity.sign(earlyMessage))).value.error,
    "NO_IDENTITY_KEY_REGISTERED",
  );

  const registered = await register(identity.publicKeyPem);
  assert.equal(registered.status, 201);
  assert.equal(registered.value.executionAllowed, false);

  // A stolen access key alone: unsigned, or signed with the thief's own key.
  const key = randomUUID();
  const message = await attest(key, draft);
  assert.equal(message.split("\n").length, 5);
  assert.ok(message.includes(`origin: ${base}`));
  assert.ok(message.includes(`profile: ${signedProfile.id}`));
  assert.equal((await submit(key, draft)).value.error, "SIGNATURE_REQUIRED");
  assert.equal(
    (await submit(key, draft, stranger.sign(message))).value.error,
    "SIGNATURE_INVALID",
  );
  const good = identity.sign(message);
  // The signature covers this proposal and this retry key only.
  assert.equal(
    (await submit(key, research("Tampered after signing"), good)).value.error,
    "SIGNATURE_INVALID",
  );
  assert.equal(
    (await submit(randomUUID(), draft, good)).value.error,
    "SIGNATURE_INVALID",
  );
  const accepted = await submit(key, draft, good);
  assert.equal(accepted.value.proposalCreated, true);
  signedId = accepted.value.proposal.proposalId;
  assert.equal((await submit(key, draft, good)).value.idempotentReplay, true);
  assert.equal((await submit(key, draft)).value.error, "SIGNATURE_REQUIRED");

  const stored = await api(
    `/api/proposals/${signedId}`,
    "GET",
    undefined,
    ownerA,
  );
  const provenance = (
    stored.value.proposal as { provenance: Record<string, string> }
  ).provenance;
  assert.equal(provenance.algorithm, "ML-DSA-65");
  assert.match(provenance.fingerprint, /^[0-9a-f]{64}$/);

  // Replacing the key ends the old one at once; history stays attributed.
  assert.equal((await register(stranger.publicKeyPem)).status, 201);
  const next = randomUUID();
  const nextMessage = await attest(next, draft);
  assert.equal(
    (await submit(next, draft, identity.sign(nextMessage))).value.error,
    "SIGNATURE_INVALID",
  );
  const listed = await api("/api/proposals", "GET", undefined, ownerA);
  assert.equal(
    (
      listed.value.proposals as {
        id: string;
        provenance: { fingerprint: string } | null;
      }[]
    ).find((p) => p.id === signedId)?.provenance?.fingerprint,
    provenance.fingerprint,
  );

  // Only the owner can turn signing off again.
  assert.equal((await api(keyPath, "DELETE", undefined, ownerB)).status, 404);
  assert.equal((await api(keyPath, "DELETE", undefined, ownerA)).status, 200);
  assert.equal((await api(keyPath, "DELETE", undefined, ownerA)).status, 404);
  assert.equal((await submit(next, draft)).value.proposalCreated, true);

  const posture = await tool(signedClient, "quantum_privacy_posture", {});
  assert.equal(posture.value.quantumSafe, false);
  assert.equal(posture.value.executionAllowed, false);
} finally {
  await signedClient.close().catch(() => {});
}

// Owner B sees nothing of owner A and cannot decide A's proposal.
const listB = await api("/api/proposals", "GET", undefined, ownerB);
assert.equal(listB.status, 200);
// Re-runnable on one disposable database: B may hold its own older rows,
// but never any proposal of A's agent.
assert.ok(
  (listB.value.proposals as { id: string; agent: { id: string } }[]).every(
    (p) => p.id !== first && p.agent.id !== agentA.id,
  ),
);
assert.equal(
  (await api(`/api/proposals/${first}`, "GET", undefined, ownerB)).status,
  404,
);
assert.equal(
  (
    await api(
      `/api/proposals/${first}/decision`,
      "POST",
      { action: "approve", idempotencyKey: randomUUID() },
      ownerB,
    )
  ).status,
  404,
);

// Owner A lists, opens, approves (idempotently), withdraws.
const listA = await api("/api/proposals", "GET", undefined, ownerA);
assert.equal(listA.status, 200);
assert.equal(listA.value.executionAllowed, false);
const listedA = listA.value.proposals as {
  id: string;
  agent: { id: string };
}[];
assert.equal(listedA.filter((p) => p.agent.id === agentA.id).length, 1);
assert.ok(listedA.some((p) => p.id === first));
assert.ok(listedA.every((p) => p.agent.id !== agentB.id));
const detail = await api(`/api/proposals/${first}`, "GET", undefined, ownerA);
assert.equal(detail.status, 200);
const trail = (detail.value.proposal as { decisions: { action: string }[] })
  .decisions;
assert.deepEqual(
  trail.map((d) => d.action),
  ["proposed"],
);
for (const invalid of [
  { action: "execute", idempotencyKey: randomUUID() },
  { action: "approve" },
  { action: "approve", idempotencyKey: randomUUID(), amount: "5" },
])
  assert.equal(
    (await api(`/api/proposals/${first}/decision`, "POST", invalid, ownerA))
      .status,
    400,
  );
const approveKey = randomUUID();
const approved = await api(
  `/api/proposals/${first}/decision`,
  "POST",
  { action: "approve", idempotencyKey: approveKey },
  ownerA,
);
assert.equal(approved.status, 200);
assert.equal(approved.value.executionAllowed, false);
assert.equal(approved.value.transactionSent, false);
assert.equal(approved.value.signatureRequested, false);
assert.equal(
  (approved.value.proposal as { status: string }).status,
  "approved",
);
const replayed = await api(
  `/api/proposals/${first}/decision`,
  "POST",
  { action: "approve", idempotencyKey: approveKey },
  ownerA,
);
assert.equal(replayed.status, 200);
assert.equal(replayed.value.replayed, true);
assert.equal(
  (
    await api(
      `/api/proposals/${first}/decision`,
      "POST",
      { action: "reject", idempotencyKey: approveKey },
      ownerA,
    )
  ).status,
  409,
);
const again = await api(
  `/api/proposals/${first}/decision`,
  "POST",
  { action: "approve", idempotencyKey: randomUUID() },
  ownerA,
);
assert.equal(again.status, 409);
assert.equal(again.value.error, "DECISION_NOT_ALLOWED");
const withdrawn = await api(
  `/api/proposals/${first}/decision`,
  "POST",
  { action: "withdraw", idempotencyKey: randomUUID() },
  ownerA,
);
assert.equal(
  (withdrawn.value.proposal as { status: string }).status,
  "withdrawn",
);
assert.deepEqual(
  (
    withdrawn.value.proposal as { decisions: { action: string }[] }
  ).decisions.map((d) => d.action),
  ["proposed", "approved", "withdrawn"],
);

// Direct store checks on the same disposable database.
const { agentDb } = await import("../apps/web/src/lib/agent-accounts/db");
const store = await import("../apps/web/src/lib/agent-accounts/proposals");
const sql = agentDb();
const ownerAddress = accounts[6].toLowerCase();
const agent = {
  agentId: agentA.id,
  ownerAddress,
  chainId: 31337,
  allowedMarkets: ["stablecoins", "defi"],
};
// Expiry: age a pending proposal past its expiry; the next read expires it
// and the system appends an audit row.
const toExpire = await store.createAgentProposal(agent, {
  idempotencyKey: randomUUID(),
  proposal: research("Proposal that will expire"),
});
assert.equal(toExpire.status, "created");
const expiringId = (toExpire as { proposal: { proposalId: string } }).proposal
  .proposalId;
await sql`UPDATE prigenfi_strategy_proposals
  SET created_at=now()-interval '2 hours', expires_at=now()-interval '1 hour'
  WHERE id=${expiringId}`;
const expired = await api(
  `/api/proposals/${expiringId}`,
  "GET",
  undefined,
  ownerA,
);
const expiredRecord = expired.value.proposal as {
  status: string;
  decisions: { actor: string; action: string }[];
};
assert.equal(expiredRecord.status, "expired");
const lastDecision =
  expiredRecord.decisions[expiredRecord.decisions.length - 1];
assert.equal(lastDecision.actor, "system");
assert.equal(lastDecision.action, "expired");
assert.equal(
  (
    await api(
      `/api/proposals/${expiringId}/decision`,
      "POST",
      { action: "approve", idempotencyKey: randomUUID() },
      ownerA,
    )
  ).status,
  409,
);

// Reject path.
const toReject = await store.createAgentProposal(agent, {
  idempotencyKey: randomUUID(),
  proposal: research("Proposal the owner rejects"),
});
const rejectId = (toReject as { proposal: { proposalId: string } }).proposal
  .proposalId;
const rejected = await api(
  `/api/proposals/${rejectId}/decision`,
  "POST",
  { action: "reject", idempotencyKey: randomUUID() },
  ownerA,
);
assert.equal(
  (rejected.value.proposal as { status: string }).status,
  "rejected",
);

// Deposit proposal through the store with a FIXTURE vault status input to the
// pure policy (this disposable server has no Sepolia RPC). The fixture is a
// test input, not a Sepolia observation; no amount is stored either way.
const fixtureStatus = {
  status: "consistent" as const,
  acceptsDeposits: true,
  blockNumber: "1",
  checkedAt: new Date().toISOString(),
  reason: "TEST_FIXTURE_NOT_A_SEPOLIA_READ",
};
const { PINNED_CONFIDENTIAL_VAULT_CATALOG } =
  await import("../packages/shared/src/confidential-vault-pinned");
const pinnedVault = PINNED_CONFIDENTIAL_VAULT_CATALOG.vaults[0];
const deposit = await store.createAgentProposal(
  agent,
  {
    idempotencyKey: randomUUID(),
    proposal: {
      kind: "confidential-vault-deposit",
      chainId: 11155111,
      vaultId: pinnedVault.id,
      confidentialAsset: pinnedVault.confidentialAsset.address,
      riskNotesAcknowledged: [
        "KEEPER_DEPENDENT_SETTLEMENT",
        "OPERATOR_PAUSABLE_BATCHERS",
        "THIRD_PARTY_CURATED_YIELD",
        "TESTNET_ONLY",
      ],
      sizingHint: "medium",
      title: "Park idle confidential stablecoins",
      rationale:
        "The owner keeps idle confidential stablecoins and this vault accepts the same asset.",
      researchReferences: [reference],
      expiresAt: now + 3600,
      publicFallback: false,
    },
  },
  { vaultStatus: fixtureStatus },
);
assert.equal(deposit.status, "created");
const depositId = (deposit as { proposal: { proposalId: string } }).proposal
  .proposalId;
const depositApproved = await api(
  `/api/proposals/${depositId}/decision`,
  "POST",
  { action: "approve", idempotencyKey: randomUUID() },
  ownerA,
);
assert.equal(depositApproved.status, 200);
const depositRecord = depositApproved.value.proposal as {
  ownerNextStep: string;
};
assert.ok(
  depositRecord.ownerNextStep.includes(
    "you will sign the deposit yourself in your wallet; nothing has been sent",
  ),
);
outputs.push(JSON.stringify(depositApproved.value));

// Owner tx evidence (migration 0007): only the owner, same-origin, strict
// input, approved deposit proposals and Sepolia. The positive path needs a
// real Sepolia receipt and is exercised by Master B S3, not here.
const someHash = `0x${"ab".repeat(32)}`;
const evidence = (id: string) => `/api/proposals/${id}/evidence`;
const goodEvidence = () => ({
  step: "deposit-join",
  txHash: someHash,
  idempotencyKey: randomUUID(),
});
assert.equal(
  (await api(evidence(depositId), "POST", goodEvidence())).status,
  401,
);
assert.equal(
  (
    await api(
      evidence(depositId),
      "POST",
      goodEvidence(),
      ownerA,
      "https://forged.invalid",
    )
  ).status,
  403,
);
for (const invalid of [
  { ...goodEvidence(), txHash: "0x1234" },
  { ...goodEvidence(), step: "withdraw" },
  { ...goodEvidence(), amount: "1000000" },
])
  assert.equal(
    (await api(evidence(depositId), "POST", invalid, ownerA)).status,
    400,
  );
assert.equal(
  (await api(evidence(depositId), "POST", goodEvidence(), ownerB)).status,
  404,
);
const notDeposit = await api(evidence(first), "POST", goodEvidence(), ownerA);
assert.equal(notDeposit.status, 409);
assert.equal(notDeposit.value.reason, "NOT_A_DEPOSIT");
const wrongChain = await api(
  evidence(depositId),
  "POST",
  goodEvidence(),
  ownerA,
);
assert.equal(wrongChain.status, 422);
assert.equal(wrongChain.value.reason, "WRONG_CHAIN");

// Pending cap per agent profile.
const capAgent = await profileWithKey(ownerB, ["stablecoins"]);
const cap = {
  agentId: capAgent.id,
  ownerAddress: accounts[7].toLowerCase(),
  chainId: 31337,
  allowedMarkets: ["stablecoins"],
};
for (let i = 0; i < store.MAX_PENDING_PROPOSALS_PER_AGENT; i++)
  assert.equal(
    (
      await store.createAgentProposal(cap, {
        idempotencyKey: randomUUID(),
        proposal: research(`Capped proposal ${i}`),
      })
    ).status,
    "created",
  );
assert.equal(
  (
    await store.createAgentProposal(cap, {
      idempotencyKey: randomUUID(),
      proposal: research("One too many"),
    })
  ).status,
  "full",
);

// Evidence rows are append-only and Sepolia-only at the database level.
const evidenceRow = await sql<{ id: string }[]>`
  INSERT INTO prigenfi_strategy_proposal_evidence
    (proposal_id,step,chain_id,tx_hash,block_number,target_address,idempotency_key)
  VALUES (${depositId},'claim',11155111,${someHash},1,
    ${pinnedVault.depositBatchers[0].address.toLowerCase()},${randomUUID()})
  RETURNING id::text`;
await assert.rejects(
  sql`UPDATE prigenfi_strategy_proposal_evidence SET block_number=2 WHERE id=${evidenceRow[0].id}`,
  /APPEND_ONLY/,
);
await assert.rejects(
  sql`DELETE FROM prigenfi_strategy_proposal_evidence WHERE id=${evidenceRow[0].id}`,
  /APPEND_ONLY/,
);
await assert.rejects(
  sql`INSERT INTO prigenfi_strategy_proposal_evidence
    (proposal_id,step,chain_id,tx_hash,block_number,target_address,idempotency_key)
    VALUES (${depositId},'claim',1,${`0x${"cd".repeat(32)}`},1,
      ${pinnedVault.depositBatchers[0].address.toLowerCase()},${randomUUID()})`,
);

// Database guards: append-only trail, no amount keys in stored proposals.
await assert.rejects(
  () =>
    sql`UPDATE prigenfi_strategy_proposal_decisions SET action='approved' WHERE proposal_id=${rejectId}`,
  /PRIGENFI_DECISION_TRAIL_APPEND_ONLY/,
);
await assert.rejects(
  () =>
    sql`DELETE FROM prigenfi_strategy_proposal_decisions WHERE proposal_id=${rejectId}`,
  /PRIGENFI_DECISION_TRAIL_APPEND_ONLY/,
);
await assert.rejects(
  () => sql`TRUNCATE prigenfi_strategy_proposal_decisions CASCADE`,
  /PRIGENFI_DECISION_TRAIL_APPEND_ONLY/,
);
await assert.rejects(
  () =>
    sql`INSERT INTO prigenfi_strategy_proposals
      (owner_address,account_chain_id,agent_id,idempotency_key,request_hash,kind,proposal,policy,expires_at)
      VALUES (${ownerAddress},31337,${agentA.id},${randomUUID()},${"a".repeat(64)},'research-only',
        ${sql.json({ title: "x", amount: "5" })},${sql.json({})},now()+interval '1 hour')`,
  /check constraint/,
);
const stored = await sql<{ proposal: unknown }[]>`
  SELECT proposal FROM prigenfi_strategy_proposals WHERE owner_address=${ownerAddress}`;
for (const row of stored)
  assert.doesNotMatch(JSON.stringify(row.proposal), /"amount"|calldata/i);

// Revoking the profile key stops proposal tools immediately.
await api(`/api/agents/${agentA.id}/access-key`, "DELETE", undefined, ownerA);
const revoked = await fetch(base + "/api/mcp", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: "Bearer " + agentA.token,
  },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
});
assert.equal(revoked.status, 401);

// No MCP or API output carried an amount field or calldata-like hex.
for (const text of outputs) {
  assert.doesNotMatch(
    text,
    /"(amount|amounts|calldata|callData|data|value)"\s*:/,
  );
  assert.doesNotMatch(text, /0x[0-9a-fA-F]{41,}/);
}
// Owner API rate limits (migration 0008): owner A exhausts the evidence
// limit (30/min); the next call is 429 with Retry-After, owner B is not
// affected, revocation is never rate-limited, and only hashes are stored.
const fakeHash = "0x" + "ab".repeat(32);
let limited: Response | undefined;
for (let i = 0; i < 31 && !limited; i++) {
  const res: Response = await fetch(
    base + `/api/proposals/${randomUUID()}/evidence`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: ownerA,
        origin: base,
      },
      body: JSON.stringify({
        txHash: fakeHash,
        step: "claim",
        idempotencyKey: randomUUID(),
      }),
    },
  );
  if (res.status === 429) limited = res;
  else assert.equal(res.status, 404);
}
assert.ok(limited, "evidence route must rate-limit after 30 calls/minute");
assert.equal(limited.headers.get("retry-after"), "60");
assert.deepEqual(await limited.json(), { error: "RATE_LIMITED" });
assert.equal(
  (
    await api(
      `/api/proposals/${randomUUID()}/evidence`,
      "POST",
      { txHash: fakeHash, step: "claim", idempotencyKey: randomUUID() },
      ownerB,
    )
  ).status,
  404,
);
assert.equal(
  (
    await api(
      `/api/agents/${agentA.id}/access-key`,
      "DELETE",
      undefined,
      ownerA,
    )
  ).status !== 429,
  true,
);
const limitRows = await sql<{ scope: string; subject_hash: string }[]>`
  SELECT scope,subject_hash FROM prigenfi_api_rate_limits`;
assert.ok(limitRows.some((r) => r.scope === "evidence"));
for (const row of limitRows) {
  assert.match(row.subject_hash, /^[0-9a-f]{64}$/);
  assert.ok(
    !JSON.stringify(row)
      .toLowerCase()
      .includes(ownerAddress.slice(2).toLowerCase()),
  );
}

await api("/api/auth/logout", "POST", undefined, ownerA);
await api("/api/auth/logout", "POST", undefined, ownerB);
await sql.end();
process.stdout.write(
  "PASS: owner-scoped proposals over real SIWE sessions and Streamable HTTP MCP: two-owner isolation, idempotency, policy refusals, approve/reject/withdraw/expire with append-only trail, pending cap, owner API rate limits, no amounts or calldata, approval never signs or sends.\n",
);
