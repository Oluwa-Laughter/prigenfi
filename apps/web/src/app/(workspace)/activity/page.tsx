import Link from "next/link";
import { ArrowUpRight, ShieldAlert } from "lucide-react";

export const metadata = { title: "Activity" };

/**
 * Owner activity. The owner feed (proposals, decisions, linked transactions
 * and reconciled states) is built from the proposal audit trail; until it
 * exists this page says so instead of showing anything invented.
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
            them are recorded in an append-only history.
          </p>
        </div>
        <Link href="/agents" className="ws-pill-button">
          Open proposals <ArrowUpRight size={16} />
        </Link>
      </div>
      <div className="ws-security-note" data-activity-feed="unavailable">
        <ShieldAlert size={18} aria-hidden="true" />
        <p>
          The combined activity feed is not available yet. Each proposal&apos;s
          history and linked transactions are shown in the proposal inbox on My
          agents. No trade history or performance is shown, because none exists.
        </p>
      </div>
    </div>
  );
}
