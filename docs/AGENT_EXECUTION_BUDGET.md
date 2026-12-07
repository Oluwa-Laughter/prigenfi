# Agent execution budget: policy hook, guardian recovery, factory and encrypted deposit budget

Written 2026-12-07. **Not reviewed; no Sepolia deployment until independent review.**

Everything here is an Anvil and local-FHE-mock prototype. It is unaudited, holds no value, and is not deployed to any public chain. It is not wired to MCP, the web app or any agent host. Every product gate still returns `executionAllowed:false`.

## Components

| Contract                                                         | Role                                                                                                                  |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `contracts/src/accounts/PrigenAccountPolicyHook.sol`             | ERC-7579 hook. One policy for every executor and every execution path of the account.                                 |
| `contracts/src/accounts/PrigenRecoverableAccountPrototype.sol`   | v0.3 account: v0.2 agile account plus time-delayed guardian recovery and a policy hook installed at construction.     |
| `contracts/src/accounts/PrigenAccountFactory.sol`                | Deterministic CREATE2 factory. The address commits to the whole initial configuration. Usable as ERC-4337 `initCode`. |
| `contracts/src/accounts/ConfidentialVaultDepositExecutor.sol`    | ERC-7579 executor. A session agent may only join whitelisted deposit batchers, inside an encrypted per-period budget. |
| `contracts/test/helpers/ConfidentialVaultMocks.sol` (tests only) | Minimal ERC-7984-shaped token and deposit batcher used to exercise the executor. **Not Zama or OpenZeppelin code.**   |

## Threat model

Assets: the account's confidential token balances (ERC-7984, for example cUSDCMock), its vault shares, the owner signer set, and the privacy of amounts and budgets.

| Adversary                                  | Can                                                                     | Must not be able to                                                                                                                                  |
| ------------------------------------------ | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session agent (honest, buggy or malicious) | Call `executeJoin` with any encrypted amount, at any time in its window | Exceed the encrypted budget; pick a batcher, beneficiary, selector or calldata; learn the budget, the spent amount or whether a join was clamped     |
| Compromised or buggy executor module       | Call `executeFromExecutor` with any mode and payload                    | Delegatecall; move native value; call the account itself (signers, modules, recovery); call the EntryPoint or any module; call a forbidden selector  |
| Outside observer                           | Read chain state, events and handles                                    | Read any amount: budget, spent and joined amounts are FHE handles; no event or revert depends on an amount                                           |
| Guardian quorum                            | Start a recovery                                                        | Finish it before the delay, finish it after the owner cancels, replay approvals after a cancel or a guardian change, leave the threshold unreachable |
| Attacker holding the owner key             | Everything the owner can do, including cancelling every recovery        | (Out of scope: the owner veto is the point of the delay. Guardians help when the owner key is lost, not when it is stolen and actively used.)        |
| Front-runner on a counterfactual address   | Deploy through the factory first                                        | Deploy a different configuration at the owner's address: the CREATE2 salt hashes the full configuration                                              |

## What is enforced on chain

**Policy hook (`preCheck`, every executor, every exec type, every call of a batch).** Executor calls are refused, before anything runs, for:

- any call type other than single or batch;
- native value;
- the account as target;
- the ERC-4337 EntryPoint (v0.7, v0.8, v0.9 and whatever the account reports);
- any ERC-7579 module as target: installed on this account as validator, executor or hook, or answering `isModuleType`;
- calldata shorter than a selector;
- a fixed selector deny-list:
  - ERC-20/721/1155/2612 transfers and approvals;
  - ERC-7984 operator, transfer and wrap/unwrap (a superset of `SessionCallExecutor`, fuzz-checked);
  - `installModule`/`uninstallModule`/`execute`/`executeFromExecutor` and UUPS upgrades;
  - `addSigners`/`removeSigners`/`setThreshold`/`rotateSigner`;
  - `setGuardians`/`setRecoveryDelay`/`cancelRecovery`;
  - EntryPoint stake and withdrawal.

