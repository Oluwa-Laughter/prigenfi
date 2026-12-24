# Audit package

For an external security reviewer. Written 2026-12-24 by reading the repository at
commit `f4153f3`. Check claims against the code before relying on them.

**Nothing in PrigenFi has been independently audited.** It is testnet-only
software. It is not hosted, and it is not production-ready.

## 1. System overview

PrigenFi lets a wallet owner give an AI agent narrow research access. The agent
reads public market data and can put a typed **proposal** in front of the owner.
The owner approves or rejects it. Approval records agreement only: it is not a
signature, a transaction or permission to move funds.

The one path that moves assets is the owner's own wallet in the browser:
shielding Zama Sepolia test tokens and depositing into, claiming from and
redeeming from Zama confidential vaults. The server never signs or sends a
transaction and never receives an amount. The owner may link a transaction hash
to an approved proposal; the server checks the receipt and stores public facts.

The backend is one Next.js app (`apps/web`) with PostgreSQL. A job runner expires
proposals, re-reads linked transactions and vault state, sends notifications and
optionally runs a rule-based drafting agent (no AI model). `services/api` is a
separate, unauthenticated, public-metadata service.

The smart-account contracts in `contracts/src/accounts/` are prototypes. No web
or MCP path uses them.

## 2. Trust boundaries

| Boundary                                | What crosses it                                               | Main assumption to test                                                                                                                                                                                            |
| --------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Browser wallet ↔ web app                | SIWE message and signature; owner-signed transactions         | The server trusts only a verified signature, never a connected address                                                                                                                                             |
| Browser ↔ Next.js API                   | Session cookie, JSON bodies                                   | Writes require the exact `Origin`; owner comes from the session row                                                                                                                                                |
| Next.js API / worker ↔ PostgreSQL       | All owner state; hashed tokens; AES-256-GCM encrypted secrets | Every query is scoped to owner and chain                                                                                                                                                                           |
| Job worker and `/api/jobs/run`          | Cron bearer secret, chain reads, outbound webhooks            | Jobs never sign; payloads hold no amounts                                                                                                                                                                          |
| Worker → owner webhook URL              | HMAC-signed POST                                              | Owner-supplied URL must not reach private networks                                                                                                                                                                 |
| MCP host ↔ hosted `/api/mcp` (opt-in)   | `prf_` key or `pfa_` OAuth token                              | Re-checked against Postgres on every POST                                                                                                                                                                          |
| MCP host ↔ `/api/mcp/public` (opt-in)   | No credential                                                 | Read-only research; one global quota                                                                                                                                                                               |
| MCP host ↔ local stdio server           | Local process                                                 | No credentials, signing or persistence                                                                                                                                                                             |
| OAuth client ↔ authorization server     | Registration, codes, tokens, client metadata URL              | Public clients, PKCE S256, one profile per grant                                                                                                                                                                   |
| Browser ↔ Zama relayer and key bucket   | Encrypted inputs, decryption permits                          | Plaintext stays in the browser. SDK and Zama protocol are trusted dependencies                                                                                                                                     |
| Server and browser ↔ Sepolia RPC        | Signature checks, receipts, vault state                       | The RPC can lie or be stale. Public RPC defaults apply to the browser and `/api/confidential-venue`; server-side vault checks and evidence require `SEPOLIA_RPC_URL`, and sign-in requires `PRIGENFI_AUTH_RPC_URL` |
| Server → DEX Screener and GeckoTerminal | Public search terms and pool ids                              | Untrusted data; never authority (`packages/shared/src/market-research.ts`, `market-history.ts`). The browser does not contact GeckoTerminal                                                                        |

## 3. In scope

### 3.1 Solidity (`contracts/src`)

