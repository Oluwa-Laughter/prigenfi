# Zama integration

## Verified discovery

Official registry: https://github.com/zama-ai/protocol-apps/blob/main/docs/addresses/testnet/sepolia.md

Read-only verification is recorded in `docs/evidence/zama-registry.json`. At Ethereum Sepolia block **12089561**, all seven official test wrappers and their underlying contracts had deployed bytecode, matching `underlying()`, `decimals()` and `rate()`. They are **unbacked, test-only assets**, not production or redeemable tokens.

| Product name | Official test wrapper symbol | Wrapper address                              | Underlying decimals / wrapper decimals | Rate          |
| ------------ | ---------------------------- | -------------------------------------------- | -------------------------------------- | ------------- |
| cUSDC        | `cUSDCMock`                  | `0x7c5BF43B851c1dff1a4feE8dB225b87f2C223639` | 6 / 6                                  | 1             |
| cUSDT        | `cUSDTMock`                  | `0x4E7B06D78965594eB5EF5414c357ca21E1554491` | 6 / 6                                  | 1             |
| cZAMA        | `cZAMAMock`                  | `0xf2D628d2598aF4eAF94CB76a437Ff86CA78FfbFB` | 18 / 6                                 | 1000000000000 |
| cWETH        | `cWETHMock`                  | `0x46208622DA27d91db4f0393733C8BA082ed83158` | 18 / 6                                 | 1000000000000 |
| cBRON        | `cBRONMock`                  | `0xaa5612FA27c927a0c7961f5AEFEE5ba3A0F9C891` | 18 / 6                                 | 1000000000000 |
| cXAUt        | `cXAUtMock`                  | `0xe4FcF848739845BC81Dee1d5352cf3844F0a60C7` | 6 / 6                                  | 1             |
| ctGBP        | `ctGBPMock`                  | `0xfCE5c7069c5525eF6c8C2b2E35A745bA20a2F7CC` | 18 / 6                                 | 1000000000000 |

The test wrapper `cZAMAMock` uses a publicly mintable test underlying **distinct** from the real Sepolia ZAMA token. The verified rates matter: cZAMA, cWETH and several others use 18-decimal underlying tokens and 6-decimal confidential wrappers. Never reinterpret a decimal value as wallet units without reading both `decimals()` and `rate()`.

The UI repeats verification before enabling operations. This proves deployed metadata compatibility, not real FHE execution, implementation audit, availability SLA or token value.

## Installed API

`@zama-fhe/sdk` and `@zama-fhe/react-sdk` are exactly 3.7.1. The official SDK `AGENTS.md`, LLM map, release source, declarations and react-wagmi example were inspected. `ConfidentialWallet` uses `ZamaSDK.createWrappedToken`, `WrappedToken.shield(amount, {approvalStrategy:'exact'})`, `Token.balanceOf(owner)`, `Token.confidentialTransfer(to, amount)` and `WrappedToken.unshield(amount)`. The frontend uses their official hooks through `ZamaProvider` and the wagmi adapter. It does not manually compose wrapping or encryption.

Testnet mock token `mint(address,uint256)` is a public faucet limited by the official mock implementation; the UI requests 100 tokens and waits for the receipt. No unlimited underlying approval is requested. Human amounts are validated before bigint conversion; public and confidential decimal units are separate.

## Four separate permissions

- ERC-20 allowance: shield's exact public-token approval to its wrapper, where needed.
- Off-chain decryption permit: explicit user click, one token scope, one-day configured lifetime, in-memory storage.
- On-chain decryption delegation: not exposed; granting it would change who can decrypt, and requires separate authorization/revocation design.
- Confidential token operator: not exposed to agents or this vault; an operator may spend without the ERC-20 vault limits.

A permit does not add ACL rights. No arbitrary owner address decryption is exposed to MCP or API. The UI's direct wallet hooks bind signing to the connected user. Decrypted balances are held only in an isolated in-memory query/SDK cache, removed on unmount/account/chain changes. No error or lifecycle event payload is logged.

