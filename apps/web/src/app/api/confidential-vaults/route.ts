import { NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import {
  assessConfidentialVault,
  CONFIDENTIAL_VAULT_CHAIN_ID,
  CONFIDENTIAL_VAULT_RISK_NOTES,
  type ConfidentialVaultAssessment,
  confidentialVaultReaderFromClient,
} from "@prigenfi/shared/confidential-vaults";
import {
  PINNED_CONFIDENTIAL_VAULT_CATALOG,
  PINNED_CONFIDENTIAL_VAULT_SOURCE,
} from "@prigenfi/shared/confidential-vault-pinned";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Read-only status of Zama's Sepolia confidential vaults. Live checks run only
 * when the operator configured a server-side SEPOLIA_RPC_URL; there is no
 * public fallback, so an unconfigured server reports "unavailable" instead of
 * a result from an endpoint the operator did not choose. Never deposits,
 * signs or approves; the RPC URL is never returned.
 */
type LiveCheck =
  | {
      status: "consistent" | "inconsistent" | "unavailable";
      blockNumber: string;
      routerHasCode: boolean;
      results: ConfidentialVaultAssessment[];
      checkedAt: string;
    }
  | { status: "unavailable"; reason: string };

const catalog = PINNED_CONFIDENTIAL_VAULT_CATALOG;

const liveCheck = unstable_cache(
  // No arguments: the RPC URL (which may embed a provider key) must not become a cache key.
  async (): Promise<LiveCheck> => {
    const rpc = process.env.SEPOLIA_RPC_URL;
    if (!rpc)
      return { status: "unavailable", reason: "SERVER_RPC_NOT_CONFIGURED" };
    const client = createPublicClient({
      chain: sepolia,
      transport: http(rpc, { timeout: 8000, retryCount: 1 }),
    });
    if ((await client.getChainId()) !== CONFIDENTIAL_VAULT_CHAIN_ID)
      return { status: "unavailable", reason: "WRONG_CHAIN" };
    const blockNumber = await client.getBlockNumber();
    const reader = confidentialVaultReaderFromClient(client, blockNumber);
    const routerHasCode = await reader.hasCode(catalog.router);
    const results: ConfidentialVaultAssessment[] = [];
    for (const vault of catalog.vaults)
      results.push(await assessConfidentialVault(reader, vault));
    return {
      status:
        !routerHasCode || results.some((r) => r.status === "inconsistent")
          ? "inconsistent"
          : results.some((r) => r.status === "unavailable")
            ? "unavailable"
            : "consistent",
      blockNumber: blockNumber.toString(),
      routerHasCode,
      results,
      checkedAt: new Date().toISOString(),
    };
  },
  ["prigenfi-sepolia-confidential-vaults-v1"],
  { revalidate: 300 },
);

export async function GET() {
  const rpc = process.env.SEPOLIA_RPC_URL;
  let live: LiveCheck;
  if (!rpc)
    live = { status: "unavailable", reason: "SERVER_RPC_NOT_CONFIGURED" };
  else {
    let https = false;
    try {
      https = new URL(rpc).protocol === "https:";
    } catch {}
    if (!https) live = { status: "unavailable", reason: "SERVER_RPC_INVALID" };
    else {
      try {
        live = await liveCheck();
      } catch {
        // Do not disclose the private RPC endpoint or exception text.
        live = { status: "unavailable", reason: "RPC_UNAVAILABLE" };
      }
    }
  }
  return NextResponse.json(
    {
      chainId: catalog.chainId,
      source: PINNED_CONFIDENTIAL_VAULT_SOURCE,
      router: catalog.router,
      vaults: catalog.vaults.map((vault) => ({
        id: vault.id,
        name: vault.name,
        vault: vault.vault,
        underlyingSymbol: vault.underlying.symbol,
        confidentialAssetSymbol: vault.confidentialAsset.symbol,
        confidentialShareSymbol: vault.confidentialShare.symbol,
        depositBatchers: vault.depositBatchers.length,
        redeemBatchers: vault.redeemBatchers.length,
      })),
      unlinked: catalog.unlinked,
      riskNotes: CONFIDENTIAL_VAULT_RISK_NOTES,
      live,
      depositsEnabled: false,
      executionAllowed: false,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
