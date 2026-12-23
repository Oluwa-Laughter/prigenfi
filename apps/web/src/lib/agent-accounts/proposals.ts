import { createHash } from "node:crypto";
import { PINNED_CONFIDENTIAL_VAULT_CATALOG } from "@prigenfi/shared/confidential-vault-pinned";
import { CONFIDENTIAL_VAULT_CHAIN_ID } from "@prigenfi/shared/confidential-vaults";
import type { ConfidentialVaultStatusForPolicy } from "@prigenfi/shared/confidential-vault-status";
import {
  APPROVAL_MEANING,
  evaluateStrategyProposal,
  nextProposalStatus,
  OWNER_NEXT_STEP,
  ownerDecisionSchema,
  type ProposalKind,
  type ProposalStatus,
  type StrategyProposalDraft,
} from "@prigenfi/shared/strategy-proposals";
import {
  AGENT_SIGNATURE_ALGORITHM,
  canonicalJson,
  hostedProposalSubmissionSchema,
} from "@prigenfi/shared/agent-provenance";
import {
  EVIDENCE_STEP_LABEL,
  type EvidenceReceipt,
  type EvidenceRejection,
  type EvidenceStep,
  ownerEvidenceSchema,
  verifyDepositEvidence,
} from "@prigenfi/shared/proposal-evidence";
import type { Address, Hex } from "viem";
import { agentAccountsConfig } from "./config";
import { agentDb } from "./db";
import {
  agentsPaused,
  builtInAgentReady,
  mandateFindings,
  ownerLock,
} from "./owner-controls";
import { checkProvenance, type ProvenanceRefusal } from "./identity-keys";

/**
 * Durable, owner-scoped strategy proposals (migration 0006).
 *
 * Agents create PENDING proposals only through the authenticated hosted MCP
 * endpoint, scoped to their own research profile. Owners list and decide them
 * through `/api/proposals` with a live SIWE/ERC-1271 session. "approved" means
 * only that the owner agreed: nothing is signed, sent or executed here, and no
 * amount is ever stored. Every decision is appended to an append-only trail.
 *
 * This module never imports `next/*`, so the integration scripts can use it
 * against a disposable database.
 */

export type ProposalOwner = { address: string; chainId: number };
export type ProposalAgent = {
  agentId: string;
  ownerAddress: string;
  chainId: number;
  allowedMarkets: string[];
};

export const MAX_PENDING_PROPOSALS_PER_AGENT = 20;
/** PrigenFi's own agent waits for the owner before suggesting anything else. */
const MAX_PENDING_BUILT_IN = 1;
const DEPOSIT_MARKET = "defi";

type ProposalRow = {
  id: string;
  agent_id: string;
  agent_label: string;
  agent_host: string;
  kind: ProposalKind;
  proposal: StrategyProposalDraft;
  policy: StoredPolicy;
  status: ProposalStatus;
  request_hash: string;
  created_at: Date;
  expires_at: Date;
  decided_at: Date | null;
  provenance_fingerprint: string | null;
  provenance_verified_at: Date | null;
};
/** Columns the agent-facing queries select. */
type AgentProposalRow = Omit<
  ProposalRow,
  | "agent_label"
  | "agent_host"
  | "provenance_fingerprint"
  | "provenance_verified_at"
>;
type DecisionRow = {
  actor: "agent" | "owner" | "system";
  action: string;
  from_status: ProposalStatus | null;
  to_status: ProposalStatus;
  created_at: Date;
};
type EvidenceRow = {
  step: EvidenceStep;
  chain_id: number;
  tx_hash: string;
  block_number: string;
  target_address: string;
  batch_id: string | null;
  created_at: Date;
};
type StoredPolicy = {
  findings: { code: string; severity: string; detail: string }[];
  vault: { id: string; name: string; confidentialAsset: string } | null;
  vaultStatus: ConfidentialVaultStatusForPolicy | null;
  riskNotes: string[];
  evaluatedAt: string;
};

