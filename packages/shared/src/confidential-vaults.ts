import {
  type Address,
  encodeFunctionData,
  decodeFunctionResult,
  getAddress,
  type Hex,
  isAddress,
} from "viem";
import { isExecutionRevert } from "./erc7579-assessment";

/**
 * Zama confidential ERC-4626 vaults, derived from the pinned, hash-checked
 * `infra/zama-registry/` snapshot of zama-ai/protocol-registry. Sepolia
 * (`testnet.json`) is the default; `mainnet.json` is reference-only (see
 * confidential-vault-mainnet.ts).
 *
 * Mechanics (Zama SDK `@zama-fhe/sdk/vaults` docs): a confidential asset
 * (ERC-7984 wrapper, e.g. cUSDCMock) joins the open batch of a vault's
 * deposit batcher; an off-chain keeper dispatches the batch to the
 * underlying ERC-4626 vault (Morpho VaultV2) and finalizes it; the depositor
 * claims confidential vault shares (another ERC-7984 wrapper). Redemptions run
 * the other way. A router fans one join out across a vault group so observers
 * cannot tell which vault was chosen.
 *
 * Read-only: nothing here deposits, redeems, signs or approves. Every result
 * carries executionAllowed:false.
 */

export const CONFIDENTIAL_VAULT_CHAIN_KEY = "ethereum_sepolia";
export const CONFIDENTIAL_VAULT_CHAIN_ID = 11155111;

type RegistryEntry = {
  address?: string;
  chain?: string;
  type?: string;
  note?: string;
  owner?: string;
  symbol?: string;
  underlying_token?: string;
  underlying_token_address?: string;
};
export type ZamaRegistrySnapshot = {
  schema_version: number;
  contracts: Record<string, RegistryEntry>;
};

export type ConfidentialVaultBatcher = {
  key: string;
  address: Address;
  retired: boolean;
};

export type ConfidentialVaultCatalogEntry = {
  id: string;
  name: string;
  vault: Address;
  underlying: { key: string; address: Address; symbol: string | null };
  /** ERC-7984 wrapper deposited into the batcher (e.g. cUSDCMock). */
  confidentialAsset: { key: string; address: Address; symbol: string | null };
  /** ERC-7984 wrapper of the vault's share token, paid out on claim. */
  confidentialShare: { key: string; address: Address; symbol: string | null };
  depositBatchers: ConfidentialVaultBatcher[];
  redeemBatchers: ConfidentialVaultBatcher[];
  whitelistGate: Address | null;
};

export type ConfidentialVaultCatalog = {
  chainId: number;
  router: Address;
  vaults: ConfidentialVaultCatalogEntry[];
  /** Registry vault entries that could not be fully linked (reported, never guessed). */
  unlinked: { key: string; reason: string }[];
};

function addr(value: string | undefined): Address | null {
  return value && isAddress(value) ? getAddress(value) : null;
}

function vaultName(note: string | undefined, fallback: string): string {
  const match = note?.match(/'([^']+)'/);
  return match?.[1] ?? fallback;
}

