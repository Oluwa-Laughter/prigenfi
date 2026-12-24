# Zama confidential vaults — research and integration plan

Researched 2026-12-05. The zama.org, docs.zama.org and app.zama.org websites were not reachable from the cloud session, so every fact below comes from Zama's public GitHub source, which was reachable:

- `zama-ai/sdk` at commit `19873b2` (2026-12-04), `@zama-fhe/sdk` 3.9.2: `packages/sdk/src/vaults/*` and `docs/gitbook/src/guides/vaults/*`.
- `zama-ai/protocol-registry`, `testnet.json` SHA-256 `68be316c…93b5`. This file is byte-identical to PrigenFi's pinned `infra/zama-registry/testnet.json` (public commit `944485d168957ae5857e675281eec0329c7fb9ff`, a sync from Zama's internal source commit `9328399`; the latter does not resolve in the public repository).
- Public announcements, found by web search and not read in full: Zama's posts on Yield.xyz integration and the Plume/NUVA/Yuzu vaults, the Zama App post, the September 2026 expansion (16 curated vaults plus a confidential swap protocol), and the June 2026 Morpho × Steakhouse launch.

**Status (updated 2026-12-07):** live read-only checks pass on Sepolia, and a full deposit → settlement → claim → redeem → claim round trip has run from the owner's test wallet. See "Sepolia lifecycle" below. _Original 2026-12-05 status: researched and verified against the registry only; no on-chain check or deposit yet._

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

Installed version: `@zama-fhe/sdk` and `@zama-fhe/react-sdk` 3.9.2 since 2026-12-07 (reviewed upgrade from 3.7.1, see `docs/ZAMA_INTEGRATION.md`). The December 7 lifecycle runs below used 3.7.1, where a deposit was an operator grant plus `batcher.join`; with 3.9.2 it is one `confidentialTransferAndCall` on the confidential asset.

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

## Realized yield (read-only)

The registry's vaults wrap public ERC-4626 vaults (Morpho VaultV2), so their share price is public even though deposit amounts are not. `measureRealizedYield()` in `packages/shared/src/vault-realized-yield.ts` reads `decimals()`, `asset()` and `convertToAssets(one share)` at two blocks, plus both block timestamps.

- **What is measured:** the realized share-price change between the two blocks, in basis points, and the same figure scaled linearly to 365 days (simple, not compounded). Both are rounded to 0.01 bps, halves away from zero. Share prices are integer strings in the asset's base units.
- **Backward-looking:** it says what happened over that period. It is not a forecast, a quoted rate or a depositor's own return (batch settlement time and entry price differ).
- **Unavailable, never a number:** failed, timed-out or non-archive RPC; a period under 24 hours; a zero share price; a reversed block range; a contract that does not answer the ERC-4626 reads; `asset()` or `decimals()` differing between the blocks.
- **Sepolia:** these vaults hold mock assets. A Sepolia figure says nothing about mainnet yield, and every Sepolia result carries that caveat.
- **Not in the UI:** no page, API route or MCP tool shows it yet. Nothing is stored.

`pnpm measure:yield -- --vault <id> --days 7` runs it against `SEPOLIA_RPC_URL` (read-only; prints "skipped" when unset).

## Next

1. You run `pnpm verify:vaults` on Sepolia (CLI prompt 9).
2. You make the first Sepolia vault deposit with your keystore wallet (CLI prompt 10). The Zama SDK `prepareDeposit` returns calls, you sign each one with `cast send --account <keystore>`, and the keeper settles. Record transaction hashes only.
3. Then PrigenFi integration:
   - a read-only vault panel (catalog, live status, batch states);
   - a typed `vault-deposit` proposal kind with policy checks;
   - an owner-approved session scoped to the router or batcher `join` selector.

   That last step needs an FHE-aware amount bound, because ERC-7984 amounts are encrypted.

## Sepolia lifecycle — December 7, 2026 (Master B S2 and S3)

