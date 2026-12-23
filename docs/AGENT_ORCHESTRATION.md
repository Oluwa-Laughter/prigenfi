# Agent orchestration: research → proposal → policy → owner decision → owner-signed execution

This is roadmap milestone 4. It connects agent research to an explicit owner decision. **No step gives an agent execution authority**, and the last step (the owner signing a deposit in their own wallet) is not built yet.

## The flow

1. **Research.** The agent host uses public research tools (`market_search`, `market_pair_lookup`, `market_integrity_assess`, or the `research_*` tools of a hosted profile) and the read-only vault tools `confidential_vault_catalog` and `confidential_vault_status`. The catalog comes from the pinned, hash-checked Zama registry snapshot. Live status runs only when the server has its own `SEPOLIA_RPC_URL`. Without it the status is `unavailable`, and there is no public RPC fallback.
2. **Proposal.** The agent calls `agent_strategy_propose` with a typed proposal (`@prigenfi/shared/strategy-proposals`):
   - `research-only`: a market category, title, rationale, research references, expiry.
   - `confidential-vault-deposit`: chain `11155111`, a vault id from `deriveConfidentialVaultCatalog`, the vault's confidential asset, title, rationale, research references, all four vault risk notes acknowledged, a coarse `sizingHint` (`small` ≈ up to 5% of the portfolio, `medium` ≈ up to 15%), expiry.
   - Every research reference has a source, an https URL, an `observedAt` time and a summary.
   - There is **no amount field**. Strict schemas reject unknown keys such as `amount`, `calldata` or `signature`. Free text that looks like a money amount, calldata, a signature or key material is also rejected (heuristic defence in depth). The owner enters an amount only at signing time, in their own browser. It is never stored server-side or sent to MCP.
3. **Policy.** `evaluateStrategyProposal` is pure. Its inputs are the draft, the time, the pinned catalog and the live vault status. It checks:
   - catalog membership and that the confidential asset matches the vault;
   - chain `11155111`;
   - expiry between five minutes and seven days;
   - research freshness (every reference observed within 24 hours, none in the future);
   - acknowledgement of all vault risk notes;
   - live status: missing or unavailable → `VAULT_STATUS_UNAVAILABLE`; inconsistent → `VAULT_STATUS_INCONSISTENT`; no open deposit batch → `VAULT_NOT_ACCEPTING_DEPOSITS`;
   - `publicFallback: true` → `PUBLIC_FALLBACK_FORBIDDEN`.

   Any blocking finding refuses the proposal. Every result has `executionAllowed:false`.

4. **Owner decision.**
   - Over **local stdio**, `agent_strategy_propose` returns the evaluation as a **draft only**. Nothing is stored, because stdio has no owner identity.
   - Over the **hosted owner-scoped endpoint** (`POST /api/mcp`, bearer key of one research profile), an acceptable proposal is stored as `pending` for the owner of that profile. The owner comes from the database row behind the key, never from tool input. Research-only proposals must use one of the profile's markets. Deposit proposals need the profile's `defi` market.
   - The owner reviews proposals in the `/agents` inbox and approves or rejects them. `GET /api/proposals`, `GET /api/proposals/:id` and `POST /api/proposals/:id/decision` all require the live SIWE/ERC-1271 session, and writes require the exact app Origin.
   - **Approved means only that the owner agreed.** It is not a signature, not a transaction and not permission for an agent to move funds. The UI says so, and on approval of a deposit it shows the next step: "you will sign the deposit yourself in your wallet; nothing has been sent".
   - The owner can withdraw an approval. The agent can read the decision with `agent_proposal_status`, or page through its own proposals with `proposal_list` (cursor-based), for its own proposals only.
