import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import { currentOwner } from "@/lib/agent-accounts/session";
import { listOwnerProposals } from "@/lib/agent-accounts/proposals";
import { apiError, reply } from "@/lib/agent-accounts/http";
import { APPROVAL_MEANING } from "@prigenfi/shared/strategy-proposals";
import { consumeRateLimit, rateLimited } from "@/lib/agent-accounts/rate-limit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The signed-in owner's strategy proposals. Agents create them only through
 * the authenticated hosted MCP endpoint; this route never creates one.
 * Approval is agreement only: no signature, no transaction, no execution.
 */
export async function GET() {
  try {
    agentAccountsConfig();
    const owner = await currentOwner();
    if (!owner) return reply({ error: "SIGN_IN_REQUIRED" }, 401);
    if (!(await consumeRateLimit("proposals-read", owner.address)))
      return rateLimited();
    const proposals = await listOwnerProposals(owner);
    return reply({
      proposals,
      approvalMeaning: APPROVAL_MEANING,
      executionAllowed: false,
    });
  } catch (error) {
    return apiError(error);
  }
}
