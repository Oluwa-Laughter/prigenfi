# Claude Code CLI prompts for local work

Updated 2026-12-05. Run `claude` from the repository root on your own machine and paste one prompt per session. Every prompt assumes the guardrails below; Claude Code also loads `CLAUDE.md` and must follow `AGENTS.md`. See [LOCAL_OPERATOR_RUNBOOK.md](LOCAL_OPERATOR_RUNBOOK.md) for what you must do yourself.

Order: 1 → 2 → 3 can run now. 4 needs your Sepolia test wallet. 5–6 continue Milestone 2. 7 is a product slice. 8 only when you decide to host a preview. 9 → 10 are the confidential vault path (10 uses your Foundry keystore; you sign).

## Guardrails (included in every prompt)

> Follow AGENTS.md and CLAUDE.md. Never ask for, read, print or store private keys, seed phrases, database passwords, provider API keys or `PRIGENFI_AUTH_PROOF_KEY`; do not `cat` `.env*` files — use `pnpm env:check --file apps/web/.env.local`, which prints status only. Never sign, broadcast to a public chain, install a module, approve tokens or deploy publicly unless I explicitly confirm that exact action in this session. No mock balances, fake success, screenshots or videos. Report exactly what ran, what failed and what was skipped; update docs/BUILD_STATUS.md and docs/NEXT_STEPS.md with evidence; commit focused changes to `main` and push only when all checks you ran pass.

---

## Master prompts (recommended)

Instead of pasting prompts one at a time, use **two master prompts**:

- **Master A, the build run, needs no wallet.** Claude works through the phases below in order. It commits and pushes after each phase that passes, and keeps going. It never signs anything, so it can run unattended.
- **Master B, the signing session, needs you present.** It runs prompts 4 and 10. Claude prepares each step and you sign every transaction yourself.

Before starting Master A:

- Start Docker.
- Export `SEPOLIA_RPC_URL`, `PRIGENFI_VENUE_PRIMARY_RPC`, `PRIGENFI_VENUE_SECONDARY_RPC` and `PRIGENFI_ASSESS_SEPOLIA_RPC` in the shell. If they are missing, the Sepolia phase is skipped and recorded.
- Run `claude` from the repository root.

Commits use your own git identity; your `attribution` setting keeps Claude off them. If the session runs out of context or stops, paste the same master prompt again. Claude resumes from `git log` and `docs/BUILD_STATUS.md`.

### Master A — build run

```text
<Guardrails above>
You are running a multi-phase build of PrigenFi. Work through the phases IN ORDER, without waiting for me between phases, unless a STOP rule below applies.

Before starting:
- Read AGENTS.md, CLAUDE.md, docs/NEXT_STEPS.md and the newest section of docs/BUILD_STATUS.md.
- Run `git log --oneline -15`.
- Skip any phase that BUILD_STATUS already records as done for the current main.

For every phase:
- Do the work.
- Run the relevant checks. At minimum: pnpm typecheck, pnpm lint, pnpm format:check, forge fmt --root contracts --check, pnpm test:contracts, and LOCAL_INTEGRATION=1 pnpm test on a fresh `anvil --silent` after pnpm local:deploy. Also pnpm build and pnpm test:browser after any UI change.
- Add a dated BUILD_STATUS section with exact commands, pass/fail counts and anything skipped. Update NEXT_STEPS.
- Make ONE focused commit and push to main.
- Then continue to the next phase.

Commit messages are plain conventional commits with no Co-Authored-By or session lines. Never force-push. If a push is rejected, pull with --no-rebase, re-run the checks, then push again.

STOP and ask me only if:
- an action needs signing, a keystore, a private key, an approval or a public deployment;
- a pinned hash or identity (registry snapshot, ConfidentialSwap implementation, OpenZeppelin audit baseline) changed;
- a check fails twice after a genuine fix attempt;
- a phase would require weakening, skipping or deleting a test.

In every other case, record the problem in BUILD_STATUS and move on to the next phase.

Phase 1, local verification (prompt 1):
- Toolchain check, then install and contracts:build.
- Confirm packages/shared/src/generated has no diff.
- Run the full suite.

Phase 2, Postgres auth backend (prompt 2):
- Run exactly as CI does, with a disposable postgres:16-alpine container.
- Generate .env.local with openssl and never print it.
- Show pnpm env:check output only.
- Run pnpm test:agent-accounts and pnpm test:profile-mcp.

Phase 3, read-only Sepolia evidence (prompts 3 and 9):
- Run pnpm env:check (status only).
- Run pnpm verify:zama, verify:swap:source, verify:swap, verify:swap:quorum (without --write-evidence) and verify:vaults.
- Never print RPC URLs.
- If the RPC variables are missing, record "skipped: no RPC" and continue.

Phase 4, OpenZeppelin diff review (prompt 6):
- Diff v5.6.0 against the pinned 5.6.1, using the official GitHub repository only, for every file inherited by contracts/src/accounts/*. That includes Account, AccountERC7579, AccountERC7579Hooked, ERC7579Utils, AbstractSigner, SignerECDSA, MultiSignerERC7913, ERC7739, ERC7739Utils, EIP712, SignatureChecker, the ERC-7913 verifiers and P256.
- Classify each change.
- Record the result in docs/SMART_ACCOUNT_ARCHITECTURE.md, with an explicit statement that this is not an audit.

Phase 5, real ERC-4337 flow on Anvil (prompt 5, extended):
- Deploy EntryPoint v0.8 from a pinned official artifact and verify its runtime code hash.
- Build and sign real UserOperations with unlocked Anvil accounts or Foundry test keys only.
- Cover PrigenAgileAccountPrototype with an ECDSA signer and with a P-256 signer through ERC7913P256Verifier.
- Replace EntryPoint impersonation in the account tests.
- Add negative tests: wrong signer, replayed nonce, expired session, and a session targeting signer management.

Phase 6, product UI (prompt 7, extended):
- Add the owner permission preview to /agents with a disabled grant control and a plain-language reason.
- Add a read-only "Confidential vaults" panel built from @prigenfi/shared/confidential-vaults. It shows the catalog, the risk notes, and live status only when the server has a Sepolia RPC; otherwise "unavailable", never invented values.
- Browser tests at 320, 360, 390, 430, 768, 1024 and 1440 px, with no screenshots.

When all phases are done or recorded as skipped, give me:
- a per-phase summary (done / skipped / blocked, with the reason);
- the commit hashes;
- the exact owner actions still needed.
```

