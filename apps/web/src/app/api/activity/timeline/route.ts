import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import { currentOwner } from "@/lib/agent-accounts/session";
import { apiError, reply } from "@/lib/agent-accounts/http";
import { consumeRateLimit, rateLimited } from "@/lib/agent-accounts/rate-limit";
import { ownerTimeline } from "@/lib/jobs/notifications";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Per-day counts of the signed-in owner's proposals, decisions and linked
 * transactions over the last 30 days. Counts only, never amounts.
 */
export async function GET() {
  try {
    agentAccountsConfig();
    const owner = await currentOwner();
    if (!owner) return reply({ error: "SIGN_IN_REQUIRED" }, 401);
    if (!(await consumeRateLimit("activity-read", owner.address)))
      return rateLimited();
    return reply({
      source: "owner-authenticated-postgres",
      owner: { address: owner.address, chainId: owner.chainId },
      days: await ownerTimeline(owner, 30),
      amountsIncluded: false,
      executionAllowed: false,
    });
  } catch (error) {
    return apiError(error);
  }
}