The owner path (`execute`, EntryPoint or self only) is refused only for delegatecall. Token approvals, ERC-7984 operator grants and signer management stay owner decisions.

**Guardian recovery.**

- Guardians are ERC-7913 signers: an EOA, an ERC-1271 contract or `verifier || key` (P-256 tested).
- A threshold of distinct guardians signs an EIP-712 `PrigenRecovery(signersHash, threshold, nonce)` for this account and chain.
- The request waits for `recoveryDelay` (1 to 30 days). During the delay the owner can `cancelRecovery`.
- `initiateRecovery` consumes the nonce, and changing guardians bumps it, so approvals cannot be replayed.
- `executeRecovery` swaps the signer set atomically and re-checks the v0.2 unsafe-signer rules, the 16-signer cap and threshold reachability.
- The guardian threshold is always between 1 and the guardian count; an empty set disables recovery.

**Factory.**

- `createAccount(config, salt)` is idempotent.
- `predictAddress` equals the deployed address.
- The policy hook is installed in the constructor, so no executor ever runs unhooked.
- Creation is refused outside chains 31337 and 11155111.

**Deposit executor.**

- The owner (the account itself) whitelists batchers. Each session pins one agent, one batcher, an optional viewer, a window of at most 30 days, a period (1 hour to 30 days), a call limit (at most 100) and an encrypted `euint64` budget.
- The module builds the only call the account makes: `batcher.join(account, amount, "")`, selector `0x52277595`, single call, zero value. The agent supplies only an encrypted amount bound to (executor, agent).
- Budget per join:
  - `remaining = spent <= budget ? budget - spent : 0`;
  - `amount = requested <= remaining ? requested : 0`;
  - `spent += amount`.

  These are computed with `FHE.le`, `FHE.sub`, `FHE.select` and `FHE.add`, so an over-budget join moves an encrypted zero and does not revert.

- The period rolls forward in whole periods and restarts from an encrypted zero.
- ACL:
  - budget and spent get `FHE.allowThis` plus `FHE.allow` for the account and the optional viewer, never the agent;
  - the clamped amount gets `FHE.allowTransient` to the account (the batcher imports it with an empty proof, which checks `isAllowed(handle, msg.sender)`) and to the batcher (which forwards it to the token).
- Revocation is immediate:
  - `revokeSession`;
  - `revokeAllSessions` (epoch bump);
  - removing the batcher from the whitelist;
  - uninstalling the module.

  Expiry and the call limit are checked on every call.

## What is off chain or not enforced

- **Catalog membership.** On chain the executor only checks that a batcher is a contract and is not the account or the module. The owner must pick batchers from the pinned registry catalog (`packages/shared/src/confidential-vaults.ts`). No UI or MCP tool does this yet.
- **The router** (`VaultBatcherConfidentialRouter`) is not supported: its join ABI is not in the pinned `@zama-fhe/sdk` 3.7.1. Vault groups (the privacy of which vault was chosen) are therefore not available through the executor.
- **Operator grant.** The batcher pulls tokens through an ERC-7984 operator grant. That grant is an owner action; the hook forbids `setOperator` for executors.
- **Balance shortfall.** `spent` counts the clamped request, not what the token actually moved. If the balance is short, the token moves an encrypted zero but the budget is still consumed. This over-counts, which fails safe.
- **Public metadata.** Agent, batcher, timing, call count, session window and period are public. The number and timing of joins can hint at strategy.
- **Smart-account decryption.** Only the viewer EOA can user-decrypt budget and spent in practice. User decryption for a smart-contract account (for example through ACL `delegateForUserDecryption`) was not tested.
- **Deny-list.** The deny-list is not exhaustive. The module probe trusts modules to answer `isModuleType`, and fallback handlers are not inspected.
- **Recovery and sessions.** Recovery does not revoke modules or sessions. A recovered owner should revoke every session it did not grant.

## Test evidence (2026-12-07, Foundry 1.8.1, solc 0.8.30)