### Master B — confidential lifecycle with me, plus a background agents/MCP build (v2, 2026-12-06)

Prerequisites:

- Both venue RPCs come from different providers.
- `SEPOLIA_RPC_URL` is set in the root `.env` and in `apps/web/.env.local`.
- Your Foundry keystore test wallet has a little Sepolia ETH.
- Load the variables, then start `claude` from the repository root.

```text
<Guardrails above>
This session has two tracks running at the same time.

TRACK S (signing, with me, in this session): Phases S0–S3 below.
TRACK A (agents + MCP, built by a background subagent): Phase A below.

Start Track A FIRST, then start Phase S0 with me.

=== Track A: background subagent ===
Use the Agent tool to launch ONE subagent, in an isolated git worktree on a local branch named track/agents-mcp. Give it the full text of Phase A and the Guardrails.

Subagent rules:
- It never signs or broadcasts anything.
- It never edits docs/BUILD_STATUS.md or docs/NEXT_STEPS.md. You add those when merging.
- It commits focused commits on its branch only, and never pushes.
- It runs typecheck, lint, format:check, pnpm test:contracts, and LOCAL_INTEGRATION=1 pnpm test on its own fresh Anvil with an ephemeral port. It runs the Postgres tests against its own database name, and pnpm build plus pnpm test:browser on a different port than any server I am using.
- It reports back with: commits, test counts, and anything skipped or blocked.

When it reports:
- Review its whole diff yourself.
- Re-run the full checks in the main checkout.
- Merge with `git merge --no-ff track/agents-mcp` (never force).
- Add BUILD_STATUS/NEXT_STEPS entries.
- Push to main.
- If a check fails, send it back to the subagent with the failure. Do not weaken tests.

Phase A — Milestone 4: agent orchestration and MCP (no execution authority anywhere)

1. Typed strategy proposals in packages/shared (zod, strict):
- Kinds: `research-only`, and `confidential-vault-deposit`. The deposit kind holds: vault id from deriveConfidentialVaultCatalog, chain 11155111, confidential asset, rationale, source-attributed research references, risk notes acknowledged, and an expiry.
- The proposal never contains a plaintext amount. The owner enters the amount only at approval time, in their own browser, and it is never stored server-side or sent to MCP. A proposal may carry only a coarse sizing hint such as `small | medium` as a fraction of portfolio.
- Pure policy evaluation: catalog membership, the live assessment says the vault accepts deposits (passed in as input), chain, expiry, research freshness, and the forbidden-public-fallback rule. It returns findings plus `executionAllowed:false`.

2. Durable proposals:
- Migration 0006: owner-scoped proposals with status `pending | approved | rejected | expired | withdrawn`, an append-only decision audit trail, and idempotency keys.
- API routes under /api/proposals, all authenticated through the existing SIWE/ERC-1271 session.
- Two-user isolation tests.
- "Approved" means only that the owner agreed. It is not execution and not a signature. The UI and API must say so.

3. MCP:
- Read-only tools: `confidential_vault_catalog` and `confidential_vault_status` (status reads only when the server has SEPOLIA_RPC_URL; otherwise it reports unavailable).
- Proposal tools: `agent_strategy_propose`, which validates and returns a draft over local stdio and creates a pending proposal only over the authenticated hosted owner-scoped endpoint, scoped to that owner's agent key. Also `agent_proposal_status`.
- No signing, calldata or execution tools.
- Update the expected tool lists and counts everywhere: scripts/agent-connect.ts, tests, AGENTS.md, README, docs/MCP_INTEGRATION.md, docs/AGENT_CONNECTION.md, docs/REMOTE_AGENT_MCP.md, the skill file and CLAUDE.md.
- Add MCP client tests, including that no tool output contains an amount or calldata.

4. /agents UI:
- A proposals inbox: list, detail, approve/reject, and an expiry display.
- On approve, show the exact next step in plain language: "you will sign the deposit yourself in your wallet; nothing has been sent".
- Browser tests at 320, 360, 390, 430, 768, 1024 and 1440 px. No screenshots.

5. Docs: add docs/AGENT_ORCHESTRATION.md describing the flow research → proposal → policy → owner decision → owner-signed execution, and what is still missing.

=== Track S: with me, in this session ===
Use my Foundry keystore test wallet for every signing step. You never read, decrypt, export or print the keystore or any key, you never pass --private-key, and you never run cast send or cast wallet sign yourself. You print the exact command, I run it and paste the result back (tx hash or signature), and you verify read-only. Record only tx hashes, blocks, batch ids and states. Never record balances, amounts or decrypted values.

Phase S0, preflight (read-only):
- pnpm env:check for the root .env and apps/web/.env.local (status only).
- pnpm verify:swap:quorum. It must pass with two independent operators. If it passes, ask me before re-running with --write-evidence.
- pnpm verify:vaults. Confirm that Steakhouse Confidential Prime USDC accepts deposits.
- Start pnpm dev and confirm the /agents vaults panel shows live status, read through the server; do not invent values.
- Fix the evidence-overwrite problem from NEXT_STEPS item 6 (writes only behind an explicit flag, keep history), with tests.
- Commit and push.

Phase S1, Zama token lifecycle (prompt 4, keystore version), with a small amount:
- mint USDCMock
- approve the exact amount
- shield to cUSDCMock
- user decryption authorization
- decrypt
- confidential transfer to my second test address (I give it)
- unshield and finalize

Plain calls go out as `cast send --account <MY_KEYSTORE> --rpc-url $SEPOLIA_RPC_URL ...`. Steps that need FHE encryption use the installed @zama-fhe/sdk in a small script under scripts/ that outputs calldata or EIP-712 typed data only. Typed data is signed by me with `cast wallet sign --account <MY_KEYSTORE> --data --from-file <file>`. If a step cannot be expressed that way, stop and explain the browser-wallet alternative; never work around it. Verify every receipt and event read-only. Record in docs/ZAMA_INTEGRATION.md. Commit and push.

Phase S2, first confidential vault deposit (prompt 10):
- Use the Steakhouse vault.
- Deposit, then decode Joined and store the BatchRef.
- Track the batch read-only until finalized or canceled. Ask me before preparing any permissionless dispatch, finalize or claim.
- Then claim (or confirm the keeper claimed).
- Then do a small redeem round trip the same way.
- Record in docs/CONFIDENTIAL_VAULTS.md. Commit and push.

Phase S3, end-to-end on Sepolia (once Track A is merged):
- An agent creates a `confidential-vault-deposit` proposal through hosted owner-scoped MCP or the API, with real research references.
- I approve it in /agents and enter the amount locally.
- The app prepares the deposit calls with the SDK prepareDeposit, and I sign them with my keystore.
- Link the tx hashes to the proposal's audit trail as owner-supplied evidence (no amounts).

This is PrigenFi's first research → proposal → approval → confidential execution on testnet. Document it in BUILD_STATUS, then commit and push.

STOP and ask me if:
- anything needs a key, a public deployment, or mainnet;
- a pinned identity or hash changes;
- a check fails twice after a genuine fix attempt;
- a test would have to be weakened.

At the end, give me:
- a per-phase table (done, skipped or blocked, with the reason);
- the commit hashes;
- the tx hashes recorded;
- what remains before a public testnet preview and before mainnet.
```

