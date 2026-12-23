import { PINNED_CONFIDENTIAL_VAULT_CATALOG } from "@prigenfi/shared/confidential-vault-pinned";
import {
  evaluateMandate,
  type MandateRules,
  mandateStatus,
  type StoredMandate,
  unknownMandateVaults,
} from "@prigenfi/shared/owner-mandate";
import type { StrategyProposalDraft } from "@prigenfi/shared/strategy-proposals";
import { KEEPER_LATE_SECONDS } from "../jobs/policy";
import { agentDb } from "./db";

/**
 * Owner mandate and pause switch (migration 0012). Pausing is enforced in
 * three independent places: credentials are revoked, every MCP request
 * re-checks the pause, and proposal creation re-checks it under the owner's
 * proposal lock.
 */
type Sql = ReturnType<typeof agentDb>;
export type ControlOwner = { address: string; chainId: number };

/** The lock all writes to one owner's proposals and controls share. */
export const ownerLock = (owner: ControlOwner) =>
  `${owner.address}:${owner.chainId}:proposals`;
const lock = (tx: Sql, owner: ControlOwner) =>
  tx`SELECT pg_advisory_xact_lock(hashtext(${ownerLock(owner)}))`;

export async function agentsPaused(owner: ControlOwner, sql: Sql = agentDb()) {
  const rows = await sql<{ paused_at: Date }[]>`
    SELECT paused_at FROM prigenfi_owner_pauses
    WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}`;
  return rows[0]?.paused_at.toISOString() ?? null;
}

async function currentMandate(sql: Sql, owner: ControlOwner) {
  const rows = await sql<
    { rules: MandateRules; created_at: Date; expires_at: Date }[]
  >`
    SELECT rules,created_at,expires_at FROM prigenfi_owner_mandates
    WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
      AND ended_at IS NULL`;
  return rows.length
    ? {
        rules: rows[0].rules,
        createdAt: rows[0].created_at.toISOString(),
        expiresAt: rows[0].expires_at.toISOString(),
      }
    : null;
}

/** What an agent may read: limits and status, never the owner's identity. */
export async function mandateView(owner: ControlOwner, sql: Sql = agentDb()) {
  const mandate = await currentMandate(sql, owner);
  return {
    status: mandateStatus(mandate, Math.floor(Date.now() / 1000)),
    mandate,
    meaning:
      "Limits on what agents may propose. Never a budget, an approval or permission to move funds.",
    executionAllowed: false as const,
  };
}

type RuntimeCheck = { vaultId: string; result: string };
async function runtimeView(sql: Sql, owner: ControlOwner) {
  const rows = await sql<
    {
      started_at: Date;
      last_run_at: Date | null;
      last_outcome: string | null;
      last_checks: RuntimeCheck[];
    }[]
  >`
    SELECT started_at,last_run_at,last_outcome,last_checks
    FROM prigenfi_runtime_agents
    WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}`;
  const row = rows[0];
  return row
    ? {
        startedAt: row.started_at.toISOString(),
        lastRunAt: row.last_run_at?.toISOString() ?? null,
        lastOutcome: row.last_outcome,
        checks: row.last_checks,
      }
    : null;
}

export async function ownerControls(owner: ControlOwner) {
  const sql = agentDb();
  const [pausedAt, view, runtime] = await Promise.all([
    agentsPaused(owner, sql),
    mandateView(owner, sql),
    runtimeView(sql, owner),
  ]);
  return {
    pausedAt,
    runtime,
    mandateStatus: view.status,
    mandate: view.mandate,
    vaults: PINNED_CONFIDENTIAL_VAULT_CATALOG.vaults.map((vault) => ({
      id: vault.id,
      name: vault.name,
      asset: vault.confidentialAsset.symbol?.replace(/Mock$/, "") ?? "unknown",
    })),
  };
}

const record = (tx: Sql, owner: ControlOwner, action: string) => tx`
  INSERT INTO prigenfi_owner_control_events (owner_address,chain_id,action)
  VALUES (${owner.address},${owner.chainId},${action})`;