const hash = (value: unknown) =>
  createHash("sha256").update(canonicalJson(value)).digest("hex");

function ownerRecord(
  row: ProposalRow,
  decisions?: DecisionRow[],
  evidence?: EvidenceRow[],
) {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    title: row.proposal.title,
    agent: {
      id: row.agent_id,
      label: row.agent_label,
      builtIn: row.agent_host === "prigenfi",
    },
    provenance:
      row.provenance_fingerprint && row.provenance_verified_at
        ? {
            algorithm: AGENT_SIGNATURE_ALGORITHM,
            fingerprint: row.provenance_fingerprint,
            verifiedAt: row.provenance_verified_at.toISOString(),
          }
        : null,
    proposal: row.proposal,
    policy: {
      findings: row.policy.findings,
      vault: row.policy.vault,
      vaultStatus: row.policy.vaultStatus,
      riskNotes: row.policy.riskNotes,
      evaluatedAt: row.policy.evaluatedAt,
    },
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    decidedAt: row.decided_at?.toISOString() ?? null,
    approvalMeaning: APPROVAL_MEANING,
    ownerNextStep: OWNER_NEXT_STEP[row.kind],
    executionAllowed: false as const,
    signatureRequested: false as const,
    ...(decisions
      ? {
          decisions: decisions.map((d) => ({
            actor: d.actor,
            action: d.action,
            fromStatus: d.from_status,
            toStatus: d.to_status,
            at: d.created_at.toISOString(),
          })),
        }
      : {}),
    ...(evidence
      ? {
          evidence: evidence.map((e) => ({
            step: e.step,
            label: EVIDENCE_STEP_LABEL[e.step],
            chainId: e.chain_id,
            txHash: e.tx_hash,
            blockNumber: e.block_number,
            target: e.target_address,
            batchId: e.batch_id,
            linkedAt: e.created_at.toISOString(),
          })),
        }
      : {}),
  };
}
export type OwnerProposalRecord = ReturnType<typeof ownerRecord>;

/** Status as the proposing agent may see it: no owner identity, no trail. */
function agentRecord(row: AgentProposalRow) {
  return {
    proposalId: row.id,
    kind: row.kind,
    status: row.status,
    title: row.proposal.title,
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    decidedAt: row.decided_at?.toISOString() ?? null,
    approvalMeaning: APPROVAL_MEANING,
    executionAllowed: false as const,
    walletAuthorization: "none" as const,
  };
}

// A transaction handle is a full Sql handle bound to one connection.
type Sql = ReturnType<typeof agentDb>;

/** Atomically expire due pending/approved proposals of one owner, with audit rows. */
async function expireDue(tx: Sql, owner: ProposalOwner) {
  await tx`
    WITH due AS (
      SELECT id,status FROM prigenfi_strategy_proposals
      WHERE owner_address=${owner.address} AND account_chain_id=${owner.chainId}
        AND status IN ('pending','approved') AND expires_at<=now()
      FOR UPDATE
    ), changed AS (
      UPDATE prigenfi_strategy_proposals p SET status='expired',decided_at=now()
      FROM due WHERE p.id=due.id RETURNING p.id, due.status AS from_status
    )
    INSERT INTO prigenfi_strategy_proposal_decisions
      (proposal_id,actor,action,from_status,to_status)
    SELECT id,'system','expired',from_status,'expired' FROM changed`;
}
/**
 * Worker sweep: expire every due pending/approved proposal, owner by owner,
 * under the same owner lock and with the same system audit rows as the
 * request-time expiry. Returns how many owners were swept.
 */