- `contracts/test/PrigenAccountPolicyHook.t.sol` — 13 tests. Covers:
  - ordinary single/batch calls still pass;
  - the owner keeps signer management, approvals and value;
  - delegatecall and static/unknown call types are denied;
  - self-target is denied in single, try-mode and batch (including `uninstallModule` and nested `execute`);
  - installed, foreign and hook module targets are denied;
  - EntryPoint v0.8/v0.9 targets are denied;
  - native value is denied;
  - 8 forbidden selectors are denied in single, try and batch, with no partial batch;
  - owner-granted `SessionCallExecutor` sessions targeting another executor or `rotateSigner` are blocked at execution;
  - the owner can uninstall the hook, and the unhooked account is then exposed (proving the hook is what stops it);
  - recovery and signer selectors match the account ABI;
  - fuzz: the deny-list is a superset of `SessionCallExecutor` (512 runs), and only non-forbidden selectors reach a target (512 runs).
- `contracts/test/PrigenRecoverableAccountPrototype.t.sol` — 11 tests. Covers:
  - the factory address is deterministic and commits to owner, hook and salt;
  - the counterfactual account deploys through a real EntryPoint `initCode` UserOperation;
  - the factory refuses chain 1;
  - recovery by ECDSA + P-256 guardians only after the delay, after which the old key gets AA24 and the new key executes;
  - owner cancel, plus replay refused after cancel;
  - outsiders, guardians and an installed executor cannot cancel or reconfigure;
  - quorum checks: below threshold, duplicate guardian, non-guardian, forged claim, wrong request, raw hash, sibling account, a second pending request;
  - unreachable, duplicate, unsafe and oversized recovery requests;
  - recovery into a 16-signer set at the cap with overlap;
  - guardian configuration: a guardian change cancels the pending request and voids unsubmitted approvals; recovery can be disabled;
  - constructor validation.
- `contracts/test/ConfidentialVaultDepositExecutor.t.sol` — 14 tests on the Zama cleartext FHEVM mock stack, with `isolate = true` so transient ACL grants expire between calls. Covers:
  - a within-budget join lands for the account;
  - an over-budget join moves an encrypted zero without reverting, and the exact remainder still fits;
  - a single request above the budget, including `type(uint64).max`, moves nothing;
  - the period resets and aligns to whole periods;
  - a balance shortfall still consumes the budget;
  - fuzz against a plaintext budget model (48 runs × 3 joins);
  - ACL: persistent grants for executor, account and viewer only, agent decryption reverts, the agent and the executor cannot read the deposit;
  - inputs encrypted for the wrong contract or user, and a reused budget handle, are refused;
  - only the agent, only the session batcher, no cross-account use;
  - de-whitelisting stops the session immediately;
  - expiry and the call limit;
  - revoke, revoke-all, and uninstall/reinstall never resurrect a session;
  - 13 grant, whitelist and installation validation cases;
  - selector identity.
- Mutations, each caught by these suites:
  - budget clamp removed (4 failures);
  - `FHE.allowThis` removed (`ACLNotAllowed` across the suite);
  - transient grant to the account removed;
  - beneficiary changed to the agent;
  - hook self-target check removed;
  - hook selector check removed;
  - hook module probe removed;
  - recovery delay check removed;
  - recovery nonce not consumed.
- Slither 0.11.6 (`scripts/security-scan.py`, all detectors) passes for all 10 targets. Triage for the 4 new targets is file- and function-exact in `is_triaged`:
  - hook: bounded `calls-loop`, and assembly used only to cap probe return data;
  - factory: `reentrancy-events` across CREATE2 and `too-many-digits` in creation code;
  - executor: intentional period floor (`divide-before-multiply`), and `reentrancy-no-eth` whose only external calls are FHE library calls into the Zama executor/ACL;
  - executor: `unused-return` of `FHE.allow*` and `executeFromExecutor`;
  - executor and recovery: Low timestamp findings.