### Master C — builds 1–3 in this session, build 4 (and later 6) by background subagents (2026-12-07)

Source of truth: `docs/PRODUCT_GAP_MAP.md`.

Before you start:

- Remove any `PRIVATE_KEY` from every `.env` file.
- Export `SEPOLIA_RPC_URL` and the venue RPCs.
- Start Docker.
- Run `claude` from the repository root.

No signing is needed. The only Sepolia steps are read-only. If an in-app check genuinely needs a wallet signature, Claude stops and asks you.

```text
<Guardrails above>
Execute "Master C" against docs/PRODUCT_GAP_MAP.md.

Before starting:
- Read AGENTS.md, CLAUDE.md, docs/PRODUCT_GAP_MAP.md, docs/NEXT_STEPS.md, the newest docs/BUILD_STATUS.md section and `git log --oneline -20`.
- Skip anything BUILD_STATUS already records as done on current main.

Overall rules:
- No private keys anywhere. Signing in tests uses unlocked Anvil accounts or Foundry test scalars only. No public deployment, no mainnet, no real-value transactions.
- executionAllowed stays false everywhere.
- Unavailable data shows as unavailable. No mock balances, invented APY, TVL or P&L.
- Plaintext confidential amounts are never stored server-side, logged, or sent to MCP.

Per build (and per merged subagent branch):
- Run the full checks: pnpm typecheck, lint, format:check, forge fmt --root contracts --check, pnpm test:contracts, LOCAL_INTEGRATION=1 pnpm test on a fresh Anvil after pnpm local:deploy, the three Postgres suites (pnpm test:agent-accounts, pnpm test:profile-mcp, pnpm test:proposals) on a fresh database, and after UI changes pnpm build plus pnpm test:browser at 320, 360, 390, 430, 768, 1024 and 1440 px. No screenshots.
- Add a dated BUILD_STATUS section with exact commands, counts, skips and failures. Update NEXT_STEPS, the PRODUCT_GAP_MAP statuses and the CLAUDE.md "What is real today" table.
- Make focused commits, then push to main. Never force-push.

STOP and ask me only if:
- an action needs a key, a signature, a public deploy or mainnet;
- a pinned hash or identity changed;
- a dependency upgrade changes security-relevant behaviour you cannot verify;
- a check fails twice after a genuine fix;
- a test would have to be weakened.

Otherwise record the problem and continue.

=== Subagents (launch FIRST, in the background, each in its own git worktree) ===
Use the Agent tool.

Subagent rules (all subagents):
- Same guardrails as this session.
- Commit only on its own local branch and never push.
- Never edit BUILD_STATUS.md, NEXT_STEPS.md, PRODUCT_GAP_MAP.md or CLAUDE.md. Instead it reports the text it wants added.
- Use its own Anvil port, database name and web port.
- Report back with: commits, test counts, skipped items, open risks.

When a subagent reports:
1. Review its full diff yourself.
2. Re-run the full checks in the main checkout.
3. Merge with `git merge --no-ff`.
4. Add the doc entries.
5. Push.
6. If anything fails, send the failure back to it.

SUBAGENT C4 — branch track/fhe-budget-executor — Build 4 (contracts; Anvil and local FHE mocks only)
1. Account-wide policy hook (ERC-7579 hook module) for PrigenAgileAccountPrototype. It denies, for EVERY executor and every execution path:
   - the forbidden selector set;
   - self-targeting and signer management;
   - delegatecall.

   Write negative tests per path.
2. Time-delayed guardian recovery:
   - guardians are ERC-7913 signers;
   - there is a delay;
   - the owner can cancel during the delay;
   - the threshold stays reachable.

   Also add a deterministic CREATE2 factory, with tests.
3. ConfidentialVaultDepositExecutor:
   - Lets a session agent call only the deposit `join` of batchers or the router that the owner whitelisted from the catalog.
   - Spending is bounded by an ENCRYPTED per-period budget (euint64) using FHE comparisons and FHE.select: an over-budget join moves an encrypted zero, it never reverts with a revealing amount.
   - ACL handled correctly with FHE.allow/allowThis.
   - Expiry, a call limit, and immediate revocation.
   - Use the official Zama Solidity library and local mock tooling (zama-ai/forge-fhevm or fhevm-mocks). Pin exact versions and record their provenance.
   - Load the zama-protocol and zama-solidity skills if available.
   - If FHE mocks cannot be made to work locally, stop at a documented design plus interface and tests that do not need FHE, and report why. Never fake encrypted behaviour.
4. Write docs/AGENT_EXECUTION_BUDGET.md: threat model, what is enforced on-chain vs off-chain, and the explicit statement "not reviewed; no Sepolia deployment until independent review".
5. Add the new contracts to scripts/security-scan.py and run Slither.

SUBAGENT C6 — branch track/mcp-oauth-skills — Build 6. Launch it only AFTER Build 1 is merged and pushed, branching from that commit.
1. OAuth 2.1 authorization for the hosted owner-scoped MCP endpoint, per the current official MCP authorization specification (fetch it; do not work from memory):
   - protected-resource metadata;
   - audience-bound tokens;
   - PKCE;
   - token revocation tied to existing agent key revocation and ERC-1271 revalidation.

   Keep the service-token mode behind its existing opt-in flag until OAuth passes tests.
2. New tools:
   - `proposal_list` (owner-scoped, paginated);
   - `owner_mandate_get` (returns "unavailable" until Build 5 exists);
   - `vault_batch_status` (owner-scoped, from owner-supplied BatchRefs; batch states only, never amounts).

   Update every tool list and count, plus the docs and tests.
3. Skills under apps/web/public/skills: `prigenfi-confidential-vault-allocation` (read the catalog and risk notes, propose without amounts) and `prigenfi-proposal-writing`. Update index.json.
4. MCP client tests, including two-owner isolation and that no output contains an amount or calldata.

=== This session: Builds 1 → 2 → 3, in order ===

BUILD 1 — Hygiene
- pnpm env:check gains --all, which scans every .env* file in the repository root and apps/web and FAILS on any key-like variable. CI runs it.
- Remove the legacy /vault page and AgentVault UI from product navigation and copy. Keep the contracts and tests, and label them dev-only in the docs.
- The dev_erc20_* MCP tools register only when PRIGENFI_MCP_DEV_TOOLS=1. Update tool counts and docs.
- Postgres-backed rate limits on owner API routes (auth, proposals, evidence, agents, watchlist), with tests.
- Security headers and CSP in the Next.js config, compatible with the Zama SDK workers and WASM and the wallet connectors. Browser tests must pass.

BUILD 2 — In-app confidential vault flow
1. Upgrade @zama-fhe/sdk and @zama-fhe/react-sdk from 3.7.1 to the newest 3.9.x as ONE reviewed commit:
   - read the upstream changelog and the diff of the token and vault modules;
   - re-run the existing Zama tests;
   - record the review in docs/ZAMA_INTEGRATION.md;
   - update the crypto inventory if the vendor evidence moved.
2. On /agents (or a new /vaults route), with the user's own wallet, using the vault hooks:
   - flow: shield if needed, deposit into a single vault or a group with the privacy trade-off explained, batch tracker over the four states, quit, claim, redeem with the operator-approval prompt count shown up front;
   - a fresh live vault check immediately before signing;
   - BatchRefs stored only in the user's browser storage, never on the server;
   - an approved proposal attaches its tx evidence automatically through the existing evidence API.
3. /portfolio: pending batches and vault share positions. Values only after owner decryption, client-side; share→asset estimate from the finalized batch exchange rate, labelled as an estimate.
4. Tests:
   - unit;
   - browser at all 7 widths with the wallet mocked ONLY at the transport layer in tests (never shipped);
   - an Anvil-free check that no request body leaves the browser with an amount.

BUILD 3 — Durable jobs, reconciliation, notifications
1. Postgres job runner using `FOR UPDATE SKIP LOCKED`, with retries, backoff and dead-letter (migration 0008), and a single `pnpm worker` entrypoint plus a Vercel-cron-compatible HTTP trigger.

   Jobs:
   - proposal expiry sweep;
   - batch-state tracking for proposal-linked evidence;
   - keeper-lag and vault-paused detection from verify-confidential-vaults logic;
   - research freshness.
2. Chain reconciliation for proposal-linked transactions: confirmations, a finality depth, and reorg handling with tests on Anvil, using anvil_revert/snapshot.
3. Notifications: an in-app notification center plus an outbound webhook (HMAC-signed with a per-owner secret generated server-side and shown once). Email only behind a provider env var, otherwise reported unavailable. Events: new proposal, approval expiring, batch finalized, keeper late, vault paused.
4. /activity: an owner activity feed from proposals, decisions, evidence and reconciled tx states (no amounts). /dashboard becomes the owner home (open proposals, pending batches, vault health, alerts).
5. Tests for idempotency, concurrency (two workers), retries, two-owner isolation and the browser views.

When everything is merged or recorded, give me:
- a table of builds 1, 2, 3, C4 and C6: done, partial or blocked, with the reason;
- the commit hashes;
- test counts;
- the owner actions still required (independent review for C4, hosting choices, email provider);
- a proposed Master D for builds 5 (agent runtime and mandate), 7 (public testnet preview) and 8 (mainnet readiness).
```

