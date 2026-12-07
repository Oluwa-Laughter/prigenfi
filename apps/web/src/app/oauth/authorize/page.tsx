import type { Metadata } from "next";
import { OAuthConsentForm } from "@/components/oauth-consent-form";
import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import {
  consentProfiles,
  validateAuthorizationRequest,
} from "@/lib/agent-accounts/oauth";
import {
  authorizationParams,
  clientRedirect,
  isLoopbackRedirect,
  oauthEnabled,
  redirectHost,
} from "@/lib/agent-accounts/oauth-policy";
import { currentAuthSession } from "@/lib/agent-accounts/session";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Authorize an agent connection",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main id="main" className="oauth-consent">
      <section className="oauth-consent-card" aria-labelledby="oauth-heading">
        <p className="oauth-consent-eyebrow">PrigenFi agent connection</p>
        {children}
      </section>
    </main>
  );
}

/**
 * OAuth 2.1 authorization endpoint for the hosted owner-scoped MCP server.
 * Requires the wallet owner's live SIWE/ERC-1271 session and an explicit
 * choice of ONE research profile. Never auto-approves and never redirects to
 * an unregistered redirect URI. Granting access is research-profile access
 * only: it is not a wallet signature, a spending permission or execution.
 */
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const raw = await searchParams;
  const single = (key: string) => {
    const value = raw[key];
    return typeof value === "string" ? value : undefined;
  };
  if (!oauthEnabled())
    return (
      <Shell>
        <h1 id="oauth-heading">Agent authorization is not enabled</h1>
        <p>
          The operator has not enabled OAuth for the hosted research MCP
          endpoint on this deployment. No connection can be authorized here.
        </p>
      </Shell>
    );
  let cfg: ReturnType<typeof agentAccountsConfig>;
  try {
    cfg = agentAccountsConfig();
  } catch {
    return (
      <Shell>
        <h1 id="oauth-heading">Authorization is unavailable</h1>
        <p>The account service is not configured. Try again later.</p>
      </Shell>
    );
  }
  const params = authorizationParams(single);
  let check: Awaited<ReturnType<typeof validateAuthorizationRequest>>;
  try {
    check = await validateAuthorizationRequest(params);
  } catch {
    return (
      <Shell>
        <h1 id="oauth-heading">Authorization is unavailable</h1>
        <p>The account service could not be reached. Try again later.</p>
      </Shell>
    );
  }
  if (check.kind === "fatal")
    return (
      <Shell>
        <h1 id="oauth-heading">This authorization request is invalid</h1>
        <p>
          {check.error === "UNKNOWN_CLIENT"
            ? "The requesting application is not registered with PrigenFi, or its client metadata could not be verified."
            : "The redirect address is not registered for this application."}{" "}
          For your safety you will not be sent back to it.
        </p>
      </Shell>
    );
  if (check.kind === "redirect-error")
    return (
      <Shell>
        <h1 id="oauth-heading">This authorization request is invalid</h1>
        <p>
          The application sent an unsupported request ({check.error}):{" "}
          {check.description}.
        </p>
        <p>
          <a
            className="ws-text-link"
            href={clientRedirect(check.redirectUri, cfg.origin, {
              error: check.error,
              error_description: check.description,
              state: check.state,
            })}
          >
            Return to {redirectHost(check.redirectUri)}
          </a>
        </p>
      </Shell>
    );
  const { request } = check;
  let session: Awaited<ReturnType<typeof currentAuthSession>> = null;
  let unavailable = false;
  try {
    session = await currentAuthSession();
  } catch {
    unavailable = true;
  }
  const host = redirectHost(request.redirectUri);
  const loopback = isLoopbackRedirect(request.redirectUri);
  const clientFacts = (
    <dl className="oauth-consent-facts">
      <div>
        <dt>Application (name supplied by the application)</dt>
        <dd>{request.client.clientName}</dd>
      </div>
      <div>
        <dt>Returns to</dt>
        <dd>
          <strong>{host}</strong>
        </dd>
      </div>
      {request.client.kind === "cimd" ? (
        <div>
          <dt>Client metadata published at</dt>
          <dd>{redirectHost(request.client.clientId)}</dd>
        </div>
      ) : null}
    </dl>
  );
  if (unavailable)
    return (
      <Shell>
        <h1 id="oauth-heading">Authorization is unavailable</h1>
        <p>
          Your wallet session could not be checked right now. Nothing was
          authorized. Try again later.
        </p>
      </Shell>
    );
  if (!session)
    return (
      <Shell>
        <h1 id="oauth-heading">Sign in to authorize this agent</h1>
        {clientFacts}
        <p>
          Only the wallet owner can connect an agent. Open{" "}
          <a className="ws-text-link" href="/agents">
            Agents
          </a>
          , connect your wallet and sign in, then come back to this page and
          reload it. Nothing is authorized until you choose a research profile
          and approve.
        </p>
      </Shell>
    );
  const profiles = await consentProfiles(session);
  return (
    <Shell>
      <h1 id="oauth-heading">Authorize an agent connection</h1>
      {clientFacts}
      {loopback ? (
        <p className="oauth-consent-warning" role="note">
          This application returns to an address on your own computer ({host}).
          Any program on this device could use that address. Approve only if you
          started this connection yourself just now.
        </p>
      ) : null}
      <p>
        Approving lets this application use the PrigenFi research tools for{" "}
        <strong>one research profile you choose</strong>: public market research
        inside that profile&apos;s networks and markets, the pinned confidential
        vault catalog and batch states, and putting proposals in your inbox for
        review.
      </p>
      <ul className="oauth-consent-limits">
        <li>It is not a wallet signature and cannot move funds.</li>
        <li>
          It cannot sign, approve tokens, decrypt balances or execute trades.
        </li>
        <li>
          Proposals stay pending until you decide; approving one is agreement
          only.
        </li>
        <li>
          Access tokens last 10 minutes and renew for at most 24 hours (for a
          smart account, until your current sign-in ends). Revoking the profile
          or disabling its access keys ends this connection at once.
        </li>
      </ul>
      <OAuthConsentForm
        request={Object.fromEntries(
          Object.entries(params).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        )}
        profiles={profiles}
        returnHost={host}
      />
    </Shell>
  );
}
