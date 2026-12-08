import { z } from "zod";
import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import { currentOwner } from "@/lib/agent-accounts/session";
import {
  apiError,
  checkSameOrigin,
  jsonBody,
  reply,
} from "@/lib/agent-accounts/http";
import { consumeRateLimit, rateLimited } from "@/lib/agent-accounts/rate-limit";
import {
  listOwnerNotifications,
  markNotificationsRead,
} from "@/lib/jobs/notifications";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const readSchema = z.union([
  z.object({ all: z.literal(true) }).strict(),
  z
    .object({
      ids: z
        .array(z.string().regex(/^\d{1,18}$/))
        .min(1)
        .max(50),
    })
    .strict(),
]);

/** The signed-in owner's notification center (newest 50, unread count). */
export async function GET() {
  try {
    agentAccountsConfig();
    const owner = await currentOwner();
    if (!owner) return reply({ error: "SIGN_IN_REQUIRED" }, 401);
    if (!(await consumeRateLimit("notifications-read", owner.address)))
      return rateLimited();
    const result = await listOwnerNotifications(owner);
    return reply({
      owner: { address: owner.address, chainId: owner.chainId },
      ...result,
      amountsIncluded: false,
      executionAllowed: false,
    });
  } catch (error) {
    return apiError(error);
  }
}

/** Mark notifications read: `{ "ids": [...] }` or `{ "all": true }`. */
export async function POST(req: Request) {
  try {
    agentAccountsConfig();
    if (!checkSameOrigin(req)) return reply({ error: "INVALID_ORIGIN" }, 403);
    const owner = await currentOwner();
    if (!owner) return reply({ error: "SIGN_IN_REQUIRED" }, 401);
    if (!(await consumeRateLimit("notifications-write", owner.address)))
      return rateLimited();
    let body: unknown;
    try {
      body = await jsonBody(req);
    } catch {
      return reply({ error: "INVALID_REQUEST" }, 400);
    }
    const parsed = readSchema.safeParse(body);
    if (!parsed.success) return reply({ error: "INVALID_REQUEST" }, 400);
    const marked = await markNotificationsRead(
      owner,
      "all" in parsed.data ? "all" : parsed.data.ids,
    );
    return reply({ marked });
  } catch (error) {
    return apiError(error);
  }
}