Addresses, timing, contract calls, public amounts shielded/unshielded, and transaction receipts are publicly observable. FHE receipt inclusion does not mean the ciphertext computation/decryption is ready. Transfer/unshield controls require the user-authorized balance permit; errors are controlled and contain no private values.

## Unshield recovery

The SDK orchestrates unwrap → proof wait → finalization. The UI uses `usePendingUnshield` / `useResumeUnshield` for in-session recovery. Persistence across reload is not implemented because private stores are intentionally ephemeral. Keep the unwrap transaction hash; a reviewed durable nonsecret recovery journal is needed before this is a robust product flow.

## Swap and vault investigation

The official SDK 3.7.1 provides `createVault(sdk, {depositBatcher, redeemBatcher, vault?})` in `@zama-fhe/sdk/vaults`, with `deposit`, `redeem`, and batcher `join`, `dispatchBatch`, `claim`, `quit`, `recover`, `batchState`. It grants scoped token operators to batchers; use requires a separately verified financial policy and asynchronous state/finality handling.

The reviewed Sepolia registry lists wrapper infrastructure and csteakcUSDC but does not establish a supported PrigenFi confidential trading venue; these have NOT been fully interface-verified, simulated or exercised by PrigenFi. No venue adapter is shipped. Availability of a transfer method or a documented SDK vault class is not evidence of a confidential swap integration.

## External blocker and tooling limits

_Superseded on 2026-12-07: the lifecycle has now run on Sepolia; see "Sepolia lifecycle with the owner's test wallet" below. The paragraph is kept as history._

No dedicated PrigenFi Sepolia test wallet has been provisioned in this session. There is no funded, user-approved signer with which to run the mint → shield → permit → decrypt → encrypted transfer → unshield lifecycle. No signing secret was requested or read. A founder-provisioned wallet through the app is required; no key should be shared with an engineer or LLM.

Foundry tests exercise ordinary EVM vaults, not FHE cryptography. The official Hardhat template at ec84e1aa1b0a3ef61d9795ef8bf367115b79272f was inspected and still lists the legacy relayer dependency. It was not copied into PrigenFi. No custom confidential contract or local FHEVM integration harness is claimed. SDK declarations compile; discovery reads were real; confidential write flows remain unverified on Sepolia.

## Product crypto-only allowlist — November 11, 2026

The table above is **historical verification evidence** of the broader official Sepolia registry, not the active PrigenFi token menu. The active product, SDK allowlist, research planning and MCP capability list now expose only **cUSDC, cUSDT, cZAMA and cWETH** as unbacked crypto-focused test wrappers. The historical cBRON, cXAUt and ctGBP reference entries remain here for provenance; they are not selectable in the wallet product or accepted as confidential plan assets. No private swap venue or financial execution is enabled.

## Sepolia lifecycle with the owner's test wallet — December 6–7, 2026 (Master B S1)

The full cUSDCMock lifecycle ran on Ethereum Sepolia (11155111) from the owner's dedicated test wallet `0xFcb3C3195dFdB51B41bb7F0e659F05028Aa25AC6`. Per the run's rules this record holds only tx hashes, blocks and states, never balances or amounts. Every receipt was re-read read-only after the fact.

