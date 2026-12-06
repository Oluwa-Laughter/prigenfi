"use client";

import { useEffect, useState } from "react";
import { Landmark, ShieldAlert } from "lucide-react";

type VaultRow = {
  id: string;
  name: string;
  vault: string;
  underlyingSymbol: string | null;
  confidentialAssetSymbol: string | null;
  confidentialShareSymbol: string | null;
};
type LiveResult = {
  id: string;
  status: "consistent" | "inconsistent" | "unavailable";
  acceptsDeposits: boolean;
};
type VaultReport = {
  source: { repo: string; commit: string };
  vaults: VaultRow[];
  riskNotes: string[];
  live:
    | {
        status: "consistent" | "inconsistent" | "unavailable";
        blockNumber: string;
        results: LiveResult[];
        checkedAt: string;
      }
    | { status: "unavailable"; reason: string };
};

const REASON_TEXT: Record<string, string> = {
  SERVER_RPC_NOT_CONFIGURED:
    "This server has no Sepolia RPC configured, so live checks are not run.",
  SERVER_RPC_INVALID:
    "The server's Sepolia RPC setting is not a valid https URL.",
  RPC_UNAVAILABLE: "The server's Sepolia RPC did not answer.",
  RPC_TIMEOUT:
    "The server's Sepolia RPC was too slow; the check stopped after 60 seconds.",
  WRONG_CHAIN: "The server's RPC is not connected to Sepolia.",
};

const STATUS_TEXT = {
  consistent: "Matches registry",
  inconsistent: "Does not match registry",
  unavailable: "Unavailable",
} as const;

const short = (address: string) =>
  `${address.slice(0, 6)}…${address.slice(-4)}`;

export function ConfidentialVaultsPanel() {
  const [report, setReport] = useState<VaultReport | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/confidential-vaults", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("REQUEST_FAILED");
        return (await response.json()) as VaultReport;
      })
      .then((data) => active && setReport(data))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  const live = report?.live;
  const results =
    live && "results" in live
      ? new Map(live.results.map((r) => [r.id, r]))
      : null;

  return (
    <section
      className="agent-account-section vault-catalog"
      aria-labelledby="vault-catalog-heading"
    >
      <div className="ws-section-row">
        <div>
          <p className="ws-kicker">Read-only · Sepolia testnet</p>
          <h2 id="vault-catalog-heading">Confidential vaults</h2>
          <p>
            Zama confidential ERC-4626 vaults listed in the pinned Zama
            registry. PrigenFi cannot deposit into or redeem from them.
          </p>
        </div>
      </div>
      {failed && (
        <p className="agent-account-error" role="alert">
          The vault catalog could not be loaded. Status unavailable.
        </p>
      )}
      {!report && !failed && (
        <p aria-busy="true">
          Loading vault catalog and checking live status on Sepolia. This can
          take up to a minute.
        </p>
      )}
      {report && live && (
        <>
          <p className="vault-catalog-live" data-live-status={live.status}>
            <strong>Live status: </strong>
            {"reason" in live
              ? `unavailable. ${REASON_TEXT[live.reason] ?? "Live checks did not run."}`
              : `${STATUS_TEXT[live.status].toLowerCase()} at Sepolia block ${live.blockNumber}.`}
          </p>
          <ul className="vault-catalog-list">
            {report.vaults.map((vault) => {
              const result = results?.get(vault.id);
              return (
                <li key={vault.id}>
                  <Landmark size={18} aria-hidden="true" />
                  <div>
                    <strong>{vault.name}</strong>
                    <small>
                      {vault.confidentialAssetSymbol ?? "unknown asset"} →{" "}
                      {vault.confidentialShareSymbol ?? "unknown share"} · vault{" "}
                      <code title={vault.vault}>{short(vault.vault)}</code>
                    </small>
                  </div>
                  <span className="vault-catalog-status">
                    {result
                      ? `${STATUS_TEXT[result.status]}${result.acceptsDeposits ? " · open batch" : ""}`
                      : "Unavailable"}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="ws-security-note">
            <ShieldAlert size={18} aria-hidden="true" />
            <p>
              Settlement depends on an off-chain keeper; batchers can be paused
              by their owner; yield is set by a third-party curator; testnet
              vaults hold mock assets. Registry commit{" "}
              <code>{report.source.commit.slice(0, 10)}</code>.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
