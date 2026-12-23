/**
 * MCP OAuth 2.1 integration against `next start`, disposable Anvil and a
 * disposable Postgres. Uses the official @modelcontextprotocol/client over
 * Streamable HTTP with its OAuth provider (discovery, dynamic registration,
 * PKCE S256, resource indicator, iss check). Wallet sign-in uses unlocked
 * Anvil accounts only. No public chain, no keys, no trades.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  Client,
  type OAuthClientInformationMixed,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type OAuthTokens,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { createPublicClient, createWalletClient, http } from "viem";
import { foundry } from "viem/chains";

const base = process.env.AGENT_AUTH_TEST_URL;
if (
  !base ||
  !/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(base) ||
  process.env.PRIGENFI_AUTH_CHAIN_ID !== "31337" ||
  process.env.PRIGENFI_MCP_HTTP_ENABLED !== "true" ||
  process.env.PRIGENFI_MCP_OAUTH_ENABLED !== "true"
)
  throw new Error(
    "Local Anvil, localhost and the hosted MCP + OAuth test flags are required",
  );
const rpcUrl = process.env.LOCAL_RPC_URL ?? "http://127.0.0.1:8545";
const wallet = createWalletClient({ chain: foundry, transport: http(rpcUrl) });
const chain = createPublicClient({ chain: foundry, transport: http(rpcUrl) });
const accounts = await wallet.getAddresses();
if (accounts.length < 10) throw new Error("Ten local Anvil wallets needed");
const resource = base + "/api/mcp";
const sha = (v: string) => createHash("sha256").update(v).digest("hex");

type Json = { status: number; value: Record<string, unknown> };
async function api(
  path: string,
  method = "GET",
  body?: unknown,
  cookie = "",
  origin: string | null = base as string,
): Promise<Json & { cookie: string }> {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(cookie ? { cookie } : {}),
      ...(origin ? { origin } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    value: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    cookie: (res.headers.get("set-cookie") ?? "").split(";")[0],
  };
}
async function form(path: string, values: Record<string, string>) {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(values).toString(),
  });
  assert.equal(res.headers.get("cache-control"), "no-store");
  return {
    status: res.status,
    value: (await res.json()) as Record<string, string | number>,
  };
}
async function signIn(address: `0x${string}`, signer = address) {
  const challenge = await api("/api/auth/challenge", "POST", {
    address,
    chainId: 31337,
  });
  assert.equal(challenge.status, 200);
  const message = challenge.value.message as string;
  const signature = await wallet.signMessage({ account: signer, message });
  const verified = await api("/api/auth/verify", "POST", {
    message,
    signature,
  });
  assert.equal(verified.status, 200);
  return verified.cookie;
}
async function profile(cookie: string, label: string, markets: string[]) {
  const created = await api(
    "/api/agents",
    "POST",
    {
      label,
      host: "claude",
      allowedNetworks: ["base"],
      allowedMarkets: markets,
      durationDays: 1,
    },
    cookie,
  );
  assert.equal(created.status, 201);
  return (created.value.agent as { id: string }).id;
}
function mcpRpc(
  token: string,
  body: unknown = { jsonrpc: "2.0", id: 1, method: "tools/list" },
) {
  return fetch(resource, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: "Bearer " + token,
    },
    body: JSON.stringify(body),
  });
}

/** In-memory OAuth client provider for the official SDK (one host). */
class TestProvider implements OAuthClientProvider {
  authUrl: URL | null = null;
  private info?: OAuthClientInformationMixed;
  private stored?: OAuthTokens;
  private verifier = "";
  private discovery?: OAuthDiscoveryState;
  readonly stateValue = randomBytes(16).toString("hex");
  constructor(readonly redirect = "http://127.0.0.1:47391/callback") {}
  get redirectUrl() {
    return this.redirect;
  }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "PrigenFi OAuth integration host",
      redirect_uris: [this.redirect],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }
  state() {
    return this.stateValue;
  }
  clientInformation() {
    return this.info;
  }
  saveClientInformation(info: OAuthClientInformationMixed) {
    this.info = info;
  }
  tokens() {
    return this.stored;
  }
  saveTokens(tokens: OAuthTokens) {
    this.stored = tokens;
  }
  redirectToAuthorization(url: URL) {
    this.authUrl = url;
  }
  saveCodeVerifier(verifier: string) {
    this.verifier = verifier;
  }
  codeVerifier() {
    return this.verifier;
  }
  saveDiscoveryState(state: OAuthDiscoveryState) {
    this.discovery = state;
  }
  discoveryState() {
    return this.discovery;
  }
  get clientId() {
    return (this.info as { client_id: string }).client_id;
  }
  get currentTokens() {
    return this.stored as OAuthTokens;
  }
}

