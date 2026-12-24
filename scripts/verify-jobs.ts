/**
 * Disposable Postgres + Anvil + Next.js integration for durable jobs,
 * chain reconciliation, notifications, webhooks and the owner activity feed.
 * Never run against a live user database, mainnet or real wallets.
 *
 * Chain and vault reads are injected fakes here (Sepolia is not available
 * in CI); the reorg path against a real node is covered by
 * tests/tx-reconciliation-local.test.ts. Webhooks go to a local receiver.
 */
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import {
  createWalletClient,
  decodeFunctionData,
  encodeFunctionResult,
  type Hex,
  http,
} from "viem";
import { foundry } from "viem/chains";

const base = process.env.AGENT_AUTH_TEST_URL;
const jobsSecret = process.env.PRIGENFI_JOBS_SECRET;
if (
  !base ||
  !/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(base) ||
  process.env.PRIGENFI_AUTH_CHAIN_ID !== "31337" ||
  !process.env.PRIGENFI_AUTH_PROOF_KEY ||
  !jobsSecret
)
  throw new Error(
    "Local Anvil, localhost, a test proof key and PRIGENFI_JOBS_SECRET are required",
  );

const { agentDb } = await import("../apps/web/src/lib/agent-accounts/db");
const runner = await import("../apps/web/src/lib/jobs/runner");
const handlers = await import("../apps/web/src/lib/jobs/handlers");
const { runWorkerTick } = await import("../apps/web/src/lib/jobs/worker");
const policy = await import("../apps/web/src/lib/jobs/policy");
const { vaultBatchReadAbi } =
  await import("../packages/shared/src/vault-batch-status");
const sql = agentDb();

const wallet = createWalletClient({
  chain: foundry,
  transport: http(process.env.LOCAL_RPC_URL ?? "http://127.0.0.1:8545"),
});
const accounts = await wallet.getAddresses();

type Json = { status: number; value: Record<string, unknown>; cookie: string };
async function api(
  path: string,
  method = "GET",
  body?: unknown,
  cookie = "",
  extra: Record<string, string> = {},
): Promise<Json> {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(cookie ? { cookie } : {}),
      origin: base!,
      ...extra,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: res.status,
    value: (await res.json()) as Record<string, unknown>,
    cookie: (res.headers.get("set-cookie") ?? "").split(";")[0],
  };
}
async function signedIn(address: (typeof accounts)[number]) {
  const challenge = await api("/api/auth/challenge", "POST", {
    address,
    chainId: 31337,
  });
  assert.equal(challenge.status, 200);
  const message = challenge.value.message as string;
  const signature = await wallet.signMessage({ account: address, message });
  const verified = await api("/api/auth/verify", "POST", {
    message,
    signature,
  });
  assert.equal(verified.status, 200);
  return verified.cookie;
}

const VAULT = "steakhouse_confidential_prime_usdc";
const BATCHER = "0xF66Fc55060DF981449Fa746e8F58bD003370bE28";
const A = accounts[3].toLowerCase();
const B = accounts[4].toLowerCase();
const cookieA = await signedIn(accounts[3]);
const cookieB = await signedIn(accounts[4]);

// ------------------------------------------------------------------ seeding
async function seedAgent(owner: string) {
  const rows = await sql<{ id: string }[]>`
    INSERT INTO prigenfi_research_agents
      (owner_address,chain_id,label,host,allowed_networks,allowed_markets,expires_at)
    VALUES (${owner},31337,'Jobs integration','claude','{ethereum}','{stablecoins}',
      now()+interval '1 day') RETURNING id`;
  return rows[0].id;
}
async function seedProposal(
  owner: string,
  agent: string,
  opts: {
    status: "pending" | "approved";
    expiresInSeconds: number;
    researchAgeSeconds?: number;
    vaultId?: string;
  },
) {
  const observedAt = new Date(
    Date.now() - (opts.researchAgeSeconds ?? 300) * 1000,
  ).toISOString();
  const proposal = {
    kind: "confidential-vault-deposit",
    chainId: 11155111,
    vaultId: opts.vaultId ?? VAULT,
    title: "Jobs integration proposal",
    rationale: "Integration fixture for the durable job runner suite.",
    researchReferences: [
      {
        source: "fixture",
        url: "https://example.com/r",
        observedAt,
        summary: "fixture reference",
      },
    ],
    publicFallback: false,
  };
  const created = new Date(Date.now() - 3600_000);
  const rows = await sql<{ id: string }[]>`
    INSERT INTO prigenfi_strategy_proposals
      (owner_address,account_chain_id,agent_id,idempotency_key,request_hash,kind,
       proposal,policy,status,created_at,expires_at,decided_at)
    VALUES (${owner},31337,${agent},${randomUUID()},${"a".repeat(64)},
      'confidential-vault-deposit',${sql.json(proposal)},${sql.json({})},
      ${opts.status},${created},
      ${new Date(Date.now() + opts.expiresInSeconds * 1000)},
      ${opts.status === "approved" ? created : null})
    RETURNING id`;
  const id = rows[0].id;
  await sql`INSERT INTO prigenfi_strategy_proposal_decisions
    (proposal_id,actor,action,from_status,to_status)
    VALUES (${id},'agent','proposed',NULL,'pending')`;
  if (opts.status === "approved")
    await sql`INSERT INTO prigenfi_strategy_proposal_decisions
      (proposal_id,actor,action,from_status,to_status)
      VALUES (${id},'owner','approved','pending','approved')`;
  return id;
}
async function seedEvidence(
  proposal: string,
  step: string,
  tx: Hex,
  batchId: string | null,
) {
  const rows = await sql<{ id: string }[]>`
    INSERT INTO prigenfi_strategy_proposal_evidence
      (proposal_id,step,chain_id,tx_hash,block_number,target_address,batch_id,idempotency_key)
    VALUES (${proposal},${step},11155111,${tx},100,${BATCHER.toLowerCase()},
      ${batchId},${randomUUID()}) RETURNING id::text AS id`;
  return rows[0].id;
}

