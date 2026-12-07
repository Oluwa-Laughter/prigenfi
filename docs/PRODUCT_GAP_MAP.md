# Product gap map

Scanned 2026-12-07 at `71f4a25`. The scan covered:

- `apps/web` routes and copy;
- API routes, migrations 0001–0007 (0008 added since), MCP tools and skills;
- `contracts/src`, scripts, CI and `vercel.json`;
- `BUILD_STATUS`, `NEXT_STEPS` and `AGENT_ORCHESTRATION`.

Re-scan after each milestone; status prose goes stale.

Legend: **Built**: works and has tests or Sepolia evidence. **Partial**: exists but limited, preview-only or owner-assisted. **Missing**: not in the code.

## Where PrigenFi is today

- **The full research → proposal → approval → confidential execution loop has run once on Sepolia** (Master B, S3).
- It still relies on the owner in three places:
  - the owner signs outside the app with a keystore;
  - the owner pastes hashes back in;
  - the agent is an external MCP client.
- No agent can execute anything. There is no portfolio, accounting or notification layer, and nothing is hosted.

## 1. Frontend (`apps/web`)

| Area                            | Status             | Gap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wallet sign-in (SIWE, ERC-1271) | Built              | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/agents`                       | Built (owner side) | Research profiles, MCP keys, permission preview (grant disabled), vault catalog/status, proposals inbox, "Link transaction". Missing: in-app deposit signing, batch tracker, agent activity timeline.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `/portfolio`                    | Partial            | Zama shield/decrypt/transfer/unshield tools on test wrappers. Since Build 2: vault share positions and pending batches from browser-only refs, shares decrypted client-side, labelled share → asset estimate from a finalized batch rate. Missing: live Sepolia verification.                                                                                                                                                                                                                                                                                                                         |
| `/activity`                     | Partial            | Since Build 1 (2026-12-07) the legacy `AgentVault` event reader is gone and the page says the feed is unavailable. Missing: a confidential activity feed (shield, join, claim, redeem, proposals, decisions) built from receipts and the proposal audit trail.                                                                                                                                                                                                                                                                                                                                        |
| `/dashboard`                    | Partial            | Mainnet market signals and research entry. Missing: owner home with open proposals, pending batches, vault health, agent status and alerts.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/strategies`                   | Partial            | Copy for 7 strategy kinds. Only `research-only` and `confidential-vault-deposit` exist as typed proposals. Lending, LP, staking and perps have no research data source or proposal type.                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/markets`, `/saved`            | Built              | Single source (DEX Screener).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/privacy`                      | Partial            | States that "private autonomous trading is not enabled yet" (true). Needs to reflect vault availability.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/settings`                     | Partial            | Agent permissions and MCP key revocation. Missing: global kill switch (pause all agents and expire all proposals), notification settings, account/recovery management.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/vault`                        | Retired            | Removed 2026-12-07 (Build 1). `AgentVault` contracts and tests remain, dev-only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| In-app confidential vault flow  | Partial            | Built 2026-12-07 (Build 2): `/vaults` with SDK 3.9.2 hooks, fresh live check, prompt count, single/group, batch tracker, browser-only BatchRefs, automatic evidence; browser-tested with a mocked wallet transport. Missing: a live Sepolia run through the app (owner signature). Previously: Shield → deposit (router or single vault) → batch state → claim/quit → redeem with the user's wallet. Fresh live vault check at signing time. Stored `BatchRef`s stay in the user's own storage. The Zama React vault hooks are in 3.9.x; PrigenFi pins 3.7.1, so the upgrade needs a reviewed change. |
| Legal/disclosure pages          | **Missing**        | Terms, privacy policy, risk disclosures (curator yield, keeper dependency, testnet/mock assets), jurisdiction decision.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

## 2. Backend (API, database, jobs)

