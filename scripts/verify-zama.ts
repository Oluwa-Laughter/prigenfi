import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { confidentialAssets, publicJson } from "../packages/shared/src";
import { verifyConfidentialAsset } from "../packages/zama/src";
import {
  mergeAddressEvidence,
  readJsonIfPresent,
  wantsEvidenceWrite,
} from "./lib/evidence";
const client = createPublicClient({
  chain: sepolia,
  transport: http(
    process.env.SEPOLIA_RPC_URL ??
      "https://ethereum-sepolia-rpc.publicnode.com",
    { timeout: 15000, retryCount: 1 },
  ),
});
const results = await Promise.all(
  confidentialAssets.map((asset) =>
    verifyConfidentialAsset(client, asset.address),
  ),
);
// Evidence is written only on request, and merges with the existing file so
// historical asset records (e.g. retired test assets) are never dropped.
if (wantsEvidenceWrite(process.argv)) {
  const file = "docs/evidence/zama-registry.json";
  const current = JSON.parse(
    publicJson({
      source:
        "https://github.com/zama-ai/protocol-apps/blob/main/docs/addresses/testnet/sepolia.md",
      chainId: 11155111,
      results,
    }),
  ) as { results: { address: string }[] };
  const previous = await readJsonIfPresent<
    Parameters<typeof mergeAddressEvidence>[0]
  >(file, (path) => readFile(path, "utf8"));
  await mkdir("docs/evidence", { recursive: true });
  await writeFile(
    file,
    JSON.stringify(
      mergeAddressEvidence(previous, current, new Date().toISOString()),
      null,
      2,
    ) + "\n",
  );
}
console.log(publicJson(results));
