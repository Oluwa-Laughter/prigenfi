import { agentDb } from "../agent-accounts/db";
import {
  assertNoAmountKeys,
  NOTIFICATION_TITLES,
  type NotificationKind,
} from "./policy";

/**
 * Owner notification center and activity feed. Every query is scoped to one
 * owner address and chain; rows carry identifiers and states, never amounts.
 */
type Sql = ReturnType<typeof agentDb>;
export type NotificationOwner = { address: string; chainId: number };

export async function notify(
  sql: Sql,
  n: {
    owner: string;
    chainId: number;
    kind: NotificationKind;
    dedupeKey: string;
    payload: Record<string, unknown>;
  },
) {
  const rows = await sql`
    INSERT INTO prigenfi_notifications (owner_address,chain_id,kind,dedupe_key,payload)
    VALUES (${n.owner.toLowerCase()},${n.chainId},${n.kind},${n.dedupeKey},
      ${sql.json(assertNoAmountKeys(n.payload) as never)})
    ON CONFLICT (owner_address,chain_id,dedupe_key) DO NOTHING RETURNING id`;
  return rows.length === 1;
}

export type OwnerNotification = {
  id: string;
  kind: NotificationKind;
  title: string;
  payload: Record<string, unknown>;
  createdAt: string;
  read: boolean;
  webhook: "queued" | "delivered" | "failed" | null;
};