/** Run the SDK flow up to the consent screen, then approve as the owner. */
async function sdkAuthorize(
  cookie: string,
  agentId: string,
  label: string,
): Promise<{ provider: TestProvider; client: Client }> {
  const provider = new TestProvider();
  const first = new Client({ name: "prigenfi-oauth-host", version: "0.1.0" });
  await assert.rejects(
    first.connect(
      new StreamableHTTPClientTransport(new URL(resource), {
        authProvider: provider,
      }),
    ),
  );
  const authUrl = provider.authUrl;
  assert.ok(authUrl, "SDK reached the authorization endpoint");
  assert.equal(authUrl.origin + authUrl.pathname, base + "/oauth/authorize");
  assert.equal(authUrl.searchParams.get("code_challenge_method"), "S256");
  assert.equal(authUrl.searchParams.get("resource"), resource);
  assert.equal(authUrl.searchParams.get("state"), provider.stateValue);
  assert.match(provider.clientId, /^pfc_[0-9a-f]{32}$/);
  // Consent screen: signed out shows no profile; signed in lists the owner's.
  const signedOut = await (await fetch(authUrl)).text();
  assert.ok(signedOut.includes("Sign in to authorize this agent"));
  assert.ok(!signedOut.includes(label));
  const page = await (await fetch(authUrl, { headers: { cookie } })).text();
  assert.ok(page.includes("Authorize an agent connection"));
  assert.ok(page.includes(label));
  assert.ok(page.includes("127.0.0.1:47391"), "redirect host is displayed");
  assert.ok(page.includes("address on your own computer"), "loopback warning");
  assert.ok(page.includes("It is not a wallet signature"));
  const decision = await api(
    "/api/oauth/authorize",
    "POST",
    {
      request: Object.fromEntries(authUrl.searchParams),
      decision: "approve",
      agentId,
    },
    cookie,
  );
  assert.equal(decision.status, 200);
  assert.equal(decision.value.executionAllowed, false);
  const back = new URL(decision.value.redirectTo as string);
  assert.equal(back.origin + back.pathname, provider.redirect);
  assert.equal(back.searchParams.get("state"), provider.stateValue);
  assert.equal(back.searchParams.get("iss"), base);
  const code = back.searchParams.get("code");
  assert.match(code ?? "", /^[0-9a-f]{64}$/);
  const finishing = new StreamableHTTPClientTransport(new URL(resource), {
    authProvider: provider,
  });
  await finishing.finishAuth(back.searchParams);
  const tokens = provider.currentTokens;
  assert.match(tokens.access_token, /^pfa_[0-9a-f]{64}$/);
  assert.match(tokens.refresh_token ?? "", /^pfr_[0-9a-f]{64}$/);
  assert.equal(tokens.token_type.toLowerCase(), "bearer");
  assert.ok((tokens.expires_in ?? 0) <= 600);
  const client = new Client({ name: "prigenfi-oauth-host", version: "0.1.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(resource), {
      authProvider: provider,
    }),
  );
  return { provider, client };
}

/** Manual PKCE flow with a dynamically registered client (for negatives). */
const redirectUri = "http://127.0.0.1:47392/cb";
async function registerClient() {
  const res = await fetch(base + "/api/oauth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Manual negative-test client",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
    }),
  });
  assert.equal(res.status, 201);
  return ((await res.json()) as { client_id: string }).client_id;
}
function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return {
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  };
}
function authRequest(clientId: string, challenge: string, extra = {}) {
  return {
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "st-" + randomUUID(),
    scope: "prigenfi.research",
    resource,
    ...extra,
  };
}
async function manualCode(
  cookie: string,
  clientId: string,
  agentId: string,
  challenge: string,
) {
  const decision = await api(
    "/api/oauth/authorize",
    "POST",
    { request: authRequest(clientId, challenge), decision: "approve", agentId },
    cookie,
  );
  assert.equal(decision.status, 200);
  return new URL(decision.value.redirectTo as string).searchParams.get(
    "code",
  ) as string;
}
async function manualTokens(cookie: string, clientId: string, agentId: string) {
  const { verifier, challenge } = pkce();
  const code = await manualCode(cookie, clientId, agentId, challenge);
  const exchanged = await form("/api/oauth/token", {
    grant_type: "authorization_code",
    code,
    client_id: clientId,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    resource,
  });
  assert.equal(exchanged.status, 200);
  return exchanged.value as { access_token: string; refresh_token: string };
}