| Area                                              | Status        | Gap                                                                                                                                                                                 |
| ------------------------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth, sessions, research profiles, watchlist      | Built         | —                                                                                                                                                                                   |
| Strategy proposals + append-only decisions (0006) | Built         | Only the latest 100 in history; no pagination.                                                                                                                                      |
| Owner tx evidence verified against chain (0007)   | Built         | Automatic from `/vaults` since Build 2 (manual entry remains); accepts SDK 3.9 join shapes.                                                                                         |
| Durable job runner                                | **Missing**   | No queue/worker. Needed for proposal expiry sweeps, batch-state tracking, keeper-lag detection, research refresh and notifications. Postgres-backed (`SKIP LOCKED`) fits the stack. |
| Chain indexer / reconciliation                    | **Missing**   | Follow `Joined`/`Claimed`/`Quit`/`BatchFinalized` and wrapper events per owner, with finality and reorg handling (Milestone 5).                                                     |
| Positions & accounting                            | **Missing**   | Plaintext amounts must never be stored. Accounting has to be "encrypted handles + client-side decryption" or owner-opt-in local accounting. Needs a design decision first.          |
| Notifications                                     | **Missing**   | Email/webhook/push for new proposals, approvals expiring, batch finalized, keeper late, vault paused.                                                                               |
| Rate limiting on owner APIs                       | Built         | Migration 0008 (Build 1): per-minute Postgres limits on auth, agents, proposals, evidence and watchlist routes; hashed subjects; revocation and logout exempt.                      |
| Observability                                     | **Missing**   | No error tracking, structured logs, metrics, alerts or status page.                                                                                                                 |
| Backups / migrations runner for hosted DB         | **Missing**   | Migrations are operator-applied by hand; no backup/restore runbook tested.                                                                                                          |
| `services/api`                                    | Built (small) | Public metadata only. Fine as is.                                                                                                                                                   |

## 3. Contracts

