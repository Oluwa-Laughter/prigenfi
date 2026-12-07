import { registerOAuthClient } from "@/lib/agent-accounts/oauth";
import { oauthJson } from "@/lib/agent-accounts/oauth-http";
import {
  oauthEnabled,
  registrationSchema,
} from "@/lib/agent-accounts/oauth-policy";
import { jsonBody } from "@/lib/agent-accounts/http";
import { clientIp, consumeRateLimit } from "@/lib/agent-accounts/rate-limit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * RFC 7591 dynamic client registration for public PKCE clients. Deprecated by
 * MCP 2026-07-28 in favour of Client ID Metadata Documents; kept for hosts
 * that still need it. Registration grants nothing: every authorization still
 * needs the wallet owner's live session and explicit consent.
 */
export async function POST(req: Request) {
  try {
    if (!oauthEnabled())
      return oauthJson({ error: "temporarily_unavailable" }, 503);
    if (!(await consumeRateLimit("oauth-register", clientIp(req)))) {
      const res = oauthJson({ error: "slow_down" }, 429);
      res.headers.set("Retry-After", "60");
      return res;
    }
    let body: unknown;
    try {
      body = await jsonBody(req);
    } catch {
      return oauthJson({ error: "invalid_client_metadata" }, 400);
    }
    const parsed = registrationSchema.safeParse(body);
    if (!parsed.success) {
      const redirectProblem = parsed.error.issues.some(
        (issue) => issue.path[0] === "redirect_uris",
      );
      return oauthJson(
        {
          error: redirectProblem
            ? "invalid_redirect_uri"
            : "invalid_client_metadata",
          error_description: redirectProblem
            ? "redirect_uris must be https or loopback http, without fragments"
            : "only public clients (token_endpoint_auth_method none) using authorization_code with PKCE are supported",
        },
        400,
      );
    }
    const clientName = parsed.data.client_name ?? "Unnamed MCP client";
    const { clientId, issuedAt } = await registerOAuthClient({
      clientName,
      redirectUris: parsed.data.redirect_uris,
    });
    return oauthJson(
      {
        client_id: clientId,
        client_id_issued_at: issuedAt,
        client_name: clientName,
        redirect_uris: parsed.data.redirect_uris,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      },
      201,
    );
  } catch {
    return oauthJson({ error: "temporarily_unavailable" }, 503);
  }
}