| File                                                           | Status                                                                                                              |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `contracts/src/AgentVault.sol`                                 | Dev-only public ERC-20 transfer vault; immutable; refuses chains other than 31337 and 11155111. No product UI       |
| `contracts/src/VaultFactory.sol`                               | Dev-only factory for the above                                                                                      |
| `contracts/src/MockUSD.sol`                                    | Local test token; chain 31337 only                                                                                  |
| `contracts/src/AgentSafetyPolicy.sol`                          | UUPS research-policy registry; non-custodial; always reports execution denied; attached to nothing                  |
| `contracts/src/accounts/PrigenAccountPrototype.sol`            | Anvil-only prototype (v0.1)                                                                                         |
| `contracts/src/accounts/PrigenAgileAccountPrototype.sol`       | Anvil-only prototype (v0.2, ERC-7913 rotatable signers)                                                             |
| `contracts/src/accounts/PrigenRecoverableAccountPrototype.sol` | Anvil-only prototype (v0.3, time-delayed guardian recovery)                                                         |
| `contracts/src/accounts/PrigenAccountFactory.sol`              | Anvil-only CREATE2 factory                                                                                          |
| `contracts/src/accounts/PrigenAccountPolicyHook.sol`           | Anvil-only account-wide executor policy                                                                             |
| `contracts/src/accounts/SessionCallExecutor.sol`               | Anvil-only session module; no amount limits                                                                         |
| `contracts/src/accounts/ConfidentialVaultDepositExecutor.sol`  | Encrypted per-period deposit budget. **Tested on local FHEVM mocks only**; not proven against real Sepolia batchers |

Design notes: `docs/SMART_ACCOUNT_ARCHITECTURE.md`,
`docs/AGENT_EXECUTION_BUDGET.md`, `docs/SECURITY_AND_UPGRADES.md`. Tests are in
`contracts/test/`; fixtures in `contracts/test/helpers/`. Zama's deployed
contracts are not in scope.

### 3.2 Sign-in, sessions and rate limits

- Routes: `apps/web/src/app/api/auth/{challenge,verify,session,logout}/route.ts`
- `apps/web/src/lib/agent-accounts/session.ts` (sessions, ERC-1271 revalidation)
- `apps/web/src/lib/agent-accounts/authority-proof.ts` (encrypted ERC-1271 proof)
- `apps/web/src/lib/agent-accounts/{config,http,policy,db,rate-limit}.ts`

As coded: challenges last 5 minutes and are single use; at most 6 per address per
15 minutes; sessions last 2 hours; the cookie is HttpOnly, SameSite=Strict and
Secure on https; only the token's SHA-256 is stored. Rate limits are per-minute
fixed windows in Postgres with hashed subjects. Sign-in and OAuth
register/token limits are keyed on `x-real-ip`, then `x-forwarded-for`.

### 3.3 Owner APIs

- Profiles: `apps/web/src/app/api/agents/route.ts`, `agents/[id]/route.ts`,
  `agents/[id]/access-key/route.ts`, `agents/[id]/identity-key/route.ts`
- `apps/web/src/lib/agent-accounts/identity-keys.ts`,
  `packages/shared/src/agent-provenance.ts` (ML-DSA-65 verify only)
- `apps/web/src/app/api/watchlist/route.ts`, `workspace/overview/route.ts`,
  `activity/route.ts`, `activity/timeline/route.ts`, `notifications/route.ts`

### 3.4 MCP

- Hosted: `apps/web/src/app/api/mcp/route.ts` (14 tools in
  `apps/web/src/lib/agent-accounts/scoped-mcp-server.ts`, key checks in `mcp.ts`)
- Public: `apps/web/src/app/api/mcp/public/route.ts` (5 tools in
  `public-mcp-server.ts`, quota in `public-mcp.ts`)
- Discovery: `apps/web/src/app/api/mcp/connect/route.ts`
- Local stdio: `services/mcp-server/src/research-stdio.ts` and `index.ts`
  (15 tools). `stdio.ts` is the developer server; vault tools register only with
  `PRIGENFI_MCP_DEV_TOOLS=1` on Anvil

As coded: `prf_` keys live at most 24 hours (less for smart wallets), 30 requests
per minute, 5 issuances per hour. Both hosted flags are off by default.

