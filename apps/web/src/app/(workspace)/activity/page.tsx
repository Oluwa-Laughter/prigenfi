import Link from "next/link";
import { ArrowUpRight, ShieldAlert } from "lucide-react";
import {
  ActivityFeed,
  NotificationCenter,
  WebhookSettings,
} from "@/components/workspace/activity-feed";

export const metadata = { title: "Activity" };

/**
 * Owner activity: the notification center, webhook settings and the audit
 * trail of proposal decisions and linked transactions, each with its
 * reconciled chain state. Owner-only; no amounts, trades or performance.
 */
export default function ActivityPage() {
  return (
    <div className="workspace-page">
      <div className="ws-page-heading">
        <div>
          <p className="ws-kicker">Owner audit trail</p>
          <h1>Every permission leaves a trail.</h1>
          <p className="ws-page-subtitle">
            Agent proposals, your decisions and the transactions you link to
            them, with confirmations, finality and reorgs checked on chain.
          </p>
        </div>
        <Link href="/agents" className="ws-pill-button">
          Open proposals <ArrowUpRight size={16} />
        </Link>
      </div>
      <NotificationCenter />
      <ActivityFeed />
      <WebhookSettings />
      <div className="ws-security-note">
        <ShieldAlert size={18} aria-hidden="true" />
        <p>
          This history holds identifiers and states only. Amounts stay encrypted
          on chain and in your browser; no trade history or performance is
          shown, because none exists.
        </p>
      </div>
    </div>
  );
}
