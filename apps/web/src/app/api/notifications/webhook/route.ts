import { z } from "zod";
import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import { agentDb } from "@/lib/agent-accounts/db";
import { currentOwner } from "@/lib/agent-accounts/session";
import {
  apiError,
  checkSameOrigin,
  jsonBody,
  reply,
} from "@/lib/agent-accounts/http";
import { consumeRateLimit, rateLimited } from "@/lib/agent-accounts/rate-limit";
import { WEBHOOK_SIGNATURE_HEADER, validWebhookUrl } from "@/lib/jobs/policy";
import {
  encryptWebhookSecret,
  newWebhookSecret,
} from "@/lib/jobs/webhook-secret";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const signing = {
  header: WEBHOOK_SIGNATURE_HEADER,
  scheme: "t=<unix seconds>,v1=<hex HMAC-SHA256(secret, `${t}.${rawBody}`)>",
  toleranceSeconds: 300,
};

/** Webhook status for the signed-in owner. Never returns the secret. */
export async function GET() {
  try {
    const cfg = agentAccountsConfig();
    const owner = await currentOwner();
    if (!owner) return reply({ error: "SIGN_IN_REQUIRED" }, 401);
    if (!(await consumeRateLimit("notifications-read", owner.address)))
      return rateLimited();
    const rows = await agentDb()<
      {
        url: string;
        created_at: Date;
        last_delivery_at: Date | null;
        last_failure_at: Date | null;
      }[]
    >`
      SELECT url,created_at,last_delivery_at,last_failure_at FROM prigenfi_owner_webhooks
      WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}`;
    const w = rows[0];
    return reply({
      owner: { address: owner.address, chainId: owner.chainId },
      available: Boolean(cfg.authProofKey),
      webhook: w
        ? {
            url: w.url,
            createdAt: w.created_at.toISOString(),
            lastDeliveryAt: w.last_delivery_at?.toISOString() ?? null,
            lastFailureAt: w.last_failure_at?.toISOString() ?? null,
          }
        : null,
      signing,
      email: { available: false, reason: "NO_EMAIL_PROVIDER_CONFIGURED" },
    });
  } catch (error) {
    return apiError(error);
  }
}

/**
 * Set (or replace) the owner's webhook. A new HMAC secret is generated and
 * returned in this response only; it is stored encrypted and never shown
 * again. Replacing the URL rotates the secret.
 */
export async function PUT(req: Request) {
  try {
    const cfg = agentAccountsConfig();
    if (!checkSameOrigin(req)) return reply({ error: "INVALID_ORIGIN" }, 403);
    const owner = await currentOwner();
    if (!owner) return reply({ error: "SIGN_IN_REQUIRED" }, 401);
    if (!(await consumeRateLimit("notifications-write", owner.address)))
      return rateLimited();
    if (!cfg.authProofKey) return reply({ error: "WEBHOOKS_UNAVAILABLE" }, 503);
    let body: unknown;
    try {
      body = await jsonBody(req);
    } catch {
      return reply({ error: "INVALID_REQUEST" }, 400);
    }
    const parsed = z.object({ url: z.string() }).strict().safeParse(body);
    if (!parsed.success || !validWebhookUrl(parsed.data.url, cfg.origin))
      return reply({ error: "INVALID_WEBHOOK_URL" }, 400);
    const secret = newWebhookSecret();
    const ciphertext = encryptWebhookSecret(
      secret,
      cfg.authProofKey,
      owner.address,
      owner.chainId,
    );
    await agentDb()`
      INSERT INTO prigenfi_owner_webhooks (owner_address,chain_id,url,secret_ciphertext)
      VALUES (${owner.address},${owner.chainId},${parsed.data.url},${ciphertext})
      ON CONFLICT (owner_address,chain_id) DO UPDATE SET url=EXCLUDED.url,
        secret_ciphertext=EXCLUDED.secret_ciphertext,created_at=now(),
        last_delivery_at=NULL,last_failure_at=NULL`;
    return reply({
      webhook: { url: parsed.data.url },
      secret,
      secretShownOnce: true,
      signing,
    });
  } catch (error) {
    return apiError(error);
  }
}

/** Remove the owner's webhook; queued deliveries are then skipped. */
export async function DELETE(req: Request) {
  try {
    agentAccountsConfig();
    if (!checkSameOrigin(req)) return reply({ error: "INVALID_ORIGIN" }, 403);
    const owner = await currentOwner();
    if (!owner) return reply({ error: "SIGN_IN_REQUIRED" }, 401);
    if (!(await consumeRateLimit("notifications-write", owner.address)))
      return rateLimited();
    const rows = await agentDb()`
      DELETE FROM prigenfi_owner_webhooks
      WHERE owner_address=${owner.address} AND chain_id=${owner.chainId} RETURNING url`;
    return reply({ removed: rows.length === 1 });
  } catch (error) {
    return apiError(error);
  }
}