export async function expireAllDue(sql: Sql = agentDb(), limit = 200) {
  const owners = await sql<
    { owner_address: string; account_chain_id: number }[]
  >`
    SELECT DISTINCT owner_address,account_chain_id FROM prigenfi_strategy_proposals
    WHERE status IN ('pending','approved') AND expires_at<=now() LIMIT ${limit}`;
  for (const row of owners) {
    const owner = { address: row.owner_address, chainId: row.account_chain_id };
    await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${ownerLock(owner)}))`;
      await expireDue(tx, owner);
    });
  }
  return owners.length;
}
export type CreateProposalResult =
  | { status: "invalid"; evaluation: unknown }
  | { status: "scope_denied" }
  | { status: "paused" }
  | { status: "agent_off" }
  | { status: "refused"; evaluation: unknown }
  | { status: "provenance_refused"; reason: ProvenanceRefusal }
  | { status: "conflict" }
  | { status: "full" }
  | {
      status: "created" | "existing";
      proposal: ReturnType<typeof agentRecord>;
      evaluation: unknown;
    };

/**
 * Validate, evaluate and persist an agent proposal as PENDING for the owner
 * of the agent's profile. The owner identity always comes from the database
 * profile behind the bearer key, never from the request.
 */
export async function createAgentProposal(
  agent: ProposalAgent,
  input: unknown,
  options: {
    vaultStatus?: ConfidentialVaultStatusForPolicy | null;
    nowSeconds?: number;
    /** Set only by the server's own job, never from a request. */
    builtIn?: boolean;
  } = {},
): Promise<CreateProposalResult> {
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const parsed = hostedProposalSubmissionSchema.safeParse(input);
  const raw =
    input && typeof input === "object" && "proposal" in input
      ? (input as { proposal: unknown }).proposal
      : undefined;
  const evaluation = evaluateStrategyProposal(
    parsed.success ? parsed.data.proposal : raw,
    {
      nowSeconds,
      catalog: PINNED_CONFIDENTIAL_VAULT_CATALOG,
      vaultStatus: options.vaultStatus ?? null,
    },
  );
  if (!parsed.success || !evaluation.valid)
    return { status: "invalid", evaluation };
  const draft = evaluation.proposal;
  const market = draft.kind === "research-only" ? draft.market : DEPOSIT_MARKET;
  if (!agent.allowedMarkets.includes(market)) return { status: "scope_denied" };
  if (!evaluation.acceptable) return { status: "refused", evaluation };

  const requestHash = hash(draft);
  const policy: StoredPolicy = {
    findings: evaluation.findings,
    vault: evaluation.vault,
    vaultStatus: evaluation.vaultStatus,
    riskNotes: evaluation.riskNotes,
    evaluatedAt: new Date(nowSeconds * 1000).toISOString(),
  };
  const owner = { address: agent.ownerAddress, chainId: agent.chainId };
  const sql = agentDb();
  return sql.begin(async (tx): Promise<CreateProposalResult> => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${ownerLock(owner)}))`;
    if (await agentsPaused(owner, tx)) return { status: "paused" };
    if (options.builtIn && !(await builtInAgentReady(tx, owner, agent.agentId)))
      return { status: "agent_off" };
    // Before anything else, including replays and the pending limit.
    const provenance = await checkProvenance(
      tx,
      {
        origin: agentAccountsConfig().origin,
        profileId: agent.agentId,
        idempotencyKey: parsed.data.idempotencyKey,
      },
      draft,
      parsed.data.provenance,
    );
    if (provenance.status === "refused")
      return { status: "provenance_refused", reason: provenance.reason };
    const existing = await tx<AgentProposalRow[]>`
      SELECT id,agent_id,kind,proposal,policy,status,request_hash,created_at,expires_at,decided_at
      FROM prigenfi_strategy_proposals
      WHERE agent_id=${agent.agentId} AND idempotency_key=${parsed.data.idempotencyKey}`;
    if (existing.length)
      return existing[0].request_hash === requestHash
        ? {
            status: "existing",
            proposal: agentRecord(existing[0]),
            evaluation,
          }
        : { status: "conflict" };
    const pending = await tx<{ count: number }[]>`
      SELECT count(*)::int AS count FROM prigenfi_strategy_proposals
      WHERE agent_id=${agent.agentId} AND status='pending' AND expires_at>now()`;
    if (
      pending[0].count >=
      (options.builtIn ? MAX_PENDING_BUILT_IN : MAX_PENDING_PROPOSALS_PER_AGENT)
    )
      return { status: "full" };
    const limits = await mandateFindings(tx, owner, draft, nowSeconds);
    if (limits.length)
      return {
        status: "refused",
        evaluation: {
          ...evaluation,
          acceptable: false,
          findings: [...evaluation.findings, ...limits],
        },
      };
    const rows = await tx<AgentProposalRow[]>`
      INSERT INTO prigenfi_strategy_proposals
        (owner_address,account_chain_id,agent_id,idempotency_key,request_hash,
         kind,proposal,policy,expires_at)
      VALUES (${owner.address},${owner.chainId},${agent.agentId},
        ${parsed.data.idempotencyKey},${requestHash},${draft.kind},
        ${tx.json(draft as never)},${tx.json(policy as never)},
        to_timestamp(${draft.expiresAt}))
      RETURNING id,agent_id,kind,proposal,policy,status,request_hash,created_at,expires_at,decided_at`;
    await tx`INSERT INTO prigenfi_strategy_proposal_decisions
      (proposal_id,actor,action,from_status,to_status,idempotency_key)
      VALUES (${rows[0].id},'agent','proposed',NULL,'pending',${parsed.data.idempotencyKey})`;
    if (provenance.status === "verified")
      await tx`INSERT INTO prigenfi_proposal_provenance
        (proposal_id,identity_key_id,message,signature)
        VALUES (${rows[0].id},${provenance.keyId},${provenance.message},
          ${Buffer.from(provenance.signature)})`;
    return { status: "created", proposal: agentRecord(rows[0]), evaluation };
  });
}