### Master D — live in-app run, agent runtime, public testnet preview, mainnet preparation (2026-12-23)

Source of truth: `docs/PRODUCT_GAP_MAP.md`.

Before you start:

- Import your **test-only** wallet into a browser wallet profile used only for PrigenFi testing.
- Load the root `.env` and `apps/web/.env.local`, without any private key.
- Start Docker.
- Run `claude` from the repository root.

```text
<Guardrails above>
Execute "Master D" against docs/PRODUCT_GAP_MAP.md.

Before starting:
- Read AGENTS.md, CLAUDE.md, docs/PRODUCT_GAP_MAP.md, docs/NEXT_STEPS.md, the newest BUILD_STATUS section and `git log --oneline -20`.
- Skip anything already recorded as done on main.

Same per-build checks, doc updates, commit/push and STOP rules as Master C.
- Commits are plain conventional commits with no AI attribution, co-author or session lines.
- No private keys anywhere; I sign in my browser wallet.
- Never deploy, create cloud resources or change DNS without my explicit "yes" to that exact action in this session.

=== Subagent D5 (launch FIRST, background, own worktree, branch track/agent-runtime; same subagent rules as Master C) ===
Build 5, agent runtime (no execution authority). Items 1 to 3 were built on 2026-12-23 (migrations 0012 and 0013, `docs/AGENT_ORCHESTRATION.md`): do not rebuild them. Skip this subagent. In D0, also run `pnpm worker` with a real SEPOLIA_RPC_URL, turn the PrigenFi agent on in /settings and record what its first live run does. The next migration is 0014.

1. Owner mandate (migration 0012; 0011 is the post-quantum agent identity):
- allowed vault ids from the catalog;
- maximum sizing hint (small or medium);
- research cadence;
- risk limits (vault paused or keeper late means no proposal);
- expiry.

Plus API, a /settings UI, and `owner_mandate_get` returning real data.

2. Global kill switch: one action that pauses all agents, revokes active agent keys and OAuth grants, and expires pending proposals. Audit trail and tests.

3. PrigenFi-run agent loop as durable jobs on the Build 3 runner:
- scheduled research with DEX Screener plus live vault status;
- drafts `confidential-vault-deposit` or `research-only` proposals ONLY inside the mandate, through the same policy evaluation as MCP proposals;
- one proposal per vault per cadence window;
- every proposal says it was drafted by the PrigenFi runtime.

The runtime uses deterministic, rule-based research scoring. If an LLM is ever added it is a separate, reviewed change; none in this build. No signing, no calldata, executionAllowed false.

4. Tests: mandate enforcement, kill switch, idempotency, two-owner isolation, browser views.

=== This session ===
D0, first live in-app Sepolia run (I sign in the browser):
- Start the app against Sepolia.
- Walk me through /vaults: deposit a small amount into Steakhouse Confidential Prime USDC from an approved proposal, follow the batch to finalized, claim, then redeem.
- Verify each receipt read-only. Confirm the proposal evidence attached automatically and the notifications fired.
- Record hashes, blocks, batch ids and states only.

D7, public testnet preview (ask me before every cloud action):
1. Prepare everything without creating resources:
- a deployment checklist for the Vercel project (apps/web plus services/api per vercel.json) and a managed Postgres with TLS (Neon or similar);
- the server env list from .env.example;
- the migration 0001–0013 runbook with backup and restore;
- cron for the job runner;
- the hosted MCP and OAuth flags left OFF by default.
2. Add observability: structured logs, an error-reporting hook behind an env var (off when unset), a health/readiness endpoint covering DB, RPC and the job queue, and alert rules documented.
3. Add legal and disclosure pages: terms, privacy, risk disclosures (testnet, curator yield, keeper dependency, shielding reveals a maximum). Mark them DRAFT for my lawyer's review.
4. Only after I say yes to each: create the database, the project and env, run the migrations, deploy the preview, then run pnpm env:check and the browser suite against the preview URL.

D8, mainnet preparation (no mainnet transactions):
- A chain config gate: mainnet stays disabled unless an explicit, reviewed flag is set.
- A pinned mainnet subset of the Zama registry for vaults, with hash checks.
- A read-only vault yield/TVL source with timestamps and attribution (Morpho API or on-chain ERC-4626 rate history), never invented.
- A security-review package for an external auditor: scope, threat models, the contracts list and test evidence.
- A launch checklist in docs/LAUNCH_CHECKLIST.md.

When done, give me:
- a table of D0, D5, D7 and D8;
- the commit hashes and tx hashes;
- the preview URL if I approved the deploy;
- the remaining owner actions before mainnet.
```