const agentA = await seedAgent(A);
const agentB = await seedAgent(B);
const fakeJob = (kind: string, payload: Record<string, unknown> = {}) =>
  ({
    id: "0",
    kind,
    dedupe_key: "x",
    payload,
    attempts: 1,
    max_attempts: 3,
  }) as never;

// ------------------------------------------------- 1. runner semantics
// Idempotent enqueue and periodic scheduling.
const key = `research-freshness:test:${randomUUID()}`;
assert.ok(
  await runner.enqueueJob(sql, { kind: "research-freshness", dedupeKey: key }),
);
assert.equal(
  await runner.enqueueJob(sql, { kind: "research-freshness", dedupeKey: key }),
  null,
);
const at = new Date();
const first = await runner.schedulePeriodicJobs(sql, at);
assert.equal(
  await runner.schedulePeriodicJobs(sql, at),
  0,
  "periodic jobs are once per bucket",
);
assert.ok(first <= policy.PERIODIC_JOBS.length);
// Payload guard: in code and in the database.
await assert.rejects(
  runner.enqueueJob(sql, {
    kind: "webhook-delivery",
    dedupeKey: `bad:${randomUUID()}`,
    payload: { amount: "1" },
  }),
  /PAYLOAD_KEY_FORBIDDEN/,
);
await assert.rejects(
  sql`INSERT INTO prigenfi_jobs (kind,dedupe_key,payload)
    VALUES ('webhook-delivery',${`bad:${randomUUID()}`},'{"amount":1}')`,
);
await sql`DELETE FROM prigenfi_jobs`;

// Two workers, 40 jobs: each job claimed exactly once.
for (let i = 0; i < 40; i++)
  await runner.enqueueJob(sql, {
    kind: "research-freshness",
    dedupeKey: `concurrency:${i}`,
  });
const seen = new Map<string, string>();
async function drain(worker: string) {
  for (;;) {
    const jobs = await runner.claimJobs(sql, worker, 3);
    if (!jobs.length) return;
    for (const job of jobs) {
      assert.ok(!seen.has(job.id), `job ${job.id} claimed twice`);
      seen.set(job.id, worker);
      assert.ok(await runner.completeJob(sql, job.id, worker, "ok"));
    }
  }
}
await Promise.all([drain("worker-a"), drain("worker-b"), drain("worker-c")]);
assert.equal(seen.size, 40);
assert.ok(new Set(seen.values()).size >= 2, "work was shared between workers");
const done = await sql<{ n: number }[]>`
  SELECT count(*)::int AS n FROM prigenfi_jobs WHERE status='succeeded' AND attempts=1`;
assert.equal(done[0].n, 40);