/** The proposing agent's own view of one of ITS proposals. */
export async function agentProposalStatus(
  agent: ProposalAgent,
  proposalId: string,
) {
  const sql = agentDb();
  return sql.begin(async (tx) => {
    await expireDue(tx, {
      address: agent.ownerAddress,
      chainId: agent.chainId,
    });
    const rows = await tx<AgentProposalRow[]>`
      SELECT id,agent_id,kind,proposal,policy,status,request_hash,created_at,expires_at,decided_at
      FROM prigenfi_strategy_proposals
      WHERE id=${proposalId} AND agent_id=${agent.agentId}
        AND owner_address=${agent.ownerAddress} AND account_chain_id=${agent.chainId}`;
    return rows.length ? agentRecord(rows[0]) : null;
  });
}

export const PROPOSAL_LIST_MAX = 50;
const cursorPattern =
  /^v1\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
export const encodeProposalCursor = (id: string) =>
  Buffer.from(`v1.${id}`, "utf8").toString("base64url");
function decodeProposalCursor(cursor: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(cursor)) return null;
  return (
    cursorPattern.exec(
      Buffer.from(cursor, "base64url").toString("utf8"),
    )?.[1] ?? null
  );
}

export type AgentProposalPage =
  | { status: "invalid_cursor" }
  | {
      status: "ok";
      proposals: ReturnType<typeof agentRecord>[];
      nextCursor: string | null;
    };

/**
 * Keyset-paginated list of the proposals THIS profile submitted to its owner,
 * newest first. The cursor is an opaque reference to the last proposal seen;
 * a cursor that is not one of this profile's own proposals is rejected, so it
 * can never reveal another agent's or another owner's data.
 */
