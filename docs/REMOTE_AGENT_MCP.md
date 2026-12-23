# Wallet-scoped remote MCP research — developer preview

PrigenFi supports two **different** MCP connections:

- **Existing local stdio MCP** (`pnpm mcp`): runs on a developer's device, uses the fifteen general research, availability, permission-preview, vault and proposal-draft tools, does not require wallet login, and **never** grants capital permissions. Codex already supports this integration. See [AGENT_CONNECTION.md](AGENT_CONNECTION.md).
- **Wallet-scoped Streamable HTTP MCP** (`POST /api/mcp`): opt-in, server-side access for an agent profile created and owned through authenticated PrigenFi wallet sign-in. Each request is reauthorized from PostgreSQL and the resulting tools enforce its saved network and market limits. Two credentials work: an owner-issued `prf_` service key (developer preview) or, when the operator also enables it, an **OAuth 2.1 access token** obtained through the owner's wallet sign-in and an explicit consent screen (see [OAuth 2.1 authorization](#oauth-21-authorization--december-7-2026)). No public production service should be enabled without dedicated operator review, HTTPS, monitored rate limits and an independent security review.

## Operator provisioning

Provision a dedicated PrigenFi Postgres instance and verify the exact production HTTPS origin and approved Sepolia RPC as described in [AGENT_ACCOUNTS.md](AGENT_ACCOUNTS.md). Run:

```sh
pnpm db:agents:migrate
```

This applies the explicit, additive migrations in `infra/migrations` (0006 adds owner strategy proposals and their append-only decision trail; 0007 adds append-only, server-verified owner transaction evidence; 0008 adds owner/sign-in rate limits; 0009 adds durable jobs, transaction reconciliation, vault health, research freshness, notifications and owner webhooks; 0010 adds MCP OAuth clients, codes, grants and hashed tokens). Do not change an existing production database without an operator-approved migration/backup process.

Only after the service is deployed behind HTTPS with the preceding security configuration, the operator may set the **server-only** feature flag:

```sh
PRIGENFI_MCP_HTTP_ENABLED=true
```

**Disabled by default.** It requires all normal account-service configuration; never use `NEXT_PUBLIC_` for tokens or backend settings. Non-HTTPS remote origins are rejected; plain HTTP is limited to localhost for isolated tests. The API and wallet-authenticated issuance endpoints fail closed if service prerequisites are missing.

## User and developer workflow

1. On `/agents`, connect the intended wallet and complete the one-time SIWE sign-in. Smart-account signatures are verified through the configured chain RPC (ERC-1271 supported).
2. Create a research-only profile: choose a name, host (`codex`, `claude`, other), selected EVM **research** networks, allowed research categories and an expiry. Saving a profile does not launch an agent or authorize a trade.
3. If the operator has explicitly enabled the remote service, click **Issue research connection** for this profile. The server returns an unpredictable `prf_…` bearer token **once**. The token is not persisted in browser localStorage or sent to a public provider. Copy it into a trusted local secrets manager or environment variable; losing it means issuing a new one and thereby invalidating the previous token.
4. In a terminal of your trusted machine, arrange for the `PRIGENFI_MCP_TOKEN` environment variable to be securely available to Codex without printing it into shell history or committing it to a repository. The CLI supports:

```sh
codex mcp add prigenfi-profile --url https://YOUR_APPROVED_PRIGENFI_ORIGIN/api/mcp --bearer-token-env-var PRIGENFI_MCP_TOKEN
```

