/**
 * Durable job worker: `pnpm worker` runs ticks every 15 s until SIGINT or
 * SIGTERM; `pnpm worker --once` runs one tick and exits (non-zero on error).
 * Safe to run several at once and beside the cron HTTP trigger: jobs are
 * claimed with FOR UPDATE SKIP LOCKED under a lease. Prints counts only.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { agentAccountsConfig } from "../apps/web/src/lib/agent-accounts/config";
import { runWorkerTick, workerId } from "../apps/web/src/lib/jobs/worker";

agentAccountsConfig(); // fails closed without the operator configuration
const once = process.argv.includes("--once");
const id = workerId("loop");
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    stopping = true;
  });

do {
  try {
    const report = await runWorkerTick(id);
    process.stdout.write(
      `${new Date().toISOString()} ${JSON.stringify(report)}\n`,
    );
  } catch (error) {
    // Never print connection strings or exception details from drivers.
    process.stderr.write(
      `${new Date().toISOString()} tick failed: ${(error as { code?: string }).code ?? "WORKER_TICK_FAILED"}\n`,
    );
    if (once) process.exit(1);
  }
  if (once) break;
  for (let i = 0; i < 15 && !stopping; i++) await sleep(1000);
} while (!stopping);
process.exit(0);
