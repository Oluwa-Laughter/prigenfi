# Launch checklist — public Sepolia testnet preview

Status: **prepared, not launched.** Nothing in this file has been created,
deployed or paid for. Each hosted step needs the owner's explicit yes for that
exact action (see `AGENTS.md`). Mainnet is out of scope: it needs a separate
gate, audit, legal review and Zama's commercial patent licence.

Tick a box only with evidence (a command that ran, a URL that answered), and
record it in `docs/BUILD_STATUS.md`.

## 1. Hosting

- [ ] **Web app:** one Next.js project for `apps/web` (the root `vercel.json`
      also routes `/metadata/*` to `services/api`). Node.js 22 or later.
- [ ] Build command `pnpm build`; install command `pnpm install --frozen-lockfile`.
- [ ] Preview first: a preview URL on the host's own domain. No custom domain
      or DNS change without a separate yes.
- [ ] `PRIGENFI_APP_ORIGIN` equals the exact https origin users open (sign-in
      checks it; a mismatch refuses every login).
- [ ] Security headers and CSP come from `apps/web/next.config.ts`; check them
      on the preview (`curl -sI https://<preview>/ | grep -i content-security`).

## 2. Managed Postgres

- [ ] Managed PostgreSQL 15 or later, region next to the web functions.
- [ ] TLS required: the connection string carries `sslmode=require` (or
      stricter, `verify-full` where the provider publishes a CA).
- [ ] An application role that owns the PrigenFi tables only; no superuser.
- [ ] Use the provider's **pooled** endpoint for the web app, the direct
      endpoint for migrations and `pg_dump`.
- [ ] Automated daily backups with point-in-time recovery switched on.

## 3. Environment variables (names only — never paste values into tickets or chat)

Run `pnpm env:check --file <file>` against a local copy of the hosted values;
it prints status only.

| Name                                                          | Needed for                                                   | Default                |
| ------------------------------------------------------------- | ------------------------------------------------------------ | ---------------------- |
| `PRIGENFI_DATABASE_URL`                                       | everything owner-scoped                                      | none (required)        |
| `PRIGENFI_APP_ORIGIN`                                         | SIWE domain/origin checks                                    | none (required)        |
| `PRIGENFI_AUTH_CHAIN_ID`                                      | sign-in chain; `11155111` for the preview                    | none (required)        |
| `PRIGENFI_AUTH_RPC_URL`                                       | ERC-1271 smart-wallet sign-in checks (https)                 | none (required)        |
| `PRIGENFI_AUTH_PROOF_KEY`                                     | encrypts stored ERC-1271 proofs and webhook secrets (64 hex) | none (required)        |
| `SEPOLIA_RPC_URL`                                             | server vault checks, evidence, jobs, readiness (https)       | unavailable when unset |
| `NEXT_PUBLIC_SEPOLIA_RPC_URL`                                 | browser reads (public; never a keyed URL you mind exposing)  | public RPC             |
| `PRIGENFI_JOBS_SECRET` or `CRON_SECRET`                       | `/api/jobs/run` trigger (32+ chars)                          | trigger returns 503    |
| `PRIGENFI_ERROR_REPORT_URL`                                   | optional error codes to an https endpoint                    | **off**                |
| `PRIGENFI_MCP_HTTP_ENABLED`                                   | hosted owner-scoped MCP                                      | **off**                |
| `PRIGENFI_PUBLIC_MCP_ENABLED`                                 | anonymous public research MCP                                | **off**                |
| `PRIGENFI_MCP_OAUTH_ENABLED`                                  | OAuth 2.1 for hosted MCP                                     | **off**                |
| `PRIGENFI_VENUE_PRIMARY_RPC` / `PRIGENFI_VENUE_SECONDARY_RPC` | venue code-identity quorum                                   | public observers       |

Never set `PRIGENFI_MCP_DEV_TOOLS`, any `*PRIVATE_KEY*`, `MNEMONIC` or
deployer key on a hosted project; `env:check` flags them as dangerous.

## 4. Migrations 0001 → 0015

- [ ] Take a backup first, even on an empty database (it proves the tooling).
- [ ] `PRIGENFI_DATABASE_URL=<direct url> pnpm db:agents:migrate` applies, in
      order: `0001_agent_research_accounts` … `0015_watchlist_pool_ids`
      (15 files in `infra/migrations`). It is idempotent and verifies the
      expected 26 tables and the sign-in chain id at the end.
- [ ] `curl https://<preview>/api/health/ready` reports `database.schema: "current"`.

## 5. Backup and restore (tested, not assumed)

- [ ] `pg_dump --format=custom --no-owner --no-privileges` of the hosted
      database to a file with mode 600, stored outside the repository.
- [ ] Restore into a **new scratch** database:
      `pg_restore --no-owner --no-privileges -d <scratch> <file>`.
- [ ] Compare per-table row counts between source and restore; they must match.
- [ ] Record the date, file name and table count in `BUILD_STATUS.md`
      (never connection strings). Repeat after every migration.
