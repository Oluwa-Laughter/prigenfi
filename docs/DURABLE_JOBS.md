# Durable jobs, chain reconciliation and owner notifications

Built on December 7–8, 2026 (Master C Build 3). Migration `0009_durable_jobs_notifications.sql`. Monitoring and notification only: nothing here signs, sends, approves or executes, and nothing stores an amount.

## Job runner

`apps/web/src/lib/jobs/runner.ts` is a Postgres queue (`prigenfi_jobs`).

- **Claiming.** Workers claim due jobs with `FOR UPDATE SKIP LOCKED` under a 120 s lease. Any number of workers can run at once (`pnpm worker`, the cron trigger, or both).
- **Lease rules.** Completion and failure count only while the worker still holds its lease. A worker that loses its lease gets `lost`, and its late result is discarded.
- **Retries.** A failure is retried with exponential backoff: 30 s × 2^(n−1), capped at 1 h, plus up to 20 % jitter. After `max_attempts` the job is dead-lettered (`status='dead'`) and kept for inspection.
- **Lease expiry.** A lease that expires on the last allowed attempt is dead-lettered as `LEASE_EXPIRED`.
- **Idempotency.** Every job has a unique `dedupe_key`. Periodic jobs use one key per time bucket, so overlapping triggers enqueue each one once.
- **Stored errors.** Only short uppercase codes are stored, never exception text, URLs or response bodies. Succeeded jobs are pruned after 7 days.

| Job                  | Cadence  | What it does                                                                                                                                                                                                                                                                                                                           |
| -------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `proposal-sweep`     | 1 min    | Expires due pending/approved proposals for every owner. Runs under the same owner lock and writes the same `system` audit rows as request-time expiry. Raises "new proposal" and "decision/approval expiring within 24 h" notifications.                                                                                               |
| `evidence-reconcile` | 1 min    | Re-reads each owner-linked Sepolia transaction: its canonical block, confirmations, finality (the node's `finalized` tag, else 64 blocks) and reorgs (`packages/shared/src/tx-reconciliation.ts`). For deposit joins it also reads the batch state, raising "batch finalized" and "keeper late" (still open 6 h after the join block). |
| `vault-health`       | 10 min   | Runs the pinned live vault check. Records each vault's deposit pause state, and notifies owners who use a vault when its deposits become paused.                                                                                                                                                                                       |
| `research-freshness` | 10 min   | Flags open proposals whose newest research reference is older than 24 h (shown on the owner home).                                                                                                                                                                                                                                     |
| `prigenfi-agent`     | 15 min   | Runs PrigenFi's own rule-based agent for owners who turned it on (see `AGENT_ORCHESTRATION.md`). Without a vault reading or a price it suggests nothing.                                                                                                                                                                               |
| `webhook-delivery`   | on event | Signs and POSTs one notification to the owner's webhook. Up to 6 attempts, then the notification is marked `failed`.                                                                                                                                                                                                                   |

Without `SEPOLIA_RPC_URL` (https), `evidence-reconcile` and `vault-health` succeed with the result `unavailable:…` and store no guessed state.

### Running it

- **`pnpm worker`** runs a tick every 15 s until SIGINT or SIGTERM. **`pnpm worker --once`** runs one tick. Both need the same server env as the app (`PRIGENFI_DATABASE_URL`, …) and print counts only.
- **`GET` or `POST /api/jobs/run`** with `Authorization: Bearer <PRIGENFI_JOBS_SECRET or CRON_SECRET>` (32+ characters) runs one bounded tick: up to 25 jobs, 45 s. This is the shape a Vercel cron or Vercel Schedules HTTP call sends. Without a secret the trigger returns 503; with a wrong one, 401. No schedule is committed: choosing the host and cadence is an owner decision.

## Chain reconciliation

`reconcileTransaction` trusts a receipt only when its block hash is the canonical hash at its height. The statuses mean:

- `missing`: the transaction has never been seen in a block.
- `reorged`: it was seen in a block that is no longer canonical, and has not been re-included yet.
- `failed`: it reverted.
- `confirmed` / `final`: it is in a canonical block, not yet or already final.

Every check that sees the transaction leave its previous block increments `reorg_count`. Evidence rows stay append-only; their current position lives in `prigenfi_evidence_reconciliation`.

## Notifications

There are five event kinds: `proposal-new`, `approval-expiring`, `batch-finalized`, `keeper-late` and `vault-paused`. Each is stored once per owner and event in `prigenfi_notifications`, and the payload holds identifiers and states only. A database CHECK and a code guard both refuse amount, calldata or secret keys.

- **In-app.** The center is on `/activity` (`GET`/`POST /api/notifications`; mark ids or all read). The unread count is shown on `/dashboard`.
- **Webhook.** One per owner and chain, set on `/activity`.
  - **URL rules:** https only, no credentials or fragment. Public addresses are checked at connect time after DNS resolution; no redirects; 5 s timeout. Loopback http is allowed only while the app itself runs on localhost (tests).
  - **Secret:** generated server-side, shown **once**, and stored AES-256-GCM encrypted under `PRIGENFI_AUTH_PROOF_KEY` with owner + chain as associated data. Replacing the URL rotates the secret. Only notifications created after registration are sent.
  - **Signature:** the `x-prigenfi-signature` header carries `t=<unix>,v1=<hex HMAC-SHA256(secret, "t.rawBody")>`. Receivers should reject timestamps outside 5 minutes. `verifyWebhookSignature` in `apps/web/src/lib/jobs/policy.ts` is the reference implementation.
- **Email.** Not implemented. No provider has been chosen (an owner decision), and owners are wallets with no stored email address. The UI says "unavailable".

## Owner pages

- `/activity` lists the owner's append-only proposal decisions and linked transactions, each with its reconciled chain status, confirmations, reorgs seen and batch state. It also holds the notification center and webhook settings.
- `/dashboard` "Needs your attention" shows:
  - proposals awaiting a decision, approved, or expiring;
  - unread notifications;
  - linked transactions by chain status;
  - joined batches still open;
  - paused vaults the owner uses;
  - proposals with stale research.
- Both pages show data only while the session's owner matches the connected wallet and chain. Otherwise they say connect, sign in or unavailable, and never show sample data.

## Evidence and limits

- **Tests:**
  - `tests/jobs-policy.test.ts` (13 unit tests);
  - `tests/tx-reconciliation-local.test.ts`: a real reorg on a private Anvil via `anvil_snapshot`/`anvil_revert`, with the same signed transaction re-broadcast;
  - `pnpm test:jobs`: Postgres plus the Next.js server, two owners over real SIWE sessions, a local webhook receiver, and injected chain/vault readers;
  - `tests/browser/activity.spec.ts`, at 7 widths, signed out and signed in.
- **Not proven:**
  - reconciliation and batch reads against live Sepolia (the CI server has no Sepolia RPC);
  - the Sepolia `finalized` tag behaviour in production;
  - delivery to a real public webhook endpoint;
  - any hosted cron.
- Batch tracking covers only joins linked as proposal evidence. Batch refs saved only in a browser stay private to that browser and are not tracked server-side, by design.