export function deriveConfidentialVaultCatalog(
  registry: ZamaRegistrySnapshot,
  chain: {
    key: string;
    id: number;
    /** mainnet.json puts a vault's underlying address in `underlying_token`. */
    underlyingAddressInToken?: boolean;
  } = {
    key: CONFIDENTIAL_VAULT_CHAIN_KEY,
    id: CONFIDENTIAL_VAULT_CHAIN_ID,
  },
): ConfidentialVaultCatalog {
  if (registry.schema_version !== 1)
    throw new Error("REGISTRY_SCHEMA_UNSUPPORTED");
  const entries = Object.entries(registry.contracts).filter(
    ([, entry]) => entry.chain === chain.key,
  );
  const byKey = new Map(entries);
  const routerEntry = entries.find(
    ([, entry]) => entry.type === "vault_batcher_router",
  );
  const router = addr(routerEntry?.[1].address);
  if (!router) throw new Error("VAULT_ROUTER_MISSING");

  const wrappers = entries.filter(
    ([, entry]) => entry.type === "confidential_wrapper",
  );
  const vaults: ConfidentialVaultCatalogEntry[] = [];
  const unlinked: { key: string; reason: string }[] = [];

  for (const [key, entry] of entries) {
    if (entry.type !== "erc4626_vault") continue;
    const prefix = key.replace(/_VAULT$/, "");
    const vault = addr(entry.address);
    const underlyingAddress =
      addr(entry.underlying_token_address) ??
      (chain.underlyingAddressInToken ? addr(entry.underlying_token) : null);
    if (!vault || !underlyingAddress) {
      unlinked.push({ key, reason: "VAULT_OR_UNDERLYING_ADDRESS_MISSING" });
      continue;
    }
    const share = wrappers.find(
      ([, wrapper]) => addr(wrapper.underlying_token_address) === vault,
    );
    const asset = wrappers.find(
      ([, wrapper]) =>
        addr(wrapper.underlying_token) === underlyingAddress ||
        addr(wrapper.underlying_token_address) === underlyingAddress,
    );
    const batchers = (direction: "DEPOSIT" | "REDEEM") =>
      entries
        .filter(
          ([batcherKey, batcher]) =>
            batcher.type === "vault_batcher" &&
            new RegExp(`^${prefix}_(V\\d+_)?${direction}_VAULT_BATCHER$`).test(
              batcherKey,
            ),
        )
        .flatMap(([batcherKey, batcher]) => {
          const address = addr(batcher.address);
          return address
            ? [
                {
                  key: batcherKey,
                  address,
                  retired: /retired|paused\)/i.test(batcher.note ?? ""),
                },
              ]
            : [];
        });
    const depositBatchers = batchers("DEPOSIT");
    const redeemBatchers = batchers("REDEEM");
    if (!share) {
      unlinked.push({ key, reason: "SHARE_WRAPPER_NOT_FOUND" });
      continue;
    }
    if (!asset) {
      unlinked.push({ key, reason: "ASSET_WRAPPER_NOT_FOUND" });
      continue;
    }
    if (depositBatchers.length === 0 || redeemBatchers.length === 0) {
      unlinked.push({ key, reason: "BATCHERS_NOT_FOUND" });
      continue;
    }
    const underlyingKey =
      [...byKey].find(
        ([, candidate]) => addr(candidate.address) === underlyingAddress,
      )?.[0] ??
      (addr(entry.underlying_token) ? undefined : entry.underlying_token) ??
      "UNKNOWN";
    vaults.push({
      id: prefix.toLowerCase(),
      name: vaultName(entry.note, prefix),
      vault,
      underlying: {
        key: underlyingKey,
        address: underlyingAddress,
        symbol: byKey.get(underlyingKey)?.symbol ?? null,
      },
      confidentialAsset: {
        key: asset[0],
        address: addr(asset[1].address) as Address,
        symbol: asset[1].symbol ?? null,
      },
      confidentialShare: {
        key: share[0],
        address: addr(share[1].address) as Address,
        symbol: share[1].symbol ?? null,
      },
      depositBatchers,
      redeemBatchers,
      whitelistGate: addr(
        byKey.get(`${prefix}_WHITELIST_SEND_ASSETS_GATE`)?.address,
      ),
    });
  }
  vaults.sort((a, b) => a.id.localeCompare(b.id));
  return { chainId: chain.id, router, vaults, unlinked };
}