/** End every credential an agent of this owner could act with. */
async function revokeAllAccess(tx: Sql, owner: ControlOwner) {
  const keys = await tx`
    UPDATE prigenfi_agent_mcp_keys k SET revoked_at=now()
    FROM prigenfi_research_agents a WHERE a.id=k.agent_id
      AND a.owner_address=${owner.address} AND a.chain_id=${owner.chainId}
      AND k.revoked_at IS NULL RETURNING k.agent_id`;
  const grants = await tx`
    UPDATE prigenfi_oauth_grants SET revoked_at=now()
    WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
      AND revoked_at IS NULL RETURNING id`;
  await tx`
    UPDATE prigenfi_oauth_codes SET used_at=now()
    WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
      AND used_at IS NULL`;
  return { accessKeys: keys.length, signIns: grants.length };
}

export async function pauseAgents(owner: ControlOwner) {
  return agentDb().begin(async (tx) => {
    await lock(tx, owner);
    const paused = await tx`
      INSERT INTO prigenfi_owner_pauses (owner_address,chain_id)
      VALUES (${owner.address},${owner.chainId})
      ON CONFLICT DO NOTHING RETURNING paused_at`;
    const revoked = await revokeAllAccess(tx, owner);
    // PrigenFi's own agent is switched off too; resuming does not restart it.
    if (await switchOff(tx, owner)) await record(tx, owner, "agent-stopped");
    const proposals = await tx`
      WITH changed AS (
        UPDATE prigenfi_strategy_proposals SET status='expired',decided_at=now()
        WHERE owner_address=${owner.address} AND account_chain_id=${owner.chainId}
          AND status='pending' RETURNING id
      )
      INSERT INTO prigenfi_strategy_proposal_decisions
        (proposal_id,actor,action,from_status,to_status)
      SELECT id,'owner','expired','pending','expired' FROM changed RETURNING id`;
    if (paused.length) await record(tx, owner, "paused");
    return { ...revoked, pendingProposals: proposals.length };
  });
}

/**
 * Lift the pause. Access is revoked again first, so a credential issued by a
 * request that raced with the pause cannot come back to life.
 */
export async function resumeAgents(owner: ControlOwner) {
  await agentDb().begin(async (tx) => {
    await lock(tx, owner);
    const lifted = await tx`
      DELETE FROM prigenfi_owner_pauses
      WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
      RETURNING paused_at`;
    if (!lifted.length) return;
    await revokeAllAccess(tx, owner);
    await record(tx, owner, "resumed");
  });
}

const switchOff = async (tx: Sql, owner: ControlOwner) =>
  (
    await tx`DELETE FROM prigenfi_runtime_agents
      WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
      RETURNING agent_id`
  ).length > 0;

/** Switch on PrigenFi's own agent. It needs limits to work inside. */
export async function startBuiltInAgent(
  owner: ControlOwner,
): Promise<"started" | "paused" | "mandate_required"> {
  return agentDb().begin(async (tx) => {
    await lock(tx, owner);
    if (await agentsPaused(owner, tx)) return "paused";
    const mandate = await currentMandate(tx, owner);
    if (
      mandateStatus(mandate, Math.floor(Date.now() / 1000)) !== "active" ||
      !mandate?.rules.allowedVaultIds.length
    )
      return "mandate_required";
    const existing = await tx<{ id: string }[]>`
      SELECT id FROM prigenfi_research_agents
      WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
        AND host='prigenfi' AND revoked_at IS NULL
        AND expires_at>now()+interval '1 year' LIMIT 1`;
    const profile = existing.length
      ? existing
      : await tx<{ id: string }[]>`
          INSERT INTO prigenfi_research_agents
            (owner_address,chain_id,label,host,allowed_networks,allowed_markets,expires_at)
          VALUES (${owner.address},${owner.chainId},'PrigenFi agent','prigenfi',
            '{ethereum}','{defi}',now()+interval '10 years') RETURNING id`;
    const started = await tx`
      INSERT INTO prigenfi_runtime_agents (owner_address,chain_id,agent_id)
      VALUES (${owner.address},${owner.chainId},${profile[0].id})
      ON CONFLICT DO NOTHING RETURNING agent_id`;
    if (started.length) await record(tx, owner, "agent-started");
    return "started";
  });
}