### 3.5 OAuth 2.1 (opt-in)

- `apps/web/src/app/api/oauth/{register,authorize,token,revoke}/route.ts`
- `apps/web/src/app/oauth/authorize/page.tsx`,
  `apps/web/src/components/oauth-consent-form.tsx`
- `apps/web/src/app/.well-known/oauth-authorization-server/route.ts`,
  `.well-known/oauth-protected-resource/api/mcp/route.ts`
- `apps/web/src/lib/agent-accounts/{oauth,oauth-policy,oauth-http}.ts`

Codes last 60 seconds, access tokens 10 minutes, grants at most 24 hours.
Requires both `PRIGENFI_MCP_HTTP_ENABLED` and `PRIGENFI_MCP_OAUTH_ENABLED`.

### 3.6 Proposals, evidence and owner controls

- `apps/web/src/app/api/proposals/route.ts`, `[id]/route.ts`,
  `[id]/decision/route.ts`, `[id]/evidence/route.ts`
- `apps/web/src/lib/agent-accounts/proposals.ts`
- `packages/shared/src/{strategy-proposals,proposal-evidence,owner-mandate}.ts`
- `apps/web/src/app/api/owner-controls/route.ts`,
  `apps/web/src/lib/agent-accounts/owner-controls.ts` (mandate, pause, agent)
- `apps/web/src/lib/jobs/prigenfi-agent.ts`, `packages/shared/src/runtime-agent.ts`
- In-browser signing: `apps/web/src/components/vaults/`,
  `apps/web/src/components/zama-scope.tsx`,
  `apps/web/src/lib/vault-batch-refs.ts`, `packages/zama`

### 3.7 Jobs, webhooks and health

- `apps/web/src/lib/jobs/{runner,worker,handlers,policy,notifications,webhook-secret}.ts`
- `apps/web/src/app/api/jobs/run/route.ts`,
  `apps/web/src/app/api/notifications/webhook/route.ts`, `scripts/worker.ts`
- `packages/shared/src/tx-reconciliation.ts`
- `apps/web/src/app/api/health/route.ts`, `health/ready/route.ts`,
  `apps/web/src/lib/observability/{health,log}.ts`

### 3.8 Public unauthenticated routes

`apps/web/src/app/api/markets/route.ts`, `markets/history/route.ts`,
`confidential-vaults/route.ts`, `confidential-venue/route.ts`, and
`services/api/src/`. The `apps/web` routes have caching but no Postgres rate
limit.

### 3.9 Migrations (`infra/migrations`)

Applied by hand with `scripts/migrate-agent-accounts.ts`
(`pnpm db:agents:migrate`), never from a web request.

- `0001_agent_research_accounts.sql`
- `0002_agent_mcp_keys.sql`
- `0003_public_research_mcp_quota.sql`
- `0004_owner_market_watchlist.sql`
- `0005_erc1271_session_authority.sql` (invalidates older sessions and keys)
- `0006_owner_strategy_proposals.sql` (append-only decision trail)
- `0007_strategy_proposal_evidence.sql` (append-only evidence)
- `0008_owner_api_rate_limits.sql`
- `0009_durable_jobs_notifications.sql`
- `0010_mcp_oauth.sql`
- `0011_agent_quantum_identity.sql`
- `0012_owner_mandates_and_pause.sql`
- `0013_prigenfi_agent.sql`
- `0014_worker_heartbeats.sql`
- `0015_watchlist_pool_ids.sql`

The script's final check names 26 tables. It does not name
`prigenfi_strategy_proposal_evidence`, the 27th.

### 3.10 CSP and security headers

`apps/web/next.config.ts` sets CSP, HSTS, Permissions-Policy, nosniff,
Referrer-Policy, X-Frame-Options and COOP/COEP/CORP on all paths. The CSP allows
`'unsafe-inline'` scripts and styles, `'wasm-unsafe-eval'` and `blob:` scripts;
`'unsafe-eval'` only in development. Test: `tests/security-headers.test.ts`.

