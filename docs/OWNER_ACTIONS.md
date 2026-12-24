# Owner actions

Things only the owner (the human who runs PrigenFi) can do. Gathered from the
repository on 2026-12-24. "Status" is what the documents record, not a fresh
check.

An agent or coding assistant can prepare and explain these. It must not do them
for you.

## 1. Signing in your wallet

Why only you: your keys must never reach a repository, terminal, chat or agent.

| What                                                                         | Where documented                      | Status                                                                                                                                                              |
| ---------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign in to the app (SIWE). It lasts two hours                                | `AGENT_ACCOUNTS.md`                   | Sepolia sign-in works (`NEXT_STEPS.md`, Master D)                                                                                                                   |
| Sign every transaction: mint, approve, shield, deposit, claim, redeem        | `LOCAL_OPERATOR_RUNBOOK.md` §1 and §4 | First in-app deposit: join done and final                                                                                                                           |
| Link your claim transaction to its proposal                                  | `NEXT_STEPS.md`, Phase 3              | **Pending.** The claim succeeded but is not linked. Linking needs a still-approved proposal. That proposal expired 2026-12-24 10:45 UTC, so this may no longer work |
| Redeem through `/vaults`, then claim the redeem batch                        | `NEXT_STEPS.md`, Phase 3              | **Pending**, paused at your request                                                                                                                                 |
| Run the token lifecycle again on the current Zama SDK                        | `NEXT_STEPS.md`, Master C Build 2     | Not recorded as done. The full run used the older SDK                                                                                                               |
| Optionally try a quit or a group join                                        | `NEXT_STEPS.md`, Master C Build 2     | Not recorded as done                                                                                                                                                |
| Approve or reject agent proposals                                            | `AGENT_ORCHESTRATION.md`              | Ongoing. Approving signs and sends nothing                                                                                                                          |
| Make a new test wallet, never one with real funds, and fund it from a faucet | `LOCAL_OPERATOR_RUNBOOK.md` §4        | See the exposed key in section 2                                                                                                                                    |

## 2. Secrets and setup

Why only you: these are secrets, or they change your own database and hosts.
Never paste a value into a chat.

| What                                                                                  | Where documented                                   | Status                                             |
| ------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------- |
| Stop using the earlier Sepolia test key and treat it as exposed                       | `NEXT_STEPS.md`, `PRODUCT_GAP_MAP.md`              | Key line removed from `.env`. Use a fresh wallet   |
| Create `PRIGENFI_AUTH_PROOF_KEY`, one per environment, straight into the secret store | `LOCAL_OPERATOR_RUNBOOK.md` §1                     | Needed for each new environment                    |
| Choose RPC providers and hold their API keys                                          | `LOCAL_OPERATOR_RUNBOOK.md` §1                     | Configured locally                                 |
| Choose a faster Sepolia RPC for the web server                                        | `NEXT_STEPS.md`                                    | Open                                               |
| Give two venue RPCs from different operators                                          | `NEXT_STEPS.md`                                    | The two-source venue check is blocked without them |
| Create the job trigger secret (`PRIGENFI_JOBS_SECRET` or `CRON_SECRET`)               | `DURABLE_JOBS.md`                                  | Needed for hosting                                 |
| Back up, then migrate any hosted database                                             | `LOCAL_OPERATOR_RUNBOOK.md`, `LAUNCH_CHECKLIST.md` | No hosted database yet                             |
| Apply migration 0015 to each database before running the current version              | `NEXT_STEPS.md`                                    | Check your own database                            |
| Keep webhook secrets (shown once)                                                     | `DURABLE_JOBS.md`                                  | Only if you add a webhook                          |
| Issue agent access keys and keep them private                                         | `AGENT_ACCOUNTS.md`                                | As needed                                          |
| Register an agent's public signing key                                                | `POST_QUANTUM_READINESS.md`                        | Optional                                           |

## 3. Controlling your agents

Why only you: it needs your signed-in session.

| What                                                                  | Where documented         | Status                                                  |
| --------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------- |
| Set, change or remove the mandate (what agents may propose)           | `AGENT_ORCHESTRATION.md` | Set for the first live run                              |
| Turn the PrigenFi agent on or off                                     | `AGENT_ORCHESTRATION.md` | First live run done                                     |
| **Pause all agents** on `/settings`. Resume never restores old access | `AGENT_ORCHESTRATION.md` | Pause and resume checked live                           |
| Test once that pause cuts off a real access key or OAuth grant        | `NEXT_STEPS.md`, Phase 2 | **Pending** in a live run. Covered by an automated test |
| Revoke a profile or its keys                                          | `AGENT_ACCOUNTS.md`      | As needed                                               |

