import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import {
  CONFIDENTIAL_VAULT_CHAIN_ID,
  deriveConfidentialVaultCatalog,
  type ZamaRegistrySnapshot,
} from "../packages/shared/src/confidential-vaults";
import { measureRealizedYield } from "../packages/shared/src/vault-realized-yield";

/**
 * Read-only realized share-price change of one pinned Sepolia vault. Sends
 * nothing, signs nothing, stores nothing. Testnet mock assets only.
 * Usage: pnpm measure:yield -- --vault <id> [--days 7]
 */
const rpc = process.env.SEPOLIA_RPC_URL;
if (!rpc) {
  console.log("skipped: SEPOLIA_RPC_URL not set");
  process.exit(0);
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const { values } = parseArgs({
  // pnpm forwards the `--` separator to the script.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    vault: { type: "string" },
    days: { type: "string", default: "7" },
  },
});
const days = Number(values.days);
if (!Number.isInteger(days) || days < 1)
  fail("--days must be a whole number of at least 1");

const raw = await readFile("infra/zama-registry/testnet.json");
const manifest = JSON.parse(
  await readFile("infra/zama-registry/manifest.json", "utf8"),
) as { files_sha256sum: Record<string, string> };
if (
  manifest.files_sha256sum["testnet.json"] !==
  createHash("sha256").update(raw).digest("hex")
)
  fail("REGISTRY_HASH_MISMATCH");
const catalog = deriveConfidentialVaultCatalog(
  JSON.parse(raw.toString("utf8")) as ZamaRegistrySnapshot,
);
const entry = catalog.vaults.find((vault) => vault.id === values.vault);
if (!entry)
  fail(`--vault must be one of: ${catalog.vaults.map((v) => v.id).join(", ")}`);

// Errors below can carry the RPC URL, so only fixed text is printed.
try {
  if (new URL(rpc).protocol !== "https:") fail("SERVER_RPC_INVALID");
  const client = createPublicClient({
    chain: sepolia,
    transport: http(rpc, { retryCount: 1, timeout: 20_000 }),
  });
  if ((await client.getChainId()) !== CONFIDENTIAL_VAULT_CHAIN_ID)
    fail("WRONG_CHAIN");
  const latest = await client.getBlock();
  const target = latest.timestamp - BigInt(days) * 86_400n;
  // Newest block at or before the target time, so the period covers `days`.
  let low = 0n;
  let high = latest.number;
  while (low < high) {
    const middle = (low + high + 1n) / 2n;
    const { timestamp } = await client.getBlock({ blockNumber: middle });
    if (timestamp <= target) low = middle;
    else high = middle - 1n;
  }
  const result = await measureRealizedYield({
    client,
    vault: entry.vault,
    fromBlock: low,
    toBlock: latest.number,
  });
  console.log(
    JSON.stringify(
      { vaultId: entry.id, vault: entry.vault, ...result },
      null,
      2,
    ),
  );
  if (result.status !== "measured") process.exitCode = 1;
} catch {
  fail("unavailable: RPC_UNAVAILABLE");
}