## 4. Build and test

Node from `.node-version` (`package.json` allows 22.14 up to 26), pnpm 10.34.6,
Foundry v1.8.1, solc 0.8.30.

```bash
pnpm install --frozen-lockfile
pnpm contracts:build
pnpm typecheck && pnpm lint && pnpm format:check
pnpm env:check --all
pnpm licenses:check
pnpm verify:swap:source
forge fmt --root contracts --check
pnpm test:contracts
pnpm test
```

Local chain integration:

```bash
anvil --silent &
pnpm local:deploy
LOCAL_INTEGRATION=1 pnpm test
```

Postgres suites. Use a **disposable** PostgreSQL 16 database and Anvil. Set the
environment as in the `env:` block of `.github/workflows/ci.yml` (those values
are throwaway CI values), plus a fresh
`PRIGENFI_AUTH_PROOF_KEY` (`openssl rand -hex 32`). Set `SEPOLIA_RPC_URL=""` so
an `apps/web/.env.local` value is not picked up.

```bash
pnpm db:agents:migrate
pnpm build
node apps/web/node_modules/next/dist/bin/next start apps/web --hostname 127.0.0.1 --port 3000 &
pnpm test:agent-accounts
pnpm test:profile-mcp
pnpm test:proposals
pnpm test:mcp-oauth
pnpm test:jobs
pnpm test:owner-controls
```

Browser suite (after `pnpm build`; configuration in `playwright.config.ts`):

```bash
pnpm exec playwright install chromium
pnpm test:browser
```

Slither is configured in `scripts/security-scan.py`; there is no
`slither.config.json`. CI installs it this way:

```bash
python3 -m venv .venv
.venv/bin/pip install slither-analyzer==0.11.6 crytic-compile==0.4.2
.venv/bin/solc-select install 0.8.30
python3 scripts/security-scan.py
```

`PRIGENFI_SLITHER_SOLC` can point to another solc binary. The script fails on any
finding outside its `is_triaged` list, so read that list as part of the review.
Its targets **do not include `AgentSafetyPolicy.sol`**.

CI also runs Gitleaks over the history (`.gitleaks.toml`, `.gitleaksignore`).

## 5. Known limitations and non-claims

- Nothing is audited. No contract, library composition or server component.
- **Execution is not implemented.** API and MCP responses and policy gates report
  `executionAllowed: false`. There are no fills, positions, accounting or P&L.
- **Not quantum-safe.** Ethereum transactions and Zama attestations are ECDSA.
  ML-DSA signatures on proposals show origin only. See
  `docs/POST_QUANTUM_READINESS.md`.
- No verified confidential swap venue: no RFQ ABI, pair, order or settlement.
- No PrigenFi contract is deployed on a public chain by this repository's record.
- The smart-account deny-lists are not exhaustive. `SessionCallExecutor` has no
  amount limits. The policy hook does not inspect fallback handlers.
- The deposit executor's budget books the requested amount after clamping, not
  the amount the batcher actually pulled.
- A deposit evidence record shows that an event happened, not how much moved.
- There is no email, no hosted deployment and no production monitoring.
- MCP OAuth has no security review. There is no per-grant revocation screen.
- Legal pages are unreviewed drafts.

## 6. Questions for reviewers

### Sign-in and sessions

1. Can a smart wallet be classified as an EOA, so that revalidation is skipped
   (`auth/verify`)? Consider EIP-7702 and counterfactual accounts.
2. Does ERC-1271 revalidation revoke every dependent session, key, code and grant
   when the signer changes? What happens during an RPC outage or a race with a
   new sign-in?
3. Can someone block an owner's sign-in by requesting 6 challenges for their
   address?
4. EOA-issued keys and grants are not tied to the browser session, so they
   survive logout. Is that clear and acceptable?

### Rate limits

5. Can IP-keyed limits be bypassed by spoofing `x-real-ip` or `x-forwarded-for`
   on a host that does not overwrite them? Can clients with neither header
   exhaust the shared `unknown` bucket?
