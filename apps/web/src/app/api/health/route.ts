import { reply } from "@/lib/agent-accounts/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Liveness: the process answers. No database or network call. */
export function GET() {
  return reply({
    status: "ok",
    service: "prigenfi-web",
    executionAllowed: false,
  });
}
