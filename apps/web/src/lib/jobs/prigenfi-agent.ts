import { createHash } from "node:crypto";
import { PINNED_CONFIDENTIAL_VAULT_CATALOG } from "@prigenfi/shared/confidential-vault-pinned";
import {
  type ConfidentialVaultLiveCheck,
  vaultStatusForPolicy,
} from "@prigenfi/shared/confidential-vault-status";
import type { MarketFeed } from "@prigenfi/shared/market-research";
import type { MandateRules } from "@prigenfi/shared/owner-mandate";
import {
  PEG_REFERENCE_TOKENS,
  type PegReference,
  pegReference,
  planRuntimeProposal,
  type RuntimeVaultHistory,
} from "@prigenfi/shared/runtime-agent";
import type { agentDb } from "../agent-accounts/db";
import { createAgentProposal } from "../agent-accounts/proposals";
import { KEEPER_LATE_SECONDS } from "./policy";

type Sql = ReturnType<typeof agentDb>;
export type RuntimeDeps = {
  sql: Sql;
  now: () => Date;
  vaultLiveCheck: () => Promise<ConfidentialVaultLiveCheck>;
  /** Public Ethereum pools of one token address. */
  tokenMarkets: (address: string) => Promise<MarketFeed>;
};

const OWNERS_PER_RUN = 100;

/** Same job and owner give the same key, so a retried job cannot duplicate. */
function idempotencyKey(jobKey: string, owner: string, chainId: number) {
  const hex = createHash("sha256")
    .update(`prigenfi-agent\n${jobKey}\n${owner}\n${chainId}`)
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * One run of PrigenFi's own agent for every owner who switched it on, has an
 * active mandate and is not paused. The plan is advisory: proposal creation
 * re-checks the switch, pause, mandate and policy under the owner's lock.
 */
export async function runPrigenfiAgent(deps: RuntimeDeps, jobKey: string) {
  const { sql } = deps;
  const owners = await sql<
    {
      owner_address: string;
      chain_id: number;
      agent_id: string;
      rules: MandateRules;
      expires_at: Date;
      waiting: boolean;
    }[]
  >`
    SELECT r.owner_address,r.chain_id,r.agent_id,m.rules,m.expires_at,
      EXISTS (SELECT 1 FROM prigenfi_strategy_proposals p
        WHERE p.agent_id=r.agent_id AND p.status='pending' AND p.expires_at>now()
      ) AS waiting
    FROM prigenfi_runtime_agents r
    JOIN prigenfi_owner_mandates m ON m.owner_address=r.owner_address
      AND m.chain_id=r.chain_id AND m.ended_at IS NULL AND m.expires_at>now()
    WHERE NOT EXISTS (SELECT 1 FROM prigenfi_owner_pauses s
      WHERE s.owner_address=r.owner_address AND s.chain_id=r.chain_id)
    ORDER BY r.last_run_at NULLS FIRST LIMIT ${OWNERS_PER_RUN}`;
  const save = (
    owner: { owner_address: string; chain_id: number },
    outcome: string,
    checks: { vaultId: string; result: string }[] = [],
  ) => sql`
    UPDATE prigenfi_runtime_agents SET last_run_at=${deps.now()},
      last_outcome=${outcome},last_checks=${sql.json(checks)}
    WHERE owner_address=${owner.owner_address} AND chain_id=${owner.chain_id}`;

  const ready: (typeof owners)[number][] = [];
  for (const owner of owners)
    if (owner.waiting) await save(owner, "waiting-for-owner");
    else ready.push(owner);
  if (!ready.length) return `owners=${owners.length},proposed=0`;

  const live = await deps.vaultLiveCheck();
  if (!("results" in live)) {
    for (const owner of ready) await save(owner, "vault-status-unavailable");
    return `unavailable:${live.reason}`;
  }
  const pegs: Record<string, PegReference | null> = {};
  for (const [asset, token] of Object.entries(PEG_REFERENCE_TOKENS))
    pegs[asset] = await deps
      .tokenMarkets(token.address)
      .then((feed) => pegReference(token, feed))
      .catch(() => null);

  let proposed = 0;
  for (const owner of ready) {
    const rows = await sql<
      {
        vault_id: string;
        last_at: number;
        rejected_at: number | null;
        open: boolean;
        late: boolean;
      }[]
    >`
      SELECT p.proposal->>'vaultId' AS vault_id,
        floor(extract(epoch FROM max(p.created_at)))::int AS last_at,
        floor(extract(epoch FROM max(p.decided_at)
          FILTER (WHERE p.status='rejected')))::int AS rejected_at,
        bool_or(p.status IN ('pending','approved') AND p.expires_at>now()) AS open,
        bool_or(EXISTS (
          SELECT 1 FROM prigenfi_strategy_proposal_evidence e
          JOIN prigenfi_evidence_reconciliation c ON c.evidence_id=e.id
          WHERE e.proposal_id=p.id AND e.step='deposit-join'
            AND c.batch_state IN ('pending','dispatched')
            AND c.block_timestamp<now()-make_interval(secs=>${KEEPER_LATE_SECONDS})
        )) AS late
      FROM prigenfi_strategy_proposals p
      WHERE p.owner_address=${owner.owner_address}
        AND p.account_chain_id=${owner.chain_id}
        AND p.kind='confidential-vault-deposit'
      GROUP BY 1`;
    const history = Object.fromEntries(
      rows.map((row): [string, RuntimeVaultHistory] => [
        row.vault_id,
        {
          lastProposalAt: row.last_at,
          lastRejectedAt: row.rejected_at,
          hasOpenProposal: row.open,
          keeperLate: row.late,
        },
      ]),
    );
    const nowSeconds = Math.floor(deps.now().getTime() / 1000);
    const plan = planRuntimeProposal({
      nowSeconds,
      mandate: {
        rules: owner.rules,
        expiresAt: owner.expires_at.toISOString(),
      },
      catalog: PINNED_CONFIDENTIAL_VAULT_CATALOG,
      live,
      pegs,
      history,
    });
    if (!plan.proposal || plan.proposal.kind !== "confidential-vault-deposit") {
      await save(owner, "no-eligible-vault", plan.checks);
      continue;
    }
    const outcome = await createAgentProposal(
      {
        agentId: owner.agent_id,
        ownerAddress: owner.owner_address,
        chainId: owner.chain_id,
        allowedMarkets: ["defi"],
      },
      {
        idempotencyKey: idempotencyKey(
          jobKey,
          owner.owner_address,
          owner.chain_id,
        ),
        proposal: plan.proposal,
      },
      {
        nowSeconds,
        vaultStatus: vaultStatusForPolicy(live, plan.proposal.vaultId),
        builtIn: true,
      },
    );
    const created =
      outcome.status === "created" || outcome.status === "existing";
    if (created) proposed++;
    await save(
      owner,
      created
        ? "proposed"
        : outcome.status === "full"
          ? "waiting-for-owner"
          : "not-accepted",
      plan.checks,
    );
  }
  return `owners=${owners.length},proposed=${proposed}`;
}
