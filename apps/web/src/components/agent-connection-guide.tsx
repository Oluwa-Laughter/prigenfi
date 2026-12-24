"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ClipboardCopy,
  Globe2,
  LockKeyhole,
  PlugZap,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import skillIndex from "../../public/skills/index.json";
import {
  MCP_CLIENTS,
  type McpAccess,
  type McpClientId,
  mcpSetup,
} from "@/lib/mcp-clients";

type ConnectionStatus = {
  publicResearch: {
    enabled: boolean;
    endpoint: string | null;
    authentication: string;
  };
  walletScopedResearch: {
    enabled: boolean;
    endpoint: string | null;
    authentication: string;
    oauth?: { enabled: boolean; protectedResourceMetadata: string | null };
  };
  executionAllowed: false;
};
const localCommands = [
  {
    label: "Install the project's pinned dependencies",
    command: "pnpm install --frozen-lockfile",
  },
  {
    label: "Verify the local MCP handshake",
    command: "pnpm agent:connect --check",
  },
  {
    label: "Generate your existing host's local configuration",
    command: "pnpm agent:connect --write",
  },
] as const;
function CopyButton({
  value,
  label,
  disabled,
}: {
  value: string;
  label: string;
  disabled?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <button
      type="button"
      className="agent-copy"
      aria-label={label}
      disabled={disabled || !value}
      onClick={() => void copy()}
    >
      {copied ? <Check size={16} /> : <ClipboardCopy size={16} />}
      <span>{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}
export function Command({ code, label }: { code: string; label: string }) {
  return (
    <div className="agent-command">
      <code>{code}</code>
      <CopyButton value={code} label={label} />
    </div>
  );
}
export function ClientSetup({
  client,
  access,
  url,
  oauth,
}: {
  client: McpClientId;
  access: McpAccess;
  url: string;
  oauth: boolean;
}) {
  const setup = mcpSetup(client, access, url, { oauth });
  const name = MCP_CLIENTS.find((c) => c.id === client)?.name ?? "your client";
  return (
    <div className="agent-client-setup">
      <p className="agent-connect-inline-label">Set up in {name}</p>
      <ol className="agent-client-steps">
        {setup.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      {setup.snippet && (
        <Command
          code={setup.snippet.code}
          label={`Copy ${setup.snippet.label}`}
        />
      )}
      {setup.note && <p className="agent-client-note">{setup.note}</p>}
    </div>
  );
}

export function AgentConnectionGuide() {
  const [host, setHost] = useState<McpClientId>("claude");
  const [origin, setOrigin] = useState("");
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    setOrigin(window.location.origin);
    const controller = new AbortController();
    fetch("/api/mcp/connect", { cache: "no-store", signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Connection status unavailable");
        return response.json() as Promise<ConnectionStatus>;
      })
      .then((data) => setStatus(data))
      .catch(() => setStatus(null))
      .finally(() => {
        if (!controller.signal.aborted) setLoaded(true);
      });
    return () => controller.abort();
  }, []);
  const publicUrl = status?.publicResearch.enabled
    ? status.publicResearch.endpoint
    : null;
  const scopedUrl = status?.walletScopedResearch.enabled
    ? status.walletScopedResearch.endpoint
    : null;
  const oauth = Boolean(status?.walletScopedResearch.oauth?.enabled);
  return (
    <div className="agent-connect-guide">
      <section
        className="agent-connect-intro"
        aria-label="Agent connection capabilities"
      >
        <div>
          <Globe2 size={24} />
          <strong>No repository checkout</strong>
          <span>
            Connect your existing AI host to a deployed PrigenFi research
            endpoint.
          </span>
        </div>
        <div>
          <BookOpen size={24} />
          <strong>Portable agent skills</strong>
          <span>
            Install small, readable research playbooks directly from this site.
          </span>
        </div>
        <div>
          <LockKeyhole size={24} />
          <strong>Your wallet stays yours</strong>
          <span>
            Public and profile-scoped MCP tools cannot sign, decrypt or trade.
          </span>
        </div>
      </section>

      <section
        className="agent-connect-section agent-client-picker"
        aria-labelledby="client-picker-heading"
      >
        <h2 id="client-picker-heading">Which agent do you use?</h2>
        <p>
          PrigenFi speaks the open Model Context Protocol (MCP), so any client
          that can add a remote MCP server by URL works. Pick yours for exact
          steps.
        </p>
        <fieldset className="agent-client-grid">
          <legend className="sr-only">MCP client</legend>
          {MCP_CLIENTS.map((client) => (
            <label key={client.id} className="agent-client-option">
              <input
                type="radio"
                name="mcp-client"
                value={client.id}
                aria-label={`${client.name} (${client.kind})`}
                checked={host === client.id}
                onChange={() => setHost(client.id)}
              />
              <strong>{client.name}</strong>
              <span>{client.kind}</span>
            </label>
          ))}
        </fieldset>
      </section>

      <section
        className="agent-connect-section agent-hosted-section"
        aria-labelledby="hosted-research-heading"
      >
        <p className="ws-kicker">
          <PlugZap size={15} /> Hosted MCP · no install
        </p>
        <h2 id="hosted-research-heading">Public research</h2>
        <p>
          Anyone can use public research without an account. It reads live,
          sourced market observations and cannot trade or see wallets.
        </p>
        <div className="agent-live-status" role="status" aria-live="polite">
          <span
            className={
              publicUrl ? "agent-status-dot is-active" : "agent-status-dot"
            }
          />
          <span>
            {!loaded
              ? "Checking this deployment's MCP configuration…"
              : publicUrl
                ? "On for this site"
                : "Not switched on for this site"}
          </span>
        </div>
        {publicUrl ? (
          <>
            <p className="agent-connect-inline-label">MCP server URL</p>
            <Command code={publicUrl} label="Copy public research MCP URL" />
            <ClientSetup
              client={host}
              access="public"
              url={publicUrl}
              oauth={false}
            />
          </>
        ) : (
          <p className="agent-connect-unavailable">
            Public research over MCP is not switched on for this site yet, so
            there is no address to add. The research tools on this website still
            work. When the operator turns it on, the address and the steps for
            your agent appear here.
          </p>
        )}
      </section>

      <section
        className="agent-connect-section"
        aria-labelledby="owner-profile-heading"
      >
        <p className="ws-kicker">
          <ShieldCheck size={15} /> Wallet-scoped research
        </p>
        <h2 id="owner-profile-heading">Your research profile</h2>
        <p>
          To restrict your agent's research networks and market categories, sign
          in with your wallet on My agents, create a research profile, and issue
          a one-time access key. The server checks the saved scope and
          revocation on every request.
        </p>
        <Link href="/agents" className="ws-text-link">
          Manage your research agents <ArrowUpRight size={16} />
        </Link>
        <div className="agent-live-status" role="status">
          <span
            className={
              scopedUrl ? "agent-status-dot is-active" : "agent-status-dot"
            }
          />
          {scopedUrl ? "On for this site" : "Not switched on for this site"}
        </div>
        {scopedUrl ? (
          <>
            <p className="agent-connect-inline-label">
              Owner-scoped MCP server URL
            </p>
            <Command code={scopedUrl} label="Copy owner-scoped MCP URL" />
            <ClientSetup
              client={host}
              access="owner"
              url={scopedUrl}
              oauth={oauth}
            />
          </>
        ) : (
          <p className="agent-connect-unavailable">
            Profile-scoped MCP is not switched on for this site yet. You can
            still create research profiles on My agents; access keys and sign-in
            for agents appear once the operator turns it on.
          </p>
        )}
      </section>

      <section
        className="agent-connect-section"
        aria-labelledby="agent-skills-heading"
      >
        <p className="ws-kicker">
          <BookOpen size={15} /> Open agent skills
        </p>
        <h2 id="agent-skills-heading">Research skills your agent can read.</h2>
        <p>
          Download an Agent Skills-standard <code>SKILL.md</code> and add it to
          your host's skill directory. No PrigenFi repository clone, wallet
          secret or executable installation script is required. A skill is a set
          of instructions; it doesn't start an agent or grant financial
          permissions.
        </p>
        <div className="agent-skill-grid">
          {skillIndex.skills.map((skill) => (
            <article className="agent-skill-card" key={skill.name}>
              <BookOpen size={22} aria-hidden="true" />
              <strong>{skill.title}</strong>
              <p>{skill.description}</p>
              <div className="agent-skill-actions">
                <a href={skill.path} download="SKILL.md">
                  Get SKILL.md <ArrowUpRight size={15} />
                </a>
                <CopyButton
                  value={origin ? origin + skill.path : ""}
                  label={`Copy ${skill.title} skill URL`}
                  disabled={!origin}
                />
              </div>
            </article>
          ))}
        </div>
        <p>
          Put the file in your client&apos;s skills folder, for example{" "}
          <code>~/.claude/skills/&lt;skill-name&gt;/SKILL.md</code> for Claude
          Code or <code>~/.agents/skills/&lt;skill-name&gt;/SKILL.md</code> for
          Codex. Clients without skills can read the file as plain instructions.
          Review every skill's instructions before using it.{" "}
          <a href="/skills/index.json" className="ws-text-link">
            View the skill catalog <ArrowUpRight size={15} />
          </a>
        </p>
      </section>

      <details className="agent-connect-section agent-local-details">
        <summary>
          <Terminal size={18} /> Maintainers: local stdio MCP from source
        </summary>
        <p>
          The original local MCP workflow remains available for developers
          working on PrigenFi itself. Ordinary users do not need it. This
          workflow runs only on your machine and is different from the hosted
          service.
        </p>
        <ol className="agent-connect-steps">
          {localCommands.map(({ command, label }, index) => (
            <li key={command}>
              <span className="agent-step-number">{index + 1}</span>
              <div>
                <strong>{label}</strong>
                <Command code={command} label={`Copy ${command}`} />
              </div>
            </li>
          ))}
        </ol>
      </details>

      <section className="agent-connect-section agent-connect-caution">
        <p className="ws-kicker">
          <LockKeyhole size={15} /> What an agent can and can't see
        </p>
        <h2>Research is not permission to trade.</h2>
        <p>
          An external AI host can read a research goal you choose to share.
          Public market-data providers see queried token symbols or contract
          addresses. Do not send wallet credentials, decrypted balances or
          private investment instructions to those providers. A connected MCP
          server does not prove a private trading venue or authorize a wallet
          transaction.
        </p>
        <Link href="/privacy" className="ws-text-link">
          Understand confidential execution limits <ArrowUpRight size={16} />
        </Link>
      </section>
    </div>
  );
}
