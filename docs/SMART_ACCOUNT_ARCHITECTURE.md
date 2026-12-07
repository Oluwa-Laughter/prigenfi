# Smart-account and session architecture — Milestone 2 (first slice)

Updated 2026-11-27. **Anvil-only, unaudited prototype.** Nothing here has been deployed to Sepolia or mainnet, holds value, or is reachable from MCP, the web app or any agent host. It establishes the permission model and its on-chain negative tests; it does not enable trading.

## Stack decision

**Base: OpenZeppelin Contracts 5.6.1 `AccountERC7579Hooked` + `SignerECDSA`** (already lockfile-pinned).

Evidence reviewed in this session:

| Evidence                                                 | Finding                                                                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `OpenZeppelin/openzeppelin-contracts` `audits/README.md` | Audits for v5.4.0 (July 2025, commit `f6fea85`) and v5.6.0 (Feb 2026, commit `68e4095`).                                              |
| `2025-07-v5.4.pdf` (SHA-256 `7bd915d7…6c289`)            | Scope tree lists `draft-AccountERC7579.sol`, `draft-AccountERC7579Hooked.sol`, `draft-ERC7579Utils.sol`. Findings: Low and Note only. |
| `2026-02-v5.6.pdf` (SHA-256 `15249a54…f8e80b`)           | Same account files in scope. Two Medium findings, neither in the ERC-7579 account files (memory aliasing; ERC-7786 receiveId).        |
| Milestone 1 assessor on stock `AccountERC7579`           | No hook support; delegatecall execution supported.                                                                                    |

Caveats, stated plainly: the auditor is OpenZeppelin's own security team (first-party, not independent); the reports cover v5.6.0 while the repository pins **5.6.1** (diff reviewed 2026-12-05, see below); the files are `draft-` because ERC-7579 itself is a Draft. Alternatives (Safe7579, Kernel, Nexus) were **not** evaluated in this session; they would add new dependencies and require the same evidence review. Choosing OZ minimizes new code and keeps one dependency, but this is a provisional selection pending independent review.

## Components

### `contracts/src/accounts/PrigenAccountPrototype.sol`

OZ `AccountERC7579Hooked` + `SignerECDSA` with exactly two PrigenFi deltas:

1. A single ECDSA owner is the native UserOperation signer (used when no validator module is selected by the nonce key).
2. **Delegatecall is refused**: `supportsExecutionMode` reports it unsupported and `_execute` reverts `PrigenDelegatecallForbidden`, so no executor or owner batch can run foreign code in account storage.

Hooks are supported (one hook slot). Owner actions go through EntryPoint → `execute` (or account self-calls); the owner EOA cannot call `execute` directly. `accountId` is `prigenfi.account-prototype.0.1.0`, so assessors never mistake it for stock OZ code.

### `contracts/src/accounts/SessionCallExecutor.sol`

ERC-7579 executor module. Per account (keyed by `msg.sender`, so only an owner-authorized account execution can configure it):

- `grantSession(agent, target, selector, validAfter, validUntil, maxCalls)` → session ID bound to chain, module, account, epoch and nonce.
- `executeSession(account, sessionId, callData)` — callable only by the session's agent; requires the active window, the current epoch, not revoked, `selector` match and remaining calls. It makes exactly one **single-mode, zero-value** call `account → target` via `executeFromExecutor`. Usage is incremented before the external call; `nonReentrant`.
- `revokeSession`, `revokeAllSessions` (epoch bump), and `onUninstall` → epoch bump, so reinstalling never resurrects sessions.
- Grant rejects: zero/self agent; target that is the account, the module, the agent or codeless; windows that are empty, past, longer than 7 days, or starting more than 7 days away; `maxCalls` 0 or >100; and **forbidden selectors**: ERC-20/721/1155/2612 transfer and approval, ERC-7984 `setOperator`/`confidentialTransfer*`/`wrap`/`unwrap` (selectors derived from the pinned `@zama-fhe/sdk` 3.7.1 ABI), module install/uninstall, `execute`, `executeFromExecutor`, and UUPS upgrades.

### Deliberately absent

- **Amount caps.** Confidential (ERC-7984) amounts are encrypted handles. A plaintext cap would be meaningless or a privacy leak. An FHE-aware encrypted budget belongs to Milestone 3 and is why token-movement selectors are refused outright here.
- **Target registry.** The owner chooses the target. The deny-list is not exhaustive (a non-standard token function could move value), so production sessions must be restricted to a reviewed, verified confidential venue registry — none exists yet.
- **Recovery and owner rotation**, a factory/counterfactual deployment, a real EntryPoint/bundler flow, ERC-1271 owner signing through the account, and a hook-based global policy.

## Evidence (2026-11-27)

