import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEphemeralAnvil } from "./helpers/ephemeral-anvil";
import {
  type Abi,
  type Address,
  type Hex,
  concatHex,
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  getAddress,
  hashTypedData,
  http,
  keccak256,
  pad,
  parseAbi,
  parseEther,
  toHex,
} from "viem";
import { anvil } from "viem/chains";

// Pinned official EntryPoint v0.8.0; provenance in docs/evidence/entrypoint-v0.8.0.json.
const CREATE2_DEPLOYER: Address = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
const ENTRYPOINT_V08: Address = "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108";
const SALT: Hex =
  "0x0a59dbff790c23c976a548690c27297883cc66b4c67024f9117b0238995e35e9";
const INITCODE_HASH: Hex =
  "0x2a7c999e10f113d5f71f2abb9069a95091852afbd016309139559b9e47bb59dd";
const RUNTIME_CODEHASH_31337: Hex =
  "0x0a58ad57e3f8266dcc99cda79b0d3d784a4cedc4e972f33a8a2c5cecbb9e67b4";

const entryPointAbi = parseAbi([
  "struct PackedUserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; bytes32 accountGasLimits; uint256 preVerificationGas; bytes32 gasFees; bytes paymasterAndData; bytes signature; }",
  "function handleOps(PackedUserOperation[] ops, address beneficiary)",
  "function getNonce(address sender, uint192 key) view returns (uint256)",
  "function getUserOpHash(PackedUserOperation userOp) view returns (bytes32)",
  "event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)",
  "error FailedOp(uint256 opIndex, string reason)",
  "error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)",
]);
const executeAbi = parseAbi([
  "function execute(bytes32 mode, bytes executionCalldata) payable",
]);
const packedUserOpTypes = {
  PackedUserOperation: [
    { name: "sender", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "initCode", type: "bytes" },
    { name: "callData", type: "bytes" },
    { name: "accountGasLimits", type: "bytes32" },
    { name: "preVerificationGas", type: "uint256" },
    { name: "gasFees", type: "bytes32" },
    { name: "paymasterAndData", type: "bytes" },
  ],
} as const;

type UserOp = {
  sender: Address;
  nonce: bigint;
  initCode: Hex;
  callData: Hex;
  accountGasLimits: Hex;
  preVerificationGas: bigint;
  gasFees: Hex;
  paymasterAndData: Hex;
  signature: Hex;
};

let node: Awaited<ReturnType<typeof startEphemeralAnvil>> | undefined;

async function artifact(
  file: string,
  name: string,
): Promise<{ abi: Abi; bytecode: Hex }> {
  const json = JSON.parse(
    await readFile(resolve("contracts/out", file, `${name}.json`), "utf8"),
  ) as { abi: Abi; bytecode: { object: Hex } };
  return { abi: json.abi, bytecode: json.bytecode.object };
}

const packHigh128Low128 = (high: bigint, low: bigint): Hex =>
  pad(toHex((high << 128n) | low), { size: 32 });