6. Can the unlimited public routes, or the single global public MCP quota, be
   used to deny service or burn upstream quota?

### OAuth and hosted MCP

7. Is every token bound to its audience, client, profile, owner and chain on each
   use? Are code replay and refresh reuse handled under concurrency?
8. `/oauth/authorize` fetches a client metadata URL before it checks for a
   session, with no rate limit. Is the SSRF guard (`isPublicAddress`, connect-time
   lookup, IPv6 forms) sufficient, and can the fetch or its cache be abused?
9. Can a hosted tool reach another owner's data, or a market outside the
   profile's scope before the upstream call?

### Webhooks, jobs and logs

10. Can a webhook URL reach an internal service (DNS rebinding, IPv6, IP
    literals)? Check the HMAC scheme and the receiver-side replay window.
11. Can two workers run the same job with effect, or a slow job outlive its
    120-second lease? A tick may claim several jobs before running them.
12. The log redactor's credential pattern (`lib/observability/log.ts`) lists
    `prf`, `pfw`, `pfo`, `pfr` and `pfc`, but **not `pfa`**. A `pfa_` access token
    passed as a plain string is not redacted (checked 2026-12-24). We found this
    while writing this package; it is not fixed. Can one reach a log line?

### Proposals and evidence

13. Can a forged or unrelated receipt be accepted as evidence? The claim step
    does not require the owner as sender, and encrypted transfers may be zero.
14. Uniqueness is per proposal. Can one transaction be linked to several
    approved proposals for the same vault, and does that matter?
15. Are pause, mandate, pending limit and idempotency enforced under races?

### Contracts

16. Deposit executor: can an agent exceed the encrypted budget across period
    rolls, re-entry, several sessions for one batcher, or reused handles? Are the
    ACL grants minimal? Is the outcome really hidden?
17. Will the real Zama batcher accept the empty-proof input and transient ACL
    that the mocks accept? What is the real FHE operation cost?
18. Can an executor get around `PrigenAccountPolicyHook` through calldata
    decoding, a fallback handler, a non-standard selector or a module probe?
19. Recovery: can guardian signatures be replayed, or a recovery leave sessions
    or modules under an attacker's control?
20. `AgentSafetyPolicy`: check upgrade scheduling, storage layout and initializer
    protection.

## 7. Existing evidence

None of this is an independent audit.

- `docs/BUILD_STATUS.md`, sections:
  - "Master C Build 1: hygiene" (rate limits, headers)
  - "Master C Build 2: in-app confidential vault flow"
  - "Master C Build 4 (subagent C4)" (hook, recovery, factory, executor)
  - "Master C Build 6 (subagent C6)" (OAuth)
  - "Master C Build 3: durable jobs, chain reconciliation, notifications"
  - "December 23, 2026" entries (agent identity, mandate and pause, agent)
  - "December 23–24, 2026 — Master D Phases 2–4" (latest live Sepolia run)
  - "December 24, 2026 — market data fixes and honest charts"
- `docs/security/REVIEW.md` and `docs/security/THREAT_MODEL.md`: the first
  milestone (`AgentVault`). **Out of date**: they say there is no backend, OAuth
  or account module.
- `docs/SECURITY.md`: **partly out of date** (says no remote MCP or private
  backend endpoints).
- `docs/SECURITY_AND_UPGRADES.md`: upgrade design and vault budget. It still
  mentions a vault owner UI that has been removed.
- `docs/SECURITY_SCANNER_REVIEW.md`: Gitleaks false-positive review.
- `docs/evidence/`: Slither summary (early contracts only), venue and registry
  checks, EntryPoint v0.8.0 verification.
- `docs/CONFIDENTIAL_VAULTS.md`, `docs/ZAMA_INTEGRATION.md`: Sepolia runs.

The latest entries in `docs/BUILD_STATUS.md` record that Slither and the contract
tests were not run locally for those changes, because no contract changed. Run
them yourself.