// Retries with backoff, then dead-letter.
await sql`DELETE FROM prigenfi_jobs`;
await runner.enqueueJob(sql, {
  kind: "webhook-delivery",
  dedupeKey: "retry:1",
  maxAttempts: 3,
});
let dead = 0;
const failing = {
  workerId: "worker-retry",
  sql,
  handlers: Object.fromEntries(
    policy.JOB_KINDS.map((k) => [
      k,
      async () => {
        throw new Error(k === "webhook-delivery" ? "WEBHOOK_HTTP_500" : "SKIP");
      },
    ]),
  ) as never,
  onDead: async () => {
    dead++;
  },
};
await sql`DELETE FROM prigenfi_jobs WHERE dedupe_key<>'retry:1'`;
const claimOnlyRetry = async () => {
  await sql`UPDATE prigenfi_jobs SET run_after=now() WHERE dedupe_key='retry:1' AND status='queued'`;
  await sql`UPDATE prigenfi_jobs SET run_after=now()+interval '1 hour' WHERE dedupe_key<>'retry:1' AND status='queued'`;
  return runner.runJobTick({ ...failing, maxJobs: 1 });
};
let r = await claimOnlyRetry();
assert.equal(r.retried, 1);
let row = (
  await sql<
    { status: string; attempts: number; last_error: string; delay: number }[]
  >`
  SELECT status,attempts,last_error,extract(epoch FROM run_after-now())::int AS delay
  FROM prigenfi_jobs WHERE dedupe_key='retry:1'`
)[0];
assert.equal(row.status, "queued");
assert.equal(row.attempts, 1);
assert.equal(row.last_error, "WEBHOOK_HTTP_500");
assert.ok(
  row.delay >= 25 && row.delay <= 40,
  `first backoff ~30 s, got ${row.delay}`,
);
r = await claimOnlyRetry();
row = (
  await sql<(typeof row)[]>`
  SELECT status,attempts,last_error,extract(epoch FROM run_after-now())::int AS delay
  FROM prigenfi_jobs WHERE dedupe_key='retry:1'`
)[0];
assert.ok(
  row.delay >= 55 && row.delay <= 75,
  `second backoff ~60 s, got ${row.delay}`,
);
r = await claimOnlyRetry();
assert.equal(r.dead, 1);
assert.equal(dead, 1);
row = (
  await sql<(typeof row)[]>`
  SELECT status,attempts,last_error,0 AS delay FROM prigenfi_jobs WHERE dedupe_key='retry:1'`
)[0];
assert.equal(row.status, "dead");
assert.equal(row.attempts, 3);
// A dead job is never claimed again.
await sql`UPDATE prigenfi_jobs SET run_after=now()-interval '1 day'`;
assert.equal(
  (await runner.claimJobs(sql, "worker-x", 10)).filter(
    (j) => j.dedupe_key === "retry:1",
  ).length,
  0,
);

// Lease expiry: another worker reclaims; the first worker's late completion is refused.
await sql`DELETE FROM prigenfi_jobs`;
await runner.enqueueJob(sql, {
  kind: "research-freshness",
  dedupeKey: "lease:1",
  maxAttempts: 2,
});
const [leased] = await runner.claimJobs(sql, "worker-slow", 1);
assert.equal(leased.attempts, 1);
assert.equal(
  (await runner.claimJobs(sql, "worker-fast", 1)).length,
  0,
  "lease held",
);
await sql`UPDATE prigenfi_jobs SET locked_until=now()-interval '1 second' WHERE id=${leased.id}`;
const [reclaimed] = await runner.claimJobs(sql, "worker-fast", 1);
assert.equal(reclaimed.id, leased.id);
assert.equal(reclaimed.attempts, 2);
assert.equal(
  await runner.completeJob(sql, leased.id, "worker-slow", "late"),
  false,
);
assert.equal(await runner.failJob(sql, leased, "worker-slow", "LATE"), "lost");
// Its lease expires on the last attempt: dead-lettered, not retried.
await sql`UPDATE prigenfi_jobs SET locked_until=now()-interval '1 second' WHERE id=${leased.id}`;
assert.equal((await runner.claimJobs(sql, "worker-z", 1)).length, 0);
assert.equal(
  (
    await sql<{ status: string; last_error: string }[]>`
    SELECT status,last_error FROM prigenfi_jobs WHERE id=${leased.id}`
  )[0].last_error,
  "LEASE_EXPIRED",
);
await sql`DELETE FROM prigenfi_jobs`;

