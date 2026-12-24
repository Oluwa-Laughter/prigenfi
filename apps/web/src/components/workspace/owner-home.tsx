"use client";

import Link from "next/link";
import {
  ArrowUpRight,
  Bell,
  CircleAlert,
  Clock3,
  Inbox,
  Link2,
  RefreshCw,
} from "lucide-react";
import { vaultName } from "@/lib/vault-names";
import { SignInPrompt } from "./sign-in-prompt";
import { useOwnerJson } from "./use-owner-json";

type Summary = {
  owner: { address: string; chainId: number };
  summary: {
    agentsPausedAt: string | null;
    proposals: { pending: number; approved: number; expiring: number };
    unreadNotifications: number;
    transactions: {
      linked: number;
      unchecked: number;
      final: number;
      confirming: number;
      needsAttention: number;
      openBatches: number;
    };
    pausedVaults: { vaultId: string; checkedAt: string }[];
    staleResearchProposals: number;
  };
};

/**
 * Owner home on /dashboard: what needs the owner's attention, from the
 * owner's own records only. Counts, never amounts or performance.
 */
export function OwnerHome() {
  const { phase, data, reload } = useOwnerJson<Summary>("/api/activity");
  if (!data)
    return (
      <section
        className="owner-home"
        data-owner-home={phase}
        aria-label="Needs your attention"
        // Without a wallet the Get started path already says what to do.
        hidden={phase === "connect"}
      >
        {phase === "connect" || phase === "sign-in" ? (
          <SignInPrompt
            phase={phase}
            what="see proposals, notifications and your deposits"
          />
        ) : (
          <p className="activity-empty">
            {phase === "loading"
              ? "Checking your proposals and transactions…"
              : "Your proposals and notifications are unavailable right now. Nothing is shown in their place."}
          </p>
        )}
      </section>
    );
  const s = data.summary;
  const t = s.transactions;
  return (
    <section
      className="owner-home"
      data-owner-home="ready"
      aria-labelledby="owner-home-heading"
    >
      <div className="activity-panel-head">
        <h2 id="owner-home-heading">Needs your attention</h2>
        <button type="button" onClick={reload} className="ws-overview-refresh">
          <RefreshCw size={15} /> Refresh
        </button>
      </div>
      {s.agentsPausedAt && (
        <p className="owner-home-paused">
          <CircleAlert size={16} aria-hidden="true" /> All your agents are
          paused. <Link href="/settings">Resume in settings</Link>
        </p>
      )}
      <div className="owner-home-grid">
        <Link href="/agents" className="owner-home-tile">
          <Inbox size={18} aria-hidden="true" />
          <span>Proposals awaiting your decision</span>
          <strong>{s.proposals.pending}</strong>
          <small>
            {s.proposals.approved} approved · {s.proposals.expiring} expiring
            within 24 h
          </small>
        </Link>
        <Link href="/activity" className="owner-home-tile">
          <Bell size={18} aria-hidden="true" />
          <span>Unread notifications</span>
          <strong>{s.unreadNotifications}</strong>
          <small>
            New proposals, expiring approvals, batches, keepers, paused vaults
          </small>
        </Link>
        <Link href="/activity" className="owner-home-tile">
          <Link2 size={18} aria-hidden="true" />
          <span>Linked transactions</span>
          <strong>{t.linked}</strong>
          <small>
            {t.final} final · {t.confirming} confirming · {t.unchecked} not
            checked yet
            {t.needsAttention > 0
              ? ` · ${t.needsAttention} need attention`
              : ""}
          </small>
        </Link>
        <Link href="/vaults" className="owner-home-tile">
          <Clock3 size={18} aria-hidden="true" />
          <span>Joined batches still open</span>
          <strong>{t.openBatches}</strong>
          <small>From transactions linked to proposals</small>
        </Link>
      </div>
      {(s.pausedVaults.length > 0 || s.staleResearchProposals > 0) && (
        <ul className="owner-home-alerts">
          {s.pausedVaults.map((v) => (
            <li key={v.vaultId}>
              <CircleAlert size={16} aria-hidden="true" /> Deposits to{" "}
              {vaultName(v.vaultId)} are paused (checked on chain).
            </li>
          ))}
          {s.staleResearchProposals > 0 && (
            <li>
              <CircleAlert size={16} aria-hidden="true" />{" "}
              {s.staleResearchProposals} open proposal
              {s.staleResearchProposals === 1 ? " relies" : "s rely"} on
              research older than 24 hours.{" "}
              <Link href="/agents">
                Review <ArrowUpRight size={14} />
              </Link>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
