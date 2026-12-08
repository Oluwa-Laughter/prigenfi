import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import { currentOwner } from "@/lib/agent-accounts/session";
import { apiError, reply } from "@/lib/agent-accounts/http";
import { consumeRateLimit, rateLimited } from "@/lib/agent-accounts/rate-limit";
import { ownerActivity, ownerHomeSummary } from "@/lib/jobs/notifications";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The signed-in owner's activity: append-only proposal decisions and linked
 * transactions with their reconciled chain state, plus home counts. No
 * amounts, balances, trades or performance exist here.
 */
export async function GET() {
  try {
    agentAccountsConfig();
    const owner = await currentOwner();
    if (!owner) return reply({ error: "SIGN_IN_REQUIRED" }, 401);
    if (!(await consumeRateLimit("activity-read", owner.address)))
      return rateLimited();
    const [items, summary] = await Promise.all([
      ownerActivity(owner),
      ownerHomeSummary(owner),
    ]);
    return reply({
      source: "owner-authenticated-postgres",
      owner: { address: owner.address, chainId: owner.chainId },
      summary,
      items,
      amountsIncluded: false,
      executionAllowed: false,
    });
  } catch (error) {
    return apiError(error);
  }
}