5. Restart the host if needed. Verify `/mcp` (or `codex mcp get prigenfi-profile`) and ask the model to discover `research_scope_get`, `research_market_search`, `research_pair_lookup`, `research_market_integrity_check`, `agent_execution_status`, `confidential_vault_catalog`, `confidential_vault_status`, `agent_strategy_propose`, `agent_proposal_status`, `proposal_list`, `owner_mandate_get` and `vault_batch_status` and the prompt `interpret_scoped_research_goal`. The AI host, not PrigenFi, interprets the user's voluntarily shared natural-language goal.
6. **Disable access keys** on the profile to revoke all its remote credentials. Issuing a replacement key rotates and revokes the previous one. Revoking the entire profile also blocks its key immediately, including in an already-running MCP host. EOA-issued keys expire in at most 24 hours, or sooner if their parent profile expires. ERC-1271 smart-account-issued keys are additionally bound to their issuing browser session and expire no later than that session (at most two hours); each exchange checks the original wallet signature against the account contract’s **current** state. A signer rotation invalidates the old key without waiting for the browser to return. Explicit migration `0005_erc1271_session_authority.sql` revokes all pre-upgrade research keys whose authorization lineage cannot be verified. A registered or connected host can no longer perform the next tool call after revocation.

Do not paste a bearer token into an LLM prompt, a screenshot, a support message, a GitHub issue or a browser URL. The key is visible once; PrigenFi cannot retrieve its original text from the hash stored in PostgreSQL. The exact approved `Host` header and any supplied `Origin` header are checked at the HTTP boundary. Native non-browser MCP clients may omit Origin, but requests still require a valid bearer. Cross-origin browser Origins are rejected. No CORS wildcard is issued.

## Strict scope and privacy

- Token scope comes from a real owner-authenticated database profile, never a client-supplied text instruction. The HTTP server uses **fourteen tools** and one host-facing prompt: thirteen read-only, plus `agent_strategy_propose`, which can only create a PENDING proposal in this profile owner's inbox (deposit proposals need the profile's `defi` market). `agent_proposal_status` and `proposal_list` read only this profile's proposals; `owner_mandate_get` reports `unavailable` until owner mandates exist; `vault_batch_status` returns public batch states for owner-supplied refs validated against the pinned catalog, never amounts. Owner approval is agreement only, never a signature or execution. Every market lookup requires both an allowed chain and an allowed research category; a model cannot escalate its own permissions by changing input JSON or by writing a prompt. All live provider observations remain **PUBLIC**, sourced and time-stamped.
- The token is a random 256-bit credential, stored as a SHA-256 hash only. Each HTTP call rechecks token expiry/revocation, parent-profile expiry/revocation, the configured testnet chain and an atomic **30-request/minute** limit. Key issuance is capped at five per profile per hour and serializes rotations in the database.
- The system never returns confidential balances, private strategy text, seed phrases, signing keys or smart-account spending rights. It does **not** submit swaps, execute investments, decrypt ciphertext, trade publicly as a privacy fallback, generate synthetic performance metrics or promise profits.
- Research network permissions (e.g., Base/Arbitrum) are **not** claims of FHE trading support on those chains. Zama-compatible encrypted settlement for each token/venue/chain still needs independent verification. A valid MCP token does not prove that the wallet owner has granted a value-moving session key.

## Protocol and security limitations

The implementation uses the official MCP TypeScript SDK's per-request Streamable HTTP handler. Each HTTP POST is authorized before protocol processing, and no local Anvil developer-vault tool is exposed. It is stateless and supports compatible legacy clients while using modern protocol exchanges when negotiated. The `prf_` service-key mode is not OAuth; the OAuth 2.1 mode below is the standards path for hosts. Before enabling either externally for general users: cross-tenant isolation review, an owner-facing list of connected OAuth clients, monitoring and abuse controls, proxy trust-boundary review (the rate-limit subject trusts `x-real-ip`/`x-forwarded-for` from the hosting proxy), load tests and an independent security audit. Transaction execution stays disabled regardless of OAuth.

## Engineering tests

`pnpm test:profile-mcp` uses only disposable local Anvil, Postgres and a localhost Next.js production server with `PRIGENFI_MCP_HTTP_ENABLED=true`. It performs a **real SDK Streamable HTTP handshake**, checks a wallet-owned saved research scope, rejected network/market inputs, rotating and revoking bearer keys, cross-origin denial and 30-requests-per-minute enforcement, with no real transfers or live user accounts. The companion `pnpm test:agent-accounts` checks SIWE EOA/ERC-1271 signatures and profile owner isolation. These are included in GitHub CI with a disposable Postgres service container.