- [ ] The provider's own point-in-time restore has been tried once on a branch
      or copy.

## 6. Worker scheduling

The job runner is idempotent and lease-based; any number of runners is safe.

- [ ] **Preferred on serverless hosting:** a schedule that calls
      `GET /api/jobs/run` with `Authorization: Bearer <PRIGENFI_JOBS_SECRET>`
      every minute (one tick: up to 25 jobs, 45 s). On Vercel this is a
      Schedules/cron entry; no schedule is committed in the repository.
- [ ] **Or** a long-running `pnpm worker` process on any host that can reach
      the database (a tick every 15 s; logs JSON lines).
- [ ] After the first scheduled run, `/api/health/ready` shows
      `worker.status: "ok"` with `lastTickSecondsAgo` under 300.

## 7. Monitoring

- [ ] `GET /api/health` (liveness): `{"status":"ok"}` and nothing else.
- [ ] `GET /api/health/ready` (readiness, cached 10 s): database + schema,
      Sepolia RPC (chain id and latency), job queue (queued, running, dead,
      oldest due) and last worker tick. HTTP 503 only when `down`; `degraded`
      returns 200 so a flaky RPC does not take the site out of rotation. It
      never returns URLs, secrets or error text.
- [ ] An uptime check on `/api/health/ready` every 1–5 minutes that alerts on
      503 or on `"status":"degraded"` for more than 15 minutes.
- [ ] Logs: JSON lines (`event`, `level`, counts, short codes). Amounts,
      tokens, signatures, URLs and full addresses are redacted by
      `apps/web/src/lib/observability/log.ts`.
- [ ] Optional: `PRIGENFI_ERROR_REPORT_URL` to an https collector that accepts
      `{service, event, code, time}`. Off unless set.
- [ ] Dead jobs (`jobQueue.dead > 0`) are reviewed weekly.

## 8. Rollback

- [ ] App: re-promote the previous deployment (instant on Vercel). Keep the
      last known-good deployment URL in the release notes.
- [ ] Database: migrations are additive. Roll the app back first; restore a
      backup only for data damage, into a new database, then switch
      `PRIGENFI_DATABASE_URL`.
- [ ] Emergency stop for agents: owners can pause on `/settings`; operators
      can unset `PRIGENFI_MCP_HTTP_ENABLED` / `PRIGENFI_PUBLIC_MCP_ENABLED` /
      `PRIGENFI_MCP_OAUTH_ENABLED` and redeploy. Stopping the schedule stops
      the PrigenFi agent and all monitoring jobs.
- [ ] Nothing on chain is under PrigenFi's control, so there is no on-chain
      rollback; users keep claim/quit/redeem from their own wallets.

## 9. Off by default at launch

| Feature                          | How it stays off                            | Turning it on needs                       |
| -------------------------------- | ------------------------------------------- | ----------------------------------------- |
| Hosted owner-scoped MCP          | `PRIGENFI_MCP_HTTP_ENABLED` unset           | owner yes + rate limits checked           |
| Public research MCP              | `PRIGENFI_PUBLIC_MCP_ENABLED` unset         | owner yes                                 |
| MCP OAuth 2.1                    | `PRIGENFI_MCP_OAUTH_ENABLED` unset          | owner yes; not security-reviewed          |
| Legacy dev MCP tools             | `PRIGENFI_MCP_DEV_TOOLS` never set          | never on a hosted project                 |
| Error reporting                  | `PRIGENFI_ERROR_REPORT_URL` unset           | owner picks a collector                   |
| PrigenFi agent                   | each owner turns it on in `/settings`       | an active mandate                         |
| Webhooks                         | each owner adds one                         | owner action                              |
| Execution, signing, spend limits | not implemented (`executionAllowed: false`) | smart-account audit, separate approval    |
| Mainnet                          | sign-in chain is 11155111                   | separate gate, audit, legal, Zama licence |
| Email notifications              | no provider                                 | owner picks a provider                    |

## 10. Before announcing the preview

- [ ] Legal pages (`/legal/terms`, `/legal/privacy-policy`,
      `/legal/risk-disclosure`) reviewed by the owner's lawyer; remove the
      DRAFT notice only after that review.
- [ ] `pnpm test:browser` against the preview URL
      (`PLAYWRIGHT_PORT` is local only; use a base-URL override run).
- [ ] One full owner journey on the preview with a test wallet: sign in,
      mandate, agent on, proposal, approve, shield, deposit, claim, redeem.
- [ ] `pnpm verify:vaults` passes against the preview's `SEPOLIA_RPC_URL`.

## Local rehearsal

Run before any hosted step, on the owner's machine, with a fresh database.
Results are recorded in `BUILD_STATUS.md` under the date of the run:
production build, fresh database, migrations 0001–0015, backup, restore into a
second database with matching row counts, one worker tick, `/api/health` and
`/api/health/ready`, and the browser suite.
