import { z } from "zod";
import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import { currentOwner } from "@/lib/agent-accounts/session";
import { getOwnerProposal } from "@/lib/agent-accounts/proposals";
import { apiError, reply } from "@/lib/agent-accounts/http";
import { consumeRateLimit, rateLimited } from "@/lib/agent-accounts/rate-limit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const idSchema = z.uuid();

/** One proposal of the signed-in owner, with its append-only decision trail. */
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    agentAccountsConfig();
    const owner = await currentOwner();
    if (!owner) return reply({ error: "SIGN_IN_REQUIRED" }, 401);
    if (!(await consumeRateLimit("proposals-read", owner.address)))
      return rateLimited();
    const { id } = await context.params;
    if (!idSchema.safeParse(id).success)
      return reply({ error: "INVALID_PROPOSAL_ID" }, 400);
    const proposal = await getOwnerProposal(owner, id);
    // Another owner's proposal is indistinguishable from a missing one.
    if (!proposal) return reply({ error: "PROPOSAL_NOT_FOUND" }, 404);
    return reply({ proposal, executionAllowed: false });
  } catch (error) {
    return apiError(error);
  }
}
