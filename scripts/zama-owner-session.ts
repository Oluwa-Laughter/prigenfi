import { setDefaultResultOrder } from "node:dns";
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
import { confidentialAssets } from "../packages/shared/src";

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

const command = ["decrypt", "transfer", "unshield"].find((c) =>
  process.argv.includes(c),
);
if (!command) throw new Error("command: decrypt | transfer | unshield");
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
} else {
  const amount = units("amount");
  const result = await withRelayerRetry(() => token.unshield(amount));
  console.log(json({ command, token: TOKEN, ...summary(result) }));
}
process.exit(0);