Vault: **Steakhouse Confidential Prime USDC** (`steakhouse_confidential_prime_usdc`, vault `0x3DEc…801f`, deposit batcher `0xF66F…bE28`, redeem batcher `0x9f3c…8543`, share `csteakcUSDC` `0x3f07…6f71`). Owner test wallet `0xFcb3…5AC6`.

Before the run, `pnpm verify:vaults` reported the catalog consistent at block 12289355, with this vault accepting deposits. Every transaction below was re-read read-only. Only hashes, blocks, batch ids and states are recorded here, never amounts or balances. Each join's decrypted joined amount was compared with the request inside `scripts/zama-owner-session.ts`, which printed only `joinedEqualsRequested: true`.

The vault was joined on its own, not through a router group. The trade-off: the chosen vault is publicly visible, while the amount stays encrypted.

| Step                                                        | Tx hash                                                              | Block    | Who sent it          | Verified                                                                                                                 |
| ----------------------------------------------------------- | -------------------------------------------------------------------- | -------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| S2 operator grant on cUSDCMock to the deposit batcher (1 h) | `0x391f8e0508695db59ae5531b1e1fff32f511853d2296be09cf85197aa54a654d` | 12289381 | owner                | `OperatorSet(owner → deposit batcher)`                                                                                   |
| S2 deposit join                                             | `0x70e2ac8abf003a6ae7e6f09885c5e88d70ec645e31e3f64e9e6d879fcf5d077f` | 12289384 | owner                | `Joined(batch 2121, owner)`; BatchRef = deposit batcher, batch **2121**, owner                                           |
| Batch 2121 dispatch and finalize                            | —                                                                    | —        | Zama keeper          | `Pending` → `Dispatched` 16:07 → `Finalized` 16:11 (local time); no permissionless dispatch needed                       |
| S2 claim (keeper, through Multicall3 `aggregate3`)          | `0x1f4a29dfc2c3ec27ea666cf6e945ab33e0a4dd1cdacc4e576c7db84ce0938f4b` | 12289441 | keeper `0xA90b…78B7` | csteakcUSDC `ConfidentialTransfer(deposit batcher → owner)`                                                              |
| S2 operator grant on csteakcUSDC to the redeem batcher      | `0xb3d6699aa548cd06a2202628de96db26591494f62c2bfa724b775da87bfacae4` | 12289455 | owner                | `OperatorSet(owner → redeem batcher)`                                                                                    |
| S2 redeem join (all shares)                                 | `0x57d3551d6fac4a3079fcbca88f27ee9c1f25d1a4be0d44ba9d920b125f494106` | 12289457 | owner                | `Joined(batch 2120, owner)` on the redeem batcher                                                                        |
| S3 deposit join (after owner approval)                      | `0xc3db429ab76fdb0ce69248d3febb9336301c38870ff59c77a9bba2a3031a7a06` | 12289507 | owner                | `Joined(batch 2122, owner)`; operator grant still active, so no new grant                                                |
| Redeem batch 2120 and deposit batch 2122                    | —                                                                    | —        | Zama keeper          | both `Finalized`, dispatched at the same time                                                                            |
| Keeper claim of both batches (Multicall3)                   | `0x6c8665064ee0fc29bbc160cc95f94007223eac16b5d0fd23aae2220c44e08762` | 12289726 | keeper               | cUSDCMock `ConfidentialTransfer(redeem batcher → owner)` and csteakcUSDC `ConfidentialTransfer(deposit batcher → owner)` |

**S3, end to end with the product.** A local production build served the web app and hosted MCP, connected to the operator's database with migration 0007 applied, owner sign-in on Sepolia and a server-side Sepolia RPC.

1. The owner signed in with SIWE on chain 11155111 and created a research profile (markets `stablecoins` and `defi`).
2. The agent, over hosted MCP with that profile's bearer key:
   - researched USDC on Ethereum through DEX Screener (`research_market_search`);
   - read the live vault status (`confidential_vault_status`: consistent, accepting deposits, at block 12289499);
   - created deposit proposal `83f16845-ae2a-4c94-9a0a-3b9bd592afc3`, which was pending with no policy findings. Its two research references are the DEX Screener pair and the server's Sepolia vault check.
