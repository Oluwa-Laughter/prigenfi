import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createPublicClient, http } from "viem";
import { mainnet } from "viem/chains";
import {
  MAINNET_VAULT_CHAIN,
  PINNED_MAINNET_VAULT_CATALOG,
  PINNED_MAINNET_VAULT_SOURCE,
} from "../packages/shared/src/confidential-vault-mainnet";
import {
  assessConfidentialVaultCatalog,
  confidentialVaultReaderFromClient,
} from "../packages/shared/src/confidential-vaults";

/**
 * Read-only mainnet check of the reference-only vault list: eth_chainId,
 * eth_blockNumber, eth_getCode and eth_call. Sends nothing, signs nothing,
 * reads no keys. Usage: MAINNET_RPC_URL=https://... pnpm verify:vaults:mainnet
 */
const rpc = process.env.MAINNET_RPC_URL;
if (!rpc) {
  console.log("skipped: MAINNET_RPC_URL not set");
  process.exit(0);
}
if (new URL(rpc).protocol !== "https:")
  throw new Error("MAINNET_RPC_URL must be https");

const raw = await readFile("infra/zama-registry/mainnet.json");
if (
  createHash("sha256").update(raw).digest("hex") !==
  PINNED_MAINNET_VAULT_SOURCE.mainnetJsonSha256
)
  throw new Error(
    "REGISTRY_HASH_MISMATCH: official snapshot or manifest changed",
  );

const client = createPublicClient({
  chain: mainnet,
  transport: http(rpc, { retryCount: 3, timeout: 20_000 }),
});
const chainId = await client.getChainId();
if (chainId !== MAINNET_VAULT_CHAIN.id)
  throw new Error(`WRONG_CHAIN: ${chainId}`);
const blockNumber = await client.getBlockNumber();
const { status, routerHasCode, results } = await assessConfidentialVaultCatalog(
  confidentialVaultReaderFromClient(client, blockNumber),
  PINNED_MAINNET_VAULT_CATALOG,
  { concurrency: 2 },
);

console.log(
  JSON.stringify(
    {
      status,
      chainId,
      blockNumber: blockNumber.toString(),
      source: PINNED_MAINNET_VAULT_SOURCE,
      router: { address: PINNED_MAINNET_VAULT_CATALOG.router, routerHasCode },
      vaultsChecked: results.length,
      unlinked: PINNED_MAINNET_VAULT_CATALOG.unlinked,
      referenceOnly: true,
      executionAllowed: false,
      // The shared assessor's risk notes describe Sepolia and its
      // "acceptsDeposits" reads like a PrigenFi capability; report neither.
      results: results.map(
        ({ riskNotes: _notes, acceptsDeposits, ...result }) => ({
          ...result,
          depositBatcherOpenOnChain: acceptsDeposits,
        }),
      ),
    },
    null,
    2,
  ),
);
if (status !== "consistent") process.exitCode = 1;