5. **Owner-signed execution (outside the app).** The browser deposit flow is not built. The owner signs the confidential deposit (operator grant, then the encrypted batcher join) in their own wallet. Today that means `scripts/zama-owner-session.ts vault-deposit`, which drives the official SDK and hands every signature and transaction to the owner. PrigenFi's server never builds, requests or sends the transaction.
6. **Transaction evidence (migration 0007).** After signing, the owner links each transaction hash to the approved proposal with `POST /api/proposals/:id/evidence` (step `operator-grant`, `deposit-join` or `claim`), or with the inbox's "Link transaction" form.
   - The request needs the live owner session and the exact Origin.
   - The proposal must be an **approved** deposit proposal of that owner, on Sepolia.
   - The server fetches the receipt from its own `SEPOLIA_RPC_URL` and verifies it with `verifyDepositEvidence` (`@prigenfi/shared/proposal-evidence`). The transaction must have succeeded and been mined after the approval. Grants and joins must be sent by the owner to this vault's confidential asset or deposit batcher, with `OperatorSet` or `Joined(batchId, owner)`. A claim (often a keeper's multicall) must move this vault's shares from its deposit batcher to the owner.
   - Only public facts are stored: step, hash, block, target and batch id. Amounts are never read. An unknown or pending hash returns `RECEIPT_UNAVAILABLE` and stores nothing.

## Storage (migrations 0006 and 0007)

- `prigenfi_strategy_proposals`: owner address and chain, agent profile, kind, validated proposal JSON, policy snapshot (findings, vault, live status at proposal time), status `pending | approved | rejected | expired | withdrawn`, expiry and decision time.
  - `UNIQUE (agent_id, idempotency_key)`: retrying the same key with the same content replays; the same key with different content returns `IDEMPOTENCY_CONFLICT`.
  - A check constraint refuses top-level `amount`, `calldata`, `signature` and similar keys.
  - At most 20 live pending proposals per agent profile.
- `prigenfi_strategy_proposal_decisions`: append-only trail (`proposed`, `approved`, `rejected`, `withdrawn` and system `expired`), with per-proposal owner idempotency keys. Triggers refuse `UPDATE`, `DELETE` and `TRUNCATE`.
- Expiry is applied atomically on read and decision. Due `pending` or `approved` rows become `expired` and get a `system` audit row.

- `prigenfi_strategy_proposal_evidence` (migration 0007): verified owner transaction facts.
  - Constraints: `chain_id = 11155111` and a lowercase 32-byte hash, with `UNIQUE (proposal_id, tx_hash)` and `UNIQUE (proposal_id, idempotency_key)`.
  - It has no amount, calldata or signature column.
  - Append-only, using the same triggers as the decision trail.

Apply them with `pnpm db:agents:migrate`, never from a web request.

## Evidence

- `tests/strategy-proposals.test.ts`: schema and policy negatives (amounts, calldata, signatures, markup, http and credentialed URLs, unknown kinds, wrong chain, unknown vault, wrong asset, missing risk acknowledgements, unavailable, inconsistent or closed vault, expiry windows, stale or future research, public fallback) and the allowed owner transitions.
- `tests/confidential-vault-status.test.ts`: there is no public RPC fallback and the URL never appears in output.
- `tests/mcp.test.ts`: real stdio client. 15 tools; vault status unavailable without an RPC; drafts never persisted; smuggled amounts rejected; no tool output contains an amount field or calldata-like hex.
- `pnpm test:proposals` (`scripts/verify-proposals.ts`): disposable Anvil + Postgres + `next start`. It covers two-owner isolation for the API and MCP, unauthenticated and cross-origin refusals, idempotent create and decide, conflicts, scope denial, policy refusals, deposit refused without live status, approve, replay, withdraw, reject and expire with the audit trail, the pending cap, database guards (append-only trail, no amount keys) and key revocation.
  - The deposit approval path uses a **labelled fixture** vault status as input to the pure policy, because the disposable server has no Sepolia RPC. That is not a Sepolia observation.
- `tests/browser/proposals-inbox.spec.ts`: 320 to 1440 px, signed out and signed in (approve a deposit, reject research), no overflow, no amount input, and no wallet signing request. No screenshots.
  - After approval, the only input is the transaction-hash field. Linking an Anvil-session hash is refused with a plain-language error.