const outputs: string[] = [];
async function tool(client: Client, name: string, args: unknown = {}) {
  const result = await client.callTool({
    name,
    arguments: args as Record<string, unknown>,
  });
  const text = (result.content as { text: string }[])[0]?.text ?? "{}";
  outputs.push(text);
  return {
    isError: result.isError === true,
    value: JSON.parse(text) as Record<string, unknown>,
  };
}

// 1. Discovery documents and the 401 challenge.
const prm = await api("/.well-known/oauth-protected-resource/api/mcp");
assert.equal(prm.status, 200);
assert.equal(prm.value.resource, resource);
assert.deepEqual(prm.value.authorization_servers, [base]);
const asMeta = await api("/.well-known/oauth-authorization-server");
assert.equal(asMeta.status, 200);
assert.equal(asMeta.value.issuer, base);
assert.deepEqual(asMeta.value.code_challenge_methods_supported, ["S256"]);
const challenge401 = await fetch(resource, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
});
assert.equal(challenge401.status, 401);
assert.equal(
  challenge401.headers.get("www-authenticate"),
  `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/api/mcp", scope="prigenfi.research"`,
);
const invalid401 = await mcpRpc("pfa_" + "0".repeat(64));
assert.equal(invalid401.status, 401);
assert.match(
  invalid401.headers.get("www-authenticate") ?? "",
  /error="invalid_token"/,
);

// 2. Owners and profiles (EOA). Owner A has two profiles; B has one.
const ownerA = await signIn(accounts[8]);
const ownerB = await signIn(accounts[9]);
const labelA = "OAuth research profile A " + randomUUID().slice(0, 8);
const profileA = await profile(ownerA, labelA, ["stablecoins", "defi"]);
const profileA2 = await profile(ownerA, "OAuth spare profile A2", [
  "stablecoins",
]);
const labelB = "OAuth research profile B " + randomUUID().slice(0, 8);
const profileB = await profile(ownerB, labelB, ["stablecoins"]);

// 3. Full SDK flow for owner A with PKCE + resource + iss.
const { provider: providerA, client: clientA } = await sdkAuthorize(
  ownerA,
  profileA,
  labelA,
);
const tokenRows = await (
  await import("../apps/web/src/lib/agent-accounts/db")
).agentDb()<{ token_hash: string }[]>`
  SELECT token_hash FROM prigenfi_oauth_tokens`;