`pnpm test:mcp-oauth` (same disposable setup plus `PRIGENFI_MCP_OAUTH_ENABLED=true`) runs the full OAuth flow with the official SDK client; see the OAuth section below.

References: [MCP 2026 Streamable HTTP spec](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports), [MCP authorization 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [Codex MCP setup](https://developers.openai.com/codex/mcp).

## No-clone, public read-only hosted MCP — November 11, 2026

PrigenFi now has a separate optional `POST /api/mcp/public` Streamable HTTP research service with **no login**. This service is an alternative to the owner-scoped bearer MCP, not a wallet or automated trading service. It provides the exact tools `market_search`, `market_pair_lookup`, `market_integrity_assess`, `confidential_capabilities_get` and `agent_execution_status`. Every tool is public/read-only; no developer-vault tools, transaction calls, session keys or confidential decryption are linked. Search and pair lookups use the same strict chain/address validation and DEX Screener adapter as the site, never fabricated provider responses. Its crypto-only test wrapper metadata lists cUSDC, cUSDT, cZAMA and cWETH.

**Operator enablement:** the service is disabled unless `PRIGENFI_PUBLIC_MCP_ENABLED=true`, a valid exact `PRIGENFI_APP_ORIGIN`, a dedicated Postgres URL and an explicitly applied `0003_public_research_mcp_quota.sql` migration are present. The configured HTTPS origin must be public for external AI hosts; localhost HTTP is permitted only in isolated tests. This does **not** auto-enable the existing bearer MCP or any trading feature. Disabling the flag immediately blocks further public exchanges. The quota atomically permits at most **60 total public HTTP exchanges per one-minute window across all serverless instances combined**; the 61st receives HTTP 429 and Retry-After 60. This is a basic shared abuse ceiling, not user-based fairness and not a substitute for WAF, IP-aware upstream filtering, load testing or operational monitoring. The service does not log or persist IPs, user questions, balances or wallet addresses.

The `GET /api/mcp/connect` status route exposes only the enabled URLs and research/disabled-execution metadata, never secrets. `/agents/connect` shows real hosted status, live endpoint URL when configured and Codex/Claude/other host instructions. For Codex, once enabled:

```sh
codex mcp add prigenfi-public --url https://YOUR_PRIGENFI_DOMAIN/api/mcp/public
```

This command is an example: use **the exact endpoint returned from the running deployment**, not a placeholder domain. For Claude use Customize → Connectors → Add custom connector with No sign in; native remote hosts must support Streamable HTTP. If the service is disabled or unavailable, the UI does not falsely indicate a live connection. The normal authenticated profile MCP `/api/mcp` continues to be available separately only when its existing operator flag is enabled and its authorization checks pass; its bearer token is NEVER interchangeable with public anonymity.

Six downloadable skills with Agent Skills-standard frontmatter are published at `/skills/index.json` and `/skills/<name>/SKILL.md`; the files are independent of MCP availability. Never treat skills or an MCP handshake as permission to trade. Real-money, confidential settlement and smart-account execution remain disabled.

## OAuth 2.1 authorization — December 7, 2026

Built against the **MCP authorization specification, revision 2026-07-28** (fetched 2026-12-07 from `modelcontextprotocol.io/specification/latest/basic/authorization`, which resolves to 2026-07-28, with its Authorization Server Discovery, Client Registration and Security Considerations pages), OAuth 2.1 (draft-ietf-oauth-v2-1-13), RFC 9728, RFC 8414, RFC 8707, RFC 9207, RFC 7009, RFC 7591 and the OAuth Client ID Metadata Document draft.

**Enablement.** Off unless `PRIGENFI_MCP_HTTP_ENABLED=true` **and** `PRIGENFI_MCP_OAUTH_ENABLED=true`, with migration `0010_mcp_oauth.sql` applied. When off, the metadata routes return 404 and `/api/mcp` behaves exactly as before. The `prf_` service-key mode keeps working alongside OAuth.

**Endpoints** (issuer = the exact `PRIGENFI_APP_ORIGIN`):

| Route                                               | Purpose                                                                                                              |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `GET /.well-known/oauth-protected-resource/api/mcp` | RFC 9728 metadata: `resource` = `<origin>/api/mcp`, one authorization server, scope `prigenfi.research`              |
| `GET /.well-known/oauth-authorization-server`       | RFC 8414 metadata: S256 only, public clients only, `iss` supported, CIMD supported                                   |
| `GET /oauth/authorize`                              | Consent page. Needs the live SIWE/ERC-1271 owner session; the owner picks exactly one live research profile          |
| `POST /api/oauth/authorize`                         | The page's same-origin decision; re-validates the whole request; returns the redirect with `code`, `state` and `iss` |
| `POST /api/oauth/token`                             | `authorization_code` (PKCE S256) and `refresh_token` grants                                                          |
| `POST /api/oauth/revoke`                            | RFC 7009; revoking either token ends the whole grant                                                                 |
| `POST /api/oauth/register`                          | RFC 7591 for public clients (deprecated by MCP, kept for hosts that need it)                                         |

Every 401 from `/api/mcp` carries `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource/api/mcp", scope="prigenfi.research"` (plus `error="invalid_token"` when a token was presented).

**Rules enforced.**

- Clients: dynamically registered (`pfc_…`, redirect URIs https or loopback http, no secrets) or Client ID Metadata Documents (https URL with a path; the document is fetched with no redirects, a 5 s timeout and a 5 KiB cap, and the connection may only reach public unicast addresses, checked at connect time against DNS rebinding; `client_id` must equal the URL; cached five minutes). Redirect URIs must match exactly. An unknown client or unregistered redirect never redirects.
- The consent page shows the application name (marked as supplied by the application), the redirect host, the CIMD host and a warning for loopback redirects. Approval needs the exact app Origin and the live owner session; the decision is posted with `fetch` and the page navigates, because the site CSP keeps `form-action 'self'`.
- PKCE S256 is mandatory; `plain` or a missing challenge is refused. Codes are single use, live 60 s and are bound to client, redirect URI, challenge, resource, profile and owner. A replayed code revokes the grant it created.
- The `resource` parameter is required and must be the canonical `<origin>/api/mcp` (uppercase scheme/host accepted); anything else is `invalid_target`. The resource server rejects any token whose grant names another audience.
- Access tokens (`pfa_…`) live 10 minutes. Refresh tokens (`pfr_…`) are single use and rotated on every refresh; reusing a rotated refresh token revokes the whole grant. A grant lives at most 24 hours and never beyond the research profile's expiry; for a smart account also never beyond the consenting browser session (at most 2 hours). Codes and tokens are stored only as SHA-256 hashes.
- Each MCP exchange re-checks the token, grant, profile, chain and audience, and for an ERC-1271 owner re-validates the consenting session's signature against the account contract's current state. A failed revalidation revokes the owner's grants (as it already revokes keys and sessions). Disabling a profile's access keys or revoking the profile ends its grants immediately. Each grant has its own 30-request/minute budget.
- Rate limits (hashed subjects, migration 0008 table): registration 10/min per client IP, token 60/min per client IP, consent decisions 30/min per owner. Revocation is never rate-limited.

**Deviations and gaps (recorded, not hidden).** All authorization server endpoints MUST be HTTPS: the app enforces an https origin except for `http://localhost`/`127.0.0.1`, which only the disposable tests use. Only one scope exists (`prigenfi.research`); `offline_access` is accepted and ignored, refresh tokens are always issued. There is no OIDC discovery document (RFC 8414 alone satisfies the spec). There is no CORS on the token endpoint, so browser-based MCP clients cannot complete the flow; native hosts can. The owner cannot yet list or revoke individual OAuth clients in the UI; disabling the profile's access keys or revoking the profile does it. CIMD was tested only with unit tests (the integration suite cannot host a public https metadata document). The authorization endpoint does not support `prompt`, `request` objects, PAR or DPoP.
