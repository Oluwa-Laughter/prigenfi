import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { agentDb } from "../apps/web/src/lib/agent-accounts/db";
import { agentAccountsConfig } from "../apps/web/src/lib/agent-accounts/config";
async function main() {
  // Explicit migration: never run schema DDL as a side effect of a web request.
  const config = agentAccountsConfig();
  const migrations = [
    "0001_agent_research_accounts.sql",
    "0002_agent_mcp_keys.sql",
    "0003_public_research_mcp_quota.sql",
    "0004_owner_market_watchlist.sql",
    "0005_erc1271_session_authority.sql",
    "0006_owner_strategy_proposals.sql",
    "0007_strategy_proposal_evidence.sql",
    "0008_owner_api_rate_limits.sql",
    "0009_durable_jobs_notifications.sql",
    "0010_mcp_oauth.sql",
    "0011_agent_quantum_identity.sql",
    "0012_owner_mandates_and_pause.sql",
    "0013_prigenfi_agent.sql",
    "0014_worker_heartbeats.sql",
    "0015_watchlist_pool_ids.sql",
  ];
  const sql = agentDb();
  for (const filename of migrations) {
    const migration = await readFile(
      resolve("infra/migrations", filename),
      "utf8",
    );
    await sql.unsafe(migration, [], { prepare: false });
  }
  const tables = await sql<{ table_name: string }[]>`
    SELECT table_name FROM information_schema.tables WHERE table_schema='public'
    AND table_name IN ('prigenfi_auth_challenges','prigenfi_auth_sessions','prigenfi_research_agents','prigenfi_agent_mcp_keys','prigenfi_public_mcp_quota','prigenfi_market_watchlist','prigenfi_strategy_proposals','prigenfi_strategy_proposal_decisions','prigenfi_strategy_proposal_evidence','prigenfi_api_rate_limits','prigenfi_oauth_clients','prigenfi_oauth_codes','prigenfi_oauth_grants','prigenfi_oauth_tokens','prigenfi_jobs','prigenfi_evidence_reconciliation','prigenfi_vault_health','prigenfi_proposal_research_freshness','prigenfi_notifications','prigenfi_owner_webhooks','prigenfi_agent_identity_keys','prigenfi_proposal_provenance','prigenfi_owner_mandates','prigenfi_owner_pauses','prigenfi_owner_control_events','prigenfi_runtime_agents','prigenfi_worker_heartbeats')
    ORDER BY table_name`;
  if (tables.length !== 27) throw new Error("MIGRATION_INCOMPLETE");
  const poolIdColumn = await sql<{ length: number | null }[]>`
    SELECT character_maximum_length AS length FROM information_schema.columns
    WHERE table_schema='public' AND table_name='prigenfi_market_watchlist'
      AND column_name='pair_address'`;
  if (poolIdColumn[0]?.length !== 66) throw new Error("MIGRATION_INCOMPLETE");
  const authorityColumns = await sql<
    { table_name: string; column_name: string }[]
  >`
    SELECT table_name,column_name FROM information_schema.columns
    WHERE table_schema='public' AND (
      (table_name='prigenfi_auth_sessions' AND column_name IN ('auth_kind','authority_proof'))
      OR (table_name='prigenfi_agent_mcp_keys' AND column_name IN ('auth_kind','auth_session_hash'))
    )`;
  if (authorityColumns.length !== 4)
    throw new Error("SESSION_AUTHORITY_MIGRATION_INCOMPLETE");
  const appendOnly = await sql<{ tgname: string }[]>`
    SELECT tgname FROM pg_trigger
    WHERE tgrelid='prigenfi_strategy_proposal_decisions'::regclass
      AND tgname IN ('prigenfi_strategy_decisions_no_mutation','prigenfi_strategy_decisions_no_truncate')`;
  if (appendOnly.length !== 2)
    throw new Error("PROPOSAL_AUDIT_TRAIL_MIGRATION_INCOMPLETE");
  process.stdout.write(
    "Agent authentication, research registry, proposal, MCP OAuth, job and notification tables verified (" +
      config.chainId +
      ").\n",
  );
  await sql.end();
}
main().catch(() => {
  process.stderr.write(
    "Agent account migration failed; check configured Postgres and credentials.\n",
  );
  process.exitCode = 1;
});