assert.ok(
  tokenRows.some(
    (r) => r.token_hash === sha(providerA.currentTokens.access_token),
  ),
  "access token stored only as its SHA-256 hash",
);
assert.ok(
  !tokenRows.some((r) =>
    r.token_hash.includes(providerA.currentTokens.access_token.slice(4)),
  ),
);
const expectedTools = [
  "research_scope_get",
  "research_market_search",
  "research_pair_lookup",
  "research_market_integrity_check",
  "agent_execution_status",
  "confidential_vault_catalog",
  "confidential_vault_status",
  "agent_strategy_propose",
  "agent_proposal_status",
  "proposal_list",
  "owner_mandate_get",
  "vault_batch_status",
  "agent_proposal_attestation_message",
  "quantum_privacy_posture",
].sort();
const now = Math.floor(Date.now() / 1000);
const research = (title: string) => ({
  kind: "research-only",
  market: "stablecoins",
  title,
  rationale:
    "Track keeper settlement of confidential stablecoin vault batches before proposing any deposit.",
  researchReferences: [
    {
      source: "Zama protocol registry",
      url: "https://github.com/zama-ai/protocol-registry",
      observedAt: new Date((now - 300) * 1000).toISOString(),
      summary: "Vault is listed with deposit and redeem batchers on Sepolia.",
    },
  ],
  expiresAt: now + 3600,
  publicFallback: false,
});
let firstProposalA = "";
let cursorA = "";
try {
  const names = (await clientA.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, expectedTools);
  assert.ok(
    !names.some((n) =>
      /(?:sign|calldata|execute|transfer|approve|decrypt)/.test(n),
    ),
  );
  const scopeA = await tool(clientA, "research_scope_get");
  assert.equal(scopeA.value.id, profileA, "token bound to the chosen profile");
  assert.equal(scopeA.value.executionAllowed, false);
  for (const title of ["OAuth one", "OAuth two", "OAuth three"]) {
    const created = await tool(clientA, "agent_strategy_propose", {
      idempotencyKey: randomUUID(),
      proposal: research(title),
    });
    assert.equal(created.isError, false, JSON.stringify(created.value));
    firstProposalA ||= (created.value.proposal as { proposalId: string })
      .proposalId;
  }
  const page1 = await tool(clientA, "proposal_list", { limit: 2 });
  assert.equal(page1.isError, false);
  const list1 = page1.value.proposals as {
    title: string;
    proposalId: string;
  }[];
  assert.deepEqual(
    list1.map((p) => p.title),
    ["OAuth three", "OAuth two"],
  );
  assert.equal(typeof page1.value.nextCursor, "string");
  cursorA = page1.value.nextCursor as string;
  const page2 = await tool(clientA, "proposal_list", {
    limit: 2,
    cursor: cursorA,
  });
  assert.deepEqual(
    (page2.value.proposals as { title: string }[]).map((p) => p.title),
    ["OAuth one"],
  );
  assert.equal(page2.value.nextCursor, null);
  const pending = await tool(clientA, "proposal_list", { status: "approved" });
  assert.deepEqual(pending.value.proposals, []);
  const forged = await tool(clientA, "proposal_list", {
    cursor: Buffer.from("v1." + randomUUID()).toString("base64url"),
  });
  assert.equal(forged.isError, true);
  assert.equal(forged.value.error, "INVALID_CURSOR");
  const mandate = await tool(clientA, "owner_mandate_get");
  assert.equal(mandate.value.status, "not-set");
  assert.equal(mandate.value.mandate, null);
  assert.equal(mandate.value.executionAllowed, false);
  const batches = await tool(clientA, "vault_batch_status", {
    batches: [
      {
        vaultId: "steakhouse_confidential_prime_usdc",
        side: "deposit",
        batchId: "2122",
      },
      { vaultId: "not_in_catalog", side: "redeem", batchId: "1" },
    ],
  });
  assert.equal(batches.value.status, "unavailable");
  assert.equal(batches.value.reason, "SERVER_RPC_NOT_CONFIGURED");
  assert.deepEqual(
    (batches.value.batches as { state: string; reason: string | null }[]).map(
      (b) => [b.state, b.reason],
    ),
    [
      ["unknown", null],
      ["unknown", "VAULT_NOT_IN_PINNED_CATALOG"],
    ],
  );
  await assert.rejects(
    clientA
      .callTool({
        name: "vault_batch_status",
        arguments: {
          batches: [
            {
              vaultId: "steakhouse_confidential_prime_usdc",
              side: "deposit",
              batchId: "1",
              amount: "100",
            },
          ],
        },
      })
      .then((r) => {
        if (r.isError) throw new Error("rejected");
      }),
  );
} finally {
  await clientA.close().catch(() => {});
}

// 4. Refresh-token rotation through the SDK path, then reuse detection.
const oldRefresh = providerA.currentTokens.refresh_token as string;
const oldAccess = providerA.currentTokens.access_token;
const refreshed = await form("/api/oauth/token", {
  grant_type: "refresh_token",
  refresh_token: oldRefresh,
  client_id: providerA.clientId,
  resource,
});
assert.equal(refreshed.status, 200);
assert.notEqual(refreshed.value.refresh_token, oldRefresh);
assert.equal(
  (await mcpRpc(refreshed.value.access_token as string)).status,
  200,
);
const reused = await form("/api/oauth/token", {
  grant_type: "refresh_token",
  refresh_token: oldRefresh,
  client_id: providerA.clientId,
});
assert.equal(reused.status, 400);
assert.equal(reused.value.error, "invalid_grant");
assert.equal(
  (await mcpRpc(refreshed.value.access_token as string)).status,
  401,
  "refresh reuse revokes the whole grant",
);
assert.equal((await mcpRpc(oldAccess)).status, 401);

