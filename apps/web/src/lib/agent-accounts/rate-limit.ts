import { createHash } from "node:crypto";
import { agentDb } from "./db";
import { reply } from "./http";

/**
 * Per-minute request ceilings for owner and sign-in routes. Generous enough
 * for a person using the app; low enough to stop a runaway client or script.
 */
export const RATE_LIMITS = {
  auth: 60,
  "agents-read": 240,
  "agents-write": 60,
  "proposals-read": 240,
  "proposals-write": 60,
  evidence: 30,
  "watchlist-read": 240,
  "watchlist-write": 60,
  "oauth-register": 10,
  "oauth-token": 60,
  "oauth-authorize": 30,
  "notifications-read": 240,
  "notifications-write": 60,
  "activity-read": 240,
} as const;
export type RateLimitScope = keyof typeof RATE_LIMITS;

const WINDOW_SECONDS = 60;

/** The client IP as set by the hosting proxy. Never stored raw. */
export function clientIp(req: Request): string {
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

/**
 * Atomic fixed-window counter in Postgres (one upsert, safe across serverless
 * instances). Returns true while the subject is within its limit.
 */
export async function consumeRateLimit(
  scope: RateLimitScope,
  subject: string,
): Promise<boolean> {
  const limit = RATE_LIMITS[scope];
  const subjectHash = createHash("sha256")
    .update(`${scope}\n${subject.toLowerCase()}`)
    .digest("hex");
  const sql = agentDb();
  const rows = await sql<{ request_count: number }[]>`
    INSERT INTO prigenfi_api_rate_limits (scope,subject_hash,window_started_at,request_count)
    VALUES (${scope},${subjectHash},now(),1)
    ON CONFLICT (scope,subject_hash) DO UPDATE SET
      request_count=CASE
        WHEN prigenfi_api_rate_limits.window_started_at<=now()-make_interval(secs=>${WINDOW_SECONDS})
        THEN 1 ELSE prigenfi_api_rate_limits.request_count+1 END,
      window_started_at=CASE
        WHEN prigenfi_api_rate_limits.window_started_at<=now()-make_interval(secs=>${WINDOW_SECONDS})
        THEN now() ELSE prigenfi_api_rate_limits.window_started_at END
    WHERE prigenfi_api_rate_limits.window_started_at<=now()-make_interval(secs=>${WINDOW_SECONDS})
      OR prigenfi_api_rate_limits.request_count<${limit}
    RETURNING request_count`;
  return rows.length === 1;
}

export function rateLimited() {
  const res = reply({ error: "RATE_LIMITED" }, 429);
  res.headers.set("Retry-After", String(WINDOW_SECONDS));
  return res;
}