export async function listAgentProposals(
  agent: ProposalAgent,
  options: { cursor?: string; limit?: number; status?: ProposalStatus } = {},
): Promise<AgentProposalPage> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), PROPOSAL_LIST_MAX);
  const after = options.cursor ? decodeProposalCursor(options.cursor) : null;
  if (options.cursor && !after) return { status: "invalid_cursor" };
  const status = options.status ?? null;
  const sql = agentDb();
  return sql.begin(async (tx): Promise<AgentProposalPage> => {
    await expireDue(tx, {
      address: agent.ownerAddress,
      chainId: agent.chainId,
    });
    if (after) {
      const own = await tx<{ id: string }[]>`
        SELECT id FROM prigenfi_strategy_proposals
        WHERE id=${after} AND agent_id=${agent.agentId}
          AND owner_address=${agent.ownerAddress} AND account_chain_id=${agent.chainId}`;
      if (!own.length) return { status: "invalid_cursor" };
    }
    // The anchor row's own timestamp is compared in SQL, at full precision.
    const rows = after
      ? await tx<AgentProposalRow[]>`
          SELECT p.id,p.agent_id,p.kind,p.proposal,p.policy,p.status,p.request_hash,
            p.created_at,p.expires_at,p.decided_at
          FROM prigenfi_strategy_proposals p,
            (SELECT created_at,id FROM prigenfi_strategy_proposals WHERE id=${after}) c
          WHERE p.agent_id=${agent.agentId} AND p.owner_address=${agent.ownerAddress}
            AND p.account_chain_id=${agent.chainId}
            AND (${status}::text IS NULL OR p.status=${status}::text)
            AND (p.created_at,p.id) < (c.created_at,c.id)
          ORDER BY p.created_at DESC, p.id DESC LIMIT ${limit + 1}`
      : await tx<AgentProposalRow[]>`
          SELECT id,agent_id,kind,proposal,policy,status,request_hash,
            created_at,expires_at,decided_at
          FROM prigenfi_strategy_proposals
          WHERE agent_id=${agent.agentId} AND owner_address=${agent.ownerAddress}
            AND account_chain_id=${agent.chainId}
            AND (${status}::text IS NULL OR status=${status}::text)
          ORDER BY created_at DESC, id DESC LIMIT ${limit + 1}`;
    const page = rows.slice(0, limit);
    return {
      status: "ok",
      proposals: page.map(agentRecord),
      nextCursor:
        rows.length > limit
          ? encodeProposalCursor(page[page.length - 1].id)
          : null,
    };
  });
}

const selectOwnerRows = `
  SELECT p.id,p.agent_id,a.label AS agent_label,a.host AS agent_host,p.kind,p.proposal,p.policy,p.status,
    p.request_hash,p.created_at,p.expires_at,p.decided_at,
    k.fingerprint AS provenance_fingerprint,v.verified_at AS provenance_verified_at
  FROM prigenfi_strategy_proposals p JOIN prigenfi_research_agents a ON a.id=p.agent_id
  LEFT JOIN prigenfi_proposal_provenance v ON v.proposal_id=p.id
  LEFT JOIN prigenfi_agent_identity_keys k ON k.id=v.identity_key_id`;

export async function listOwnerProposals(owner: ProposalOwner) {
  const sql = agentDb();
  return sql.begin(async (tx) => {
    await expireDue(tx, owner);
    const rows = await tx.unsafe<ProposalRow[]>(
      `${selectOwnerRows}
       WHERE p.owner_address=$1 AND p.account_chain_id=$2
       ORDER BY p.created_at DESC, p.id LIMIT 100`,
      [owner.address, owner.chainId],
    );
    return rows.map((row) => ownerRecord(row));
  });
}

async function ownerProposalWithTrail(
  tx: Sql,
  owner: ProposalOwner,
  id: string,
) {
  const rows = await tx.unsafe<ProposalRow[]>(
    `${selectOwnerRows}
     WHERE p.id=$1 AND p.owner_address=$2 AND p.account_chain_id=$3`,
    [id, owner.address, owner.chainId],
  );
  if (!rows.length) return null;
  const decisions = await tx<DecisionRow[]>`
    SELECT actor,action,from_status,to_status,created_at
    FROM prigenfi_strategy_proposal_decisions WHERE proposal_id=${id} ORDER BY id`;
  const evidence = await tx<EvidenceRow[]>`
    SELECT step,chain_id,tx_hash,block_number::text,target_address,
      batch_id::text,created_at
    FROM prigenfi_strategy_proposal_evidence WHERE proposal_id=${id} ORDER BY id`;
  return ownerRecord(rows[0], decisions, evidence);
}

