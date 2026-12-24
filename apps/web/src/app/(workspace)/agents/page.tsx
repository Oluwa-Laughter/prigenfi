import Link from "next/link";
import { ArrowUpRight, PlugZap } from "lucide-react";
import { AgentBrief } from "@/components/agent-brief";
import { AgentAccounts } from "@/components/workspace/agent-accounts";
import { ConfidentialVaultsPanel } from "@/components/workspace/confidential-vaults-panel";
import { ProposalsInbox } from "@/components/workspace/proposals-inbox";
import { SessionPermissionPreviewPanel } from "@/components/workspace/session-permission-preview";

export const metadata = { title: "My Agents" };
export default function AgentsPage() {
  return (
    <div className="workspace-page">
      <div className="ws-page-heading">
        <div>
          <p className="ws-kicker">Your agent desk</p>
          <h1>Your agents.</h1>
          <p className="ws-page-subtitle">
            Sign in, connect the agents you trust and decide on what they
            propose. Agents research and suggest; you sign everything.
          </p>
        </div>
        <Link className="ws-pill-button" href="/agents/connect">
          Connect an agent <ArrowUpRight size={17} />
        </Link>
      </div>
      <AgentAccounts />
      <ProposalsInbox />
      <section
        className="ws-security-note"
        aria-labelledby="agent-connect-heading"
      >
        <PlugZap size={21} aria-hidden="true" />
        <div>
          <h2 id="agent-connect-heading">Use the agent you already have</h2>
          <p>
            Claude, ChatGPT, Codex, VS Code, Gemini CLI or any other MCP client
            can connect for read-only research when this site turns it on. It
            never gets wallet or spending rights.
          </p>
          <Link href="/agents/connect" className="ws-text-link">
            See setup for your agent <ArrowUpRight size={16} />
          </Link>
        </div>
      </section>
      <AgentBrief />
      <div className="ws-section-row ws-advanced-heading">
        <div>
          <h2>Advanced</h2>
          <p>
            Tools for checking what a future smart-account session would allow,
            and the live registry check behind every vault suggestion.
          </p>
        </div>
      </div>
      <SessionPermissionPreviewPanel />
      <ConfidentialVaultsPanel />
    </div>
  );
}
