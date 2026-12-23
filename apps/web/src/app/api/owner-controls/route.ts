import { ownerControlSchema } from "@prigenfi/shared/owner-mandate";
import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import {
  apiError,
  checkSameOrigin,
  jsonBody,
  reply,
} from "@/lib/agent-accounts/http";
import {
  ownerControls,
  pauseAgents,
  removeMandate,
  resumeAgents,
  setMandate,
  startBuiltInAgent,
  stopBuiltInAgent,
} from "@/lib/agent-accounts/owner-controls";
import { consumeRateLimit, rateLimited } from "@/lib/agent-accounts/rate-limit";
import { currentOwner } from "@/lib/agent-accounts/session";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const identity = (owner: { address: string; chainId: number }) => ({
  owner: { address: owner.address, chainId: owner.chainId },
  executionAllowed: false as const,
});

/** The signed-in owner's pause switch and agent mandate. */
export async function GET() {
  try {
    agentAccountsConfig();
    const owner = await currentOwner();
    if (!owner) return reply({ error: "SIGN_IN_REQUIRED" }, 401);
    if (!(await consumeRateLimit("agents-read", owner.address)))
      return rateLimited();
    return reply({ ...identity(owner), ...(await ownerControls(owner)) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(req: Request) {
  try {
    agentAccountsConfig();
    if (!checkSameOrigin(req)) return reply({ error: "INVALID_ORIGIN" }, 403);
    const owner = await currentOwner();
    if (!owner) return reply({ error: "SIGN_IN_REQUIRED" }, 401);
    let body: unknown;
    try {
      body = await jsonBody(req);
    } catch {
      return reply({ error: "INVALID_REQUEST" }, 400);
    }
    const parsed = ownerControlSchema.safeParse(body);
    if (!parsed.success) return reply({ error: "INVALID_OWNER_CONTROL" }, 400);
    const input = parsed.data;
    // Pausing must work even when everything else is throttled.
    if (
      input.action !== "pause" &&
      !(await consumeRateLimit("agents-write", owner.address))
    )
      return rateLimited();
    let stopped = null;
    if (input.action === "pause") stopped = await pauseAgents(owner);
    else if (input.action === "resume") await resumeAgents(owner);
    else if (input.action === "remove-mandate") await removeMandate(owner);
    else if (input.action === "stop-agent") await stopBuiltInAgent(owner);
    else if (input.action === "start-agent") {
      const result = await startBuiltInAgent(owner);
      if (result === "paused") return reply({ error: "AGENTS_PAUSED" }, 409);
      if (result === "mandate_required")
        return reply({ error: "ACTIVE_MANDATE_REQUIRED" }, 409);
    } else if (
      (await setMandate(owner, input.rules, input.durationDays)) ===
      "unknown_vault"
    )
      return reply({ error: "VAULT_NOT_IN_CATALOG" }, 400);
    return reply({
      ...identity(owner),
      ...(await ownerControls(owner)),
      stopped,
    });
  } catch (error) {
    return apiError(error);
  }
}