export async function listOwnerNotifications(
  owner: NotificationOwner,
  sql: Sql = agentDb(),
) {
  const [rows, unread] = await Promise.all([
    sql<
      {
        id: string;
        kind: NotificationKind;
        payload: Record<string, unknown>;
        created_at: Date;
        read_at: Date | null;
        webhook_status: OwnerNotification["webhook"];
      }[]
    >`
      SELECT id::text AS id,kind,payload,created_at,read_at,webhook_status
      FROM prigenfi_notifications
      WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
      ORDER BY id DESC LIMIT 50`,
    sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM prigenfi_notifications
      WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
        AND read_at IS NULL`,
  ]);
  return {
    unread: unread[0].count,
    notifications: rows.map((r): OwnerNotification => ({
      id: r.id,
      kind: r.kind,
      title: NOTIFICATION_TITLES[r.kind],
      payload: r.payload,
      createdAt: r.created_at.toISOString(),
      read: r.read_at !== null,
      webhook: r.webhook_status,
    })),
  };
}

/** Mark the owner's notifications read: specific ids, or all. */
export async function markNotificationsRead(
  owner: NotificationOwner,
  ids: string[] | "all",
  sql: Sql = agentDb(),
) {
  const rows =
    ids === "all"
      ? await sql`
          UPDATE prigenfi_notifications SET read_at=now()
          WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
            AND read_at IS NULL RETURNING id`
      : await sql`
          UPDATE prigenfi_notifications SET read_at=now()
          WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
            AND read_at IS NULL AND id = ANY(${ids}::bigint[]) RETURNING id`;
  return rows.length;
}

type OwnerControlAction =
  | "paused"
  | "resumed"
  | "mandate-set"
  | "mandate-removed"
  | "agent-started"
  | "agent-stopped";

export type ActivityItem =
  | {
      type: "control";
      at: string;
      action: OwnerControlAction;
    }
  | {
      type: "decision";
      at: string;
      proposalId: string;
      proposalKind: string;
      vaultId: string | null;
      actor: "agent" | "owner" | "system";
      action: string;
    }
  | {
      type: "transaction";
      at: string;
      proposalId: string;
      vaultId: string | null;
      step: string;
      txHash: string;
      chainId: number;
      linkedBlock: string;
      chainStatus:
        "unchecked" | "missing" | "reorged" | "failed" | "confirmed" | "final";
      confirmations: number;
      currentBlock: string | null;
      reorgCount: number;
      batchId: string | null;
      batchState: string | null;
      checkedAt: string | null;
    };

/**
 * The owner's audit trail: decisions (append-only) and linked transactions
 * with their reconciled chain state, newest first. No amounts exist here.
 */
export async function ownerActivity(
  owner: NotificationOwner,
  sql: Sql = agentDb(),
): Promise<ActivityItem[]> {
  const [decisions, evidence, controls] = await Promise.all([
    sql<
      {
        proposal_id: string;
        kind: string;
        vault_id: string | null;
        actor: "agent" | "owner" | "system";
        action: string;
        created_at: Date;
      }[]
    >`
      SELECT d.proposal_id,p.kind,p.proposal->>'vaultId' AS vault_id,d.actor,
        d.action,d.created_at
      FROM prigenfi_strategy_proposal_decisions d
      JOIN prigenfi_strategy_proposals p ON p.id=d.proposal_id
      WHERE p.owner_address=${owner.address} AND p.account_chain_id=${owner.chainId}
      ORDER BY d.created_at DESC,d.id DESC LIMIT 100`,
    sql<
      {
        proposal_id: string;
        vault_id: string | null;
        step: string;
        tx_hash: string;
        chain_id: number;
        block_number: string;
        batch_id: string | null;
        created_at: Date;
        status: string | null;
        confirmations: number | null;
        current_block: string | null;
        reorg_count: number | null;
        batch_state: string | null;
        checked_at: Date | null;
      }[]
    >`
      SELECT e.proposal_id,p.proposal->>'vaultId' AS vault_id,e.step,e.tx_hash,
        e.chain_id,e.block_number::text AS block_number,e.batch_id::text AS batch_id,
        e.created_at,r.status,r.confirmations,r.block_number::text AS current_block,
        r.reorg_count,r.batch_state,r.checked_at
      FROM prigenfi_strategy_proposal_evidence e
      JOIN prigenfi_strategy_proposals p ON p.id=e.proposal_id
      LEFT JOIN prigenfi_evidence_reconciliation r ON r.evidence_id=e.id
      WHERE p.owner_address=${owner.address} AND p.account_chain_id=${owner.chainId}
      ORDER BY e.created_at DESC,e.id DESC LIMIT 100`,
    sql<
      {
        action: OwnerControlAction;
        created_at: Date;
      }[]
    >`
      SELECT action,created_at FROM prigenfi_owner_control_events
      WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
      ORDER BY id DESC LIMIT 100`,
  ]);
  const items: ActivityItem[] = [
    ...controls.map((c): ActivityItem => ({
      type: "control",
      at: c.created_at.toISOString(),
      action: c.action,
    })),
    ...decisions.map((d): ActivityItem => ({
      type: "decision",
      at: d.created_at.toISOString(),
      proposalId: d.proposal_id,
      proposalKind: d.kind,
      vaultId: d.vault_id,
      actor: d.actor,
      action: d.action,
    })),
    ...evidence.map((e): ActivityItem => ({
      type: "transaction",
      at: e.created_at.toISOString(),
      proposalId: e.proposal_id,
      vaultId: e.vault_id,
      step: e.step,
      txHash: e.tx_hash,
      chainId: e.chain_id,
      linkedBlock: e.block_number,
      chainStatus: (e.status ?? "unchecked") as never,
      confirmations: e.confirmations ?? 0,
      currentBlock: e.current_block,
      reorgCount: e.reorg_count ?? 0,
      batchId: e.batch_id,
      batchState: e.batch_state,
      checkedAt: e.checked_at?.toISOString() ?? null,
    })),
  ];
  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100);
}

/** Counts for the owner home (dashboard). */
export async function ownerHomeSummary(
  owner: NotificationOwner,
  sql: Sql = agentDb(),
) {
  const [proposals, unread, txs, vaults, stale, pauses] = await Promise.all([
    sql<{ pending: number; approved: number; expiring: number }[]>`
      SELECT
        count(*) FILTER (WHERE status='pending' AND expires_at>now())::int AS pending,
        count(*) FILTER (WHERE status='approved' AND expires_at>now())::int AS approved,
        count(*) FILTER (WHERE status IN ('pending','approved') AND expires_at>now()
          AND expires_at<=now()+interval '24 hours')::int AS expiring
      FROM prigenfi_strategy_proposals
      WHERE owner_address=${owner.address} AND account_chain_id=${owner.chainId}`,
    sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM prigenfi_notifications
      WHERE owner_address=${owner.address} AND chain_id=${owner.chainId} AND read_at IS NULL`,
    sql<
      {
        linked: number;
        unchecked: number;
        final: number;
        confirming: number;
        attention: number;
        open_batches: number;
      }[]
    >`
      SELECT count(*)::int AS linked,
        count(*) FILTER (WHERE r.evidence_id IS NULL)::int AS unchecked,
        count(*) FILTER (WHERE r.status='final')::int AS final,
        count(*) FILTER (WHERE r.status='confirmed')::int AS confirming,
        count(*) FILTER (WHERE r.status IN ('missing','reorged','failed'))::int AS attention,
        count(*) FILTER (WHERE e.step='deposit-join'
          AND r.batch_state IN ('pending','dispatched'))::int AS open_batches
      FROM prigenfi_strategy_proposal_evidence e
      JOIN prigenfi_strategy_proposals p ON p.id=e.proposal_id
      LEFT JOIN prigenfi_evidence_reconciliation r ON r.evidence_id=e.id
      WHERE p.owner_address=${owner.address} AND p.account_chain_id=${owner.chainId}`,
    sql<
      { vault_id: string; deposits_paused: boolean | null; checked_at: Date }[]
    >`
      SELECT h.vault_id,h.deposits_paused,h.checked_at FROM prigenfi_vault_health h
      WHERE h.deposits_paused IS TRUE AND EXISTS (
        SELECT 1 FROM prigenfi_strategy_proposals p
        WHERE p.owner_address=${owner.address} AND p.account_chain_id=${owner.chainId}
          AND p.kind='confidential-vault-deposit' AND p.proposal->>'vaultId'=h.vault_id)`,
    sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM prigenfi_proposal_research_freshness f
      JOIN prigenfi_strategy_proposals p ON p.id=f.proposal_id
      WHERE p.owner_address=${owner.address} AND p.account_chain_id=${owner.chainId}
        AND p.status IN ('pending','approved') AND f.stale`,
    sql<{ paused_at: Date }[]>`
      SELECT paused_at FROM prigenfi_owner_pauses
      WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}`,
  ]);
  const t = txs[0];
  return {
    agentsPausedAt: pauses[0]?.paused_at.toISOString() ?? null,
    proposals: proposals[0],
    unreadNotifications: unread[0].count,
    transactions: {
      linked: t.linked,
      unchecked: t.unchecked,
      final: t.final,
      confirming: t.confirming,
      needsAttention: t.attention,
      openBatches: t.open_batches,
    },
    pausedVaults: vaults.map((v) => ({
      vaultId: v.vault_id,
      checkedAt: v.checked_at.toISOString(),
    })),
    staleResearchProposals: stale[0].count,
  };
}

export type TimelineDay = {
  /** UTC day, YYYY-MM-DD. */
  date: string;
  proposed: number;
  approved: number;
  rejected: number;
  /** Expired or withdrawn without a decision. */
  closed: number;
  /** Owner transactions linked to a proposal as evidence. */
  linked: number;
};

/**
 * Per-day counts of the owner's proposal decisions and linked transactions,
 * oldest first, with empty days as zeros. Counts only: no amounts, prices or
 * performance.
 */
export async function ownerTimeline(
  owner: NotificationOwner,
  days = 30,
  sql: Sql = agentDb(),
): Promise<TimelineDay[]> {
  const span = Math.min(Math.max(Math.trunc(days), 1), 90);
  const rows = await sql<
    {
      day: string;
      proposed: number;
      approved: number;
      rejected: number;
      closed: number;
      linked: number;
    }[]
  >`
    WITH days AS (
      SELECT generate_series(
        (now() AT TIME ZONE 'UTC')::date - (${span}::int - 1),
        (now() AT TIME ZONE 'UTC')::date,
        interval '1 day')::date AS day
    ),
    decisions AS (
      SELECT (d.created_at AT TIME ZONE 'UTC')::date AS day, d.action
      FROM prigenfi_strategy_proposal_decisions d
      JOIN prigenfi_strategy_proposals p ON p.id=d.proposal_id
      WHERE p.owner_address=${owner.address} AND p.account_chain_id=${owner.chainId}
        AND d.created_at >= now() - make_interval(days=>${span}::int + 1)
    ),
    evidence AS (
      SELECT (e.created_at AT TIME ZONE 'UTC')::date AS day
      FROM prigenfi_strategy_proposal_evidence e
      JOIN prigenfi_strategy_proposals p ON p.id=e.proposal_id
      WHERE p.owner_address=${owner.address} AND p.account_chain_id=${owner.chainId}
        AND e.created_at >= now() - make_interval(days=>${span}::int + 1)
    )
    SELECT to_char(days.day,'YYYY-MM-DD') AS day,
      (SELECT count(*)::int FROM decisions WHERE decisions.day=days.day AND action='proposed') AS proposed,
      (SELECT count(*)::int FROM decisions WHERE decisions.day=days.day AND action='approved') AS approved,
      (SELECT count(*)::int FROM decisions WHERE decisions.day=days.day AND action='rejected') AS rejected,
      (SELECT count(*)::int FROM decisions WHERE decisions.day=days.day AND action IN ('expired','withdrawn')) AS closed,
      (SELECT count(*)::int FROM evidence WHERE evidence.day=days.day) AS linked
    FROM days ORDER BY days.day`;
  return rows.map((r) => ({
    date: r.day,
    proposed: r.proposed,
    approved: r.approved,
    rejected: r.rejected,
    closed: r.closed,
    linked: r.linked,
  }));
}