- `contracts/test/SessionCallExecutor.t.sol`: **20 tests** — delegatecall refusal; outsider and owner-EOA cannot `execute`; only the owner signature validates a UserOp (Foundry ephemeral test key; the outsider cannot call `validateUserOp`); outsider cannot install; the executor cannot be installed as a validator; agent call lands with `msg.sender == account`; grant requires an installed module; 11 unsafe-grant rejections; non-agent/owner-EOA execution denied; cross-account replay denied; selector scope; call limit; expiry; not-yet-valid; revoke is immediate and namespace-isolated; revoke-all; uninstall/reinstall does not resurrect; deny-list coverage; fuzz: only the granted selector executes (512 runs); fuzz: calls never exceed the limit (512 runs).
- `tests/session-executor-local.test.ts` (live Anvil): deploy → Milestone 1 assessor reports `self-reported-erc7579`, hook support, no delegatecall → outsider install rejected → owner install and grant (EntryPoint address impersonated via `anvil_impersonateAccount`; no key) → agent call from the account → wrong caller, wrong selector, forbidden `approve` grant, and over-limit all rejected on-chain → revoke-all immediately deactivates.
- Slither 0.11.6, all detectors: the account has only a dead-code false positive on `_rawSignatureValidation` (reached through OZ virtual dispatch, proven by the signature test); the executor has only Low timestamp findings for its session windows. Both are added to `scripts/security-scan.py` with file- and function-exact triage.

## Owner-facing permission preview (2026-11-27)

`packages/shared/src/session-permission.ts` mirrors `grantSession` exactly (same limits, same deny-list, same check order) and returns a plain-language summary, rejection reasons and the fixed blockers, with `canSign/canGrantSession/canInstallModule/executionAllowed: false`. It is exposed read-only as the local MCP tool `agent_session_permission_preview`: an agent can propose a session and the owner reviews what it would allow. It accepts no calldata, amount, key or signature fields and returns no transaction payload.

Parity is enforced three ways: `tests/session-permission.test.ts` parses the Solidity source for the selector list and limits; `tests/session-permission-local.test.ts` sends 90 seeded grants (≈⅓ valid, ≈½ single-dimension invalid, rest random) to the deployed executor at exact block timestamps and requires identical accept/reject verdicts **and** identical first revert reasons; a deliberate mutation (call limit 100→99) was confirmed to fail both tests. Two checks need chain state and are always reported as remaining: target has code, executor installed.

## Crypto-agile owner signers (2026-12-05)

`PrigenAgileAccountPrototype` (v0.2, Anvil-only, unaudited) replaces the single ECDSA owner with an OpenZeppelin `MultiSignerERC7913` threshold set plus `ERC7739` nested ERC-1271 signatures. It adds key rotation (`rotateSigner`), threshold recovery and signature-scheme migration without a new account address, rejects unsafe signers and caps the set at 16. The v0.1 prototype is kept unchanged for existing tests and is superseded for new work. Details, tests and limits: `docs/POST_QUANTUM_READINESS.md`.

## OpenZeppelin audited-commit → 5.6.0 → 5.6.1 diff review (2026-12-05)

**This is a diff review, not an audit.** Source: the official `OpenZeppelin/openzeppelin-contracts` GitHub repository. The audited commit `68e4095` is the one `audits/README.md` on `master` lists for the February 2026 v5.6.0 audit. It is an ancestor of the `v5.6.0` tag (`56a3de2`, 18 commits later). `v5.6.1` is `5fd1781`. File set: the 40 OpenZeppelin sources in the compiler metadata of `PrigenAccountPrototype`, `PrigenAgileAccountPrototype`, `SessionCallExecutor` and `ERC7913P256Verifier`. Full SHA-256 per file and revision: `docs/evidence/openzeppelin-5.6-account-closure.json`.

- **v5.6.0 → v5.6.1:** all 40 files byte-identical. The installed lockfile package equals the `v5.6.1` tag for all 40.
- **Audited `68e4095` → v5.6.0:** 20 files differ. 15 differ in the version header only. `Arrays`, `Bytes` and `LowLevelCall` differ in comments only. `Strings.escapeJSON` was rewritten, but the account closure uses only `Strings.toString`/`equal`, so it has no bytecode effect. `ERC7579Utils.decodeSingle`/`decodeDelegate` replaced `executionCalldata[0x00:0x14]` with `bytes20(executionCalldata)` and hex slice bounds with decimal ones.
- **Bytecode attribution:** the three contracts compiled (solc 0.8.30, optimizer 200, metadata off) against the audited tree and against the installed 5.6.1. `SessionCallExecutor` is identical (`48869cc4…`). Both account prototypes differ (v0.1 `2b034fb3…`→`31b974af…`, v0.2 `80814ed2…`→`e2ba9d4e…`). Swapping only the release `draft-ERC7579Utils.sol` into the audited tree reproduces the pinned bytecode exactly for all three, so that file is the entire difference. These hashes are for the account source before the 2026-12-05 EntryPoint v0.8 pin (next section); the attribution result does not depend on it.
- **Equivalence check:** a scratch differential Foundry test of the audited vs released decoder bodies gave equal success flag, revert data and outputs over 20,000 fuzz runs each plus every input length 0–80. A planted one-byte slice change was caught. The harness was not committed (it would vendor OpenZeppelin code).
- **Classification:** no behavioural change to the PrigenFi account composition between the audited commit and the pinned 5.6.1. Residual: the audit is first-party, the deployed bytecode is not byte-identical to an audited build, and the audit's scope for the signer/verifier files was not re-checked here. Independent review is still required.