| Area                                                       | Status                      | Gap                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PrigenAgileAccountPrototype` (ERC-7913 signers, ERC-7739) | Partial (Anvil)             | Real EntryPoint v0.8 flow tested. Since Build 4 (2026-12-07): v0.3 `PrigenRecoverableAccountPrototype` (time-delayed ERC-7913 guardian recovery, owner cancel) and `PrigenAccountFactory` (CREATE2, config-bound). Missing: independent review, Sepolia deployment.                                             |
| `SessionCallExecutor`                                      | Partial (Anvil)             | Forbids all token-moving selectors, including ERC-7984, by design, so it **cannot** authorize a vault deposit today.                                                                                                                                                                                            |
| Account-wide policy hook                                   | Partial (Anvil)             | `PrigenAccountPolicyHook` (Build 4): every executor and execution path, delegatecall/value/self/EntryPoint/module targets and the forbidden selector list, with negative tests. Not reviewed.                                                                                                                   |
| FHE-aware spend budget                                     | Partial (Anvil + FHE mocks) | `ConfidentialVaultDepositExecutor` (Build 4): encrypted `euint64` per-period budget (`FHE.le`/`FHE.select`, over budget joins an encrypted zero), whitelisted batcher `join` only, expiry, call limit, revocation. Not proven against the Sepolia batcher bytecode; router refused; not reviewed; not deployed. |
| Policy registry (`AgentSafetyPolicy`)                      | Built (research only)       | Execution is permanently denied by design; a future execution policy needs its own contract or a hook.                                                                                                                                                                                                          |
| Legacy `AgentVault`/`VaultFactory`/`MockUSD`               | Legacy                      | Public ERC-20 transfer vault, not part of the confidential product. Keep for tests or archive.                                                                                                                                                                                                                  |
| Post-quantum verifier                                      | Missing (by decision)       | Wait for a reviewed ML-DSA/FN-DSA ERC-7913 verifier.                                                                                                                                                                                                                                                            |

## 4. Autonomy (the agent itself)

| Area                            | Status      | Gap                                                                                                                                                                                                                                                       |
| ------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent runtime                   | **Missing** | Agents are external MCP clients (Claude, etc.). There is no PrigenFi-hosted agent loop that researches on a schedule, drafts proposals within the owner's mandate, watches positions and reacts. "Autonomous" today means "an MCP client the owner runs". |
| Mandate / standing instructions | Partial     | Research profiles exist. Missing: an owner mandate (allowed vaults, max sizing hint, cadence, risk limits) that the runtime and policy enforce.                                                                                                           |
| Agent execution authority       | **Missing** | Depends on the FHE-budget executor plus a deployed reviewed account. Until then every execution is owner-signed.                                                                                                                                          |
| Kill switch / pause             | Partial     | Per-key revocation exists; no global pause.                                                                                                                                                                                                               |

## 5. MCP and skills

| Area                                        | Status                        | Gap                                                                                                                                                                                                        |
| ------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tools (20 unique names across local/hosted) | Built (read-only + proposals) | No signing, calldata or execution tools, by design.                                                                                                                                                        |
| Hosted MCP auth                             | Partial                       | Service-token preview, **not OAuth 2.1**. The MCP authorization spec (OAuth 2.1, protected-resource metadata, audience-bound tokens) is needed before public hosting.                                      |
| Missing tools                               | **Missing**                   | `vault_batch_status` (owner-scoped, from stored refs, no amounts), `owner_mandate_get`, `proposal_list`; research tools for yield/lending data.                                                            |
| Legacy dev tools                            | Gated                         | Since Build 1 the `AgentVault` tools register only with `PRIGENFI_MCP_DEV_TOOLS=1` on an Anvil client.                                                                                                     |
| Skills (3)                                  | Partial                       | `market-diligence`, `defi-risk`, `confidential-readiness`. Missing: a **confidential vault allocation** skill (how to read the catalog, risk notes, propose without amounts) and a proposal-writing skill. |

## 6. Research data

| Source                    | Status      | Gap                                                                                                                                                                                  |
| ------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| DEX Screener (spot pairs) | Built       | Single source; no cross-source check.                                                                                                                                                |
| Vault yield/APY/TVL       | **Missing** | Sepolia vaults hold mock assets, so their APY is meaningless. Mainnet needs a source (Morpho API or on-chain ERC-4626 rate history) with timestamps and attribution. Never invented. |
| Lending/staking/perps     | **Missing** | No adapters, so those strategy kinds remain copy only.                                                                                                                               |

## 7. Launch readiness

| Area                  | Status      | Gap                                                                                                                                                              |
| --------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosting               | Partial     | `vercel.json` exists; not deployed. Needs managed Postgres with TLS, server env, migrations 0001–0008, preview URL browser run.                                  |
| Security              | Partial     | CSP and security headers added in Build 1. Missing: independent review of `contracts/src/accounts/*` and the web/auth/MCP surface; bug bounty.                   |
| Key hygiene           | Built       | Key line removed and `pnpm env:check --all` runs in CI (Build 1). **Owner:** treat the Master B test key as exposed; use a fresh keystore-only wallet.           |
| Mainnet configuration | **Missing** | Chain allowlist is 31337/11155111 only. Mainnet needs a pinned mainnet registry entry set, mainnet relayer config, separate approval, and a mainnet-only wallet. |
| Swap venue            | Blocked     | Zama RFQ is invite-only with no published interface. No public fallback, ever.                                                                                   |
| Ops                   | **Missing** | Incident runbook, on-call, status page, release process, staging environment.                                                                                    |

## Recommended build order

Each build is shippable on its own and keeps `executionAllowed:false` until build 4 is reviewed.

1. **Hygiene and cleanup** (small)
   - Remove the `.env` key, and make env:check fail hard on a key in any `.env`.
   - Hide or retire the legacy `/vault`, `AgentVault` UI and `dev_erc20_*` tools from product paths.
   - Add rate limits to owner APIs, and security headers/CSP.
2. **In-app confidential vault flow** (frontend)
   - Make the Zama SDK upgrade 3.7.1 → 3.9.x a reviewed change, then: shield → deposit → batch tracker → claim/quit → redeem with the user's wallet.
   - Approved proposals link evidence automatically.
   - Pending batches and vault shares appear on `/portfolio`, decrypted client-side only.
3. **Durable jobs + chain reconciliation + notifications** (backend, Milestone 5 start)
   - Postgres job runner: proposal expiry, batch tracking, keeper-lag and vault-paused alerts.
   - Event indexer with finality.
   - Activity feed.
   - Owner dashboard home.
4. **FHE-budget agent execution** (contracts, Milestone 2→3 bridge)
   - Account-wide policy hook, guardian recovery, factory.
   - `ConfidentialVaultDepositExecutor` with an encrypted per-period budget, on Anvil with fhevm mocks.
   - Then independent review (owner), then Sepolia.
5. **Agent runtime and mandate** (autonomy)
   - Owner mandate (allowed vaults, sizing hint, cadence, risk limits).
   - Hosted scheduled research → proposal loop inside the mandate.
   - Global kill switch.
   - After build 4 is reviewed: agent-executed deposits inside the encrypted budget.
6. **MCP/skills for public use**
   - OAuth 2.1 for hosted MCP.
   - `vault_batch_status`, `proposal_list`, `owner_mandate_get`.
   - Vault-allocation and proposal-writing skills.
7. **Public testnet preview**
   - Host, managed Postgres, migrations, monitoring, legal pages, preview-URL browser run.
   - Owner chooses host and domain.
8. **Mainnet readiness**
   - Contract and web review, mainnet registry pin and config gate, mainnet yield data source, mainnet-only wallet, staged limits.
   - Explicit owner approval.
