import { z } from "zod";
import {
  issueAuthorizationCode,
  validateAuthorizationRequest,
} from "@/lib/agent-accounts/oauth";
import {
  authorizationParams,
  clientRedirect,
  oauthEnabled,
} from "@/lib/agent-accounts/oauth-policy";
import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import { currentAuthSession } from "@/lib/agent-accounts/session";
import {
  apiError,
  checkSameOrigin,
  jsonBody,
  reply,
} from "@/lib/agent-accounts/http";
import { consumeRateLimit, rateLimited } from "@/lib/agent-accounts/rate-limit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const decisionSchema = z
  .object({
    request: z.record(z.string(), z.string().max(600)),
    decision: z.enum(["approve", "deny"]),
    agentId: z.uuid().optional(),
  })
  .strict();

/**
 * The owner's consent decision from `/oauth/authorize`. Requires the exact
 * app Origin and a live SIWE/ERC-1271 owner session. The full authorization
 * request is validated again here. Returns the client redirect for the page
 * to navigate to; it never redirects to an unregistered URI.
 */
export async function POST(req: Request) {
  try {
    if (!oauthEnabled()) return reply({ error: "OAUTH_DISABLED" }, 503);
    const cfg = agentAccountsConfig();
    if (!checkSameOrigin(req)) return reply({ error: "INVALID_ORIGIN" }, 403);
    const auth = await currentAuthSession();
    if (!auth) return reply({ error: "SIGN_IN_REQUIRED" }, 401);
    if (!(await consumeRateLimit("oauth-authorize", auth.address)))
      return rateLimited();
    let body: unknown;
    try {
      body = await jsonBody(req);
    } catch {
      return reply({ error: "INVALID_REQUEST" }, 400);
    }
    const parsed = decisionSchema.safeParse(body);
    if (!parsed.success) return reply({ error: "INVALID_REQUEST" }, 400);
    const { request, decision, agentId } = parsed.data;
    const check = await validateAuthorizationRequest(
      authorizationParams((key) => request[key]),
    );
    if (check.kind === "fatal") return reply({ error: check.error }, 400);
    if (check.kind === "redirect-error")
      return reply({
        redirectTo: clientRedirect(check.redirectUri, cfg.origin, {
          error: check.error,
          error_description: check.description,
          state: check.state,
        }),
      });
    const { request: valid } = check;
    if (decision === "deny")
      return reply({
        redirectTo: clientRedirect(valid.redirectUri, cfg.origin, {
          error: "access_denied",
          state: valid.state,
        }),
      });
    if (!agentId) return reply({ error: "PROFILE_REQUIRED" }, 400);
    const code = await issueAuthorizationCode(valid, auth, agentId);
    if (!code) return reply({ error: "PROFILE_NOT_AVAILABLE" }, 404);
    return reply({
      redirectTo: clientRedirect(valid.redirectUri, cfg.origin, {
        code,
        state: valid.state,
      }),
      executionAllowed: false,
    });
  } catch (error) {
    return apiError(error);
  }
}
