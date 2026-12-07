import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import {
  oauthEnabled,
  protectedResourceMetadata,
} from "@/lib/agent-accounts/oauth-policy";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** RFC 9728 protected resource metadata for `/api/mcp` (path-inserted). */
export async function GET() {
  const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    // Public, credential-free metadata; browser-based MCP clients may read it.
    "Access-Control-Allow-Origin": "*",
  };
  try {
    if (!oauthEnabled())
      return Response.json(
        { error: "OAUTH_DISABLED" },
        { status: 404, headers },
      );
    return Response.json(
      protectedResourceMetadata(agentAccountsConfig().origin),
      { headers },
    );
  } catch {
    return Response.json(
      { error: "OAUTH_UNAVAILABLE" },
      { status: 503, headers },
    );
  }
}