// 5. Negative authorization and token requests with a manual client.
const manualClient = await registerClient();
assert.equal(
  (
    await fetch(base + "/api/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        redirect_uris: ["http://evil.example/cb"],
      }),
    })
  ).status,
  400,
);
const p1 = pkce();
const baseRequest = authRequest(manualClient, p1.challenge);
for (const [label, patch, error] of [
  ["wrong audience", { resource: base + "/api/mcp/public" }, "invalid_target"],
  [
    "foreign audience",
    { resource: "https://other.example/api/mcp" },
    "invalid_target",
  ],
  ["plain PKCE", { code_challenge_method: "plain" }, "invalid_request"],
  ["no PKCE", { code_challenge: "" }, "invalid_request"],
  ["bad scope", { scope: "wallet:sign" }, "invalid_scope"],
] as const) {
  const r = await api(
    "/api/oauth/authorize",
    "POST",
    {
      request: { ...baseRequest, ...patch },
      decision: "approve",
      agentId: profileA,
    },
    ownerA,
  );
  assert.equal(r.status, 200, label);
  const url = new URL(r.value.redirectTo as string);
  assert.equal(url.searchParams.get("error"), error, label);
  assert.equal(url.searchParams.get("code"), null, label);
}
const unregistered = await api(
  "/api/oauth/authorize",
  "POST",
  {
    request: { ...baseRequest, redirect_uri: "https://evil.example/cb" },
    decision: "approve",
    agentId: profileA,
  },
  ownerA,
);
assert.equal(unregistered.status, 400);
assert.equal(unregistered.value.redirectTo, undefined);
assert.equal(
  (
    await api(
      "/api/oauth/authorize",
      "POST",
      { request: baseRequest, decision: "approve", agentId: profileA },
      ownerA,
      "https://forged.invalid",
    )
  ).status,
  403,
);
assert.equal(
  (
    await api("/api/oauth/authorize", "POST", {
      request: baseRequest,
      decision: "approve",
      agentId: profileA,
    })
  ).status,
  401,
);
const denied = await api(
  "/api/oauth/authorize",
  "POST",
  { request: baseRequest, decision: "deny" },
  ownerA,
);
assert.equal(
  new URL(denied.value.redirectTo as string).searchParams.get("error"),
  "access_denied",
);
// Two-owner isolation at consent: B cannot bind A's profile.
const crossOwner = await api(
  "/api/oauth/authorize",
  "POST",
  { request: baseRequest, decision: "approve", agentId: profileA },
  ownerB,
);
assert.equal(crossOwner.status, 404);

// PKCE: a wrong verifier fails; the code is single use; replay revokes.
const p2 = pkce();
const code2 = await manualCode(ownerA, manualClient, profileA2, p2.challenge);
const wrongVerifier = await form("/api/oauth/token", {
  grant_type: "authorization_code",
  code: code2,
  client_id: manualClient,
  redirect_uri: redirectUri,
  code_verifier: pkce().verifier,
  resource,
});
assert.equal(wrongVerifier.value.error, "invalid_grant");
const p3 = pkce();
const code3 = await manualCode(ownerA, manualClient, profileA2, p3.challenge);
const wrongTarget = await form("/api/oauth/token", {
  grant_type: "authorization_code",
  code: code3,
  client_id: manualClient,
  code_verifier: p3.verifier,
  resource: base + "/api/mcp/public",
});
assert.equal(wrongTarget.value.error, "invalid_target");
const p4 = pkce();
const code4 = await manualCode(ownerA, manualClient, profileA2, p4.challenge);
const otherClient = await registerClient();
const stolen = await form("/api/oauth/token", {
  grant_type: "authorization_code",
  code: code4,
  client_id: otherClient,
  code_verifier: p4.verifier,
});
assert.equal(stolen.value.error, "invalid_grant", "code bound to its client");
const p5 = pkce();
const code5 = await manualCode(ownerA, manualClient, profileA2, p5.challenge);
const good = await form("/api/oauth/token", {
  grant_type: "authorization_code",
  code: code5,
  client_id: manualClient,
  redirect_uri: redirectUri,
  code_verifier: p5.verifier,
  resource,
});
assert.equal(good.status, 200);
assert.equal((await mcpRpc(good.value.access_token as string)).status, 200);
const replay = await form("/api/oauth/token", {
  grant_type: "authorization_code",
  code: code5,
  client_id: manualClient,
  code_verifier: p5.verifier,
});
assert.equal(replay.value.error, "invalid_grant");
assert.equal(
  (await mcpRpc(good.value.access_token as string)).status,
  401,
  "code replay revokes the grant it created",
);