3. The owner approved it through `/api/proposals/:id/decision`. The response said nothing was signed, sent or authorized.
4. The owner signed the deposit outside the app (row "S3 deposit join").
5. The owner linked the transactions with `POST /api/proposals/:id/evidence`. The server verified each receipt against the vault and stored `deposit-join` (batch 2122) and `claim` (the keeper's multicall).
   - Correctly refused: the S2 join and S2 operator grant (`TX_BEFORE_APPROVAL`), and the join hash submitted as a claim (`EXPECTED_EVENT_MISSING`).
   - The final proposal record has the agent → owner trail, two evidence rows, `executionAllowed:false` and no amount fields.

**Signing.** The owner's test key was in the git-ignored `.env` on the owner's instruction of 2026-12-07. A git-excluded local helper answered the session script's handoffs. It was limited to Sepolia and to cUSDCMock, csteakcUSDC and this vault's two batchers, and it never printed the key. The S3 driver used the key only to sign the SIWE message. The web server ran with `PRIVATE_KEY` removed from its environment.

**What this does not prove.** It does not prove an in-browser deposit flow; the browser still has no deposit UI. Nor does it prove router groups, a canceled-batch refund (`quit` or `recover`), recipient-side decryption, or anything about mainnet yield. SDK 3.7.1 has no `prepareDeposit`, which arrives in a later release. The session script uses `Vault.deposit` and `Vault.redeem` through a signer that hands every call to the owner instead.

## In-app vault flow — December 7, 2026 (Master C Build 2)

`/vaults` (and the "Deposit in the app" link on approved deposit proposals) runs the flow with the user's own wallet through the Zama React SDK 3.9.2 vault hooks:

1. **Choose** a vault from the pinned catalog, deposit or redeem, and **single vault** or **router group** (2–4 vaults that take the same confidential asset). The page explains the privacy trade-off: a single-vault join shows which vault was joined (never the amount); a group join gives every vault an encrypted leg, so observers cannot tell which vault holds the amount, and redeeming later needs a router operator approval per share token.
2. **Shield if needed**: the verified shield tools from `/portfolio` open inline for the vault's confidential asset.
3. **Review and sign**: the number of wallet prompts is shown up front (`vaultPromptPlan`: a decryption-permit signature if none is active, router approvals for a group redeem counted from `isOperator` on each share token, and one join transaction). Immediately before signing, the browser runs `runConfidentialVaultLiveCheck` on exactly the selected vaults through the wallet's Sepolia RPC; anything other than `consistent` (and, for deposits, `acceptsDeposits`) stops the flow with "Nothing was signed".
4. **Batch tracker**: each join's `BatchRef` (vault id, side, batcher, batch id, tx hash, time; never an amount) is stored only in this browser's `localStorage`, keyed by owner and chain (`apps/web/src/lib/vault-batch-refs.ts`). Each row reads `useBatch` and shows pending → dispatched → finalized, or canceled, with Claim and Quit when the batch allows them. A failed read says "unavailable", never a guessed state.
5. **Proposal evidence**: started from an approved proposal, the join and the later claim are posted to `POST /api/proposals/:id/evidence` (hash, step and idempotency key only). If the owner has no session or the server cannot read the receipt, the page says so and the inbox's manual link still works.

`/portfolio` lists the vaults found in those browser refs. The share balance is decrypted only after the owner signs a permit, in the browser. The asset value is an **estimate** from the exchange rate of the newest finalized batch the browser knows about, labelled as such, and "unavailable" without one.

**Evidence:** unit tests (`tests/vault-batch-refs.test.ts`), and browser tests (`tests/browser/vaults.spec.ts`) at 320–1440 px with the wallet mocked only at the EIP-1193 transport and every off-origin request intercepted. They check the wallet gate, the prompt plan, the fail-closed live check, that no request body leaves the browser with the amount (decimal, base units or hex), that no signing was requested, and the browser-only refs. **Not proven:** a real deposit, claim, quit or redeem through the app on Sepolia. That needs the owner's wallet signature and is the next owner-run check.
