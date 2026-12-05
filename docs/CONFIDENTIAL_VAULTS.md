# Zama confidential vaults — research and integration plan

Researched 2026-12-05. The zama.org, docs.zama.org and app.zama.org websites were not reachable from the cloud session, so every fact below comes from Zama's public GitHub source, which was reachable:

- `zama-ai/sdk` at commit `19873b2` (2026-12-04), `@zama-fhe/sdk` 3.9.2: `packages/sdk/src/vaults/*` and `docs/gitbook/src/guides/vaults/*`.
- `zama-ai/protocol-registry`, `testnet.json` SHA-256 `68be316c…93b5`. This file is byte-identical to PrigenFi's pinned `infra/zama-registry/testnet.json` (source commit `9328399`).
- Public announcements, found by web search and not read in full: Zama's posts on Yield.xyz integration and the Plume/NUVA/Yuzu vaults, the Zama App post, the September 2026 expansion (16 curated vaults plus a confidential swap protocol), and the June 2026 Morpho × Steakhouse launch.

**Status: researched and verified against the registry only. No on-chain check has run yet.** `pnpm verify:vaults` exists but has not been run against Sepolia. No deposit has been made.

## How a confidential vault works

1. **Assets and shares are ERC-7984 confidential tokens.** The confidential asset is, for example, `cUSDCMock`, which wraps `USDCMock`. The confidential share is, for example, `csteakcUSDC`, which wraps the ERC-4626 vault's share token.
2. **A deposit joins a batch.** It does not complete in its own transaction. The encrypted amount goes to the open batch of the vault's _deposit batcher_ (`DepositVaultBatcherConfidential`).
3. **A batch moves through four states:**
   - `pending`: the depositor can `quit`.
   - `dispatched`: the batch was sent to the vault and is waiting for the result.
   - `finalized`: the batch settled at the vault's exchange rate; the depositor can `claim` shares.
   - `canceled`: the batch did not go through; the depositor can `quit` to get the deposit back.
4. **A keeper moves batches forward.** An off-chain keeper dispatches each batch to the ERC-4626 vault (a Morpho VaultV2 run by a named curator), finalizes it, and claims for every depositor. `dispatch`, `finalize` and `claim` are permissionless fallbacks.
5. **Redemptions run the same way in reverse.** They use a _redeem batcher_, take confidential shares in and pay the confidential asset out.
6. **Vault groups hide which vault was chosen.** The router (`VaultBatcherConfidentialRouter`, ownerless) sends one leg to every vault in the group. The chosen vault gets the real amount and the others get an encrypted zero. Privacy rules for clients:
   - Join through the group.
   - Only ever add vaults to the end of a group.
   - Quit every leg or none.
   - Decrypt every leg together.
   - Store the chosen vault only in the user's own storage.
7. **The router only accepts registered wrappers.** It accepts only wrappers listed in `TOKEN_WRAPPER_REGISTRY`.
8. **Redemptions need operator approvals.** Through the router, the account first approves the router as ERC-7984 operator on each share token, for 365 days. A wallet that can bundle calls atomically (a Safe, a smart account, or an EIP-5792 wallet) can use the direct route instead and needs no approvals.
9. **Every action can be prepared instead of sent.** Each SDK action has a `prepare*` form that returns plain `{to, data, value}` calls with encryption proofs bound to the sending account. This is the integration point for PrigenFi's smart account and session executor.
10. **An over-balance transfer moves zero instead of reverting.** The SDK checks the decrypted balance before a join. Any custom pipeline must do the same.

Installed version: PrigenFi pins `@zama-fhe/sdk` 3.7.1, which already ships the `vaults` subpath. 3.9.2 is the current upstream version; upgrading is a separate, reviewed change.

## Sepolia catalog (from the pinned registry)

`deriveConfidentialVaultCatalog()` in `packages/shared/src/confidential-vaults.ts` links 15 vaults. Router: `0xD5BBFF95F3401aeC3B111664F6b72EdAe73814e8`.

