import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { MarketFeedView } from "@/components/workspace/market-feed";
import { WorkspaceOverview } from "@/components/workspace/overview-state";
import { OwnerHome } from "@/components/workspace/owner-home";
import { AgentActivityChart } from "@/components/workspace/agent-activity-chart";
import { GettingStarted } from "@/components/workspace/getting-started";

export const metadata = { title: "Overview" };
export default function Overview() {
  return (
    <div className="workspace-page overview-page">
      <div className="ws-page-heading">
        <div>
          <p className="ws-kicker">Your command center</p>
          <h1>Make your agent work for you.</h1>
          <p className="ws-page-subtitle">
            Set what agents may suggest, decide on every proposal, and sign
            every deposit yourself.
          </p>
        </div>
        <Link className="ws-pill-button" href="/settings#agent-mandate">
          Set your mandate <ArrowUpRight size={17} />
        </Link>
      </div>
      <GettingStarted />
      <OwnerHome />
      <AgentActivityChart />
      <WorkspaceOverview />
      <div className="ws-section-row">
        <div>
          <p className="ws-kicker">Ethereum mainnet signals</p>
          <h2>Market watch</h2>
          <p>
            Real external pool data, separate from the testnet execution
            environment.
          </p>
        </div>
        <Link href="/markets" className="ws-text-link">
          Full market explorer <ArrowUpRight size={16} />
        </Link>
      </div>
      <MarketFeedView compact />
      <section className="ws-results-note" aria-labelledby="results-heading">
        <div>
          <h2 id="results-heading">Trading results</h2>
          <p>
            None to show. PrigenFi does not execute trades, so there are no
            fills, positions or profit and loss. Vault deposits you sign
            yourself are tracked in Activity.
          </p>
        </div>
        <Link href="/activity" className="ws-text-link">
          Open activity <ArrowUpRight size={16} />
        </Link>
      </section>
    </div>
  );
}
