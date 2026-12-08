import { createHash, timingSafeEqual } from "node:crypto";
import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import { apiError, reply } from "@/lib/agent-accounts/http";
import { runWorkerTick, workerId } from "@/lib/jobs/worker";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Cron trigger for the durable job runner (Vercel cron sends
 * `GET` with `Authorization: Bearer $CRON_SECRET`). The secret is
 * `PRIGENFI_JOBS_SECRET` or `CRON_SECRET`, at least 32 characters; without one
 * the trigger is unavailable. Returns counts only.
 */
function authorized(req: Request) {
  const secret = process.env.PRIGENFI_JOBS_SECRET || process.env.CRON_SECRET;
  if (!secret || secret.length < 32) return null;
  const given = req.headers
    .get("authorization")
    ?.match(/^Bearer (.{1,512})$/)?.[1];
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}

async function run(req: Request) {
  try {
    agentAccountsConfig();
    const ok = authorized(req);
    if (ok === null) return reply({ error: "JOB_TRIGGER_NOT_CONFIGURED" }, 503);
    if (!ok) return reply({ error: "UNAUTHORIZED" }, 401);
    const report = await runWorkerTick(workerId("http"), {
      maxJobs: 25,
      deadlineMs: 45_000,
    });
    return reply({ ok: true, report, executionAllowed: false });
  } catch (error) {
    return apiError(error);
  }
}
export const GET = run;
export const POST = run;