## Real ERC-4337 UserOperations on Anvil (2026-12-05)

**EntryPoint.** Official eth-infinitism EntryPoint **v0.8.0** (tag `v0.8.0`, commit `4cbc060`), pinned as `contracts/test/fixtures/entrypoint-v0.8.0.initcode.hex`, with full provenance in `docs/evidence/entrypoint-v0.8.0.json`. The evidence chain:

- The 17 `contracts/*` sources in the release's recorded solc input are byte-identical to the tag.
- solc 0.8.28 (viaIR, 1,000,000 runs, cancun) on that input reproduces the release artifact's init code byte-for-byte.
- CREATE2 through `0x4e59…956C` with salt `0x0a59…35e9` lands on the canonical `0x4337084D…f108`.
- On Anvil, the deployed runtime equals the compiler template outside its 352 immutable bytes. The chain-31337 runtime code hash `0x0a58ad57…67b4` is asserted by every test.

**Version decision.** OpenZeppelin 5.6.1 `Account.entryPoint()` defaults to **v0.9** (`0x433709…D009`). The eth-infinitism `v0.9.0` tag ships no v0.9 deployment record (its `deployments/ethereum/EntryPoint.json` still describes v0.8), so v0.9 cannot yet be reproduced at its canonical address with the same evidence. Both prototypes therefore override `entryPoint()` to `ERC4337Utils.ENTRYPOINT_V08`. Moving to v0.9 needs an equivalent verified artifact and salt.

**Tests (no EntryPoint impersonation in either account suite).**

- `contracts/test/helpers/EntryPointV08Harness.sol` deploys the pinned EntryPoint and submits real `handleOps`. It checks inner reverts exactly through `UserOperationRevertReason`, and validation failures by their `AA2x` code.
- `PrigenAgileAccountPrototype.t.sol`: 20 tests, all owner actions via signed operations. New: ECDSA-signed op executes; wrong signer and forged claim → AA24; replayed op → AA25; P-256-signed op (through `ERC7913P256Verifier`) executes after ECDSA→P-256 rotation, the old key → AA24; owner-signed grant of a session targeting `rotateSigner` on the account → `InvalidTarget`; a session granted by UserOperation is unusable after expiry.
- `SessionCallExecutor.t.sol` (v0.1 account): 20 tests, owner actions via signed ops, with forged-signature (AA24) and replay (AA25) checks.
- `tests/userop-entrypoint-local.test.ts` (live Anvil, `LOCAL_INTEGRATION=1`): deploys the EntryPoint from the fixture over JSON-RPC. The owner is an unlocked Anvil account signing with `eth_signTypedData_v4`, so no key is in any file. viem's EIP-712 hash equals on-chain `getUserOpHash`. Positive execution, AA24 outsider and AA25 replay are covered.
- Mutations: an "accept any signature" agile account failed 8 tests; un-pinning the EntryPoint (v0.9) failed 17; an outsider-signed "owner" op failed the live test.

**Still impersonating:** the older TypeScript live tests (`session-executor-local`, `session-permission-local`, `erc7579-local`) still drive owner calls with `anvil_impersonateAccount` on the EntryPoint address. No bundler or paymaster is involved; `handleOps` is called directly by a test account acting as the bundler.

## Next steps in Milestone 2

1. ~~Review the OZ 5.6.0→5.6.1 diff~~ done 2026-12-05 (no behavioural change; see above). Seek an independent review of this composition and module before any Sepolia deployment.
2. ~~Real ERC-4337 flow on Anvil~~ done 2026-12-05 for both Foundry account suites plus one live test (above). Remaining: convert the older TypeScript live tests and evaluate EntryPoint v0.9 once a verified artifact exists.
3. ~~Owner recovery/rotation~~ prototyped in v0.2 (threshold ERC-7913 signers, `rotateSigner`). ~~Time-delayed guardian recovery and a deterministic factory~~ prototyped 2026-12-07 in `PrigenRecoverableAccountPrototype` (v0.3) and `PrigenAccountFactory`; see `docs/AGENT_EXECUTION_BUDGET.md`.
4. ~~A hook enforcing account-wide invariants~~ prototyped 2026-12-07 as `PrigenAccountPolicyHook` (every executor, every execution path); see `docs/AGENT_EXECUTION_BUDGET.md`.
5. Connect to the Milestone 3 venue. First slice 2026-12-07: `ConfidentialVaultDepositExecutor` restricts a session to `join` on owner-whitelisted deposit batchers inside an encrypted per-period budget, tested on local FHEVM mocks only (`docs/AGENT_EXECUTION_BUDGET.md`). Not reviewed; no Sepolia deployment until independent review.
6. Backend: persist owner-approved session grants as audit records (never as authority), and show them on `/agents` only after on-chain confirmation.