// ------------------------------------------------------ 2. handlers
const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const chainState = {
  head: 120n,
  finalized: 0n as bigint | null,
  receipts: new Map<string, { block: bigint; hash: Hex }>(),
  canonical: new Map<bigint, Hex>(),
  timestamp: BigInt(Math.floor(Date.now() / 1000) - 7 * 3600),
  batchState: 0, // pending
};
const fakeChain: import("../apps/web/src/lib/jobs/handlers").ChainClient = {
  getChainId: async () => 11155111,
  getBlockNumber: async () => chainState.head,
  getTransactionReceipt: async ({ hash }) => {
    const rec = chainState.receipts.get(hash);
    if (!rec)
      throw Object.assign(new Error("nf"), {
        name: "TransactionReceiptNotFoundError",
      });
    return { blockNumber: rec.block, blockHash: rec.hash, status: "success" };
  },
  getBlock: async (args) => {
    if ("blockTag" in args)
      return { number: chainState.finalized, hash: h(1), timestamp: 1n };
    const hash = chainState.canonical.get(args.blockNumber);
    if (!hash)
      throw Object.assign(new Error("nf"), { name: "BlockNotFoundError" });
    return { number: args.blockNumber, hash, timestamp: chainState.timestamp };
  },
  call: async ({ data }) => {
    const { functionName } = decodeFunctionData({
      abi: vaultBatchReadAbi,
      data,
    });
    return {
      data:
        functionName === "currentBatchId"
          ? encodeFunctionResult({
              abi: vaultBatchReadAbi,
              functionName,
              result: 50n,
            })
          : encodeFunctionResult({
              abi: vaultBatchReadAbi,
              functionName: "batchState",
              result: chainState.batchState,
            }),
    };
  },
};
let liveCheck: import("../packages/shared/src/confidential-vault-status").ConfidentialVaultLiveCheck =
  { status: "unavailable", reason: "SERVER_RPC_NOT_CONFIGURED" };
const deliveries: { headers: IncomingMessage["headers"]; body: string }[] = [];
let receiverStatus = 200;
const receiver = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    deliveries.push({ headers: req.headers, body });
    res.writeHead(receiverStatus).end();
  });
});
await new Promise<void>((resolve) => receiver.listen(0, "127.0.0.1", resolve));
const hookUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;

const realDeps = handlers.defaultJobDeps();
const deps = {
  ...realDeps,
  sql,
  chain: () => fakeChain,
  finality: { depth: 10, useFinalizedTag: true },
  vaultLiveCheck: async () => liveCheck,
};
const run = handlers.jobHandlers(deps);

