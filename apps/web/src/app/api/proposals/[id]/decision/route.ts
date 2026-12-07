import { z } from "zod";
import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import { currentOwner } from "@/lib/agent-accounts/session";
import { decideOwnerProposal } from "@/lib/agent-accounts/proposals";
import {
  apiError,
  checkSameOrigin,
  jsonBody,
  reply,
} from "@/lib/agent-accounts/http";
import { consumeRateLimit, rateLimited } from "@/lib/agent-accounts/rate-limit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const idSchema = z.uuid();

/**
 * Owner decision on one proposal: approve, reject, or withdraw an earlier
 * approval. Requires a live owner session and the exact app Origin.
 * Approving records agreement only. Nothing is signed or sent; the owner
 * signs any deposit later, themselves, in their own wallet.
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    agentAccountsConfig();
    if (!checkSameOrigin(req)) return reply({ error: "INVALID_ORIGIN" }, 403);
    const owner = await currentOwner();
    if (!owner) return reply({ error: "SIGN_IN_REQUIRED" }, 401);
    if (!(await consumeRateLimit("proposals-write", owner.address)))
      return rateLimited();
    const { id } = await context.params;
    if (!idSchema.safeParse(id).success)
      return reply({ error: "INVALID_PROPOSAL_ID" }, 400);
    let body: unknown;
    try {
      body = await jsonBody(req);
    } catch {
      return reply({ error: "INVALID_REQUEST" }, 400);
    }
    const result = await decideOwnerProposal(owner, id, body);
    switch (result.status) {
      case "invalid":
        return reply({ error: "INVALID_DECISION" }, 400);
      case "not_found":
        return reply({ error: "PROPOSAL_NOT_FOUND" }, 404);
      case "conflict":
        return reply({ error: "IDEMPOTENCY_CONFLICT" }, 409);
      case "not_allowed":
        return reply(
          { error: "DECISION_NOT_ALLOWED", currentStatus: result.current },
          409,
        );
      default:
        return reply({
          proposal: result.proposal,
          replayed: result.status === "replayed",
          executionAllowed: false,
          signatureRequested: false,
          transactionSent: false,
        });
    }
  } catch (error) {
    return apiError(error);
  }
}
