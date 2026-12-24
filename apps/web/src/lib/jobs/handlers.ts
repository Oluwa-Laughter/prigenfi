import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { isIP } from "node:net";
import { createPublicClient, http, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { PINNED_CONFIDENTIAL_VAULT_CATALOG } from "@prigenfi/shared/confidential-vault-pinned";
import { CONFIDENTIAL_VAULT_CHAIN_ID } from "@prigenfi/shared/confidential-vaults";
import {
  type ConfidentialVaultLiveCheck,
  confidentialVaultRpcProblem,
  readConfidentialVaultLiveStatus,
} from "@prigenfi/shared/confidential-vault-status";
import {
  type MarketFeed,
  searchPublicMarkets,
} from "@prigenfi/shared/market-research";
import { MAX_RESEARCH_AGE_SECONDS } from "@prigenfi/shared/strategy-proposals";
import {
  type FinalityRule,
  type ReconcileClient,
  type ReconcileStatus,
  reconcileTransaction,
  SEPOLIA_FINALITY,
} from "@prigenfi/shared/tx-reconciliation";
import {
  readVaultBatchStates,
  type VaultBatchClient,
} from "@prigenfi/shared/vault-batch-status";
import { agentDb } from "../agent-accounts/db";
import { expireAllDue } from "../agent-accounts/proposals";
import { isPublicAddress } from "../agent-accounts/oauth-policy";
import { notify } from "./notifications";
import { runPrigenfiAgent } from "./prigenfi-agent";
import {
  EXPIRING_WINDOW_SECONDS,
  type JobKind,
  KEEPER_LATE_SECONDS,
  signWebhook,
  WEBHOOK_SIGNATURE_HEADER,
  validWebhookUrl,
} from "./policy";
import type { JobHandler, JobRow } from "./runner";
import { decryptWebhookSecret } from "./webhook-secret";

type Sql = ReturnType<typeof agentDb>;
export type ChainClient = ReconcileClient & VaultBatchClient;

/** Everything a handler touches outside Postgres, injectable for tests. */
export type JobDeps = {
  sql: Sql;
  now: () => Date;
  /** Sepolia reader, or null when the operator has not configured one. */
  chain: () => ChainClient | null;
  finality: FinalityRule;
  vaultLiveCheck: () => Promise<ConfidentialVaultLiveCheck>;
  tokenMarkets: (address: string) => Promise<MarketFeed>;
  /** POST and return the HTTP status; throws on transport failure. */
  postWebhook: (
    url: string,
    body: string,
    headers: Record<string, string>,
  ) => Promise<number>;
  operatorKey: string | undefined;
  appOrigin: string;
  keeperLateSeconds: number;
};

export function defaultJobDeps(
  env: Record<string, string | undefined> = process.env,
): JobDeps {
  const rpc = env.SEPOLIA_RPC_URL;
  const appOrigin = env.PRIGENFI_APP_ORIGIN ?? "https://invalid.example";
  let client: ChainClient | null | undefined;
  return {
    sql: agentDb(),
    now: () => new Date(),
    chain: () => {
      if (client !== undefined) return client;
      client =
        confidentialVaultRpcProblem(rpc) === null && rpc
          ? (createPublicClient({
              chain: sepolia,
              transport: http(rpc, { timeout: 8000, retryCount: 1 }),
            }) as unknown as ChainClient)
          : null;
      return client;
    },
    finality: SEPOLIA_FINALITY,
    vaultLiveCheck: () =>
      readConfidentialVaultLiveStatus(PINNED_CONFIDENTIAL_VAULT_CATALOG, rpc),
    tokenMarkets: (address) =>
      searchPublicMarkets({ chain: "ethereum", query: address }),
    postWebhook: (url, body, headers) =>
      postGuarded(url, body, headers, appOrigin),
    operatorKey: env.PRIGENFI_AUTH_PROOF_KEY,
    appOrigin,
    keeperLateSeconds: KEEPER_LATE_SECONDS,
  };
}

// ---------------------------------------------------------------- handlers

/** Expire due proposals (with audit rows) and raise proposal notifications. */
async function proposalSweep(deps: JobDeps) {
  const { sql } = deps;
  const swept = await expireAllDue(sql);
  const fresh = await sql<
    {
      id: string;
      owner_address: string;
      account_chain_id: number;
      kind: string;
      vault_id: string | null;
    }[]
  >`
    SELECT p.id,p.owner_address,p.account_chain_id,p.kind,p.proposal->>'vaultId' AS vault_id
    FROM prigenfi_strategy_proposals p
    WHERE p.status='pending' AND p.expires_at>now()
      AND p.created_at>now()-interval '7 days'
      AND NOT EXISTS (SELECT 1 FROM prigenfi_notifications n
        WHERE n.owner_address=p.owner_address AND n.chain_id=p.account_chain_id
          AND n.dedupe_key='proposal-new:'||p.id::text)
    LIMIT 200`;
  let created = 0;
  for (const p of fresh)
    if (
      await notify(sql, {
        owner: p.owner_address,
        chainId: p.account_chain_id,
        kind: "proposal-new",
        dedupeKey: `proposal-new:${p.id}`,
        payload: {
          proposalId: p.id,
          proposalKind: p.kind,
          vaultId: p.vault_id,
        },
      })
    )
      created++;
  const expiring = await sql<
    {
      id: string;
      owner_address: string;
      account_chain_id: number;
      status: string;
      expires_at: Date;
    }[]
  >`
    SELECT p.id,p.owner_address,p.account_chain_id,p.status,p.expires_at
    FROM prigenfi_strategy_proposals p
    WHERE p.status IN ('pending','approved') AND p.expires_at>now()
      AND p.expires_at<=now()+make_interval(secs=>${EXPIRING_WINDOW_SECONDS})
      -- Short-lived proposals (the PrigenFi agent's last 24 h) would count as
      -- "expiring" from birth; warn only once half the lifetime has passed.
      AND p.expires_at-now() <= (p.expires_at-p.created_at)/2
      AND NOT EXISTS (SELECT 1 FROM prigenfi_notifications n
        WHERE n.owner_address=p.owner_address AND n.chain_id=p.account_chain_id
          AND n.dedupe_key='approval-expiring:'||p.id::text||':'||p.status)
    LIMIT 200`;
  for (const p of expiring)
    if (
      await notify(sql, {
        owner: p.owner_address,
        chainId: p.account_chain_id,
        kind: "approval-expiring",
        dedupeKey: `approval-expiring:${p.id}:${p.status}`,
        payload: {
          proposalId: p.id,
          status: p.status,
          expiresAt: p.expires_at.toISOString(),
        },
      })
    )
      created++;
  await sql`DELETE FROM prigenfi_jobs
    WHERE status='succeeded' AND finished_at<now()-interval '7 days'`;
  return `swept=${swept},notified=${created}`;
}

type EvidenceRow = {
  id: string;
  step: string;
  tx_hash: Hex;
  batch_id: string | null;
  owner_address: string;
  account_chain_id: number;
  vault_id: string | null;
  status: ReconcileStatus | null;
  block_hash: Hex | null;
  block_timestamp: Date | null;
  batch_state: string | null;
};

/**
 * Reconcile linked Sepolia transactions: confirmations, finality, reorgs;
 * then the state of joined deposit batches (finalized, or keeper late).
 */
async function evidenceReconcile(deps: JobDeps) {
  const { sql } = deps;
  const client = deps.chain();
  if (!client) return "unavailable:SEPOLIA_RPC_NOT_CONFIGURED";
  const rows = await sql<EvidenceRow[]>`
    SELECT e.id::text AS id,e.step,e.tx_hash,e.batch_id::text AS batch_id,
      p.owner_address,p.account_chain_id,p.proposal->>'vaultId' AS vault_id,
      r.status,r.block_hash,r.block_timestamp,r.batch_state
    FROM prigenfi_strategy_proposal_evidence e
    JOIN prigenfi_strategy_proposals p ON p.id=e.proposal_id
    LEFT JOIN prigenfi_evidence_reconciliation r ON r.evidence_id=e.id
    WHERE e.chain_id=${CONFIDENTIAL_VAULT_CHAIN_ID} AND (
      r.evidence_id IS NULL
      OR r.final_at IS NULL
      OR (e.step='deposit-join' AND e.batch_id IS NOT NULL
          AND r.batch_state IS DISTINCT FROM 'finalized'
          AND r.batch_state IS DISTINCT FROM 'canceled'))
    ORDER BY r.checked_at NULLS FIRST,e.id LIMIT 50`;
  let reorgs = 0;
  let notified = 0;
  for (const row of rows) {
    const result = await reconcileTransaction(
      client,
      row.tx_hash,
      { status: row.status, blockHash: row.block_hash },
      deps.finality,
    );
    if (result.reorgDetected) reorgs++;
    await sql`
      INSERT INTO prigenfi_evidence_reconciliation
        (evidence_id,status,block_number,block_hash,block_timestamp,confirmations,
         reorg_count,checked_at,final_at)
      VALUES (${row.id},${result.status},${result.blockNumber?.toString() ?? null},
        ${result.blockHash},${result.blockTimestamp},${result.confirmations},
        ${result.reorgDetected ? 1 : 0},now(),${result.final ? deps.now() : null})
      ON CONFLICT (evidence_id) DO UPDATE SET
        status=EXCLUDED.status,block_number=EXCLUDED.block_number,
        block_hash=EXCLUDED.block_hash,
        block_timestamp=coalesce(EXCLUDED.block_timestamp,prigenfi_evidence_reconciliation.block_timestamp),
        confirmations=EXCLUDED.confirmations,
        reorg_count=prigenfi_evidence_reconciliation.reorg_count+${result.reorgDetected ? 1 : 0},
        checked_at=now(),
        final_at=CASE WHEN EXCLUDED.final_at IS NULL THEN NULL
          ELSE coalesce(prigenfi_evidence_reconciliation.final_at,EXCLUDED.final_at) END`;
    if (
      row.step !== "deposit-join" ||
      row.batch_id === null ||
      !row.vault_id ||
      (result.status !== "confirmed" && result.status !== "final")
    )
      continue;
    const status = await readVaultBatchStates(
      PINNED_CONFIDENTIAL_VAULT_CATALOG,
      [{ vaultId: row.vault_id, side: "deposit", batchId: row.batch_id }],
      client,
    );
    const state = status.batches[0]?.state ?? "unknown";
    await sql`
      UPDATE prigenfi_evidence_reconciliation SET batch_state=${state},batch_checked_at=now()
      WHERE evidence_id=${row.id}`;
    const base = {
      owner: row.owner_address,
      chainId: row.account_chain_id,
    };
    const payload = {
      vaultId: row.vault_id,
      batchId: row.batch_id,
      txHash: row.tx_hash,
    };
    if (state === "finalized" && row.batch_state !== "finalized") {
      if (
        await notify(sql, {
          ...base,
          kind: "batch-finalized",
          dedupeKey: `batch-finalized:${row.id}`,
          payload,
        })
      )
        notified++;
    } else if (
      (state === "pending" || state === "dispatched") &&
      result.blockTimestamp &&
      deps.now().getTime() - result.blockTimestamp.getTime() >
        deps.keeperLateSeconds * 1000
    ) {
      if (
        await notify(sql, {
          ...base,
          kind: "keeper-late",
          dedupeKey: `keeper-late:${row.id}`,
          payload: { ...payload, state },
        })
      )
        notified++;
    }
  }
  return `checked=${rows.length},reorgs=${reorgs},notified=${notified}`;
}

/** Record each pinned vault's deposit health; notify on a pause transition. */
async function vaultHealth(deps: JobDeps) {
  const { sql } = deps;
  const check = await deps.vaultLiveCheck();
  if (!("results" in check)) {
    await sql`
      UPDATE prigenfi_vault_health SET status='unavailable',checked_at=now()`;
    return `unavailable:${check.reason}`;
  }
  let notified = 0;
  for (const vault of check.results) {
    const deposit = vault.batchers.filter(
      (b) => b.direction === "deposit" && !b.retiredInRegistry,
    );
    const known = deposit.filter((b) => b.paused !== null || b.closed !== null);
    const paused = deposit.some((b) => b.paused === true || b.closed === true)
      ? true
      : known.length === deposit.length && deposit.length > 0
        ? false
        : null;
    const prior = await sql<
      { deposits_paused: boolean | null; paused_since: Date | null }[]
    >`
      SELECT deposits_paused,paused_since FROM prigenfi_vault_health WHERE vault_id=${vault.id}`;
    const wasPaused = prior[0]?.deposits_paused === true;
    const pausedSince =
      paused === true ? (wasPaused ? prior[0].paused_since : deps.now()) : null;
    await sql`
      INSERT INTO prigenfi_vault_health
        (vault_id,status,deposits_paused,block_number,paused_since,checked_at)
      VALUES (${vault.id},${vault.status},${paused},${check.blockNumber},${pausedSince},now())
      ON CONFLICT (vault_id) DO UPDATE SET status=EXCLUDED.status,
        deposits_paused=EXCLUDED.deposits_paused,block_number=EXCLUDED.block_number,
        paused_since=EXCLUDED.paused_since,checked_at=now()`;
    if (paused !== true || wasPaused || !pausedSince) continue;
    const owners = await sql<
      { owner_address: string; account_chain_id: number }[]
    >`
      SELECT DISTINCT p.owner_address,p.account_chain_id FROM prigenfi_strategy_proposals p
      WHERE p.kind='confidential-vault-deposit' AND p.proposal->>'vaultId'=${vault.id}
        AND (p.status IN ('pending','approved') OR EXISTS (
          SELECT 1 FROM prigenfi_strategy_proposal_evidence e
          WHERE e.proposal_id=p.id AND e.created_at>now()-interval '30 days'))`;
    for (const o of owners)
      if (
        await notify(sql, {
          owner: o.owner_address,
          chainId: o.account_chain_id,
          kind: "vault-paused",
          dedupeKey: `vault-paused:${vault.id}:${Math.floor(pausedSince.getTime() / 1000)}`,
          payload: { vaultId: vault.id, blockNumber: check.blockNumber },
        })
      )
        notified++;
  }
  return `vaults=${check.results.length},notified=${notified}`;
}

/** Flag open proposals whose newest research reference is older than 24 h. */
async function researchFreshness(deps: JobDeps) {
  const { sql } = deps;
  const rows = await sql<
    { id: string; refs: { observedAt?: string }[] | null }[]
  >`
    SELECT id,proposal->'researchReferences' AS refs FROM prigenfi_strategy_proposals
    WHERE status IN ('pending','approved') LIMIT 500`;
  let stale = 0;
  for (const row of rows) {
    const times = (row.refs ?? [])
      .map((r) => Date.parse(r.observedAt ?? ""))
      .filter((t) => Number.isFinite(t));
    if (!times.length) continue;
    const newest = new Date(Math.max(...times));
    const isStale =
      deps.now().getTime() - newest.getTime() > MAX_RESEARCH_AGE_SECONDS * 1000;
    if (isStale) stale++;
    await sql`
      INSERT INTO prigenfi_proposal_research_freshness (proposal_id,newest_observed_at,stale,checked_at)
      VALUES (${row.id},${newest},${isStale},now())
      ON CONFLICT (proposal_id) DO UPDATE SET newest_observed_at=EXCLUDED.newest_observed_at,
        stale=EXCLUDED.stale,checked_at=now()`;
  }
  return `checked=${rows.length},stale=${stale}`;
}

/** Deliver one notification to the owner's webhook, HMAC-signed. */
async function webhookDelivery(deps: JobDeps, job: JobRow) {
  const { sql } = deps;
  const id = String(job.payload.notificationId ?? "");
  if (!/^\d{1,18}$/.test(id)) throw new Error("INVALID_JOB_PAYLOAD");
  const rows = await sql<
    {
      id: string;
      owner_address: string;
      chain_id: number;
      kind: string;
      payload: Record<string, unknown>;
      created_at: Date;
      url: string;
      secret_ciphertext: string;
    }[]
  >`
    SELECT n.id::text AS id,n.owner_address,n.chain_id,n.kind,n.payload,n.created_at,
      w.url,w.secret_ciphertext
    FROM prigenfi_notifications n
    JOIN prigenfi_owner_webhooks w ON w.owner_address=n.owner_address AND w.chain_id=n.chain_id
    WHERE n.id=${id}`;
  const n = rows[0];
  if (!n) {
    await sql`UPDATE prigenfi_notifications SET webhook_status=NULL WHERE id=${id}`;
    return "skipped:NO_WEBHOOK";
  }
  if (!validWebhookUrl(n.url, deps.appOrigin))
    throw new Error("WEBHOOK_URL_INVALID");
  const secret = decryptWebhookSecret(
    n.secret_ciphertext,
    deps.operatorKey,
    n.owner_address,
    n.chain_id,
  );
  if (!secret) throw new Error("WEBHOOK_KEY_UNAVAILABLE");
  const body = JSON.stringify({
    id: `ntf_${n.id}`,
    kind: n.kind,
    createdAt: n.created_at.toISOString(),
    chainId: n.chain_id,
    payload: n.payload,
    amountsIncluded: false,
    executionAllowed: false,
  });
  const timestamp = Math.floor(deps.now().getTime() / 1000);
  const status = await deps.postWebhook(n.url, body, {
    "content-type": "application/json",
    "user-agent": "PrigenFi-Webhook/1",
    "x-prigenfi-event": n.kind,
    "x-prigenfi-delivery": `job_${job.id}`,
    [WEBHOOK_SIGNATURE_HEADER]: signWebhook(secret, body, timestamp),
  });
  if (status >= 200 && status < 300) {
    await sql`UPDATE prigenfi_notifications SET webhook_status='delivered' WHERE id=${id}`;
    await sql`UPDATE prigenfi_owner_webhooks SET last_delivery_at=now()
      WHERE owner_address=${n.owner_address} AND chain_id=${n.chain_id}`;
    return `delivered:${status}`;
  }
  await sql`UPDATE prigenfi_owner_webhooks SET last_failure_at=now()
    WHERE owner_address=${n.owner_address} AND chain_id=${n.chain_id}`;
  throw new Error(`WEBHOOK_HTTP_${Math.min(999, Math.max(0, status))}`);
}

export function jobHandlers(deps: JobDeps): Record<JobKind, JobHandler> {
  return {
    "proposal-sweep": () => proposalSweep(deps),
    "evidence-reconcile": () => evidenceReconcile(deps),
    "vault-health": () => vaultHealth(deps),
    "research-freshness": () => researchFreshness(deps),
    "webhook-delivery": (job) => webhookDelivery(deps, job),
    "prigenfi-agent": (job) => runPrigenfiAgent(deps, job.dedupe_key),
  };
}

/** Queue a delivery for each new notification of an owner with a webhook. */
export async function fanOutWebhooks(sql: Sql) {
  await sql`
    WITH pending AS (
      UPDATE prigenfi_notifications n SET webhook_status='queued'
      FROM prigenfi_owner_webhooks w
      WHERE n.webhook_status IS NULL AND w.owner_address=n.owner_address
        AND w.chain_id=n.chain_id AND n.created_at>=w.created_at
      RETURNING n.id
    )
    INSERT INTO prigenfi_jobs (kind,dedupe_key,payload,max_attempts)
    SELECT 'webhook-delivery','webhook:'||id::text,
      jsonb_build_object('notificationId',id::text),6
    FROM pending ON CONFLICT (dedupe_key) DO NOTHING`;
}

/** A dead webhook job marks its notification as failed for the owner to see. */
export async function onDeadJob(sql: Sql, job: JobRow) {
  if (job.kind !== "webhook-delivery") return;
  const id = String(job.payload.notificationId ?? "");
  if (/^\d{1,18}$/.test(id))
    await sql`UPDATE prigenfi_notifications SET webhook_status='failed' WHERE id=${id}`;
}

// ------------------------------------------------------- guarded webhook POST

/**
 * POST with SSRF guards: the resolved address must be public (checked at
 * connect time, so DNS rebinding cannot swap in a private one), except a
 * loopback URL that `validWebhookUrl` allowed for a localhost app. No
 * redirects are followed, 5 s timeout, response body discarded.
 */
function postGuarded(
  url: string,
  body: string,
  headers: Record<string, string>,
  appOrigin: string,
): Promise<number> {
  if (!validWebhookUrl(url, appOrigin))
    return Promise.reject(new Error("WEBHOOK_URL_INVALID"));
  const target = new URL(url);
  const loopbackAllowed = target.protocol === "http:";
  // An IP-literal host skips DNS lookup, so check it here.
  const literal = target.hostname.replace(/^\[|\]$/g, "");
  if (!loopbackAllowed && isIP(literal) && !isPublicAddress(literal))
    return Promise.reject(new Error("WEBHOOK_ADDRESS_NOT_PUBLIC"));
  const request = target.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = request(
      target,
      {
        method: "POST",
        headers: { ...headers, "content-length": Buffer.byteLength(body) },
        timeout: 5000,
        lookup: (hostname, options, callback) => {
          dnsLookup(hostname, { all: true }, (error, addresses) => {
            const list = addresses as LookupAddress[] | undefined;
            if (error || !list?.length)
              return callback(error ?? new Error("WEBHOOK_DNS"), "", 4);
            if (
              !loopbackAllowed &&
              !list.every((a) => isPublicAddress(a.address))
            )
              return callback(new Error("WEBHOOK_ADDRESS_NOT_PUBLIC"), "", 4);
            if ((options as { all?: boolean }).all)
              return (
                callback as unknown as (
                  e: Error | null,
                  a: LookupAddress[],
                ) => void
              )(null, list);
            callback(null, list[0].address, list[0].family);
          });
        },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on("timeout", () => req.destroy(new Error("WEBHOOK_TIMEOUT")));
    req.on("error", () => reject(new Error("WEBHOOK_UNREACHABLE")));
    req.end(body);
  });
}
