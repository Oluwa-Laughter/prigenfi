"use client";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  useConfidentialBalance,
  useGrantPermit,
  useHasPermit,
} from "@zama-fhe/react-sdk";
import { useVaultClient } from "@zama-fhe/react-sdk/vaults";
import { usePublicClient } from "wagmi";
import { erc20Abi, formatUnits, type Address } from "viem";
import type { ConfidentialVaultCatalogEntry } from "@prigenfi/shared/confidential-vaults";
import { PINNED_CONFIDENTIAL_VAULT_CATALOG } from "@prigenfi/shared/confidential-vault-pinned";
import { ZamaScope } from "@/components/zama-scope";
import { BatchTracker } from "@/components/vaults/vault-flow";
import {
  readBatchRefs,
  shareToAssetEstimate,
  type StoredBatchRef,
} from "@/lib/vault-batch-refs";

const SEPOLIA = 11155111;

/**
 * Vault positions for /portfolio, built only from batch references kept in
 * this browser. Share balances are decrypted client-side after the owner
 * signs a permit; nothing decrypted leaves the browser.
 */
export default function VaultPositions({ address }: { address: Address }) {
  const [refs, setRefs] = useState<StoredBatchRef[] | null>(null);
  useEffect(() => {
    setRefs(readBatchRefs(window.localStorage, address, SEPOLIA));
  }, [address]);
  if (refs === null) return null;
  const vaultIds = [...new Set(refs.map((r) => r.vaultId))];
  const vaults = PINNED_CONFIDENTIAL_VAULT_CATALOG.vaults.filter((v) =>
    vaultIds.includes(v.id),
  );
  return (
    <ZamaScope>
      <div className="vault-positions">
        {vaults.length === 0 ? (
          <p>
            No vault batches are saved in this browser. Positions appear here
            after you join a vault on the Vaults page.
          </p>
        ) : (
          vaults.map((v) => (
            <SharePosition
              key={v.id}
              address={address}
              vault={v}
              refs={refs.filter((r) => r.vaultId === v.id)}
            />
          ))
        )}
        <BatchTracker address={address} refs={refs} />
      </div>
    </ZamaScope>
  );
}

function SharePosition({
  address,
  vault,
  refs,
}: {
  address: Address;
  vault: ConfidentialVaultCatalogEntry;
  refs: StoredBatchRef[];
}) {
  const publicClient = usePublicClient({ chainId: SEPOLIA });
  const share = vault.confidentialShare.address;
  const permit = useHasPermit({ contractAddresses: [share] });
  const grant = useGrantPermit();
  const balance = useConfidentialBalance(
    { address: share, account: address },
    { enabled: permit.data === true },
  );
  const decimals = useQuery({
    queryKey: ["vault-share-decimals", share],
    enabled: Boolean(publicClient),
    staleTime: Infinity,
    queryFn: () =>
      publicClient!.readContract({
        address: share,
        abi: erc20Abi,
        functionName: "decimals",
      }),
  });
  const assetDecimals = useQuery({
    queryKey: ["vault-asset-decimals", vault.confidentialAsset.address],
    enabled: Boolean(publicClient),
    staleTime: Infinity,
    queryFn: () =>
      publicClient!.readContract({
        address: vault.confidentialAsset.address,
        abi: erc20Abi,
        functionName: "decimals",
      }),
  });
  // Exchange rate of the newest finalized batch this browser knows about.
  const client = useVaultClient();
  const rate = useQuery({
    queryKey: ["vault-latest-rate", vault.id, refs.length],
    queryFn: async () => {
      for (const ref of refs) {
        const batch = await client.readBatch({
          chainId: ref.chainId,
          batcher: ref.batcher,
          batchId: ref.batchId,
        });
        if (batch.state === "finalized")
          return {
            side: ref.side,
            batchId: ref.batchId,
            ...batch.exchangeRate,
          };
      }
      return null;
    },
  });
  const estimate =
    balance.data !== undefined && rate.data
      ? shareToAssetEstimate(balance.data, {
          side: rate.data.side,
          rate: rate.data.rate,
          decimals: rate.data.decimals,
        })
      : null;

  return (
    <section className="vault-position" aria-label={`${vault.name} position`}>
      <h4>{vault.name}</h4>
      {permit.data !== true ? (
        <button
          type="button"
          className="agent-account-secondary"
          disabled={grant.isPending}
          onClick={() => grant.mutate([share])}
        >
          Decrypt my {vault.confidentialShare.symbol} balance
        </button>
      ) : balance.isPending ? (
        <p role="status">Decrypting in your browser…</p>
      ) : balance.error || decimals.data === undefined ? (
        <p role="status">Share balance unavailable.</p>
      ) : (
        <dl>
          <dt>Shares (decrypted in your browser)</dt>
          <dd>
            {formatUnits(balance.data, decimals.data)}{" "}
            {vault.confidentialShare.symbol}
          </dd>
          <dt>Estimated value</dt>
          <dd>
            {estimate !== null &&
            rate.data &&
            assetDecimals.data !== undefined ? (
              <>
                ≈ {formatUnits(estimate, assetDecimals.data)}{" "}
                {vault.confidentialAsset.symbol}{" "}
                <small>
                  Estimate from the exchange rate of finalized {rate.data.side}{" "}
                  batch {rate.data.batchId.toString()}, not a live price.
                </small>
              </>
            ) : (
              "Unavailable until one of your batches is finalized."
            )}
          </dd>
        </dl>
      )}
    </section>
  );
}