// 6. Wrong audience at the resource server: a token whose grant names a
// different resource is rejected even though it is otherwise valid.
const { agentDb } = await import("../apps/web/src/lib/agent-accounts/db");
const sql = agentDb();
const audienceTokens = await manualTokens(ownerA, manualClient, profileA2);
assert.equal((await mcpRpc(audienceTokens.access_token)).status, 200);
await sql`UPDATE prigenfi_oauth_grants g SET resource=${base + "/api/mcp/public"}
  FROM prigenfi_oauth_tokens t WHERE t.grant_id=g.id
    AND t.token_hash=${sha(audienceTokens.access_token)}`;
assert.equal(
  (await mcpRpc(audienceTokens.access_token)).status,
  401,
  "token for another audience rejected",
);
const audienceRefresh = await form("/api/oauth/token", {
  grant_type: "refresh_token",
  refresh_token: audienceTokens.refresh_token,
  client_id: manualClient,
  resource,
});
assert.equal(audienceRefresh.value.error, "invalid_target");

// 7. Revocation endpoint (RFC 7009).
const toRevoke = await manualTokens(ownerA, manualClient, profileA2);
assert.equal(
  (
    await form("/api/oauth/revoke", {
      token: toRevoke.access_token,
      client_id: otherClient,
    })
  ).status,
  401,
  "another client cannot revoke",
);
assert.equal((await mcpRpc(toRevoke.access_token)).status, 200);
assert.equal(
  (
    await form("/api/oauth/revoke", {
      token: toRevoke.refresh_token,
      client_id: manualClient,
    })
  ).status,
  200,
);
assert.equal((await mcpRpc(toRevoke.access_token)).status, 401);
assert.equal(
  (
    await form("/api/oauth/token", {
      grant_type: "refresh_token",
      refresh_token: toRevoke.refresh_token,
      client_id: manualClient,
    })
  ).value.error,
  "invalid_grant",
);
assert.equal(
  (
    await form("/api/oauth/revoke", {
      token: "pfa_" + "1".repeat(64),
      client_id: manualClient,
    })
  ).status,
  200,
  "unknown token revocation is a no-op",
);

// 8. Revocation tied to the owner's existing controls.
const keyOff = await manualTokens(ownerA, manualClient, profileA2);
assert.equal((await mcpRpc(keyOff.access_token)).status, 200);
const disabled = await api(
  `/api/agents/${profileA2}/access-key`,
  "DELETE",
  undefined,
  ownerA,
);
assert.equal(disabled.status, 200);
assert.ok((disabled.value.revokedOAuthGrants as number) >= 1);
assert.equal((await mcpRpc(keyOff.access_token)).status, 401);
const profileOff = await manualTokens(ownerA, manualClient, profileA2);
assert.equal((await mcpRpc(profileOff.access_token)).status, 200);
assert.equal(
  (await api(`/api/agents/${profileA2}`, "DELETE", undefined, ownerA)).status,
  200,
);
assert.equal(
  (await mcpRpc(profileOff.access_token)).status,
  401,
  "revoked profile kills its OAuth tokens immediately",
);
assert.equal(
  (
    await form("/api/oauth/token", {
      grant_type: "refresh_token",
      refresh_token: profileOff.refresh_token,
      client_id: manualClient,
    })
  ).value.error,
  "invalid_grant",
);

// 9. Two-owner isolation over MCP: B sees only B's own proposals.
const { client: clientB } = await sdkAuthorize(ownerB, profileB, labelB);
try {
  const scopeB = await tool(clientB, "research_scope_get");
  assert.equal(scopeB.value.id, profileB);
  const listB = await tool(clientB, "proposal_list");
  assert.deepEqual(listB.value.proposals, []);
  const cursorFromA = await tool(clientB, "proposal_list", {
    cursor: cursorA,
  });
  assert.equal(cursorFromA.value.error, "INVALID_CURSOR");
  const statusOfA = await tool(clientB, "agent_proposal_status", {
    proposalId: firstProposalA,
  });
  assert.equal(statusOfA.value.error, "PROPOSAL_NOT_FOUND");
} finally {
  await clientB.close().catch(() => {});
}

