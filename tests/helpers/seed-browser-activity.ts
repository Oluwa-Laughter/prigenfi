/**
 * Browser-test helper (run with tsx): give an owner one deposit proposal with
 * its append-only trail, one linked transaction with a reconciled chain state
 * (final, one reorg seen, batch finalized) and one unread notification, in the
 * disposable Postgres configured by PRIGENFI_DATABASE_URL. These are database
 * fixtures for UI rendering only; local chain 31337, no amounts anywhere.
 *
 * Usage: tsx tests/helpers/seed-browser-activity.ts <owner> <tag>
 */
import { randomBytes, randomUUID } from "node:crypto";
import { agentDb } from "../../apps/web/src/lib/agent-accounts/db";

const [ownerArg, tag] = process.argv.slice(2);
if (
  process.env.PRIGENFI_AUTH_CHAIN_ID !== "31337" ||
  !/^0x[0-9a-fA-F]{40}$/.test(ownerArg ?? "") ||
  !tag
)
  throw new Error("Local chain 31337, owner and tag are required");
const owner = ownerArg.toLowerCase();
const sql = agentDb();
const [agent] = await sql<{ id: string }[]>`
  INSERT INTO prigenfi_research_agents
    (owner_address,chain_id,label,host,allowed_networks,allowed_markets,expires_at)
  VALUES (${owner},31337,${`Activity ${tag}`},'claude','{ethereum}','{stablecoins}',
    now()+interval '1 day') RETURNING id`;
const created = new Date(Date.now() - 3600_000);
const [proposal] = await sql<{ id: string }[]>`
  INSERT INTO prigenfi_strategy_proposals
    (owner_address,account_chain_id,agent_id,idempotency_key,request_hash,kind,
     proposal,policy,status,created_at,expires_at,decided_at)
  VALUES (${owner},31337,${agent.id},${randomUUID()},${"b".repeat(64)},
    'confidential-vault-deposit',
    ${sql.json({ kind: "confidential-vault-deposit", vaultId: "steakhouse_confidential_prime_usdc", title: `Activity ${tag}` })},
    ${sql.json({})},'approved',${created},now()+interval '2 hours',${created})
  RETURNING id`;
for (const [actor, action, from, to] of [
  ["agent", "proposed", null, "pending"],
  ["owner", "approved", "pending", "approved"],
] as const)
  await sql`INSERT INTO prigenfi_strategy_proposal_decisions
    (proposal_id,actor,action,from_status,to_status)
    VALUES (${proposal.id},${actor},${action},${from},${to})`;
const tx = `0x${randomBytes(32).toString("hex")}`;
const [evidence] = await sql<{ id: string }[]>`
  INSERT INTO prigenfi_strategy_proposal_evidence
    (proposal_id,step,chain_id,tx_hash,block_number,target_address,batch_id,idempotency_key)
  VALUES (${proposal.id},'deposit-join',11155111,${tx},100,
    '0xf66fc55060df981449fa746e8f58bd003370be28',2121,${randomUUID()})
  RETURNING id::text AS id`;
await sql`INSERT INTO prigenfi_evidence_reconciliation
  (evidence_id,status,block_number,block_hash,confirmations,reorg_count,batch_state,final_at)
  VALUES (${evidence.id},'final',101,${`0x${"ab".repeat(32)}`},80,1,'finalized',now())`;
await sql`INSERT INTO prigenfi_notifications (owner_address,chain_id,kind,dedupe_key,payload)
  VALUES (${owner},31337,'batch-finalized',${`batch-finalized:${evidence.id}`},
    ${sql.json({ vaultId: "steakhouse_confidential_prime_usdc", batchId: "2121", txHash: tx })})`;
await sql.end();
process.stdout.write(`${JSON.stringify({ seeded: 1, tx })}\n`);
