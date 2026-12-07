import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import {
  authorizationServerMetadata,
  oauthEnabled,
} from "@/lib/agent-accounts/oauth-policy";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** RFC 8414 authorization server metadata; the issuer is the app origin. */
export async function GET() {
  const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Access-Control-Allow-Origin": "*",
  };
  try {
    if (!oauthEnabled())
      return Response.json(
        { error: "OAUTH_DISABLED" },
        { status: 404, headers },
      );
    return Response.json(
      authorizationServerMetadata(agentAccountsConfig().origin),
      { headers },
    );
  } catch {
    return Response.json(
      { error: "OAUTH_UNAVAILABLE" },
      { status: 503, headers },
    );
  }
}
