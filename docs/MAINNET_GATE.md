# Mainnet gate

PrigenFi runs on Sepolia testnet only. The mainnet gate records what must exist
before that could change. The code is in `packages/shared/src/mainnet-gate.ts`.
The tests are in `tests/mainnet-gate.test.ts`.

## What it does

- The gate is closed by default.
- Missing or malformed input keeps it closed.
- It stays closed even if every item is marked done. The reason is then
  "mainnet is not enabled in this build".
- It always returns `executionAllowed: false`.
- It does not check that an item is true. It only lists what is claimed missing.

`assertSepoliaOnly(chainId)` allows Sepolia (11155111) and local Anvil (31337).
It throws for every other chain.

The gate is not wired into any call site yet. It changes no behaviour today.

## Evidence needed

All items must exist. **Owner only** means nobody else can do it.

| Id                               | What must exist                                                       | Who                    |
| -------------------------------- | --------------------------------------------------------------------- | ---------------------- |
| `independent-security-review`    | An independent review of contracts and backend. Findings resolved.    | External               |
| `smart-account-session-review`   | A reviewed smart-account and session stack with on-chain limits.      | External               |
| `confidential-settlement-proven` | Private settlement and failure or refund proven end to end on testnet | Engineering            |
| `upgrade-governance-reviewed`    | Reviewed multisig or timelock for upgrades and emergency pause.       | External               |
| `zama-patent-licence`            | Zama's commercial patent licence.                                     | **Owner only**         |
| `legal-review`                   | A lawyer has reviewed the terms, privacy and risk pages.              | External (owner hires) |
| `mainnet-registry-pinned`        | Mainnet vault, token and relayer list, pinned and hash-checked.       | Engineering            |
| `mainnet-rpc-monitoring`         | Mainnet RPC, monitoring and alerts, tested.                           | Engineering            |
| `incident-runbook-rehearsed`     | Incident, pause and rollback runbook, rehearsed.                      | Engineering            |
| `staged-limits`                  | Staged limits enforced without trusting any agent or model.           | Engineering            |
| `mainnet-only-wallet`            | A wallet used only for mainnet. PrigenFi never holds its keys.        | **Owner only**         |
| `owner-written-approval`         | Explicit written approval for mainnet.                                | **Owner only**         |

## How it could ever open

It cannot be opened by configuration. No environment variable, database row or
request opens it. It needs a code change that is reviewed, plus the owner's
explicit approval. Marking evidence as done is not approval.