| Step                        | What happened                                                                                                                                                    | Tx hash                                                              | Block    | Verified                                                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| Clear EIP-7702 delegation   | The wallet had been delegated to `0xd2667c8C…08aA`; the owner cleared it (type-4 tx to the zero address).                                                        | `0x24796e11bace21ecb772baa9d956837b596f3de71dbe49e404d27d3500463768` | 12284448 | Wallet has no code afterwards                                                                                              |
| Mint USDCMock               | Public test faucet `mint(address,uint256)` on `0x9b5C…DFfF`                                                                                                      | `0x7396c58f8413f2ec8de48cd140f7d8d2ae9e6e2f20ec193064eeeb7370844546` | 12284422 | Status success; `Transfer` to wallet                                                                                       |
| Exact approval              | `approve(cUSDCMock, exact amount)`, not unlimited                                                                                                                | `0x5b2192dca64a31e79aa35bbb935ec00fc47bc58b53ec960fdcc3c9ab30af9021` | 12284511 | `Approval` equals the shield amount                                                                                        |
| Shield                      | `wrap(address,uint256)` on cUSDCMock                                                                                                                             | `0x1188aa2a4ec4d9bda4c8c8e6fe6abe604e13d197c4e1d7dbfeae4145f782a896` | 12284544 | Underlying `Transfer` to wrapper equals the approval; confidential mint `ConfidentialTransfer(0x0 → wallet)` with a handle |
| Decryption permit + decrypt | EIP-712 `UserDecryptRequestVerification` (domain "Decryption" v1, chain 11155111, verifier `0x5D8B…7478`, scope cUSDCMock only); relayer user-decrypt            | off-chain                                                            | —        | Signature recovered to the wallet; decrypted balance **equals the shielded amount** (value not recorded)                   |
| Confidential transfer       | `confidentialTransfer(address,bytes32,bytes)` to the owner's second address `0x667a…A0F2`, amount encrypted by the relayer (handle type euint64, chain `aa36a7`) | `0xc27b8fc2f498c86f25875a514d42a03cf3c5b18487475f02239d123391bcb0aa` | 12284760 | Status success; `ConfidentialTransfer(wallet → 0x667a…)`; handle equals the one the session encrypted                      |
| Unshield, phase 1           | `unwrap(address,address,bytes32,bytes)`                                                                                                                          | `0xceb1d08ab2d430fdb163c09e66a3acb13f5cda54d9b7e0887cd8b296e906fd89` | 12289338 | Status success; confidential burn and `UnwrapRequested`                                                                    |
| Unshield, phase 2           | `finalizeUnwrap(bytes32,uint64,bytes)` with the KMS public-decryption proof                                                                                      | `0x597f0814d31976d786835326e691428b4bcf71ba06ee2b4aa3a92a16d0ad1d4d` | 12289340 | Status success; USDCMock `Transfer(wrapper → wallet)` equals the requested amount; `UnwrapFinalized`                       |

**How it was signed.** Through the encrypted transfer, the owner signed every step with a Foundry keystore (`cast send --account …`, `cast wallet sign --account … --data --from-file …`). The FHE steps used `scripts/zama-owner-session.ts`. It drives the official SDK 3.7.1 (`ZamaSDK`, `node()` relayer, in-memory storage only) through an EIP-1193 wallet that never signs. Each typed-data or transaction request is written to a handoff file, and the script waits for the owner's signature or tx hash. The script prints only a `decrypt` equality check, never a value. On 2026-12-07 the owner put the test wallet's key in the git-ignored `.env` and told the operator session to finish the run unattended. A git-excluded local helper (not in the repository) then answered the unshield handoffs. It worked only on Sepolia, sent only to the cUSDCMock wrapper and never printed the key.

**Findings.**

- `cast wallet sign --data --from-file` signs the SDK's typed data correctly. Recovering it with viem only works after converting the JSON's decimal-string `uint256` fields to integers. Hashing them as strings gives a different digest. An early check made that mistake and asked the owner to re-sign a digest with `--no-hash`, which the SDK correctly rejected.
- The relayer (`relayer.testnet.zama.org`) publishes IPv6 addresses. On a host without an IPv6 route, Node's default 250 ms per-address connection race timed out 5 of 8 times. With `ipv4first` and a 2 s attempt timeout it succeeded 8 of 8 times. The script sets both, and retries relayer failures only until a transaction has been handed off.
- The SDK checks the confidential balance before a transfer by default. Keep that check: an FHE transfer larger than the balance does not revert, it silently moves zero.
- The configured Sepolia RPC limits `eth_getLogs` to a 10-block range. Event lookups for this record used a public read-only RPC.

This proves the shield → permit → decrypt → encrypted transfer → unshield lifecycle on Sepolia with official test wrappers. It does not prove recipient-side decryption, a confidential venue, settlement, or anything on mainnet.