describe.skipIf(process.env.LOCAL_INTEGRATION !== "1")(
  "Real ERC-4337 v0.8 UserOperations on live Anvil",
  () => {
    beforeAll(async () => {
      node = await startEphemeralAnvil();
    }, 30_000);
    afterAll(async () => {
      await node?.stop();
    });

    it("deploys the pinned EntryPoint and executes a wallet-signed UserOperation without keys", async () => {
      if (!node) throw new Error("NO_NODE");
      const transport = http(node.url);
      const publicClient = createPublicClient({
        chain: anvil,
        transport,
        pollingInterval: 100,
        cacheTime: 0,
      });
      const wallet = createWalletClient({ chain: anvil, transport });
      expect(await publicClient.getChainId()).toBe(31337);
      // Unlocked Anvil development accounts: the node signs; no key enters this process.
      const [deployer, ownerEoa, bundler, outsider] =
        (await wallet.getAddresses()) as [Address, Address, Address, Address];

      // 1. EntryPoint v0.8.0 at its canonical CREATE2 address from the pinned init code.
      const initCode = (
        await readFile(
          resolve("contracts/test/fixtures/entrypoint-v0.8.0.initcode.hex"),
          "utf8",
        )
      ).trim() as Hex;
      expect(keccak256(initCode)).toBe(INITCODE_HASH);
      const deployHash = await wallet.sendTransaction({
        account: deployer,
        to: CREATE2_DEPLOYER,
        data: concatHex([SALT, initCode]),
        gas: 8_000_000n,
      });
      expect(
        (await publicClient.waitForTransactionReceipt({ hash: deployHash }))
          .status,
      ).toBe("success");
      const runtime = await publicClient.getCode({ address: ENTRYPOINT_V08 });
      expect(runtime && keccak256(runtime)).toBe(RUNTIME_CODEHASH_31337);

      // 2. Agile account owned by an unlocked dev account, plus a call target.
      const accountArtifact = await artifact(
        "PrigenAgileAccountPrototype.sol",
        "PrigenAgileAccountPrototype",
      );
      const targetArtifact = await artifact(
        "PrigenAgileAccountPrototype.t.sol",
        "AgileTarget",
      );
      const ownerSigner = encodePacked(["address"], [ownerEoa]);
      const accountTx = await wallet.deployContract({
        account: deployer,
        abi: accountArtifact.abi,
        bytecode: accountArtifact.bytecode,
        args: [[ownerSigner], 1n],
      });
      const accountAddress = getAddress(
        (await publicClient.waitForTransactionReceipt({ hash: accountTx }))
          .contractAddress as Address,
      );
      const targetTx = await wallet.deployContract({
        account: deployer,
        abi: targetArtifact.abi,
        bytecode: targetArtifact.bytecode,
      });
      const targetAddress = getAddress(
        (await publicClient.waitForTransactionReceipt({ hash: targetTx }))
          .contractAddress as Address,
      );
      expect(
        await publicClient.readContract({
          address: accountAddress,
          abi: accountArtifact.abi,
          functionName: "entryPoint",
        }),
      ).toBe(ENTRYPOINT_V08);
      await publicClient.waitForTransactionReceipt({
        hash: await wallet.sendTransaction({
          account: deployer,
          to: accountAddress,
          value: parseEther("1"),
        }),
      });

      const pings = async () =>
        (await publicClient.readContract({
          address: targetAddress,
          abi: targetArtifact.abi,
          functionName: "pings",
        })) as bigint;

      // 3. Build a PackedUserOperation that pings the target from the account.
      const draft = async (): Promise<UserOp> => ({
        sender: accountAddress,
        nonce: (await publicClient.readContract({
          address: ENTRYPOINT_V08,
          abi: entryPointAbi,
          functionName: "getNonce",
          args: [accountAddress, 0n],
        })) as bigint,
        initCode: "0x",
        callData: encodeFunctionData({
          abi: executeAbi,
          functionName: "execute",
          args: [
            pad("0x00", { size: 32 }),
            encodePacked(
              ["address", "uint256", "bytes"],
              [
                targetAddress,
                0n,
                encodeFunctionData({
                  abi: targetArtifact.abi,
                  functionName: "ping",
                }),
              ],
            ),
          ],
        }),
        accountGasLimits: packHigh128Low128(1_000_000n, 1_000_000n),
        preVerificationGas: 100_000n,
        gasFees: packHigh128Low128(2_000_000_000n, 2_000_000_000n),
        paymasterAndData: "0x",
        signature: "0x",
      });
      const domain = {
        name: "ERC4337",
        version: "1",
        chainId: 31337,
        verifyingContract: ENTRYPOINT_V08,
      } as const;
      const signWith = async (signer: Address, op: UserOp): Promise<Hex> => {
        const { signature: _unused, ...message } = op;
        // eth_signTypedData_v4 on the node's unlocked account.
        const sig = await wallet.signTypedData({
          account: signer,
          domain,
          types: packedUserOpTypes,
          primaryType: "PackedUserOperation",
          message,
        });
        return encodeAbiParameters(
          [{ type: "bytes[]" }, { type: "bytes[]" }],
          [[encodePacked(["address"], [signer])], [sig]],
        );
      };
      const submit = async (op: UserOp) =>
        publicClient.simulateContract({
          account: bundler,
          address: ENTRYPOINT_V08,
          abi: entryPointAbi,
          functionName: "handleOps",
          args: [[op], bundler],
        });

      const op = await draft();
      const onchainHash = (await publicClient.readContract({
        address: ENTRYPOINT_V08,
        abi: entryPointAbi,
        functionName: "getUserOpHash",
        args: [op],
      })) as Hex;
      const { signature: _s, ...typed } = op;
      expect(
        hashTypedData({
          domain,
          types: packedUserOpTypes,
          primaryType: "PackedUserOperation",
          message: typed,
        }),
      ).toBe(onchainHash);

      // Negative: a different unlocked account is not a signer.
      await expect(
        submit({ ...op, signature: await signWith(outsider, op) }),
      ).rejects.toThrow(/AA24 signature error/);
      expect(await pings()).toBe(0n);

      // Positive: owner-signed operation executes through handleOps.
      op.signature = await signWith(ownerEoa, op);
      const { request } = await submit(op);
      const receipt = await publicClient.waitForTransactionReceipt({
        hash: await wallet.writeContract(request),
      });
      expect(receipt.status).toBe("success");
      const events = receipt.logs
        .filter((log) => getAddress(log.address) === ENTRYPOINT_V08)
        .map((log) => {
          try {
            return decodeEventLog({ abi: entryPointAbi, ...log });
          } catch {
            return undefined;
          }
        })
        .filter((event) => event?.eventName === "UserOperationEvent");
      expect(events).toHaveLength(1);
      const opEvent = events[0];
      if (!opEvent) throw new Error("NO_USER_OPERATION_EVENT");
      const opArgs = opEvent.args as { success: boolean; userOpHash: Hex };
      expect(opArgs.success).toBe(true);
      expect(opArgs.userOpHash).toBe(onchainHash);
      expect(await pings()).toBe(1n);

      // Negative: the same signed operation cannot be replayed.
      await expect(submit(op)).rejects.toThrow(/AA25 invalid account nonce/);
      expect(await pings()).toBe(1n);
    }, 60_000);
  },
);
