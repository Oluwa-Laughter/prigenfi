import { setDefaultResultOrder } from "node:dns";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  type Address,
  createPublicClient,
  createWalletClient,
  custom,
  getAddress,
  type Hex,
  http,
  isAddress,
  isHex,
} from "viem";
import { sepolia } from "viem/chains";
import { memoryStorage, ZamaSDK } from "@zama-fhe/sdk";
import { sepolia as sepoliaFhe, type FheChain } from "@zama-fhe/sdk/chains";
import { node } from "@zama-fhe/sdk/node";
import { createConfig } from "@zama-fhe/sdk/viem";
import { type BatchRef, createVaultClient } from "@zama-fhe/sdk/vaults";
import { confidentialAssets } from "../packages/shared/src";
import {
  deriveConfidentialVaultCatalog,
  sdkVaultFromCatalog,
  type ZamaRegistrySnapshot,
} from "../packages/shared/src/confidential-vaults";

/**
 * Owner-driven Zama Sepolia session for the cUSDCMock lifecycle (Master B S1).
 *
 * This script never holds, reads or derives a key. The SDK talks to a wallet
 * whose EIP-1193 transport hands every signature and transaction to the owner:
 *   - eth_signTypedData_v4 -> writes <handoff>/request-N.typed-data.json and
 *     waits for <handoff>/response-N.txt (the owner's `cast wallet sign
 *     --account <KEYSTORE> --data --from-file ...` output);
 *   - eth_sendTransaction  -> writes <handoff>/request-N.tx.json ({to,data,value})
 *     and waits for <handoff>/response-N.txt (the owner's tx hash from
 *     `cast send --account <KEYSTORE> ...`).
 * All other JSON-RPC goes to the operator's SEPOLIA_RPC_URL (never printed).
 * The SDK's decryption keypair lives in memory only and ends with the process.
 * Decrypted values are never printed: `decrypt` reports only whether the
 * value equals --expect.
 *
 * Usage (SEPOLIA_RPC_URL exported):
 *   tsx scripts/zama-owner-session.ts --owner 0x.. --handoff <dir> decrypt --expect <units>
 *   tsx scripts/zama-owner-session.ts --owner 0x.. --handoff <dir> transfer --to 0x.. --amount <units>
 *   tsx scripts/zama-owner-session.ts --owner 0x.. --handoff <dir> unshield --amount <units>
 *
 * Confidential vault commands (vault picked by catalog id from the pinned,
 * hash-checked registry; single vault, no group):
 *   ... vault-deposit --vault <id> --amount <units>     join the deposit batch
 *   ... vault-status  --vault <id> --side deposit|redeem --batcher <addr> --batch <id>   read-only
 *   ... vault-dispatch --vault <id> --side deposit|redeem   permissionless dispatch
 *   ... vault-claim   --vault <id> --side deposit|redeem --batcher <addr> --batch <id>
 *   ... vault-redeem-all --vault <id>                   redeem every share held
 * Joins report only whether the decrypted joined amount equals the request.
 */

// On hosts without a working IPv6 route, Node's default 250 ms per-address
// connection race times out against the relayer (measured 2026-12-06: 5/8
// fetches failed by default, 8/8 succeeded with these settings).
setDefaultResultOrder("ipv4first");
setDefaultAutoSelectFamilyAttemptTimeout(2000);

const CHAIN_ID = 11155111;
const TOKEN = confidentialAssets.find((a) => a.symbol === "cUSDCMock")?.address;
if (!TOKEN) throw new Error("PINNED_TOKEN_MISSING");

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 ? process.argv[index + 1] : undefined;
}
function units(name: string): bigint {
  const raw = arg(name);
  if (!raw || !/^[0-9]{1,30}$/.test(raw)) throw new Error(`--${name} <units>`);
  return BigInt(raw);
}
function address(name: string): Address {
  const raw = arg(name);
  if (!raw || !isAddress(raw)) throw new Error(`--${name} <address>`);
  return getAddress(raw);
}

const COMMANDS = [
  "decrypt",
  "transfer",
  "unshield",
  "vault-deposit",
  "vault-status",
  "vault-dispatch",
  "vault-claim",
  "vault-redeem-all",
] as const;
const command = COMMANDS.find((c) => process.argv.includes(c));
if (!command) throw new Error(`command: ${COMMANDS.join(" | ")}`);
const owner = address("owner");
const handoff = resolve(arg("handoff") ?? "");
if (!arg("handoff")) throw new Error("--handoff <dir>");
const rpc = process.env.SEPOLIA_RPC_URL;
if (!rpc || new URL(rpc).protocol !== "https:")
  throw new Error("SEPOLIA_RPC_URL (https) is required");