// Other integration suites share this database in CI, so handler-wide counts
// include their rows; every assertion below is scoped to this suite's owners
// and rows.
const ownNotes = async (kind?: string) =>
  (
    await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM prigenfi_notifications
      WHERE owner_address IN (${A},${B}) AND (${kind ?? null}::text IS NULL OR kind=${kind ?? null})`
  )[0].n;
const RESULT = /^[a-z]+=\d+(,[a-z]+=\d+)*$/;

// Without a chain reader the reconciler reports unavailable and stores nothing.
assert.equal(
  await handlers
    .jobHandlers({ ...deps, chain: () => null })
    ["evidence-reconcile"](fakeJob("evidence-reconcile")),
  "unavailable:SEPOLIA_RPC_NOT_CONFIGURED",
);

// Proposal sweep: expiry with audit rows, new-proposal and expiring notifications.
const due = await seedProposal(A, agentA, {
  status: "approved",
  expiresInSeconds: 3600,
});
await sql`UPDATE prigenfi_strategy_proposals SET expires_at=now()-interval '1 second' WHERE id=${due}`;
const pendingA = await seedProposal(A, agentA, {
  status: "pending",
  expiresInSeconds: 3 * 86400,
});
const expiringA = await seedProposal(A, agentA, {
  status: "approved",
  expiresInSeconds: 3600,
  researchAgeSeconds: 2 * 86400,
});
const pendingB = await seedProposal(B, agentB, {
  status: "pending",
  expiresInSeconds: 3 * 86400,
  vaultId: "wintermute_usdc_prime",
});
assert.match(
  await run["proposal-sweep"](fakeJob("proposal-sweep")),
  /^swept=[1-9]\d*,notified=\d+$/,
);
assert.equal(
  await ownNotes(),
  3,
  "two new proposals and one expiring approval",
);
assert.equal(
  (
    await sql<
      { status: string }[]
    >`SELECT status FROM prigenfi_strategy_proposals WHERE id=${due}`
  )[0].status,
  "expired",
);
const trail = await sql<{ actor: string; action: string }[]>`
  SELECT actor,action FROM prigenfi_strategy_proposal_decisions WHERE proposal_id=${due} ORDER BY id`;
assert.deepEqual(trail.at(-1), { actor: "system", action: "expired" });
assert.match(await run["proposal-sweep"](fakeJob("proposal-sweep")), RESULT);
assert.equal(await ownNotes(), 3, "idempotent: no duplicate notifications");
const kinds = await sql<{ owner_address: string; kind: string }[]>`
  SELECT owner_address,kind FROM prigenfi_notifications ORDER BY id`;
assert.deepEqual(
  kinds
    .filter((k) => k.owner_address === A)
    .map((k) => k.kind)
    .sort(),
  ["approval-expiring", "proposal-new"],
);
assert.deepEqual(
  kinds.filter((k) => k.owner_address === B).map((k) => k.kind),
  ["proposal-new"],
);

// Research freshness flags the 2-day-old research.
assert.match(
  await run["research-freshness"](fakeJob("research-freshness")),
  RESULT,
);
const fresh = await sql<{ proposal_id: string; stale: boolean }[]>`
  SELECT proposal_id,stale FROM prigenfi_proposal_research_freshness
  WHERE proposal_id IN (${pendingA},${expiringA},${pendingB})`;
assert.equal(fresh.length, 3);
assert.deepEqual(
  fresh.filter((f) => f.stale).map((f) => f.proposal_id),
  [expiringA],
);
assert.equal(
  (
    await sql<{ stale: boolean }[]>`
    SELECT stale FROM prigenfi_proposal_research_freshness WHERE proposal_id=${expiringA}`
  )[0].stale,
  true,
);

// Evidence reconciliation: confirmations, finality, reorg, batch state.
const joinTx = h(0xa1);
const claimTx = h(0xa2);
const joinId = await seedEvidence(expiringA, "deposit-join", joinTx, "42");
const claimId = await seedEvidence(expiringA, "claim", claimTx, null);
chainState.receipts.set(joinTx, { block: 100n, hash: h(100) });
chainState.canonical.set(100n, h(100));
assert.match(
  await run["evidence-reconcile"](fakeJob("evidence-reconcile")),
  RESULT,
);
assert.equal(await ownNotes("keeper-late"), 1);
type Rec = {
  status: string;
  confirmations: number;
  reorg_count: number;
  batch_state: string | null;
  final_at: Date | null;
  block_hash: string | null;
};
const rec = async (id: string) =>
  (
    await sql<Rec[]>`
    SELECT status,confirmations,reorg_count,batch_state,final_at,block_hash
    FROM prigenfi_evidence_reconciliation WHERE evidence_id=${id}`
  )[0];
assert.deepEqual(
  { ...(await rec(joinId)), final_at: null },
  {
    status: "confirmed",
    confirmations: 21,
    reorg_count: 0,
    batch_state: "pending",
    final_at: null,
    block_hash: h(100),
  },
);
assert.equal(
  (await rec(claimId)).status,
  "missing",
  "an unseen transaction is missing, never assumed",
);
// Pending 7 h after the join block: keeper late, notified once.
assert.equal(
  (
    await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM prigenfi_notifications WHERE kind='keeper-late' AND owner_address=${A}`
  )[0].n,
  1,
);
// Reorg: the join moves to block 101 with a new hash.
chainState.canonical.set(100n, h(0xdead));
chainState.receipts.set(joinTx, { block: 101n, hash: h(101) });
chainState.canonical.set(101n, h(101));
assert.match(
  await run["evidence-reconcile"](fakeJob("evidence-reconcile")),
  /reorgs=[1-9]/,
);
assert.equal(await ownNotes("keeper-late"), 1, "keeper-late is not repeated");
assert.equal((await rec(joinId)).reorg_count, 1);
assert.equal((await rec(joinId)).block_hash, h(101));
// Finalized by the node's finalized tag; batch finalized: notified once.
chainState.finalized = 110n;
chainState.batchState = 2; // finalized
assert.match(
  await run["evidence-reconcile"](fakeJob("evidence-reconcile")),
  RESULT,
);
assert.equal(await ownNotes("batch-finalized"), 1);
const finalRec = await rec(joinId);
assert.equal(finalRec.status, "final");
assert.ok(finalRec.final_at);
assert.equal(finalRec.batch_state, "finalized");
// A final, finalized join is no longer re-read; the missing claim still is.
const checkedAt = async (id: string) =>
  (
    await sql<{ t: string }[]>`
      SELECT checked_at::text AS t FROM prigenfi_evidence_reconciliation WHERE evidence_id=${id}`
  )[0].t;
