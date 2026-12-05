import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import {
  assessConfidentialVault,
  CONFIDENTIAL_VAULT_CHAIN_ID,
  confidentialVaultReaderFromClient,
  deriveConfidentialVaultCatalog,
  type ZamaRegistrySnapshot,
} from "../packages/shared/src/confidential-vaults";

/**
 * Read-only Sepolia check of Zama's confidential vaults against the pinned
 * registry snapshot. Sends nothing, signs nothing, reads no keys.
 * Usage: SEPOLIA_RPC_URL=https://... pnpm verify:vaults [--catalog-only]
 */
const path = "infra/zama-registry";
const raw = await readFile(`${path}/testnet.json`);
const manifest = JSON.parse(
  await readFile(`${path}/manifest.json`, "utf8"),
) as {
  git_source_commit: string;
  files_sha256sum: Record<string, string>;
};
const sha256 = createHash("sha256").update(raw).digest("hex");
if (manifest.files_sha256sum["testnet.json"] !== sha256) {
  throw new Error(
    "REGISTRY_HASH_MISMATCH: official snapshot or manifest changed",
  );
}
const catalog = deriveConfidentialVaultCatalog(
  JSON.parse(raw.toString("utf8")) as ZamaRegistrySnapshot,
);
const source = {
  repo: "zama-ai/protocol-registry",
  commit: manifest.git_source_commit,
  testnetJsonSha256: sha256,
};

if (process.argv.includes("--catalog-only")) {
  console.log(
    JSON.stringify(
      {
        status: "catalog-only",
        source,
        router: catalog.router,
        unlinked: catalog.unlinked,
        vaults: catalog.vaults,
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

const rpc = process.env.SEPOLIA_RPC_URL;
if (!rpc || new URL(rpc).protocol !== "https:")
  throw new Error("SEPOLIA_RPC_URL (https) is required");
const client = createPublicClient({
  chain: sepolia,
  transport: http(rpc, { retryCount: 1, timeout: 20_000 }),
});
const chainId = await client.getChainId();
if (chainId !== CONFIDENTIAL_VAULT_CHAIN_ID)
  throw new Error(`WRONG_CHAIN: ${chainId}`);
const blockNumber = await client.getBlockNumber();
const reader = confidentialVaultReaderFromClient(client, blockNumber);
const routerHasCode = await reader.hasCode(catalog.router);
const results = [];
for (const vault of catalog.vaults)
  results.push(await assessConfidentialVault(reader, vault));

const summary = {
  status:
    !routerHasCode || results.some((r) => r.status === "inconsistent")
      ? "inconsistent"
      : results.some((r) => r.status === "unavailable")
        ? "unavailable"
        : "consistent",
  chainId,
  blockNumber: blockNumber.toString(),
  source,
  router: { address: catalog.router, hasCode: routerHasCode },
  vaultsChecked: results.length,
  acceptingDeposits: results.filter((r) => r.acceptsDeposits).map((r) => r.id),
  unlinked: catalog.unlinked,
  executionAllowed: false,
  results,
};
console.log(JSON.stringify(summary, null, 2));
if (summary.status !== "consistent") process.exitCode = 1;