The individual prompts below remain available for re-running one phase on its own.

---

### 1. Local setup and full verification

```text
<Guardrails above>
Set up this repository locally and prove it is healthy. Check Node matches .node-version and pnpm is 10.34.6; install Foundry v1.8.1 if missing. Run pnpm install --frozen-lockfile, pnpm contracts:build, then confirm git shows no changes to packages/shared/src/generated. Start `anvil --silent` in the background, run pnpm local:deploy, then run: pnpm typecheck, pnpm lint, pnpm format:check, pnpm test:contracts, forge fmt --root contracts --check, LOCAL_INTEGRATION=1 pnpm test, pnpm build, pnpm test:browser. Summarize pass/fail counts per command. Fix only genuine breakages; do not weaken or skip tests. Record the results in docs/BUILD_STATUS.md.
```

### 2. Local wallet sign-in backend with Postgres

```text
<Guardrails above>
Bring up the real local account backend exactly like CI does (.github/workflows/ci.yml). Start a disposable postgres:16-alpine container. Create apps/web/.env.local for chain 31337 and http://localhost:3000 following docs/LOCAL_OPERATOR_RUNBOOK.md section 3, generating PRIGENFI_AUTH_PROOF_KEY with openssl directly into the file without printing it. Run pnpm env:check --file apps/web/.env.local and show its output. Load the env into the shell, run pnpm db:agents:migrate, build, start the production server on 127.0.0.1:3000 with Anvil running, then, with AGENT_AUTH_TEST_URL=http://127.0.0.1:3000 and the MCP flags set exactly as in CI for this local run only, run pnpm test:agent-accounts and pnpm test:profile-mcp. Report results. Stop the server and leave the container running for me.
```