**What the mocks do not prove.** The FHEVM mock stack computes in cleartext. It checks logic and ACL, not real ciphertexts, coprocessor latency, HCU limits on Sepolia, or KMS decryption. The batcher and token mocks are PrigenFi test code. Compatibility with Zama's deployed Sepolia `DepositVaultBatcherConfidential`, in particular its acceptance of an empty-proof handle allowed to the account, is **not proven**.

## Pinned dependencies and provenance

The packages were added as root devDependencies with exact versions; the lockfile was updated deliberately. They are used only by contract compilation and tests.

| Package                                    | Version | Source and provenance                                                                                                                                                                                                                                                    |
| ------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@fhevm/solidity` (official Zama FHE lib)  | 0.13.4  | npm. SLSA provenance names `github.com/zama-ai/fhevm`, `refs/heads/release/0.13.x`, commit `ee31bbd1e3fa60d16eec84d6e32e20e98515adc1`. Integrity `sha512-640bez2L…urCRRA==`; tarball SHA-256 `06cae11f3a704150b71663fa66cde507ca5c16885a167ca37568eecc2bc2192c`.         |
| `@fhevm/forge` (Zama cleartext mock stack) | 0.14.0  | npm. SLSA provenance names `github.com/zama-ai/fhevm-mocks`, `refs/heads/release/0.14.x`, commit `22e341ae80e96e592de5dbb3cdbe53da5d3898f8`. Integrity `sha512-ip8CXyU1…DbiJiUAA==`; tarball SHA-256 `9c16e4d19c59bb59ccf20177c893ab7a7f3298d5be04aec2b85cb35fea7110da`. |
| `encrypted-types`                          | 0.0.4   | npm, `github.com/confidential-token-association/encrypted-types`. Integrity `sha512-f55ccBBU…FOpokJUaQ==`; tarball SHA-256 `1a7b9435b4c72ec0a12f7afcbc1b293fdb5c285c3282404701b12aae7fe9d4aa`.                                                                           |
| `forge-std`                                | 1.11.0  | GitHub `foundry-rs/forge-std` tag `v1.11.0`, commit `8e40513d678f392f398620b3ef2b418648b33e89` (codeload tarball, lockfile integrity `sha512-WyaCm3uB…/JIUJfSpqjwA==`). Used only by `TestFhevm`-based tests.                                                            |

The attestation subjects' sha512 digests equal the lockfile integrity values. The Sigstore signatures on those attestations were **not** independently verified in this session.

Installed source SHA-256:

| File                                    | SHA-256     |
| --------------------------------------- | ----------- |
| `@fhevm/solidity/lib/FHE.sol`           | `d2f17d7f…` |
| `@fhevm/solidity/lib/Impl.sol`          | `1e167433…` |
| `@fhevm/solidity/config/ZamaConfig.sol` | `5a4459d6…` |
| `encrypted-types/EncryptedTypes.sol`    | `773d545d…` |
| `@fhevm/forge/src/TestFhevm.sol`        | `1a61cd76…` |
| `forge-std/src/Test.sol`                | `b1b48a4d…` |

`@fhevm/solidity` 0.13.4 lists optional native `solidity-comments-*` binaries. They are installed but never built or loaded (they are not in `onlyBuiltDependencies`).

Adding the remappings changed the compiler metadata, so the CBOR metadata hash of every contract changed. `pnpm contracts:build` regenerated `packages/shared/src/generated/*`: only the metadata hash differs, with no runtime logic change. The legacy `AgentVault` runtime check in `packages/sdk` compares full runtime code, so it will not match an `AgentVault` compiled before this change. No public `AgentVault` deployment is part of the product.

## Before any Sepolia deployment

1. Get an independent review of all four contracts and of the v0.2 base.
2. Read Zama's deployed batcher source or verified bytecode and confirm:
   - the empty-proof `fromExternal` path;
   - how `join` handles the ACL;
   - which handle `join` returns.
3. Pin the router ABI, or keep the router refused.
4. Measure HCU per `executeJoin` on the real coprocessor.
5. Test smart-account user decryption (or ACL delegation) for the owner.
6. Have the owner explicitly authorize the deployment and the dedicated test wallet.
