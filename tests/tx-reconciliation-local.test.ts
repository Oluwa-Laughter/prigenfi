import { type ChildProcess, spawn } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  type Hex,
  http,
} from "viem";
import { foundry } from "viem/chains";
import {
  reconcileTransaction,
  type ReconcilePrior,
} from "../packages/shared/src/tx-reconciliation";

/*
 * Chain reconciliation against a real node: confirmations, finality depth and
 * a reorg produced with anvil_snapshot/anvil_revert. Uses its OWN Anvil on a
 * spare port, so reverting the chain cannot disturb other local tests.
 * Unlocked Anvil accounts only; no keys.
 */
const PORT = 8600 + Math.floor(Math.random() * 300);
const rpc = `http://127.0.0.1:${PORT}`;
let anvil: ChildProcess | undefined;

describe.skipIf(process.env.LOCAL_INTEGRATION !== "1")(
  "transaction reconciliation on Anvil (reorg via snapshot/revert)",
  () => {
    const transport = http(rpc);
    const publicClient = createPublicClient({
      chain: foundry,
      transport,
      cacheTime: 0,
    });
    const wallet = createWalletClient({ chain: foundry, transport });
    const test = createTestClient({ chain: foundry, mode: "anvil", transport });
    const finality = { depth: 4, useFinalizedTag: false };

    beforeAll(async () => {
      anvil = spawn("anvil", ["--silent", "--port", String(PORT)], {
        stdio: "ignore",
      });
      for (let i = 0; i < 50; i++) {
        try {
          await publicClient.getChainId();
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 200));
        }
      }
      throw new Error("ANVIL_NOT_READY");
    }, 20_000);
    afterAll(() => {
      anvil?.kill();
    });

    it("tracks confirmations, detects the reorg, follows re-inclusion to finality", async () => {
      const [, , , , , , , other, recipient, sender] =
        await wallet.getAddresses();
      const snapshot = (await test.request({
        method: "anvil_snapshot" as never,
      })) as Hex;

      // A signed raw transaction can be replayed after the reorg with the
      // same hash, as a wallet or mempool would rebroadcast it.
      const request = await wallet.prepareTransactionRequest({
        account: sender,
        to: recipient,
        value: 1n,
        gas: 21_000n,
        maxFeePerGas: 50_000_000_000n,
        maxPriorityFeePerGas: 1_000_000_000n,
      });
      const raw = await wallet.signTransaction({ ...request, account: sender });
      const hash = await wallet.sendRawTransaction({
        serializedTransaction: raw,
      });
      await publicClient.waitForTransactionReceipt({ hash });

      let prior: ReconcilePrior = { status: null, blockHash: null };
      const first = await reconcileTransaction(
        publicClient,
        hash,
        prior,
        finality,
      );
      expect(first).toMatchObject({
        status: "confirmed",
        confirmations: 1,
        reorgDetected: false,
      });
      expect(first.blockHash).toMatch(/^0x[0-9a-f]{64}$/);
      await test.mine({ blocks: 1 });
      const second = await reconcileTransaction(
        publicClient,
        hash,
        { status: first.status, blockHash: first.blockHash },
        finality,
      );
      expect(second).toMatchObject({
        status: "confirmed",
        confirmations: 2,
        reorgDetected: false,
      });
      prior = { status: second.status, blockHash: second.blockHash };

      // Reorg: drop both blocks, build a different block at the same height.
      expect(
        await test.request({
          method: "anvil_revert" as never,
          params: [snapshot] as never,
        }),
      ).toBe(true);
      const replacement = await wallet.sendTransaction({
        account: other,
        to: recipient,
        value: 2n,
      });
      await publicClient.waitForTransactionReceipt({ hash: replacement });
      const sameHeight = await publicClient.getBlock({
        blockNumber: first.blockNumber!,
      });
      expect(sameHeight.hash).not.toBe(first.blockHash);

      const dropped = await reconcileTransaction(
        publicClient,
        hash,
        prior,
        finality,
      );
      expect(dropped).toMatchObject({
        status: "reorged",
        reorgDetected: true,
        confirmations: 0,
        final: false,
      });
      const stillDropped = await reconcileTransaction(
        publicClient,
        hash,
        { status: dropped.status, blockHash: dropped.blockHash },
        finality,
      );
      expect(stillDropped).toMatchObject({
        status: "reorged",
        reorgDetected: false,
      });

      // Rebroadcast: same hash, new block.
      expect(
        await wallet.sendRawTransaction({ serializedTransaction: raw }),
      ).toBe(hash);
      await publicClient.waitForTransactionReceipt({ hash });
      const back = await reconcileTransaction(
        publicClient,
        hash,
        { status: "reorged", blockHash: null },
        finality,
      );
      expect(back.status).toBe("confirmed");
      expect(back.blockNumber).toBe(first.blockNumber! + 1n);
      // Compared with its pre-reorg block, the move is a reorg.
      expect(
        (
          await reconcileTransaction(
            publicClient,
            hash,
            { status: "confirmed", blockHash: first.blockHash },
            finality,
          )
        ).reorgDetected,
      ).toBe(true);

      await test.mine({ blocks: 3 });
      const final = await reconcileTransaction(
        publicClient,
        hash,
        { status: back.status, blockHash: back.blockHash },
        finality,
      );
      expect(final).toMatchObject({
        status: "final",
        confirmations: 4,
        final: true,
        reorgDetected: false,
      });
    }, 60_000);
  },
);
