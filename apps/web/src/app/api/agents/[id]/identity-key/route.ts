import { z } from "zod";
import { parseAgentPublicKey } from "@prigenfi/shared/agent-provenance";
import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import { currentOwner } from "@/lib/agent-accounts/session";
import {
  registerIdentityKey,
  removeIdentityKey,
} from "@/lib/agent-accounts/identity-keys";
import {
  apiError,
  checkSameOrigin,
  jsonBody,
  reply,
} from "@/lib/agent-accounts/http";
import { consumeRateLimit, rateLimited } from "@/lib/agent-accounts/rate-limit";
export const runtime = "nodejs";

const idSchema = z.uuid();
const bodySchema = z
  .object({ publicKeyPem: z.string().min(1).max(4000) })
  .strict();
type Context = { params: Promise<{ id: string }> };

async function permitted(req: Request, context: Context) {
  agentAccountsConfig();
  if (!checkSameOrigin(req))
    return { error: reply({ error: "INVALID_ORIGIN" }, 403) };
  const owner = await currentOwner();
  if (!owner) return { error: reply({ error: "SIGN_IN_REQUIRED" }, 401) };
  const { id } = await context.params;
  if (!idSchema.safeParse(id).success)
    return { error: reply({ error: "INVALID_AGENT_ID" }, 400) };
  return { owner, id };
}

/** Register or replace the agent's ML-DSA-65 PUBLIC key. */
export async function PUT(req: Request, context: Context) {
  try {
    const access = await permitted(req, context);
    if (access.error) return access.error;
    if (!(await consumeRateLimit("agents-write", access.owner.address)))
      return rateLimited();
    let body: unknown;
    try {
      body = await jsonBody(req);
    } catch {
      return reply({ error: "INVALID_REQUEST" }, 400);
    }
    const input = bodySchema.safeParse(body);
    if (!input.success) return reply({ error: "INVALID_PUBLIC_KEY" }, 400);
    const key = parseAgentPublicKey(input.data.publicKeyPem);
    if (!key.ok) return reply({ error: key.reason }, 400);
    const identityKey = await registerIdentityKey(access.owner, access.id, key);
    return identityKey
      ? reply({ identityKey, executionAllowed: false }, 201)
      : reply({ error: "PROFILE_NOT_AVAILABLE" }, 404);
  } catch (error) {
    return apiError(error);
  }
}

/** Stop requiring signatures. Not rate limited: removal must always work. */
export async function DELETE(req: Request, context: Context) {
  try {
    const access = await permitted(req, context);
    if (access.error) return access.error;
    return (await removeIdentityKey(access.owner, access.id))
      ? reply({ removed: true, executionAllowed: false })
      : reply({ error: "IDENTITY_KEY_NOT_FOUND" }, 404);
  } catch (error) {
    return apiError(error);
  }
}
