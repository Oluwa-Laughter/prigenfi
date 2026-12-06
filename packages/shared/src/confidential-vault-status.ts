import { type Address, createPublicClient, type Hex, http } from "viem";
import { sepolia } from "viem/chains";
import {
  assessConfidentialVaultCatalog,
  CONFIDENTIAL_VAULT_CHAIN_ID,
  CONFIDENTIAL_VAULT_RISK_NOTES,
  type ConfidentialVaultAssessment,
  type ConfidentialVaultCatalog,
  confidentialVaultReaderFromClient,
  VaultCatalogTimeout,
} from "./confidential-vaults";

/**
 * Shared read-only live status of the pinned Zama Sepolia confidential vault
 * catalog, used by `GET /api/confidential-vaults` and the MCP tools
 * `confidential_vault_catalog` / `confidential_vault_status`.
 *
 * Live reads run only against an operator-configured https Sepolia RPC. There
 * is no public fallback: without one, the result is "unavailable". The RPC URL
 * and raw exception text are never returned. Nothing here deposits, redeems,
 * signs or approves; every result carries `executionAllowed:false`.
 */

export type ConfidentialVaultUnavailableReason =
  | "SERVER_RPC_NOT_CONFIGURED"
  | "SERVER_RPC_INVALID"
  | "RPC_UNAVAILABLE"
  | "RPC_TIMEOUT"
  | "WRONG_CHAIN";

export type ConfidentialVaultLiveCheck =
  | {
      status: "consistent" | "inconsistent" | "unavailable";
      blockNumber: string;
      routerHasCode: boolean;
      results: ConfidentialVaultAssessment[];
      checkedAt: string;
    }
  | { status: "unavailable"; reason: ConfidentialVaultUnavailableReason };

/** Minimal client surface; a viem PublicClient satisfies it. */
export type ConfidentialVaultStatusClient = {
  getChainId(): Promise<number>;
  getBlockNumber(): Promise<bigint>;
  getCode(args: {
    address: Address;
    blockNumber: bigint;
  }): Promise<Hex | undefined>;
  call(args: {
    to: Address;
    data: Hex;
    blockNumber: bigint;
  }): Promise<{ data?: Hex }>;
};

/** Configuration problem with a server-side RPC setting, or null when usable. */
export function confidentialVaultRpcProblem(
  rpcUrl: string | undefined,
): ConfidentialVaultUnavailableReason | null {
  if (!rpcUrl) return "SERVER_RPC_NOT_CONFIGURED";
  try {
    return new URL(rpcUrl).protocol === "https:" ? null : "SERVER_RPC_INVALID";
  } catch {
    return "SERVER_RPC_INVALID";
  }
}

/** Same bounds as `GET /api/confidential-vaults`. */
export const VAULT_LIVE_CHECK_LIMITS = { concurrency: 8, deadlineMs: 60_000 };

/**
 * Assess every catalog vault at one pinned block through the shared
 * bounded-concurrency `assessConfidentialVaultCatalog`. Throws on transport
 * failure and `VaultCatalogTimeout` past the deadline (never a partial result).
 */
export async function runConfidentialVaultLiveCheck(
  catalog: ConfidentialVaultCatalog,
  client: ConfidentialVaultStatusClient,
  options: {
    now?: () => Date;
    concurrency?: number;
    deadlineMs?: number;
  } = {},
): Promise<ConfidentialVaultLiveCheck> {
  if ((await client.getChainId()) !== CONFIDENTIAL_VAULT_CHAIN_ID)
    return { status: "unavailable", reason: "WRONG_CHAIN" };
  const blockNumber = await client.getBlockNumber();
  const reader = confidentialVaultReaderFromClient(client, blockNumber);
  const assessed = await assessConfidentialVaultCatalog(reader, catalog, {
    concurrency: options.concurrency ?? VAULT_LIVE_CHECK_LIMITS.concurrency,
    deadlineMs: options.deadlineMs ?? VAULT_LIVE_CHECK_LIMITS.deadlineMs,
  });
  return {
    status: assessed.status,
    blockNumber: blockNumber.toString(),
    routerHasCode: assessed.routerHasCode,
    results: assessed.results,
    checkedAt: (options.now ?? (() => new Date()))().toISOString(),
  };
}

/**
 * Validate the RPC setting, then run the live check. A deadline overrun is
 * `RPC_TIMEOUT`; any other transport failure is `RPC_UNAVAILABLE`. Neither
 * carries the URL or exception text.
 */
export async function readConfidentialVaultLiveStatus(
  catalog: ConfidentialVaultCatalog,
  rpcUrl: string | undefined,
  options: { timeoutMs?: number; deadlineMs?: number } = {},
): Promise<ConfidentialVaultLiveCheck> {
  const problem = confidentialVaultRpcProblem(rpcUrl);
  if (problem !== null || rpcUrl === undefined)
    return {
      status: "unavailable",
      reason: problem ?? "SERVER_RPC_NOT_CONFIGURED",
    };
  try {
    const client = createPublicClient({
      chain: sepolia,
      transport: http(rpcUrl, {
        timeout: options.timeoutMs ?? 8000,
        retryCount: 1,
      }),
    });
    return await runConfidentialVaultLiveCheck(catalog, client, {
      deadlineMs: options.deadlineMs,
    });
  } catch (error) {
    return {
      status: "unavailable",
      reason:
        error instanceof VaultCatalogTimeout
          ? "RPC_TIMEOUT"
          : "RPC_UNAVAILABLE",
    };
  }
}