export async function getOwnerProposal(owner: ProposalOwner, id: string) {
  const sql = agentDb();
  return sql.begin(async (tx) => {
    await expireDue(tx, owner);
    return ownerProposalWithTrail(tx, owner, id);
  });
}

export type DecisionResult =
  | { status: "invalid" }
  | { status: "not_found" }
  | { status: "conflict" }
  | { status: "not_allowed"; current: ProposalStatus }
  | { status: "decided" | "replayed"; proposal: OwnerProposalRecord };

/**
 * Apply an owner decision. Repeating the same idempotency key with the same
 * action replays the earlier result; reusing it for another action conflicts.
 */
export async function decideOwnerProposal(
  owner: ProposalOwner,
  id: string,
  input: unknown,
): Promise<DecisionResult> {
  const parsed = ownerDecisionSchema.safeParse(input);
  if (!parsed.success) return { status: "invalid" };
  const { action, idempotencyKey } = parsed.data;
  const sql = agentDb();
  return sql.begin(async (tx): Promise<DecisionResult> => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${ownerLock(owner)}))`;
    await expireDue(tx, owner);
    const rows = await tx<{ status: ProposalStatus }[]>`
      SELECT status FROM prigenfi_strategy_proposals
      WHERE id=${id} AND owner_address=${owner.address}
        AND account_chain_id=${owner.chainId} FOR UPDATE`;
    if (!rows.length) return { status: "not_found" };
    const earlier = await tx<{ action: string }[]>`
      SELECT action FROM prigenfi_strategy_proposal_decisions
      WHERE proposal_id=${id} AND idempotency_key=${idempotencyKey}`;
    const past = {
      approve: "approved",
      reject: "rejected",
      withdraw: "withdrawn",
    }[action];
    if (earlier.length) {
      if (earlier[0].action !== past) return { status: "conflict" };
      const proposal = await ownerProposalWithTrail(tx, owner, id);
      return proposal
        ? { status: "replayed", proposal }
        : { status: "not_found" };
    }
    const next = nextProposalStatus(rows[0].status, action);
    if (!next) return { status: "not_allowed", current: rows[0].status };
    await tx`UPDATE prigenfi_strategy_proposals
      SET status=${next},decided_at=now()
      WHERE id=${id} AND status=${rows[0].status} AND expires_at>now()`;
    await tx`INSERT INTO prigenfi_strategy_proposal_decisions
      (proposal_id,actor,action,from_status,to_status,idempotency_key)
      VALUES (${id},'owner',${past},${rows[0].status},${next},${idempotencyKey})`;
    const proposal = await ownerProposalWithTrail(tx, owner, id);
    return proposal ? { status: "decided", proposal } : { status: "not_found" };
  });
}

export type EvidenceResult =
  | { status: "invalid" }
  | { status: "not_found" }
  | { status: "not_allowed"; reason: "NOT_A_DEPOSIT" | "NOT_APPROVED" }
  | { status: "conflict" }
  | { status: "unverifiable" }
  | { status: "rejected"; reason: EvidenceRejection }
  | { status: "linked" | "replayed"; proposal: OwnerProposalRecord };

/**
 * Link an owner-supplied Sepolia transaction to an APPROVED deposit proposal.
 * The receipt is fetched by the server (`fetchReceipt`) and verified against
 * the proposal's vault before anything is stored. Only public facts are
 * stored; no amount is read. Returns "unverifiable" when the receipt cannot be
 * fetched (unknown hash, pending tx, or RPC failure); nothing is stored then.
 */
export async function attachOwnerEvidence(
  owner: ProposalOwner,
  id: string,
  input: unknown,
  fetchReceipt: (txHash: Hex) => Promise<EvidenceReceipt | null>,
): Promise<EvidenceResult> {
  const parsed = ownerEvidenceSchema.safeParse(input);
  if (!parsed.success) return { status: "invalid" };
  const { txHash, step, idempotencyKey } = parsed.data;
  const sql = agentDb();
  const found = await sql<
    {
      kind: ProposalKind;
      status: ProposalStatus;
      proposal: StrategyProposalDraft;
      decided_at: Date | null;
    }[]
  >`
    SELECT kind,status,proposal,decided_at FROM prigenfi_strategy_proposals
    WHERE id=${id} AND owner_address=${owner.address}
      AND account_chain_id=${owner.chainId}`;
  if (!found.length) return { status: "not_found" };
  const row = found[0];
  if (
    row.kind !== "confidential-vault-deposit" ||
    row.proposal.kind !== row.kind
  )
    return { status: "not_allowed", reason: "NOT_A_DEPOSIT" };
  const replay = await sql<{ tx_hash: string; step: string }[]>`
    SELECT tx_hash,step FROM prigenfi_strategy_proposal_evidence
    WHERE proposal_id=${id} AND idempotency_key=${idempotencyKey}`;
  if (replay.length) {
    if (replay[0].tx_hash !== txHash || replay[0].step !== step)
      return { status: "conflict" };
    const proposal = await getOwnerProposal(owner, id);
    return proposal
      ? { status: "replayed", proposal }
      : { status: "not_found" };
  }
  if (row.status !== "approved" || !row.decided_at)
    return { status: "not_allowed", reason: "NOT_APPROVED" };
  // Evidence is Sepolia-only; refuse other chains before any RPC read.
  if (owner.chainId !== CONFIDENTIAL_VAULT_CHAIN_ID)
    return { status: "rejected", reason: "WRONG_CHAIN" };
  const vaultId = row.proposal.vaultId;
  const vault = PINNED_CONFIDENTIAL_VAULT_CATALOG.vaults.find(
    (v) => v.id === vaultId,
  );
  if (!vault) return { status: "not_allowed", reason: "NOT_A_DEPOSIT" };
  let receipt: EvidenceReceipt | null;
  try {
    receipt = await fetchReceipt(txHash);
  } catch {
    receipt = null;
  }
  if (!receipt) return { status: "unverifiable" };
  const verdict = verifyDepositEvidence({
    step,
    txHash,
    chainId: owner.chainId,
    owner: owner.address as Address,
    approvedAtSeconds: Math.floor(row.decided_at.getTime() / 1000),
    vault,
    receipt,
    router: PINNED_CONFIDENTIAL_VAULT_CATALOG.router,
  });
  if (!verdict.ok) return { status: "rejected", reason: verdict.reason };
  const e = verdict.evidence;
  return sql.begin(async (tx): Promise<EvidenceResult> => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${ownerLock(owner)}))`;
    const current = await tx<{ status: ProposalStatus }[]>`
      SELECT status FROM prigenfi_strategy_proposals WHERE id=${id} FOR UPDATE`;
    if (current[0]?.status !== "approved")
      return { status: "not_allowed", reason: "NOT_APPROVED" };
    const inserted = await tx`
      INSERT INTO prigenfi_strategy_proposal_evidence
        (proposal_id,step,chain_id,tx_hash,block_number,target_address,
         batch_id,idempotency_key)
      VALUES (${id},${e.step},${e.chainId},${e.txHash},
        ${e.blockNumber.toString()},${e.target.toLowerCase()},
        ${e.batchId === null ? null : e.batchId.toString()},${idempotencyKey})
      ON CONFLICT DO NOTHING RETURNING id`;
    if (!inserted.length) return { status: "conflict" };
    const proposal = await ownerProposalWithTrail(tx, owner, id);
    return proposal ? { status: "linked", proposal } : { status: "not_found" };
  });
}
