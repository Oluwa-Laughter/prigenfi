import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type Abi,
  type Address,
  type Hex,
  createPublicClient,
  createWalletClient,
  getAddress,
  http,
} from "viem";
import { anvil } from "viem/chains";
import {
  assessConfidentialVault,
  type ConfidentialVaultCatalogEntry,
  confidentialVaultReaderFromClient,
} from "../packages/shared/src/confidential-vaults";
import { startEphemeralAnvil } from "./helpers/ephemeral-anvil";

let node: Awaited<ReturnType<typeof startEphemeralAnvil>> | undefined;

async function artifact(name: string): Promise<{ abi: Abi; bytecode: Hex }> {
  const json = JSON.parse(
    await readFile(
      resolve("contracts/out/ConfidentialVaultFixtures.sol", `${name}.json`),
      "utf8",
    ),
  ) as { abi: Abi; bytecode: { object: Hex } };
  return { abi: json.abi, bytecode: json.bytecode.object };
}

describe.skipIf(process.env.LOCAL_INTEGRATION !== "1")(
  "confidential vault assessor against deployed local bytecode",
  () => {
    beforeAll(async () => {
      node = await startEphemeralAnvil();
    }, 30_000);
    afterAll(async () => {
      await node?.stop();
    });

    it("reads real bytecode, separates reverts from transport failures and never sends", async () => {
      const url = node?.url as string;
      const publicClient = createPublicClient({
        chain: anvil,
        transport: http(url),
        pollingInterval: 50,
      });
      const wallet = createWalletClient({ chain: anvil, transport: http(url) });
      const [deployer] = await wallet.getAddresses();
      if (!deployer) throw new Error("Unlocked local deployer required");
      const deploy = async (name: string, args: unknown[]) => {
        const item = await artifact(name);
        const receipt = await publicClient.waitForTransactionReceipt({
          hash: await wallet.deployContract({
            account: deployer,
            ...item,
            args,
          }),
        });
        if (!receipt.contractAddress)
          throw new Error(`${name} deployment failed`);
        return getAddress(receipt.contractAddress);
      };
      const A = (n: number) =>
        getAddress(`0x${n.toString(16).padStart(40, "0")}`) as Address;
      const underlying = A(0x1001);
      const asset = A(0x1002);
      const share = A(0x1003);
      const vault = await deploy("LocalVaultStub", [underlying]);
      const deposit = await deploy("LocalBatcherStub", [vault, asset, share]);
      const redeemOld = await deploy("LocalBatcherWithoutClosed", [
        vault,
        share,
        asset,
      ]);
      const entry: ConfidentialVaultCatalogEntry = {
        id: "local",
        name: "Local",
        vault,
        underlying: { key: "U", address: underlying, symbol: null },
        confidentialAsset: { key: "CA", address: asset, symbol: null },
        confidentialShare: { key: "CS", address: share, symbol: null },
        depositBatchers: [{ key: "D", address: deposit, retired: false }],
        redeemBatchers: [{ key: "R", address: redeemOld, retired: false }],
        whitelistGate: null,
      };
      const nonce = await publicClient.getTransactionCount({
        address: deployer,
      });
      const block = await publicClient.getBlockNumber({ cacheTime: 0 });
      const ok = await assessConfidentialVault(
        confidentialVaultReaderFromClient(publicClient, block),
        entry,
      );
      expect(ok.status).toBe("consistent");
      expect(ok.acceptsDeposits).toBe(true);
      expect(ok.batchers.find((b) => b.key === "R")?.closed).toBeNull(); // no closed(): revert, not failure
      expect(ok.batchers.find((b) => b.key === "D")).toMatchObject({
        currentBatchId: "7",
        minBatchAgeSeconds: "3600",
      });

      // Pausing on chain is observed at the next pinned block.
      const stub = await artifact("LocalBatcherStub");
      const pauseReceipt = await publicClient.waitForTransactionReceipt({
        hash: await wallet.writeContract({
          account: deployer,
          address: deposit,
          abi: stub.abi,
          functionName: "setPaused",
          args: [true],
        }),
      });
      // Pin to the receipt's block: getBlockNumber() may serve a cached height.
      const paused = await assessConfidentialVault(
        confidentialVaultReaderFromClient(
          publicClient,
          pauseReceipt.blockNumber,
        ),
        entry,
      );
      expect(paused.acceptsDeposits).toBe(false);
      // The earlier pinned block still reads the earlier state.
      expect(
        (
          await assessConfidentialVault(
            confidentialVaultReaderFromClient(publicClient, block),
            entry,
          )
        ).acceptsDeposits,
      ).toBe(true);

      // Identity mismatch: a batcher registered for this vault that points elsewhere.
      const rogue = await deploy("LocalBatcherStub", [A(0xdead), asset, share]);
      const mismatch = await assessConfidentialVault(
        confidentialVaultReaderFromClient(
          publicClient,
          await publicClient.getBlockNumber({ cacheTime: 0 }),
        ),
        {
          ...entry,
          depositBatchers: [{ key: "D2", address: rogue, retired: false }],
        },
      );
      expect(mismatch.status).toBe("inconsistent");
      expect(mismatch.findings).toContain("BATCHER_VAULT_MISMATCH:D2");

      // Dead RPC: unavailable, never "consistent" or "inconsistent".
      const dead = createPublicClient({
        chain: anvil,
        transport: http("http://127.0.0.1:9", { retryCount: 0, timeout: 1000 }),
      });
      const offline = await assessConfidentialVault(
        confidentialVaultReaderFromClient(dead, block),
        entry,
      );
      expect(offline.status).toBe("unavailable");

      for (const result of [ok, paused, mismatch, offline])
        expect(result.executionAllowed).toBe(false);
      // Writes above were the test's own fixture setup; assessments themselves send nothing.
      expect(
        await publicClient.getTransactionCount({ address: deployer }),
      ).toBe(nonce + 2);
    }, 60_000);
  },
);