### 3. Read-only Sepolia evidence refresh

```text
<Guardrails above>
Refresh read-only Sepolia evidence; send no transactions. I have exported SEPOLIA_RPC_URL, PRIGENFI_VENUE_PRIMARY_RPC and PRIGENFI_VENUE_SECONDARY_RPC (different operators) and PRIGENFI_ASSESS_SEPOLIA_RPC in this shell; confirm with pnpm env:check (status only). Run pnpm verify:zama, pnpm verify:swap:source, pnpm verify:swap and pnpm verify:swap:quorum. If the quorum passes, ask me before running it with --write-evidence. If the Zama ConfidentialSwap implementation hash changed from docs/evidence, stop and report — do not update the baseline. Never print RPC URLs. Summarize in docs/BUILD_STATUS.md.
```

### 4. Zama Sepolia confidential-token lifecycle (I sign)

```text
<Guardrails above>
Guide me through the first real Zama Sepolia confidential lifecycle with my dedicated PrigenFi test wallet; I will sign every transaction myself in my browser wallet and you must never request my key. Start pnpm dev. Walk me step by step through the app: switch to Sepolia, verify wrappers, mint test underlying, shield a small amount with exact approval, authorize decryption, decrypt locally, confidential transfer to my second test address, then unshield and finalize. After each step, ask me for the transaction hash only, then independently fetch its receipt read-only (status, block, contract, events) via SEPOLIA_RPC_URL. Never record balances or decrypted values. If any step fails, capture the sanitized error and stop. Write the evidence (hashes, blocks, SDK versions, outcomes) to docs/ZAMA_INTEGRATION.md and docs/BUILD_STATUS.md, and update NEXT_STEPS.
```