/** Minimal read ABI, taken from Zama SDK `vault-batcher.abi.ts` and ERC-4626. */
export const confidentialVaultReadAbi = [
  {
    type: "function",
    name: "vault",
    inputs: [],
    outputs: [{ type: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "fromToken",
    inputs: [],
    outputs: [{ type: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "toToken",
    inputs: [],
    outputs: [{ type: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "paused",
    inputs: [],
    outputs: [{ type: "bool" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "closed",
    inputs: [],
    outputs: [{ type: "bool" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "currentBatchId",
    inputs: [],
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "minBatchAge",
    inputs: [],
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "asset",
    inputs: [],
    outputs: [{ type: "address" }],
    stateMutability: "view",
  },
] as const;

export type ConfidentialVaultReadName =
  (typeof confidentialVaultReadAbi)[number]["name"];

/**
 * Reader pinned to one block. `read` throws `VaultReadReverted` when the
 * contract reverts (e.g. no such function); any other throw is a transport
 * failure and makes the whole assessment `unavailable`.
 */
export class VaultReadReverted extends Error {
  constructor() {
    super("VAULT_READ_REVERTED");
  }
}

export type ConfidentialVaultReader = {
  hasCode(address: Address): Promise<boolean>;
  read(address: Address, name: ConfidentialVaultReadName): Promise<unknown>;
};

export type BatcherCheck = {
  key: string;
  direction: "deposit" | "redeem";
  address: Address;
  hasCode: boolean;
  vaultMatches: boolean | null;
  fromTokenMatches: boolean | null;
  toTokenMatches: boolean | null;
  paused: boolean | null;
  closed: boolean | null;
  currentBatchId: string | null;
  minBatchAgeSeconds: string | null;
  retiredInRegistry: boolean;
};

export type ConfidentialVaultAssessment = {
  id: string;
  name: string;
  status: "consistent" | "inconsistent" | "unavailable";
  acceptsDeposits: boolean;
  vaultHasCode: boolean;
  vaultAssetMatches: boolean | null;
  batchers: BatcherCheck[];
  findings: string[];
  riskNotes: string[];
  executionAllowed: false;
};

export const CONFIDENTIAL_VAULT_RISK_NOTES = [
  "KEEPER_DEPENDENT_SETTLEMENT: batches settle only when dispatched and finalized; claim/quit are permissionless fallbacks",
  "OPERATOR_PAUSABLE_BATCHERS: batchers are Ownable and can be paused or closed by their owner",
  "THIRD_PARTY_CURATED_YIELD: the ERC-4626 vault is a Morpho VaultV2 run by a named curator, not by Zama or PrigenFi",
  "TESTNET_ONLY: Sepolia vaults hold mock assets; yield and liquidity there say nothing about mainnet",
] as const;

async function safeRead(
  reader: ConfidentialVaultReader,
  address: Address,
  name: ConfidentialVaultReadName,
  onTransportFailure: () => void,
): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try {
    return { ok: true, value: await reader.read(address, name) };
  } catch (error) {
    if (!(error instanceof VaultReadReverted)) onTransportFailure();
    return { ok: false };
  }
}

const same = (value: unknown, expected: Address) =>
  typeof value === "string" &&
  isAddress(value) &&
  getAddress(value) === expected;

export async function assessConfidentialVault(
  reader: ConfidentialVaultReader,
  entry: ConfidentialVaultCatalogEntry,
): Promise<ConfidentialVaultAssessment> {
  const findings: string[] = [];
  let transportFailures = 0;
  const failed = () => {
    transportFailures += 1;
  };
  const vaultHasCode = await reader.hasCode(entry.vault).catch(() => {
    transportFailures += 1;
    return false;
  });
  if (!vaultHasCode) findings.push("VAULT_HAS_NO_CODE");
  const assetRead = vaultHasCode
    ? await safeRead(reader, entry.vault, "asset", failed)
    : { ok: false as const };
  const vaultAssetMatches = assetRead.ok
    ? same(assetRead.value, entry.underlying.address)
    : null;
  if (vaultAssetMatches === false) findings.push("VAULT_ASSET_MISMATCH");
  if (vaultAssetMatches === null && vaultHasCode)
    findings.push("VAULT_ASSET_UNREADABLE");

  const batchers: BatcherCheck[] = [];
  const directions = [
    [
      "deposit",
      entry.depositBatchers,
      entry.confidentialAsset.address,
      entry.confidentialShare.address,
    ],
    [
      "redeem",
      entry.redeemBatchers,
      entry.confidentialShare.address,
      entry.confidentialAsset.address,
    ],
  ] as const;
  for (const [direction, list, from, to] of directions) {
    for (const batcher of list) {
      const hasCode = await reader.hasCode(batcher.address).catch(() => {
        transportFailures += 1;
        return false;
      });
      const read = (name: ConfidentialVaultReadName) =>
        hasCode
          ? safeRead(reader, batcher.address, name, failed)
          : Promise.resolve({ ok: false as const });
      const [vault, fromToken, toToken, paused, closed, batchId, minAge] =
        await Promise.all([
          read("vault"),
          read("fromToken"),
          read("toToken"),
          read("paused"),
          read("closed"),
          read("currentBatchId"),
          read("minBatchAge"),
        ]);
      const check: BatcherCheck = {
        key: batcher.key,
        direction,
        address: batcher.address,
        hasCode,
        vaultMatches: vault.ok ? same(vault.value, entry.vault) : null,
        fromTokenMatches: fromToken.ok ? same(fromToken.value, from) : null,
        toTokenMatches: toToken.ok ? same(toToken.value, to) : null,
        paused:
          paused.ok && typeof paused.value === "boolean" ? paused.value : null,
        // Older batchers have no closed(); unknown, not false.
        closed:
          closed.ok && typeof closed.value === "boolean" ? closed.value : null,
        currentBatchId:
          batchId.ok && typeof batchId.value === "bigint"
            ? batchId.value.toString()
            : null,
        minBatchAgeSeconds:
          minAge.ok && typeof minAge.value === "bigint"
            ? minAge.value.toString()
            : null,
        retiredInRegistry: batcher.retired,
      };
      const tag = batcher.key;
      if (!hasCode) findings.push(`BATCHER_HAS_NO_CODE:${tag}`);
      if (check.vaultMatches === false)
        findings.push(`BATCHER_VAULT_MISMATCH:${tag}`);
      if (check.fromTokenMatches === false)
        findings.push(`BATCHER_FROM_TOKEN_MISMATCH:${tag}`);
      if (check.toTokenMatches === false)
        findings.push(`BATCHER_TO_TOKEN_MISMATCH:${tag}`);
      if (
        hasCode &&
        (check.vaultMatches === null ||
          check.fromTokenMatches === null ||
          check.toTokenMatches === null)
      )
        findings.push(`BATCHER_IDENTITY_UNREADABLE:${tag}`);
      batchers.push(check);
    }
  }

  const live = (check: BatcherCheck) =>
    check.hasCode &&
    check.direction === "deposit" &&
    !check.retiredInRegistry &&
    check.paused === false &&
    check.closed !== true &&
    check.vaultMatches === true &&
    check.fromTokenMatches === true &&
    check.toTokenMatches === true;

  const identityFailure = findings.some((finding) =>
    /MISMATCH|NO_CODE|UNREADABLE/.test(finding),
  );
  const status =
    transportFailures > 0
      ? "unavailable"
      : identityFailure
        ? "inconsistent"
        : "consistent";
  return {
    id: entry.id,
    name: entry.name,
    status,
    acceptsDeposits: status === "consistent" && batchers.some(live),
    vaultHasCode,
    vaultAssetMatches,
    batchers,
    findings,
    riskNotes: [...CONFIDENTIAL_VAULT_RISK_NOTES],
    executionAllowed: false,
  };
}

export class VaultCatalogTimeout extends Error {
  constructor() {
    super("RPC_TIMEOUT");
    this.name = "VaultCatalogTimeout";
  }
}

export type ConfidentialVaultCatalogAssessment = {
  status: "consistent" | "inconsistent" | "unavailable";
  routerHasCode: boolean;
  /** In catalog order. */
  results: ConfidentialVaultAssessment[];
  executionAllowed: false;
};

/**
 * Assess every vault of `catalog` with at most `concurrency` vaults in flight.
 * With `deadlineMs`, rejects with VaultCatalogTimeout when the whole check
 * takes longer (no partial result is returned, so a slow RPC can never be
 * shown as a verdict about the vaults). Read-only; executionAllowed:false.
 */
export async function assessConfidentialVaultCatalog(
  reader: ConfidentialVaultReader,
  catalog: Pick<ConfidentialVaultCatalog, "router" | "vaults">,
  options: { concurrency?: number; deadlineMs?: number } = {},
): Promise<ConfidentialVaultCatalogAssessment> {
  const concurrency = options.concurrency ?? 4;
  if (!Number.isInteger(concurrency) || concurrency < 1)
    throw new Error("INVALID_CONCURRENCY");
  const run = async (): Promise<ConfidentialVaultCatalogAssessment> => {
    const results: ConfidentialVaultAssessment[] = new Array(
      catalog.vaults.length,
    );
    let next = 0;
    const worker = async () => {
      while (next < catalog.vaults.length) {
        const index = next++;
        const vault = catalog.vaults[index];
        if (vault)
          results[index] = await assessConfidentialVault(reader, vault);
      }
    };
    const [routerHasCode] = await Promise.all([
      reader.hasCode(catalog.router),
      ...Array.from(
        { length: Math.min(concurrency, catalog.vaults.length) },
        worker,
      ),
    ]);
    return {
      status:
        !routerHasCode || results.some((r) => r.status === "inconsistent")
          ? "inconsistent"
          : results.some((r) => r.status === "unavailable")
            ? "unavailable"
            : "consistent",
      routerHasCode,
      results,
      executionAllowed: false,
    };
  };
  if (options.deadlineMs === undefined) return run();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new VaultCatalogTimeout()),
          options.deadlineMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** viem-backed reader pinned to `blockNumber`. */
export function confidentialVaultReaderFromClient(
  client: {
    getCode(args: {
      address: Address;
      blockNumber: bigint;
    }): Promise<Hex | undefined>;
    call(args: {
      to: Address;
      data: Hex;
      blockNumber: bigint;
    }): Promise<{ data?: Hex }>;
  },
  blockNumber: bigint,
): ConfidentialVaultReader {
  return {
    hasCode: async (address) => {
      const code = await client.getCode({ address, blockNumber });
      return Boolean(code && code !== "0x");
    },
    read: async (address, name) => {
      let data: Hex | undefined;
      try {
        data = (
          await client.call({
            to: address,
            data: encodeFunctionData({
              abi: confidentialVaultReadAbi,
              functionName: name,
            }),
            blockNumber,
          })
        ).data;
      } catch (error) {
        if (isExecutionRevert(error)) throw new VaultReadReverted();
        throw error;
      }
      if (!data || data === "0x") throw new VaultReadReverted();
      try {
        return decodeFunctionResult({
          abi: confidentialVaultReadAbi,
          functionName: name,
          data,
        });
      } catch {
        // Malformed return data is the contract's fault, not the network's.
        throw new VaultReadReverted();
      }
    },
  };
}

/**
 * The SDK `Vault` shape (`@zama-fhe/sdk/vaults` 3.9.x `defineVault`) for one
 * pinned catalog entry: only active batchers take joins. Kept free of the SDK
 * import so shared code stays dependency-light; the shape is structural.
 */
export type SdkVaultShape = {
  id: string;
  chainId: number;
  batchers: { deposit: Address[]; redeem: Address[] };
};
export function sdkVaultFromCatalog(
  entry: ConfidentialVaultCatalogEntry,
  chainId: number = CONFIDENTIAL_VAULT_CHAIN_ID,
): SdkVaultShape {
  // Reference-only entries (mainnet) must never reach a signing client.
  if ("referenceOnly" in entry) throw new Error(`REFERENCE_ONLY ${entry.id}`);
  const active = (list: ConfidentialVaultBatcher[]) =>
    list.filter((b) => !b.retired).map((b) => b.address);
  const deposit = active(entry.depositBatchers);
  const redeem = active(entry.redeemBatchers);
  if (deposit.length === 0 || redeem.length === 0)
    throw new Error(`NO_ACTIVE_BATCHER ${entry.id}`);
  return { id: entry.id, chainId, batchers: { deposit, redeem } };
}