export async function stopBuiltInAgent(owner: ControlOwner) {
  await agentDb().begin(async (tx) => {
    await lock(tx, owner);
    if (await switchOff(tx, owner)) await record(tx, owner, "agent-stopped");
  });
}

/** Re-checked under the owner's lock for every built-in agent proposal. */
export async function builtInAgentReady(
  tx: Sql,
  owner: ControlOwner,
  agentId: string,
) {
  const on = await tx`SELECT 1 FROM prigenfi_runtime_agents
    WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
      AND agent_id=${agentId}`;
  return (
    on.length > 0 &&
    mandateStatus(
      await currentMandate(tx, owner),
      Math.floor(Date.now() / 1000),
    ) === "active"
  );
}

export async function setMandate(
  owner: ControlOwner,
  rules: MandateRules,
  durationDays: number,
): Promise<"set" | "unknown_vault"> {
  if (unknownMandateVaults(rules, PINNED_CONFIDENTIAL_VAULT_CATALOG).length)
    return "unknown_vault";
  await agentDb().begin(async (tx) => {
    await lock(tx, owner);
    await tx`UPDATE prigenfi_owner_mandates SET ended_at=now()
      WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
        AND ended_at IS NULL`;
    await tx`INSERT INTO prigenfi_owner_mandates (owner_address,chain_id,rules,expires_at)
      VALUES (${owner.address},${owner.chainId},${tx.json(rules)},
        now()+make_interval(days=>${durationDays}))`;
    await record(tx, owner, "mandate-set");
  });
  return "set";
}

export async function removeMandate(owner: ControlOwner) {
  return agentDb().begin(async (tx) => {
    await lock(tx, owner);
    const rows = await tx`UPDATE prigenfi_owner_mandates SET ended_at=now()
      WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
        AND ended_at IS NULL RETURNING id`;
    if (rows.length) await record(tx, owner, "mandate-removed");
    return rows.length > 0;
  });
}

/** Mandate findings for a new proposal. Call inside the owner's lock. */
export async function mandateFindings(
  tx: Sql,
  owner: ControlOwner,
  proposal: StrategyProposalDraft,
  nowSeconds: number,
) {
  if (proposal.kind !== "confidential-vault-deposit") return [];
  const mandate: StoredMandate | null = await currentMandate(tx, owner);
  if (!mandate) return [];
  const [last, late] = await Promise.all([
    tx<{ at: number | null }[]>`
      SELECT floor(extract(epoch FROM max(created_at)))::int AS at
      FROM prigenfi_strategy_proposals
      WHERE owner_address=${owner.address} AND account_chain_id=${owner.chainId}
        AND kind='confidential-vault-deposit'
        AND proposal->>'vaultId'=${proposal.vaultId}`,
    tx<{ late: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM prigenfi_strategy_proposal_evidence e
        JOIN prigenfi_strategy_proposals p ON p.id=e.proposal_id
        JOIN prigenfi_evidence_reconciliation r ON r.evidence_id=e.id
        WHERE p.owner_address=${owner.address} AND p.account_chain_id=${owner.chainId}
          AND p.proposal->>'vaultId'=${proposal.vaultId}
          AND e.step='deposit-join' AND r.batch_state IN ('pending','dispatched')
          AND r.block_timestamp<now()-make_interval(secs=>${KEEPER_LATE_SECONDS})
      ) AS late`,
  ]);
  return evaluateMandate(mandate, proposal, {
    nowSeconds,
    lastVaultProposalAt: last[0].at,
    keeperLate: late[0].late,
  });
}