### 5. Milestone 2: real ERC-4337 UserOperation flow on Anvil

```text
<Guardrails above>
Continue Milestone 2 per docs/SMART_ACCOUNT_ARCHITECTURE.md. Replace EntryPoint impersonation with a real ERC-4337 v0.8 flow on local Anvil only. Obtain EntryPoint v0.8 from the official eth-infinitism/account-abstraction release; pin the exact version, record source and bytecode hash, and verify the deployed runtime code hash. Deploy it on Anvil at the canonical address via anvil_setCode or its deterministic deployer. Build PackedUserOperations for PrigenAccountPrototype (install SessionCallExecutor, grant, revoke) and execute them through handleOps. For owner signing in tests, use only Foundry vm.sign with ephemeral test keys, or Anvil's unlocked eth_sign; never add a key to files. Add negative tests: wrong signer, replayed nonce, expired session, delegatecall mode, forbidden selector. Keep everything Anvil-only. Run the full contract and LOCAL_INTEGRATION suites and Slither via scripts/security-scan.py.
```

### 6. Milestone 2: OpenZeppelin 5.6.0 → 5.6.1 account diff review

```text
<Guardrails above>
Review the OpenZeppelin Contracts changes between v5.6.0 (audited, commit 68e4095) and the pinned 5.6.1 for every file our account prototype inherits: account/Account.sol, account/extensions/draft-AccountERC7579.sol, draft-AccountERC7579Hooked.sol, account/utils/draft-ERC7579Utils.sol, utils/cryptography/signers/SignerECDSA.sol, AbstractSigner.sol and their imports. Use the official GitHub repository and the npm tarball; record SHA-256 of the files you compared. Summarize every behavioural change and whether it affects PrigenAccountPrototype or SessionCallExecutor. Do not change dependency versions. Write the findings to docs/SMART_ACCOUNT_ARCHITECTURE.md and docs/DECISIONS.md.
```

