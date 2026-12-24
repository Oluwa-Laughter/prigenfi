import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import { agentDb } from "@/lib/agent-accounts/db";
import { reply } from "@/lib/agent-accounts/http";
import {
  readinessReport,
  type ReadinessReport,
} from "@/lib/observability/health";
import { logEvent } from "@/lib/observability/log";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Readiness: database and schema, server-side Sepolia RPC, job queue and the
 * last worker tick. Statuses, counts and ages only: never a URL, host or error
 * text. 503 only when the database is down or not configured. Each process
 * reuses one report for 10 seconds, so this public route cannot be used to
 * hammer the database or the RPC provider.
 */
const CACHE_MS = 10_000;
let cached: { at: number; report: Promise<ReadinessReport> } | null = null;

function fresh(): Promise<ReadinessReport> {
  let sql: ReturnType<typeof agentDb> | null = null;
  try {
    agentAccountsConfig();
    sql = agentDb();
  } catch {
    sql = null;
  }
  const rpc = process.env.SEPOLIA_RPC_URL;
  let rpcOk = false;
  try {
    const url = rpc ? new URL(rpc) : null;
    rpcOk = url?.protocol === "https:" && !url.username && !url.password;
  } catch {
    rpcOk = false;
  }
  const client = rpcOk
    ? createPublicClient({
        chain: sepolia,
        transport: http(rpc, { timeout: 4000, retryCount: 0 }),
      })
    : null;
  return readinessReport({
    sql,
    sepoliaChainId: client ? () => client.getChainId() : null,
    now: () => new Date(),
  });
}

export async function GET() {
  const now = Date.now();
  if (!cached || now - cached.at > CACHE_MS)
    cached = { at: now, report: fresh() };
  const report = await cached.report;
  if (report.status !== "ok")
    logEvent("warn", "health.ready", {
      status: report.status,
      database: report.checks.database.status,
      sepoliaRpc: report.checks.sepoliaRpc.status,
      jobQueue: report.checks.jobQueue.status,
      worker: report.checks.worker.status,
    });
  return reply(report, report.status === "down" ? 503 : 200);
}
