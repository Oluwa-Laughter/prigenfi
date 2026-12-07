import { AgentAccountsUnavailable } from "@/lib/agent-accounts/config";
import { tokenEndpoint } from "@/lib/agent-accounts/oauth";
import { formBody, oauthJson } from "@/lib/agent-accounts/oauth-http";
import { oauthEnabled } from "@/lib/agent-accounts/oauth-policy";
import { clientIp, consumeRateLimit } from "@/lib/agent-accounts/rate-limit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** OAuth 2.1 token endpoint: authorization_code (PKCE S256) and refresh_token. */
export async function POST(req: Request) {
  try {
    if (!oauthEnabled())
      return oauthJson({ error: "temporarily_unavailable" }, 503);
    if (!(await consumeRateLimit("oauth-token", clientIp(req)))) {
      const res = oauthJson({ error: "slow_down" }, 429);
      res.headers.set("Retry-After", "60");
      return res;
    }
    const form = await formBody(req);
    if (!form) return oauthJson({ error: "invalid_request" }, 400);
    const result = await tokenEndpoint(form);
    return oauthJson(result.body, result.status);
  } catch (error) {
    // Never echo database, RPC or token details.
    return oauthJson(
      {
        error:
          error instanceof AgentAccountsUnavailable
            ? "temporarily_unavailable"
            : "server_error",
      },
      503,
    );
  }
}