- `tests/proposal-evidence.test.ts`: receipt shapes from the real Sepolia join, operator grant and Multicall3 keeper claim of 2026-12-07. Wrong chain, reverted, pre-approval, foreign sender, wrong target, a join for another account, another operator, shares paid to someone else and shares from another sender are each rejected. The input schema refuses amounts.
- `pnpm test:proposals` also covers the evidence route:
  - 401, 403, 400 (bad hash, unknown step, smuggled amount) and 404 for another owner;
  - `NOT_A_DEPOSIT` and `WRONG_CHAIN` refusals;
  - database guards: append-only, Sepolia-only.

## Owner mandate and pause (2026-12-23, migration 0012)

On `/settings` the owner can:

- **Set a mandate:** the vaults agents may suggest, the largest sizing hint, the minimum time between suggestions for one vault (across all agents), whether to stop while a joined batch is overdue, and an expiry of 7, 30 or 90 days. It is checked inside the owner's proposal lock, so two agents cannot race past it. Research-only proposals are not limited. Without a mandate, any catalog vault may be suggested, as before. An **expired** mandate refuses deposit proposals until the owner renews or removes it.
- **Pause all agents:** revokes every access key and OAuth grant, voids outstanding authorization codes and closes pending proposals in one transaction. Every MCP request, OAuth step and proposal re-checks the pause. Approved proposals and existing deposits are untouched. **Resuming** revokes again first, so nothing issued around the pause comes back; each agent must be reconnected. Pausing is exempt from rate limits.

Changes are recorded in an append-only trail shown on `/activity`. A mandate only narrows what agents may propose. It holds no amount and is never a budget, approval or spending permission. Local stdio MCP and the anonymous public research endpoint are not tied to an owner, so the pause does not apply to them. Proof: `tests/owner-mandate.test.ts`, `pnpm test:owner-controls`, `tests/browser/owner-controls.spec.ts`.

## PrigenFi's own agent (2026-12-23, migration 0013)

An owner can turn on an agent run by PrigenFi on `/settings`. It is a fixed set of rules on the durable job runner (`prigenfi-agent`, every 15 minutes), **not an AI model**.

- **Starts only when** the owner turns it on, with an active mandate that names at least one vault. It does nothing while the mandate is expired or removed. Pausing turns it off; resuming does not turn it back on.
- **Rules, all required:** the vault is in the mandate; its live Sepolia contracts match the pinned registry and deposits are open; in the deepest USDC/USDT pool on Ethereum of at least $1M that the DEX Screener adapter accepts (standard pool addresses only), both coins are within 1% of the dollar and of each other, so either one slipping stops both; no open proposal, overdue batch or too-recent suggestion for that vault; and no rejection by the owner in the last 7 days. Any missing reading means no suggestion. ctGBP vaults have no price reference, so they are never suggested.
- **Choice:** the vault that has gone longest without a suggestion. It never claims a yield, because PrigenFi has no yield source.
- **Output:** one waiting proposal at a time, always `small`, open for at most 24 hours, through the same policy and mandate checks as every other agent. The switch, pause and mandate are checked again under the owner's lock when the proposal is written.
- **Transparency:** `/settings` shows the last run and the reason for each vault. The proposal says who drafted it and how it was chosen.
- **No credential:** its internal profile cannot get an access key, OAuth grant or identity key.

Proof: `tests/runtime-agent.test.ts`, `pnpm test:owner-controls`, `tests/browser/owner-controls.spec.ts`.

## Still missing

- The in-browser owner-signed deposit flow: shield or encrypt, the batcher join and claim, a fresh live vault check at signing time, and the owner entering the amount in the browser wallet. Today the owner signs outside the app and links the hashes (step 6).
- A live Sepolia vault status in these runs. Deposit proposals through the hosted endpoint are refused until the operator configures `SEPOLIA_RPC_URL`.
- OAuth 2.1 for hosted MCP (still a service-token preview), notifications to the owner, and proposal history beyond the latest 100.
- Durable execution, settlement tracking, accounting and any agent execution authority (milestones 5 and later).