// 10. ERC-1271 smart account: a signer rotation kills OAuth tokens at once.
const artifact = JSON.parse(
  await readFile(
    resolve("contracts/out/LocalAuth1271.sol/LocalAuth1271.json"),
    "utf8",
  ),
) as { abi: unknown; bytecode: { object: `0x${string}` } };
const deployTx = await wallet.deployContract({
  account: accounts[9],
  abi: artifact.abi as never,
  bytecode: artifact.bytecode.object,
  args: [accounts[9]],
});
const smartAccount = (await chain.waitForTransactionReceipt({ hash: deployTx }))
  .contractAddress as `0x${string}`;
assert.ok(smartAccount);
const smartCookie = await signIn(smartAccount, accounts[9]);
const smartProfile = await profile(smartCookie, "OAuth smart profile", [
  "stablecoins",
]);
const smartClient = await registerClient();
const smartTokens = await manualTokens(smartCookie, smartClient, smartProfile);
assert.equal((await mcpRpc(smartTokens.access_token)).status, 200);
const grantRow = await sql<{ auth_kind: string; expires_at: Date }[]>`
  SELECT g.auth_kind,g.expires_at FROM prigenfi_oauth_grants g
  JOIN prigenfi_oauth_tokens t ON t.grant_id=g.id
  WHERE t.token_hash=${sha(smartTokens.access_token)}`;
assert.equal(grantRow[0].auth_kind, "erc1271");
assert.ok(
  grantRow[0].expires_at.getTime() <= Date.now() + 2 * 3600 * 1000 + 5000,
  "smart-account grant never outlives the consenting session",
);
const rotate = await wallet.writeContract({
  account: accounts[9],
  address: smartAccount,
  abi: artifact.abi as never,
  functionName: "setSigner",
  args: [accounts[8]],
});
assert.equal(
  (await chain.waitForTransactionReceipt({ hash: rotate })).status,
  "success",
);
assert.equal(
  (await mcpRpc(smartTokens.access_token)).status,
  401,
  "failed ERC-1271 revalidation kills the OAuth token immediately",
);
const revokedGrant = await sql<{ revoked_at: Date | null }[]>`
  SELECT g.revoked_at FROM prigenfi_oauth_grants g
  JOIN prigenfi_oauth_tokens t ON t.grant_id=g.id
  WHERE t.token_hash=${sha(smartTokens.access_token)}`;
assert.ok(revokedGrant[0].revoked_at, "grant revoked in Postgres");
assert.equal(
  (
    await form("/api/oauth/token", {
      grant_type: "refresh_token",
      refresh_token: smartTokens.refresh_token,
      client_id: smartClient,
    })
  ).value.error,
  "invalid_grant",
);

// 11. No tool output carried an amount, calldata or a signature.
function keys(value: unknown, into: string[] = []): string[] {
  if (Array.isArray(value)) for (const item of value) keys(item, into);
  else if (value && typeof value === "object")
    for (const [key, item] of Object.entries(value)) {
      into.push(key);
      keys(item, into);
    }
  return into;
}
const forbidden = new Set([
  "amount",
  "amounts",
  "calldata",
  "callData",
  "data",
  "signature",
  "privateKey",
  "balance",
]);
for (const text of outputs) {
  const found = keys(JSON.parse(text)).filter((k) => forbidden.has(k));
  assert.deepEqual(found, [], text);
  // No calldata-like hex blob (longer than a 32-byte word) anywhere.
  assert.ok(!/0x[0-9a-fA-F]{72,}/.test(text), text);
}
await api("/api/auth/logout", "POST", undefined, ownerA);
await api("/api/auth/logout", "POST", undefined, ownerB);
await sql.end();
process.stdout.write(
  `PASS: MCP OAuth 2.1 with the official SDK over Streamable HTTP: RFC 9728/8414 discovery, 401 challenge, dynamic registration, PKCE S256, resource-bound tokens, iss, consent with one owner-chosen profile, refresh rotation and reuse detection, code replay, wrong-audience rejection, RFC 7009 revocation, key/profile revocation, ERC-1271 signer rotation, two-owner isolation, ${expectedTools.length} tools and ${outputs.length} tool outputs without amounts or calldata.\n`,
);
