import { revokeEndpoint } from "@/lib/agent-accounts/oauth";
import { formBody, oauthJson } from "@/lib/agent-accounts/oauth-http";
import { oauthEnabled } from "@/lib/agent-accounts/oauth-policy";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * RFC 7009 token revocation for public clients. Revoking an access or refresh
 * token ends the whole grant. Never rate-limited, like key revocation.
 */
export async function POST(req: Request) {
  try {
    if (!oauthEnabled())
      return oauthJson({ error: "temporarily_unavailable" }, 503);
    const form = await formBody(req);
    if (!form) return oauthJson({ error: "invalid_request" }, 400);
    const result = await revokeEndpoint(form);
    return oauthJson(result.body, result.status);
  } catch {
    return oauthJson({ error: "temporarily_unavailable" }, 503);
  }
}