await mkdir(handoff, { recursive: true, mode: 0o700 });

const json = (value: unknown) =>
  JSON.stringify(
    value,
    (_k, v) => (typeof v === "bigint" ? v.toString() : v),
    2,
  );

let requestCounter = Date.now();
/** Transactions handed to the owner so far; a retry is never allowed after one. */
let txHandoffs = 0;
async function handOff(kind: "typed-data" | "tx", body: unknown): Promise<Hex> {
  const id = String(requestCounter++);
  const requestFile = join(handoff, `request-${id}.${kind}.json`);
  const responseFile = join(handoff, `response-${id}.txt`);
  await writeFile(requestFile, json(body) + "\n", { mode: 0o600 });
  console.log(`HANDOFF ${kind} ${requestFile}`);
  console.log(`WAITING ${responseFile}`);
  for (;;) {
    if (existsSync(responseFile)) {
      const value = (await readFile(responseFile, "utf8")).trim();
      const ok =
        kind === "tx"
          ? /^0x[0-9a-fA-F]{64}$/.test(value)
          : isHex(value) && value.length === 132;
      if (!ok) throw new Error(`BAD_RESPONSE_FORMAT ${responseFile}`);
      console.log(`RECEIVED ${kind} response ${id}`);
      return value as Hex;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

async function forward(method: string, params: unknown) {
  const response = await fetch(rpc as string, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await response.json()) as {
    result?: unknown;
    error?: { code: number; message: string };
  };
  if (body.error)
    throw Object.assign(new Error(body.error.message), body.error);
  return body.result;
}

/** EIP-1193 wallet that never signs: it hands requests to the owner. */
const ownerWallet = {
  async request({ method, params }: { method: string; params?: unknown }) {
    const list = (params ?? []) as unknown[];
    switch (method) {
      case "eth_accounts":
      case "eth_requestAccounts":
        return [owner];
      case "eth_chainId":
        return `0x${CHAIN_ID.toString(16)}`;
      case "eth_signTypedData_v4": {
        if (getAddress(list[0] as string) !== owner)
          throw new Error("SIGNER_MISMATCH");
        const typed =
          typeof list[1] === "string" ? JSON.parse(list[1]) : list[1];
        return handOff("typed-data", typed);
      }
      case "eth_sendTransaction": {
        const tx = list[0] as {
          from: string;
          to: string;
          data?: string;
          value?: string;
        };
        if (getAddress(tx.from) !== owner) throw new Error("SENDER_MISMATCH");
        txHandoffs += 1;
        return handOff("tx", {
          from: owner,
          to: getAddress(tx.to),
          data: tx.data ?? "0x",
          value: BigInt(tx.value ?? "0x0").toString(),
          chainId: CHAIN_ID,
        });
      }
      case "personal_sign":
      case "eth_sign":
      case "eth_signTransaction":
      case "eth_sendRawTransaction":
        throw new Error(`UNSUPPORTED_SIGNING_METHOD ${method}`);
      default:
        return forward(method, params ?? []);
    }
  },
};

const chain = { ...sepoliaFhe, network: rpc } as const satisfies FheChain;
const config = createConfig({
  chains: [chain],
  publicClient: createPublicClient({ chain: sepolia, transport: http(rpc) }),
  walletClient: createWalletClient({
    account: owner,
    chain: sepolia,
    transport: custom(ownerWallet),
  }),
  relayers: { [chain.id]: node() },
  storage: memoryStorage,
  permitStorage: memoryStorage,
  telemetry: false,
});
const sdk = new ZamaSDK(config);
const token = sdk.createWrappedToken(TOKEN);

/**
 * Retry transient relayer failures (e.g. a network timeout on USER_DECRYPT or
 * input encryption) inside this process, where the owner's permit stays
 * valid. Never retries once a transaction was handed to the owner, so a
 * transaction can never be requested twice.
 */
async function withRelayerRetry<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const handoffsBefore = txHandoffs;
    try {
      return await operation();
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (
        attempt >= 3 ||
        txHandoffs !== handoffsBefore ||
        code !== "RELAYER_REQUEST_FAILED"
      )
        throw error;
      console.log(`RETRY relayer request (attempt ${attempt + 1} of 3)`);
      await new Promise((r) => setTimeout(r, 10_000 * attempt));
    }
  }
}

/** Hash, status and block only: receipts carry logs we do not echo. */
function summary(result: { txHash: Hex; receipt: unknown }) {
  const receipt = result.receipt as { status?: unknown; blockNumber?: unknown };
  return {
    txHash: result.txHash,
    status: receipt.status,
    blockNumber: receipt.blockNumber,
  };
}

async function pinnedVault() {
  const id = arg("vault");
  if (!id) throw new Error("--vault <catalog id>");
  const dirPath = "infra/zama-registry";
  const raw = await readFile(`${dirPath}/testnet.json`);
  const manifest = JSON.parse(
    await readFile(`${dirPath}/manifest.json`, "utf8"),
  ) as { files_sha256sum: Record<string, string> };
  const sha256 = createHash("sha256").update(raw).digest("hex");
  if (manifest.files_sha256sum["testnet.json"] !== sha256)
    throw new Error("REGISTRY_HASH_MISMATCH");
  const entry = deriveConfidentialVaultCatalog(
    JSON.parse(raw.toString("utf8")) as ZamaRegistrySnapshot,
  ).vaults.find((v) => v.id === id);
  if (!entry) throw new Error(`UNKNOWN_VAULT ${id}`);
  // SDK 3.9.x: a VaultClient over the pinned catalog's active batchers.
  return {
    entry,
    vault: sdkVaultFromCatalog(entry),
    client: createVaultClient(sdk),
  };
}
function side(): "deposit" | "redeem" {
  const value = arg("side");
  if (value !== "deposit" && value !== "redeem")
    throw new Error("--side deposit|redeem");
  return value;
}

if (command === "decrypt") {
  const expected = units("expect");
  const balance = await withRelayerRetry(() => token.balanceOf(owner));
  // Never print the decrypted value; report only the comparison.
  console.log(
    json({
      command,
      token: TOKEN,
      owner,
      decrypted: true,
      equalsExpected: balance === expected,
    }),
  );
} else if (command === "transfer") {
  const to = address("to");
  const amount = units("amount");
  const result = await withRelayerRetry(() =>
    token.confidentialTransfer(to, amount),
  );
  console.log(json({ command, token: TOKEN, to, ...summary(result) }));
} else if (command === "unshield") {
  const amount = units("amount");
  const result = await withRelayerRetry(() => token.unshield(amount));
  console.log(json({ command, token: TOKEN, ...summary(result) }));
} else {
  const { entry, vault, client } = await pinnedVault();
  const base = { command, vault: entry.id, vaultAddress: entry.vault };
  if (command === "vault-deposit" || command === "vault-redeem-all") {
    let amount: bigint;
    if (command === "vault-deposit") amount = units("amount");
    else {
      const shares = sdk.createWrappedToken(entry.confidentialShare.address);
      amount = await withRelayerRetry(() => shares.balanceOf(owner));
      if (amount === 0n) throw new Error("NO_SHARES_TO_REDEEM");
    }
    // A single-vault join is one confidentialTransferAndCall on the token
    // (3.9.x); the SDK confirms the batcher's Joined event in the receipt.
    const outcome = await withRelayerRetry(() =>
      command === "vault-deposit"
        ? client.deposit(vault, { amount })
        : client.redeem(vault, { amount }),
    );
    const [batch] = outcome.batches;
    const read = await client.readBatch(batch, owner);
    const handle = read.deposit;
    // The batch deposit is an encrypted handle on the batcher; decrypt it
    // with the owner's permit and print only the comparison.
    const joined =
      handle === null
        ? null
        : (
            await withRelayerRetry(() =>
              sdk.decryption.decryptValues([
                { encryptedValue: handle, contractAddress: batch.batcher },
              ]),
            )
          )[handle];
    console.log(
      json({
        ...base,
        batcher: batch.batcher,
        txHashes: outcome.txHashes,
        batchId: batch.batchId,
        joinedEqualsRequested: joined === null ? null : joined === amount,
      }),
    );
  } else {
    const which = side();
    if (command === "vault-dispatch") {
      const [open] = await client.readOpenBatches(vault, which);
      const result = await client.dispatch(open);
      console.log(json({ ...base, side: which, ...summary(result) }));
    } else {
      const batchId = units("batch");
      const batcher = address("batcher");
      const ref: BatchRef = { chainId: sepolia.id, batcher, batchId };
      if (!vault.batchers[which].includes(batcher))
        throw new Error("BATCHER_NOT_IN_PINNED_VAULT");
      if (command === "vault-claim") {
        const result = await client.claim(ref, owner);
        console.log(
          json({ ...base, side: which, batchId, ...summary(result) }),
        );
      } else {
        const batch = await client.readBatch(ref, owner);
        console.log(
          json({
            ...base,
            side: which,
            batcher,
            batchId,
            state: batch.state,
            paused: batch.paused,
            dispatchableAt: batch.dispatchableAt,
            nextChangeAt: batch.nextChangeAt,
            actions: batch.actions,
            observedAt: batch.observedAt,
          }),
        );
      }
    }
  }
}
process.exit(0);
