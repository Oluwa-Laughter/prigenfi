"use client";
import { Suspense } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useConnect, useConnection, useSwitchChain } from "wagmi";
import { injected } from "wagmi/connectors";
import { Landmark, ShieldAlert } from "lucide-react";

const VaultFlow = dynamic(() => import("@/components/vaults/vault-flow"), {
  ssr: false,
  loading: () => (
    <div className="insight-empty">Loading confidential vault tools…</div>
  ),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VAULT_ID = /^[a-z0-9_]{2,64}$/;

function VaultsInner() {
  const params = useSearchParams();
  const proposal = params.get("proposal") ?? "";
  const vault = params.get("vault") ?? "";
  const { address, chainId, isConnected } = useConnection();
  const connect = useConnect();
  const switchChain = useSwitchChain();
  return (
    <div className="workspace-page">
      <div className="ws-page-heading">
        <div>
          <p className="ws-kicker">Zama confidential vaults · Sepolia</p>
          <h1>Deposit privately. Track every batch.</h1>
          <p className="ws-page-subtitle">
            Join a Zama confidential ERC-4626 vault with your own wallet.
            Amounts are encrypted in your browser; PrigenFi never receives them.
            Sepolia vaults hold unbacked mock assets.
          </p>
        </div>
      </div>
      {UUID.test(proposal) && (
        <div className="ws-security-note" data-proposal-link>
          <Landmark size={18} aria-hidden="true" />
          <p>
            Started from an approved proposal. After your join (and later your
            claim) PrigenFi links the transaction to that proposal, checked on
            Sepolia, without the amount.
          </p>
        </div>
      )}
      {!isConnected ? (
        <div className="portfolio-actions-panel">
          <div>
            <h3>Connect your wallet</h3>
            <p>Vault joins are signed only in your own wallet.</p>
          </div>
          <button
            type="button"
            className="ws-pill-button"
            disabled={connect.isPending}
            onClick={() => connect.mutate({ connector: injected() })}
          >
            Connect wallet
          </button>
        </div>
      ) : chainId !== 11155111 ? (
        <div className="portfolio-actions-panel">
          <div>
            <h3>Switch to Sepolia</h3>
            <p>Zama confidential vaults are on Ethereum Sepolia.</p>
          </div>
          <button
            type="button"
            className="ws-pill-button"
            disabled={switchChain.isPending}
            onClick={() => switchChain.mutate({ chainId: 11155111 })}
          >
            Switch to Sepolia
          </button>
        </div>
      ) : address ? (
        <VaultFlow
          key={address}
          address={address}
          proposalId={UUID.test(proposal) ? proposal : undefined}
          initialVaultId={VAULT_ID.test(vault) ? vault : undefined}
        />
      ) : null}
      <div className="ws-security-note">
        <ShieldAlert size={18} aria-hidden="true" />
        <p>
          Vault yield comes from the curator&apos;s strategy and depends on
          Zama&apos;s keeper settling each batch. Joins, claims, the vaults you
          use and timing are public; amounts are not. No agent can sign here.
        </p>
      </div>
    </div>
  );
}

export default function VaultsPage() {
  return (
    <Suspense fallback={<div className="insight-empty">Loading…</div>}>
      <VaultsInner />
    </Suspense>
  );
}