/**
 * Memoized live reader for long-running servers (MCP). Only completed block
 * reads are cached; configuration and transport failures are re-tried on the
 * next call. The RPC getter is read per call and never cached or returned.
 */
export function cachedConfidentialVaultStatusReader(
  catalog: ConfidentialVaultCatalog,
  rpcUrl: () => string | undefined,
  options: {
    ttlMs?: number;
    read?: typeof readConfidentialVaultLiveStatus;
  } = {},
) {
  const ttl = options.ttlMs ?? 300_000;
  const read = options.read ?? readConfidentialVaultLiveStatus;
  let cached: { at: number; value: ConfidentialVaultLiveCheck } | null = null;
  let inflight: Promise<ConfidentialVaultLiveCheck> | null = null;
  return async (): Promise<ConfidentialVaultLiveCheck> => {
    const url = rpcUrl();
    const problem = confidentialVaultRpcProblem(url);
    if (problem) return { status: "unavailable", reason: problem };
    if (cached && Date.now() - cached.at < ttl) return cached.value;
    inflight ??= read(catalog, url).finally(() => {
      inflight = null;
    });
    const value = await inflight;
    if ("results" in value) cached = { at: Date.now(), value };
    return value;
  };
}

/** Public catalog summary: addresses and symbols only, deposits disabled. */
export function confidentialVaultCatalogView(
  catalog: ConfidentialVaultCatalog,
  source: { repo: string; commit: string; testnetJsonSha256: string },
) {
  return {
    chainId: catalog.chainId,
    source,
    router: catalog.router,
    vaults: catalog.vaults.map((vault) => ({
      id: vault.id,
      name: vault.name,
      vault: vault.vault,
      underlyingSymbol: vault.underlying.symbol,
      confidentialAsset: vault.confidentialAsset.address,
      confidentialAssetSymbol: vault.confidentialAsset.symbol,
      confidentialShareSymbol: vault.confidentialShare.symbol,
      depositBatchers: vault.depositBatchers.length,
      redeemBatchers: vault.redeemBatchers.length,
    })),
    unlinked: catalog.unlinked,
    riskNotes: CONFIDENTIAL_VAULT_RISK_NOTES,
    depositsEnabled: false as const,
    executionAllowed: false as const,
  };
}

/**
 * Compact live status for agents (MCP): per-vault status and whether a live
 * deposit batch is open. Optional `vaultId` narrows the list. No RPC URL.
 */
export function confidentialVaultStatusView(
  catalog: ConfidentialVaultCatalog,
  live: ConfidentialVaultLiveCheck,
  vaultId?: string,
) {
  const known = vaultId
    ? catalog.vaults.some((vault) => vault.id === vaultId)
    : true;
  const results = "results" in live ? live.results : [];
  return {
    chainId: catalog.chainId,
    status: live.status,
    reason: "reason" in live ? live.reason : null,
    blockNumber: "blockNumber" in live ? live.blockNumber : null,
    checkedAt: "checkedAt" in live ? live.checkedAt : null,
    routerHasCode: "routerHasCode" in live ? live.routerHasCode : null,
    vaultInCatalog: known,
    vaults: catalog.vaults
      .filter((vault) => !vaultId || vault.id === vaultId)
      .map((vault) => {
        const result = results.find((r) => r.id === vault.id);
        return {
          id: vault.id,
          name: vault.name,
          status: result?.status ?? ("unavailable" as const),
          acceptsDeposits: result?.acceptsDeposits ?? false,
          findings: result?.findings ?? [],
        };
      }),
    publicFallback: false as const,
    depositsEnabled: false as const,
    executionAllowed: false as const,
  };
}

/**
 * The live status one proposal policy needs for one vault. A missing vault in
 * a successful check is reported as unavailable, never as accepting deposits.
 */
export type ConfidentialVaultStatusForPolicy = {
  status: "consistent" | "inconsistent" | "unavailable";
  acceptsDeposits: boolean;
  blockNumber: string | null;
  checkedAt: string | null;
  reason: string | null;
};

export function vaultStatusForPolicy(
  live: ConfidentialVaultLiveCheck,
  vaultId: string,
): ConfidentialVaultStatusForPolicy {
  if (!("results" in live))
    return {
      status: "unavailable",
      acceptsDeposits: false,
      blockNumber: null,
      checkedAt: null,
      reason: live.reason,
    };
  const result = live.results.find((r) => r.id === vaultId);
  if (!result)
    return {
      status: "unavailable",
      acceptsDeposits: false,
      blockNumber: live.blockNumber,
      checkedAt: live.checkedAt,
      reason: "VAULT_NOT_ASSESSED",
    };
  return {
    status: live.routerHasCode ? result.status : "inconsistent",
    acceptsDeposits: live.routerHasCode && result.acceptsDeposits,
    blockNumber: live.blockNumber,
    checkedAt: live.checkedAt,
    reason: live.routerHasCode ? null : "ROUTER_HAS_NO_CODE",
  };
}