### 7. Product: owner-facing session permission preview in the workspace

```text
<Guardrails above>
Add an owner-facing "Agent permission preview" to the /agents workspace using @prigenfi/shared/session-permission (the same rules as the MCP tool agent_session_permission_preview). The owner enters agent address, target contract, function selector, duration and call limit; the page shows the plain-language summary, rejection reasons and the fixed blockers. No signing, transaction, calldata or "grant" button — show a clearly disabled "Grant on-chain (unavailable)" control with accurate explanatory text. Keep the existing design language, touch targets, keyboard access and reduced-motion support. Add DOM/accessibility browser tests at 320, 360, 390, 430, 768, 1024 and 1440px with no screenshots, plus negative tests for forbidden selectors and invalid windows. Run pnpm build and pnpm test:browser.
```

### 8. Hosted testnet preview (only after you choose a host)

```text
<Guardrails above>
Prepare (do not perform) a hosted Sepolia preview of apps/web. Produce a checklist for my chosen host: build command for this pnpm workspace, root directory, Node version, the exact list of server-only env variable NAMES and which must be secrets, PRIGENFI_APP_ORIGIN for the preview domain, PRIGENFI_AUTH_CHAIN_ID=11155111, hosted MCP flags left unset, database migration order with a backup step. After I confirm I have set the variables and deployed, run pnpm env:check with the same values exported, and run the browser suite against the preview URL. Do not enable hosted MCP and do not add any mainnet configuration.
```

### 9. Read-only Sepolia check of Zama confidential vaults

```text
<Guardrails above>
Run the read-only confidential vault check described in docs/CONFIDENTIAL_VAULTS.md; send no transactions. SEPOLIA_RPC_URL is exported in this shell (confirm with pnpm env:check, status only; never print it). Run pnpm verify:vaults --catalog-only, then pnpm verify:vaults. Report the status, block number, which vaults accept deposits, every finding, and the two unlinked registry vaults. If any vault is inconsistent, stop and report; do not change the catalog logic to make it pass. Record the sanitized summary (no RPC URL) in docs/BUILD_STATUS.md and docs/CONFIDENTIAL_VAULTS.md.
```

### 10. First Sepolia confidential vault deposit with my Foundry keystore (I sign)

```text
<Guardrails above>
My dedicated Sepolia test wallet lives in my Foundry keystore (cast wallet list shows its name). You must never read, decrypt, export or print the keystore or its key, never pass --private-key, and never run cast send yourself: you prepare calls and I run every signing command. Goal: one small deposit into the Steakhouse Confidential Prime USDC vault via the Zama SDK vault client (docs/CONFIDENTIAL_VAULTS.md). Steps: (1) pnpm verify:vaults must report that vault as accepting deposits. (2) Using @zama-fhe/sdk/vaults as installed (3.7.1), write scripts/prepare-vault-deposit.ts that builds the vault from the pinned registry catalog (packages/shared/src/confidential-vaults.ts), joins it on its own (single vault, no group, explain the privacy trade-off) and calls prepareDeposit with the account address I give you and skipBalanceCheck:true, printing only {to, data, value} per call. I will check my cUSDCMock balance first in the app. (3) Print the exact `cast send --account <MY_KEYSTORE_NAME> --rpc-url $SEPOLIA_RPC_URL <to> <data>` lines for me to run, in order. (4) After each, ask me for the tx hash, fetch the receipt read-only, decode Joined(batchId, account, amount) and store the BatchRef (never the amount). (5) Track the batch with read-only batchState until finalized or canceled; if the keeper is late, ask me before preparing a permissionless dispatch/finalize/claim. Record hashes, blocks, batch ids and states only — never balances or decrypted amounts — in docs/BUILD_STATUS.md and docs/CONFIDENTIAL_VAULTS.md. If anything fails, stop and report the sanitized error.
```
