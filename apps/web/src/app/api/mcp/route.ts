import { createMcpHandler } from "@modelcontextprotocol/server";
import { authorizeRemoteMcp, remoteMcpEnabled } from "@/lib/agent-accounts/mcp";
import { createProfileScopedMcp } from "@/lib/agent-accounts/scoped-mcp-server";
import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import { authorizeOAuthAccess } from "@/lib/agent-accounts/oauth";
import {
  oauthEnabled,
  wwwAuthenticate,
} from "@/lib/agent-accounts/oauth-policy";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
function response(status: number, error: string) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { ...noStore, "Content-Type": "application/json" },
  });
}
/**
 * 401 with the RFC 9728 `resource_metadata` challenge when OAuth is enabled,
 * so MCP clients can discover the authorization server.
 */
function unauthorized(error: string, origin: string, invalidToken: boolean) {
  const res = response(401, error);
  if (oauthEnabled())
    res.headers.set(
      "WWW-Authenticate",
      wwwAuthenticate(origin, invalidToken ? "invalid_token" : undefined),
    );
  return res;
}
/**
 * Opt-in hosted owner-scoped MCP. Two credentials are accepted:
 *  - `prf_` owner-issued service keys (existing developer preview), and
 *  - `pfa_` OAuth 2.1 access tokens (only with PRIGENFI_MCP_OAUTH_ENABLED),
 *    audience-bound to this endpoint's canonical URL.
 * Native hosts may omit Origin; browser Origins must match the fixed app origin.
 * The credential is freshly checked against Postgres on EVERY POST, including
 * handshake, notifications, list tools and every tool call.
 */
export async function POST(req: Request) {
  try {
    if (!remoteMcpEnabled()) return response(503, "REMOTE_MCP_DISABLED");
    const cfg = agentAccountsConfig();
    const origin = req.headers.get("origin");
    if (origin && origin !== cfg.origin) return response(403, "INVALID_ORIGIN");
    if (req.headers.get("host") !== cfg.domain)
      return response(403, "INVALID_HOST");
    if (!req.headers.get("content-type")?.startsWith("application/json"))
      return response(415, "INVALID_CONTENT_TYPE");
    const header = req.headers.get("authorization");
    const bearer = header?.match(/^Bearer ((?:prf|pfa)_[a-f0-9]{64})$/)?.[1];
    if (!bearer)
      return unauthorized("AUTHORIZATION_REQUIRED", cfg.origin, !!header);
    const scope = bearer.startsWith("pfa_")
      ? await authorizeOAuthAccess(bearer)
      : await authorizeRemoteMcp(bearer);
    if (!scope) return unauthorized("RESEARCH_ACCESS_DENIED", cfg.origin, true);
    const handler = createMcpHandler(() => createProfileScopedMcp(scope), {
      legacy: "stateless",
      responseMode: "json",
      // Eight research references plus a 4.4 KB post-quantum signature.
      maxRequestBodySize: 24576,
      maxSubscriptions: 0,
    });
    try {
      const result = await handler.fetch(req);
      const headers = new Headers(result.headers);
      for (const [key, value] of Object.entries(noStore))
        headers.set(key, value);
      return new Response(result.body, { status: result.status, headers });
    } finally {
      await handler.close();
    }
  } catch {
    return response(503, "MCP_UNAVAILABLE");
  }
}
export async function GET() {
  return response(405, "POST_ONLY");
}
export async function DELETE() {
  return response(405, "POST_ONLY");
}
