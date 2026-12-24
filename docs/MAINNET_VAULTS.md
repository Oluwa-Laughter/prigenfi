# Zama mainnet confidential vaults (reference list, read-only)

PrigenFi keeps a pinned copy of the Ethereum mainnet vault list that Zama publishes in its protocol registry. It is reference data. **PrigenFi cannot deposit to, redeem from, or propose any mainnet vault.**

## Source

- Repository: `zama-ai/protocol-registry`
- Public commit: `944485d168957ae5857e675281eec0329c7fb9ff` (`publish: sync from protocol-registry-internal@93283992cc39`)
- Internal source commit (`manifest.json` `git_source_commit`): `93283992cc39442fa9019c1474ef69331429e71a`. It does not resolve in the public repository; fetch files from the public commit.
- File: `mainnet.json`, vendored byte-identical at `infra/zama-registry/mainnet.json`
- SHA-256: `201998acf6c3af4176ba5e47da7fdbed5113e37a852cb3e9f6aebb05cb8ea480`, equal to the `manifest.json` entry

**The snapshot is from 2026-10-13.** The public repository has newer syncs (including 2026-12-11 and 2026-12-22) that are not adopted here, so vaults and batchers may have been added, retired or replaced since. Re-pinning is a separate, reviewed change to the manifest and files together.

## What is in the list

16 ERC-4626 vaults on Ethereum (chain id 1), one batcher router, and no unlinked entries. The names are the registry's.

| Vault (registry name)                 | Deposit asset | Share token |
| ------------------------------------- | ------------- | ----------- |
| Bitwise Premium RWA AUSD              | cAUSD         | cPAPY       |
| Flowdesk AUSD RWA Strategy            | cAUSD         | cfAUSDe     |
| Flowdesk Confidential High Yield USDT | cUSDT         | cfcUSDT     |
| Pendle Ecosystem USDC                 | cUSDC         | cpendleUSDC |
| RockawayX Confidential RWA USDC       | cUSDC         | croxcUSDC   |
| RockawayX USDC Yield                  | cUSDC         | croxUSDCy   |
| Steakhouse Confidential Prime USDC    | cUSDC         | csteakcUSDC |
| Steakhouse High Yield USDC            | cUSDC         | cbbqUSDC    |
| Steakhouse High Yield USDT            | cUSDT         | cbbqUSDT    |
| Steakhouse Prime USDT                 | cUSDT         | csteakUSDT  |
| Steakhouse tGBP                       | ctGBP         | cbbqTGBP    |
| Wintermute Confidential WBTC          | cWBTC         | carmcWBTC   |
| Wintermute USDC Prime                 | cUSDC         | carmUSDCp   |
| Wintermute USDC Select                | cUSDC         | carmUSDCs   |
| Wintermute USDT Prime                 | cUSDT         | carmUSDTp   |
| Wintermute USDT Select                | cUSDT         | carmUSDTs   |

Steakhouse Confidential Prime USDC also lists two retired batcher generations, marked `retired`. The registry has no entries for the underlying public tokens, so their key is `UNKNOWN` and their symbol is `null`.

## Code

- `packages/shared/src/confidential-vault-mainnet.ts` (export `@prigenfi/shared/confidential-vault-mainnet`): `PINNED_MAINNET_VAULT_SOURCE` and `PINNED_MAINNET_VAULT_CATALOG`. The catalog and every entry carry `referenceOnly: true` and `executionAllowed: false`, and `sdkVaultFromCatalog` rejects these entries. No app route or MCP tool imports the module.
- Vault ids can equal Sepolia ids (for example `steakhouse_confidential_prime_usdc`). Never look a mainnet entry up in the Sepolia catalog or the reverse.
- `tests/confidential-vault-mainnet.test.ts` checks the hash, the import, chain id, addresses and the reference-only flags.

## Optional live check

```bash
MAINNET_RPC_URL=https://... pnpm verify:vaults:mainnet
```

Only `eth_chainId`, `eth_blockNumber`, `eth_getCode` and `eth_call`. Without `MAINNET_RPC_URL` it prints `skipped: MAINNET_RPC_URL not set` and exits 0.

Run on 2026-12-24 against the public endpoint `https://ethereum-rpc.publicnode.com` at block **26699619**: all 16 vaults `consistent` (code present; vault asset and batcher vault and token addresses match the list), router has code, and each vault had an unpaused deposit batcher. This is one observation through one provider at one block.

## What this does not mean

- Not an audit of any contract, vault, curator or batcher.
- Not a recommendation. No yield, liquidity, size or performance data is included.
- Not deposit support. PrigenFi has no mainnet deposits, redemptions, proposals or execution.
- Not proof that a vault is still open, or that the list is current.