| Vault                               | Asset → share           |
| ----------------------------------- | ----------------------- |
| Steakhouse Confidential Prime USDC  | cUSDCMock → csteakcUSDC |
| Steakhouse High Yield USDC          | cUSDCMock → cbbqUSDC    |
| Steakhouse High Yield USDT          | cUSDTMock → cbbqUSDT    |
| Steakhouse Prime USDT               | cUSDTMock → csteakUSDT  |
| Steakhouse tGBP                     | ctGBP → cbbqTGBP        |
| Wintermute USDC Prime / Select      | cUSDCMock → carmUSDCp/s |
| Wintermute USDC Looping Pendle      | cUSDCMock → carmUSDCl   |
| Wintermute USDT Prime / Select      | cUSDTMock → carmUSDTp/s |
| RockawayX USDC Yield / RWA Strategy | cUSDCMock → croxUSDCy/r |
| Gauntlet USDC Frontier              | cUSDCMock → cgtusdcf    |
| Bitwise RWA Lending                 | cUSDCMock → cbwUSDCr    |
| Flowdesk High Yield USDT            | cUSDTMock → cfUSDTe     |

Two registry vaults are reported as unlinked, not guessed: Wintermute WBTC Select and Flowdesk AUSD RWA Strategy have no `underlying_token_address` in the registry.

**Recommended first vault: Steakhouse Confidential Prime USDC.**

- It takes `cUSDCMock`, the same wrapper PrigenFi's Zama UI already shields.
- It is the mainnet launch vault.
- It has a `WhitelistSendAssetsGate` that makes its deposit batcher the vault's only depositor.

## Swap (app.zama.org/swap) — still blocked

The registry lists `CONFIDENTIAL_SWAP` (a UUPS proxy, the RFQ protocol) on Sepolia at `0xab86…8e20`, the address PrigenFi already identity-checks, and on mainnet. The Zama SDK source at `19873b2` has **no swap or RFQ module**. Public announcements describe the swap as a private, invite-only beta with whitelisted market makers. Programmatic swaps therefore stay blocked: there is no public interface and no verified pairs or liquidity. PrigenFi will not fall back to a public swap.

## What this changes in the roadmap

Confidential vaults are the first **publicly documented, SDK-supported confidential venue on Sepolia**. They give Milestone 3 a real target that does not depend on Zama sharing the RFQ ABI:

> agent proposes a confidential yield allocation → owner approves → encrypted deposit through a vault batcher → keeper settlement → claim confidential shares → redeem.

**Risks to show users:**

- Settlement depends on the keeper.
- Batchers can be paused or closed by their owner.
- Yield comes from third-party Morpho curators, not from Zama or PrigenFi.
- Shielding is public, so it reveals a deposit's maximum size.
- Sepolia vaults hold mock assets and prove nothing about mainnet yield.

## What exists now

- `packages/shared/src/confidential-vaults.ts`: catalog derivation, read ABI (from the SDK's `vault-batcher.abi.ts` and ERC-4626) and `assessConfidentialVault()`.
  - Checks against the registry: vault code, `vault.asset()`, and for each batcher `vault()`, `fromToken()` and `toToken()` in the right direction.
  - Reads `paused()`, `closed()` (missing on older generations, so reported as unknown), `currentBatchId()` and `minBatchAge()`.
  - Status is `consistent`, `inconsistent` or `unavailable`. A dead RPC is reported as unavailable, never as a finding about the vault.
  - Always returns `executionAllowed:false`.
- `pnpm verify:vaults` (`SEPOLIA_RPC_URL`, read-only, pinned block, registry hash check) and `pnpm verify:vaults --catalog-only` (offline).
- Tests:
  - `tests/confidential-vaults.test.ts`: 7 tests against the pinned registry and a stub reader.
  - `tests/confidential-vaults-local.test.ts`: live Anvil test against deployed read stubs in `contracts/test/helpers/ConfidentialVaultFixtures.sol`, which are not Zama code.
  - Mutation checks: removing the batcher-vault identity check, or reporting a missing `closed()` as false, each fail the suite.

## Next

1. You run `pnpm verify:vaults` on Sepolia (CLI prompt 9).
2. You make the first Sepolia vault deposit with your keystore wallet (CLI prompt 10). The Zama SDK `prepareDeposit` returns calls, you sign each one with `cast send --account <keystore>`, and the keeper settles. Record transaction hashes only.
3. Then PrigenFi integration:
   - a read-only vault panel (catalog, live status, batch states);
   - a typed `vault-deposit` proposal kind with policy checks;
   - an owner-approved session scoped to the router or batcher `join` selector.

   That last step needs an FHE-aware amount bound, because ERC-7984 amounts are encrypted.