const [joinBefore, claimBefore] = [
  await checkedAt(joinId),
  await checkedAt(claimId),
];
assert.match(
  await run["evidence-reconcile"](fakeJob("evidence-reconcile")),
  RESULT,
);
assert.equal(await checkedAt(joinId), joinBefore, "final join not re-read");
assert.notEqual(await checkedAt(claimId), claimBefore, "missing claim re-read");
assert.equal(
  (
    await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM prigenfi_notifications
    WHERE kind='batch-finalized' AND owner_address IN (${A},${B})`
  )[0].n,
  1,
);

// Vault health: unavailable is recorded as unavailable; a pause notifies once.
assert.equal(
  await run["vault-health"](fakeJob("vault-health")),
  "unavailable:SERVER_RPC_NOT_CONFIGURED",
);
const batcherCheck = (paused: boolean) => ({
  key: "STEAKHOUSE_CONFIDENTIAL_PRIME_USDC_DEPOSIT_VAULT_BATCHER",
  direction: "deposit" as const,
  address: BATCHER as Hex,
  hasCode: true,
  vaultMatches: true,
  fromTokenMatches: true,
  toTokenMatches: true,
  paused,
  closed: false,
  currentBatchId: "50",
  minBatchAgeSeconds: "0",
  retiredInRegistry: false,
});
const check = (paused: boolean, block: string) => ({
  status: "consistent" as const,
  blockNumber: block,
  routerHasCode: true,
  checkedAt: new Date().toISOString(),
  results: [
    {
      id: VAULT,
      name: "Steakhouse",
      status: "consistent" as const,
      acceptsDeposits: !paused,
      vaultHasCode: true,
      vaultAssetMatches: true,
      batchers: [batcherCheck(paused)],
      findings: [],
      riskNotes: [],
      executionAllowed: false as const,
    },
  ],
});
liveCheck = check(false, "200");
assert.match(await run["vault-health"](fakeJob("vault-health")), /^vaults=1,/);
assert.equal(await ownNotes("vault-paused"), 0);
liveCheck = check(true, "201");
assert.match(await run["vault-health"](fakeJob("vault-health")), /^vaults=1,/);
assert.equal(await ownNotes("vault-paused"), 1);
liveCheck = check(true, "202");
assert.match(await run["vault-health"](fakeJob("vault-health")), /^vaults=1,/);
assert.equal(await ownNotes("vault-paused"), 1, "no repeat while paused");
const paused = await sql<{ owner_address: string }[]>`
  SELECT owner_address FROM prigenfi_notifications
  WHERE kind='vault-paused' AND owner_address IN (${A},${B})`;
assert.deepEqual(
  paused.map((p) => p.owner_address),
  [A],
  "only owners using that vault",
);

// ------------------------------------------- 3. owner routes and isolation
for (const path of [
  "/api/notifications",
  "/api/activity",
  "/api/activity/timeline",
  "/api/notifications/webhook",
])
  assert.equal(
    (await api(path, "GET", undefined, "")).status,
    401,
    `${path} needs a session`,
  );
const notesA = await api("/api/notifications", "GET", undefined, cookieA);
const notesB = await api("/api/notifications", "GET", undefined, cookieB);
assert.equal(notesA.status, 200);
const listA = notesA.value.notifications as { id: string; kind: string }[];
const listB = notesB.value.notifications as { id: string; kind: string }[];
assert.equal(listA.length, 5);
assert.equal(notesA.value.unread, 5);
assert.deepEqual(
  listB.map((n) => n.kind),
  ["proposal-new"],
);
assert.ok(!listB.some((n) => listA.some((a) => a.id === n.id)));
// B cannot mark A's notifications read; A can.
assert.equal(
  (
    await api(
      "/api/notifications",
      "POST",
      { ids: listA.map((n) => n.id) },
      cookieB,
    )
  ).value.marked,
  0,
);
assert.equal(
  (
    await api("/api/notifications", "POST", { ids: [listA[0].id] }, cookieA, {
      origin: "https://evil.example",
    })
  ).status,
  403,
);
assert.equal(
  (await api("/api/notifications", "POST", { ids: [listA[0].id] }, cookieA))
    .value.marked,
  1,
);
assert.equal(
  (await api("/api/notifications", "GET", undefined, cookieA)).value.unread,
  4,
);
assert.equal(
  (await api("/api/notifications", "POST", { all: true }, cookieA)).value
    .marked,
  4,
);
assert.equal(
  (await api("/api/notifications", "POST", { ids: ["x"] }, cookieA)).status,
  400,
);

const actA = await api("/api/activity", "GET", undefined, cookieA);
const actB = await api("/api/activity", "GET", undefined, cookieB);
const itemsA = actA.value.items as {
  type: string;
  proposalId: string;
  chainStatus?: string;
  reorgCount?: number;
  batchState?: string;
}[];
const itemsB = actB.value.items as { proposalId: string }[];
const join = itemsA.find(
  (i) => i.type === "transaction" && i.chainStatus === "final",
);
assert.ok(join, "reconciled join in A's feed");
assert.equal(join.reorgCount, 1);
assert.equal(join.batchState, "finalized");
assert.ok(
  itemsA.some((i) => i.type === "transaction" && i.chainStatus === "missing"),
);
assert.ok(itemsB.every((i) => i.proposalId === pendingB));
assert.ok(itemsA.every((i) => i.proposalId !== pendingB));

// Daily timeline: 30 UTC days, counts only, each owner sees only their own.
type Day = {
  date: string;
  proposed: number;
  approved: number;
  rejected: number;
  closed: number;
  linked: number;
};
const timeA = await api("/api/activity/timeline", "GET", undefined, cookieA);
const timeB = await api("/api/activity/timeline", "GET", undefined, cookieB);
assert.equal(timeA.status, 200);
assert.equal(timeA.value.amountsIncluded, false);
assert.equal(timeA.value.executionAllowed, false);
const daysA = timeA.value.days as Day[];
const daysB = timeB.value.days as Day[];
assert.equal(daysA.length, 30);
assert.equal(daysA.at(-1)?.date, new Date().toISOString().slice(0, 10));
for (const d of daysA)
  assert.deepEqual(
    Object.keys(d).sort(),
    ["approved", "closed", "date", "linked", "proposed", "rejected"],
    "timeline carries counts only",
  );
const sum = (days: Day[], k: keyof Omit<Day, "date">) =>
  days.reduce((n, d) => n + d[k], 0);
const recentA = itemsA.filter(
  (i) =>
    Date.now() - Date.parse((i as { at?: string }).at ?? "") < 29 * 86_400_000,
);
assert.equal(
  sum(daysA, "linked"),
  recentA.filter((i) => i.type === "transaction").length,
  "linked count matches A's feed",
);
assert.equal(
  sum(daysB, "proposed"),
  new Set(itemsB.map((i) => i.proposalId)).size,
  "B sees only B's proposals",
);
assert.equal(sum(daysB, "linked"), 0);
const summaryA = actA.value.summary as {
  proposals: { pending: number; approved: number; expiring: number };
  transactions: { linked: number; final: number; needsAttention: number };
  pausedVaults: { vaultId: string }[];
  staleResearchProposals: number;
};
assert.deepEqual(summaryA.proposals, { pending: 1, approved: 1, expiring: 1 });
assert.deepEqual(
  [
    summaryA.transactions.linked,
    summaryA.transactions.final,
    summaryA.transactions.needsAttention,
  ],
  [2, 1, 1],
);
assert.deepEqual(
  summaryA.pausedVaults.map((v) => v.vaultId),
  [VAULT],
);
assert.equal(summaryA.staleResearchProposals, 1);
assert.deepEqual((actB.value.summary as typeof summaryA).pausedVaults, []);

// ---------------------------------------------------------- 4. webhooks
assert.equal(
  (
    await api(
      "/api/notifications/webhook",
      "PUT",
      { url: "http://example.com/x" },
      cookieA,
    )
  ).status,
  400,
);
assert.equal(
  (
    await api("/api/notifications/webhook", "PUT", { url: hookUrl }, cookieA, {
      origin: "https://evil.example",
    })
  ).status,
  403,
);
const put = await api(
  "/api/notifications/webhook",
  "PUT",
  { url: hookUrl },
  cookieA,
);
assert.equal(put.status, 200);
const secret = put.value.secret as string;
assert.match(secret, /^pfw_[0-9a-f]{64}$/);
const shown = await api(
  "/api/notifications/webhook",
  "GET",
  undefined,
  cookieA,
);
assert.ok(
  !JSON.stringify(shown.value).includes(secret.slice(4)),
  "secret shown once only",
);
assert.equal((shown.value.webhook as { url: string }).url, hookUrl);
assert.equal(
  (await api("/api/notifications/webhook", "GET", undefined, cookieB)).value
    .webhook,
  null,
);
const stored = await sql<
  { secret_ciphertext: string }[]
>`SELECT secret_ciphertext FROM prigenfi_owner_webhooks`;
assert.ok(
  !stored[0].secret_ciphertext.includes(secret.slice(4)),
  "stored encrypted",
);

// Only notifications created after registration are delivered.
const newProposal = await seedProposal(A, agentA, {
  status: "pending",
  expiresInSeconds: 3 * 86400,
});
await run["proposal-sweep"](fakeJob("proposal-sweep"));
await sql`DELETE FROM prigenfi_jobs`;
let tick = await runWorkerTick("worker-hooks", { deps, maxJobs: 20 });
assert.ok(tick.succeeded >= 1);
assert.equal(deliveries.length, 1, "one delivery for the one new notification");
const d = deliveries[0];
assert.equal(d.headers["x-prigenfi-event"], "proposal-new");
assert.ok(
  policy.verifyWebhookSignature(
    secret,
    d.body,
    String(d.headers[policy.WEBHOOK_SIGNATURE_HEADER]),
    Math.floor(Date.now() / 1000),
  ),
  "HMAC verifies with the secret shown once",
);
const delivered = JSON.parse(d.body) as Record<string, unknown>;
assert.equal(
  (delivered.payload as { proposalId: string }).proposalId,
  newProposal,
);
assert.equal(delivered.amountsIncluded, false);
policy.assertNoAmountKeys(delivered);
// Same tick again: nothing redelivered.
tick = await runWorkerTick("worker-hooks", { deps, maxJobs: 20 });
assert.equal(deliveries.length, 1, "idempotent delivery");

// A failing receiver: retries with backoff, then dead-letter marks it failed.
receiverStatus = 500;
const failingProposal = await seedProposal(A, agentA, {
  status: "pending",
  expiresInSeconds: 3 * 86400,
});
await run["proposal-sweep"](fakeJob("proposal-sweep"));
for (let i = 0; i < 6; i++) {
  await sql`UPDATE prigenfi_jobs SET run_after=now() WHERE status='queued'`;
  await runWorkerTick("worker-hooks", { deps, maxJobs: 20 });
}
const failedNote = await sql<{ webhook_status: string }[]>`
  SELECT webhook_status FROM prigenfi_notifications WHERE payload->>'proposalId'=${failingProposal}`;
assert.equal(failedNote[0].webhook_status, "failed");
assert.equal(deliveries.length, 7, "1 delivered + 6 attempts");
const deadJob = await sql<
  { status: string; attempts: number; last_error: string }[]
>`
  SELECT status,attempts,last_error FROM prigenfi_jobs WHERE kind='webhook-delivery' AND status='dead'`;
assert.deepEqual(deadJob[0], {
  status: "dead",
  attempts: 6,
  last_error: "WEBHOOK_HTTP_500",
});
assert.equal(
  (await api("/api/notifications/webhook", "DELETE", undefined, cookieA)).value
    .removed,
  true,
);
receiver.close();

// --------------------------------------------------- 5. cron HTTP trigger
// Fresh periodic buckets, so the server runs them with its own (real) deps.
await sql`DELETE FROM prigenfi_jobs WHERE kind<>'webhook-delivery'`;
assert.equal((await api("/api/jobs/run", "GET")).status, 401);
assert.equal(
  (
    await api("/api/jobs/run", "GET", undefined, "", {
      authorization: "Bearer wrong",
    })
  ).status,
  401,
);
const cron = await api("/api/jobs/run", "GET", undefined, "", {
  authorization: `Bearer ${jobsSecret}`,
});
assert.equal(cron.status, 200);
assert.equal(cron.value.executionAllowed, false);
assert.deepEqual(Object.keys(cron.value.report as object).sort(), [
  "claimed",
  "dead",
  "lost",
  "retried",
  "scheduled",
  "succeeded",
]);
// The server has no Sepolia RPC in CI: its reconciler says so instead of guessing.
const serverRuns = await sql<{ kind: string; result: string | null }[]>`
  SELECT kind,result FROM prigenfi_jobs WHERE locked_by IS NULL AND status='succeeded'
    AND kind IN ('evidence-reconcile','vault-health') ORDER BY id DESC LIMIT 2`;
for (const s of serverRuns) assert.match(s.result ?? "", /^unavailable:/);

// No amount ever stored in notifications or jobs.
const allText = JSON.stringify(
  await sql`SELECT payload FROM prigenfi_notifications UNION ALL SELECT payload FROM prigenfi_jobs`,
);
assert.ok(!/"(amount|amounts|value|calldata|data)"\s*:/.test(allText));

// Approved 1 h ago and open 23 h more (like the PrigenFi agent's 24 h
// proposals): inside the 24 h window, but less than half its lifetime has
// passed, so no "expiring" warning yet.
const youngApproval = await seedProposal(B, agentB, {
  status: "approved",
  expiresInSeconds: 23 * 3600,
  vaultId: "wintermute_usdc_prime",
});
const expiringBefore = await ownNotes("approval-expiring");
assert.match(await run["proposal-sweep"](fakeJob("proposal-sweep")), RESULT);
assert.equal(
  await ownNotes("approval-expiring"),
  expiringBefore,
  "a 24 h proposal is not 'expiring' one hour in",
);
assert.equal(
  (
    await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM prigenfi_notifications
      WHERE dedupe_key LIKE ${"approval-expiring:" + youngApproval + ":%"}`
  )[0].n,
  0,
);

await sql.end();
process.stdout.write(
  "PASS: durable jobs (idempotent enqueue, three concurrent workers with SKIP LOCKED, exponential backoff, dead-letter, lease expiry and lost-lease refusal), proposal expiry sweep with audit rows, research freshness, evidence reconciliation (confirmations, finalized tag, reorg, batch finalized, keeper late), vault pause transitions, notification center and activity feed with two-owner isolation, HMAC webhooks shown-once secret with retries and dead-letter, cron trigger auth. No amounts stored or sent.\n",
);
process.exit(0);