## 4. Legal and licences

Why only you: these are legal agreements and business decisions.

| What                                                                                                    | Where documented                                             | Status                    |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------- |
| Have a lawyer review terms, privacy policy and risk disclosure. Remove the DRAFT notice only afterwards | `LAUNCH_CHECKLIST.md` §10, `NEXT_STEPS.md`                   | **Pending**               |
| Get Zama's commercial patent licence (hello@zama.org) before any commercial or mainnet launch           | `NEXT_STEPS.md`, `THIRD_PARTY_NOTICES.md` in the root folder | **Pending**               |
| Licence of PrigenFi's own code                                                                          | `NEXT_STEPS.md`                                              | Decided: MIT (2026-12-23) |

## 5. Hosting, deployment, domains and spending

Why only you: these are public, cost money or are hard to undo. **Each action
needs your explicit yes, one at a time** (`LAUNCH_CHECKLIST.md`, `AGENTS.md`).
Nothing has been created or paid for.

| What                                                         | Where documented                                         | Status                        |
| ------------------------------------------------------------ | -------------------------------------------------------- | ----------------------------- |
| Choose host and database provider, and approve each resource | `LAUNCH_CHECKLIST.md` §1–2                               | Not started                   |
| Approve a preview deployment                                 | `LAUNCH_CHECKLIST.md` §1                                 | Not started                   |
| Approve a custom domain or any DNS change                    | `LAUNCH_CHECKLIST.md` §1                                 | Not started                   |
| Choose where jobs run (worker process or scheduler)          | `NEXT_STEPS.md`, `LAUNCH_CHECKLIST.md` §6                | Open                          |
| Set up uptime alerts; pick an error collector if wanted      | `LAUNCH_CHECKLIST.md` §7 and §9                          | Open. Error reporting is off  |
| Choose an email provider, or decide not to collect email     | `NEXT_STEPS.md`                                          | Open. Email is unavailable    |
| Turn on hosted MCP, public MCP or OAuth                      | `LAUNCH_CHECKLIST.md` §9, `LOCAL_OPERATOR_RUNBOOK.md` §1 | All off by default            |
| Approve any public contract deployment, Sepolia included     | `TESTNET_DEPLOYMENT.md`, `AGENTS.md`                     | None approved                 |
| Approve a force push or history rewrite                      | `SECURITY_SCANNER_REVIEW.md`, `AGENTS.md`                | Never do without a clear need |
| Walk the full owner journey on the preview                   | `LAUNCH_CHECKLIST.md` §10                                | After a preview exists        |

## 6. Reviews and outside requests

Why only you: you hire reviewers and speak for the project.

| What                                                                                       | Where documented                                | Status                              |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------- | ----------------------------------- |
| Arrange an independent review of `contracts/src/accounts/*` before any deployment          | `NEXT_STEPS.md`, `LOCAL_OPERATOR_RUNBOOK.md` §6 | **Pending.** See `AUDIT_PACKAGE.md` |
| Arrange a security review of the OAuth server before public use                            | `NEXT_STEPS.md`, Master C Build 6               | **Pending**                         |
| Authorise one Sepolia test of the budget executor, after review and reading Zama's batcher | `NEXT_STEPS.md`, Master C Build 4               | Not authorised                      |
| Ask Zama for the confidential swap interface and supported pairs                           | `LOCAL_OPERATOR_RUNBOOK.md` §6                  | Open                                |
| Ask Zama about post-quantum input proofs and attestations                                  | `NEXT_STEPS.md`                                 | Open                                |
| Enable private security reporting on GitHub                                                | `SECURITY.md`                                   | Not recorded                        |

## 7. Mainnet

Why only you: real funds and legal responsibility.

Mainnet is out of scope today. There is no mainnet configuration, and execution
is not implemented. It would need, at least, a separate gate, an audit, legal
review, Zama's licence and your explicit approval (`LAUNCH_CHECKLIST.md`,
`CLAUDE.md` in the root folder).

Documents named without a folder are in `docs/`.
