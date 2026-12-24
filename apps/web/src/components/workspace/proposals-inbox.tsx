"use client";

import { useCallback, useEffect, useState } from "react";
import { useConnection } from "wagmi";
import { CircleSlash, Inbox, LockKeyhole, ShieldCheck } from "lucide-react";

/**
 * Owner inbox for agent strategy proposals. Agents create proposals through
 * the owner's authenticated hosted MCP profile; the owner approves or rejects
 * them here. Approval records agreement only: nothing is signed or sent, and
 * no amount is ever asked for, stored or shown on this page.
 */

type Finding = { code: string; severity: string; detail: string };
type Reference = {
  source: string;
  url: string;
  observedAt: string;
  summary: string;
};
type Proposal = {
  id: string;
  kind: "research-only" | "confidential-vault-deposit";
  status: "pending" | "approved" | "rejected" | "expired" | "withdrawn";
  title: string;
  agent: { id: string; label: string; builtIn: boolean };
  provenance: {
    algorithm: string;
    fingerprint: string;
    verifiedAt: string;
  } | null;
  proposal: {
    rationale: string;
    researchReferences: Reference[];
    market?: string;
    vaultId?: string;
    sizingHint?: "small" | "medium";
    riskNotesAcknowledged?: string[];
  };
  policy: {
    findings: Finding[];
    vault: { id: string; name: string; confidentialAsset: string } | null;
    vaultStatus: {
      status: string;
      acceptsDeposits: boolean;
      blockNumber: string | null;
    } | null;
    riskNotes: string[];
  };
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
  approvalMeaning: string;
  ownerNextStep: string;
  decisions?: {
    actor: string;
    action: string;
    fromStatus: string | null;
    toStatus: string;
    at: string;
  }[];
  evidence?: {
    step: EvidenceStep;
    label: string;
    txHash: string;
    blockNumber: string;
    target: string;
    batchId: string | null;
    linkedAt: string;
  }[];
};
type EvidenceStep = "operator-grant" | "deposit-join" | "claim";
const EVIDENCE_STEPS: { value: EvidenceStep; label: string }[] = [
  { value: "operator-grant", label: "Let the deposit batcher take the asset" },
  { value: "deposit-join", label: "Join the deposit batch" },
  { value: "claim", label: "Claim vault shares" },
];
const EVIDENCE_ERROR: Record<string, string> = {
  INVALID_EVIDENCE: "Enter a full transaction hash (0x and 64 hex characters)",
  EVIDENCE_NOT_ALLOWED:
    "Transactions can be linked only to a deposit proposal you approved",
  EVIDENCE_CONFLICT: "This transaction is already linked to this proposal",
  RECEIPT_UNAVAILABLE:
    "The transaction was not found on Sepolia yet. Wait for it to be mined, then try again",
  SERVER_RPC_NOT_CONFIGURED:
    "This server cannot read Sepolia, so it cannot check the transaction",
  EVIDENCE_REJECTED:
    "The transaction does not match this step: it must succeed, come from your wallet after you approved, and reach this vault's contracts",
};
type Session =
  | { state: "loading" }
  | { state: "unavailable" }
  | { state: "signed-out" }
  | { state: "signed-in"; address: string; chainId: number };

const KIND_LABEL = {
  "research-only": "Research only",
  "confidential-vault-deposit": "Confidential vault deposit",
} as const;
const STATUS_LABEL = {
  pending: "Waiting for you",
  approved: "Approved by you",
  rejected: "Rejected",
  expired: "Expired",
  withdrawn: "Approval withdrawn",
} as const;
const SIZING_LABEL = {
  small: "Small: up to about 5% of your portfolio",
  medium: "Medium: up to about 15% of your portfolio",
} as const;
const RISK_LABEL: Record<string, string> = {
  KEEPER_DEPENDENT_SETTLEMENT:
    "Settlement waits for an off-chain keeper to process the batch.",
  OPERATOR_PAUSABLE_BATCHERS:
    "The batcher owner can pause or close deposits and redemptions.",
  THIRD_PARTY_CURATED_YIELD:
    "Yield comes from a vault run by a third-party curator, not PrigenFi.",
  TESTNET_ONLY: "Sepolia testnet only: unbacked test assets, no real yield.",
};
const DEPOSIT_NEXT_STEP =
  "You will sign the deposit yourself in your wallet; nothing has been sent.";

export const SESSION_CHANGED_EVENT = "prigenfi:session-changed";

async function request(url: string, method = "GET", body?: unknown) {
  const response = await fetch(url, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers:
      body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json()) as Record<string, unknown>;
  if (!response.ok)
    throw new Error(
      typeof data.error === "string" ? data.error : "REQUEST_FAILED",
    );
  return data;
}

export function expiryText(expiresAt: string, now: number) {
  const ms = Date.parse(expiresAt) - now;
  const when = new Date(expiresAt).toLocaleString();
  if (ms <= 0) return `Expired ${when}`;
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `Expires in ${Math.max(minutes, 1)} min (${when})`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `Expires in ${hours} h (${when})`;
  return `Expires in ${Math.round(hours / 24)} days (${when})`;
}

function newKey() {
  return crypto.randomUUID();
}

export function ProposalsInbox() {
  const wallet = useConnection();
  const [session, setSession] = useState<Session>({ state: "loading" });
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [selected, setSelected] = useState<Proposal | null>(null);
  const [busy, setBusy] = useState(false);
  const [evidenceStep, setEvidenceStep] =
    useState<EvidenceStep>("deposit-join");
  const [evidenceHash, setEvidenceHash] = useState("");
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState<{ id: string; text: string } | null>(
    null,
  );
  const [confirm, setConfirm] = useState<"approve" | "reject" | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    try {
      const res = await request("/api/auth/session");
      if (res.authenticated === true && typeof res.address === "string") {
        setSession({
          state: "signed-in",
          address: res.address,
          chainId: res.chainId as number,
        });
        const list = await request("/api/proposals");
        setProposals(
          Array.isArray(list.proposals) ? (list.proposals as Proposal[]) : [],
        );
      } else {
        setSession({ state: "signed-out" });
        setProposals(null);
        setSelected(null);
      }
      setNow(Date.now());
    } catch {
      setSession({ state: "unavailable" });
      setProposals(null);
      setSelected(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onChange = () => void refresh();
    window.addEventListener(SESSION_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(SESSION_CHANGED_EVENT, onChange);
  }, [refresh]);

  // Clear owner data immediately on wallet or chain change.
  const connectedAddress = wallet.address;
  const connectedChain = wallet.chainId;
  useEffect(() => {
    if (connectedAddress !== undefined || connectedChain !== undefined) {
      setSelected(null);
      setOutcome(null);
      setConfirm(null);
    }
  }, [connectedAddress, connectedChain]);

  const walletMatches =
    session.state === "signed-in" &&
    wallet.isConnected &&
    wallet.address?.toLowerCase() === session.address &&
    wallet.chainId === session.chainId;

  async function open(id: string) {
    setBusy(true);
    setError("");
    setConfirm(null);
    try {
      const res = await request("/api/proposals/" + encodeURIComponent(id));
      setSelected(res.proposal as Proposal);
      setNow(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : "PROPOSAL_UNAVAILABLE");
    } finally {
      setBusy(false);
    }
  }

  async function linkEvidence(step: EvidenceStep, txHash: string) {
    if (!selected || !walletMatches) return;
    setBusy(true);
    setError("");
    setOutcome(null);
    try {
      const res = await request(
        "/api/proposals/" + encodeURIComponent(selected.id) + "/evidence",
        "POST",
        { step, txHash: txHash.trim(), idempotencyKey: newKey() },
      );
      if (res.executionAllowed !== false || res.transactionSent !== false)
        throw new Error("UNEXPECTED_EVIDENCE_RESPONSE");
      setSelected(res.proposal as Proposal);
      setEvidenceHash("");
      setOutcome({
        id: selected.id,
        text: "Linked. PrigenFi checked the transaction on Sepolia and recorded its hash, block and contract. No amount is stored.",
      });
    } catch (e) {
      const code = e instanceof Error ? e.message : "EVIDENCE_FAILED";
      setError(EVIDENCE_ERROR[code] ?? code);
    } finally {
      setBusy(false);
    }
  }

  async function decide(action: "approve" | "reject" | "withdraw") {
    if (!selected || !walletMatches) return;
    setBusy(true);
    setError("");
    setOutcome(null);
    try {
      const res = await request(
        "/api/proposals/" + encodeURIComponent(selected.id) + "/decision",
        "POST",
        { action, idempotencyKey: newKey() },
      );
      if (
        res.executionAllowed !== false ||
        res.transactionSent !== false ||
        res.signatureRequested !== false
      )
        throw new Error("UNEXPECTED_DECISION_RESPONSE");
      const updated = res.proposal as Proposal;
      setSelected(updated);
      setOutcome({
        id: updated.id,
        text:
          action === "approve"
            ? updated.kind === "confidential-vault-deposit"
              ? `Approved. ${DEPOSIT_NEXT_STEP} PrigenFi does not build or send this deposit yet; when it does, you will choose the amount at that moment, in your wallet.`
              : "Approved. This records your agreement only. Nothing has been sent and there is nothing to sign."
            : action === "reject"
              ? "Rejected. The agent can see that you declined. Nothing has been sent."
              : "Approval withdrawn. Nothing has been sent.",
      });
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "DECISION_FAILED");
    } finally {
      setConfirm(null);
      setBusy(false);
    }
  }

  return (
    <section
      id="agent-proposals"
      className="agent-account-section proposals-inbox"
      aria-labelledby="proposals-inbox-heading"
    >
      <div className="ws-section-row">
        <div>
          <p className="ws-kicker">
            <Inbox size={15} /> Owner decisions
          </p>
          <h2 id="proposals-inbox-heading">Agent proposals</h2>
          <p>
            Your research agents can suggest a strategy. You decide. Approving
            records your agreement only: it is not a signature, not a
            transaction and not permission for an agent to move funds.
          </p>
        </div>
      </div>
      {session.state === "loading" && (
        <p role="status" className="agent-account-message">
          Checking for proposals…
        </p>
      )}
      {session.state === "unavailable" && (
        <div role="status" className="agent-account-message">
          <CircleSlash size={20} />
          <p>
            Proposals are unavailable. A secure database and wallet sign-in
            service must be configured first. No sample proposals are shown.
          </p>
        </div>
      )}
      {(session.state === "signed-out" ||
        (session.state === "signed-in" && !walletMatches)) && (
        <div className="agent-account-auth">
          <LockKeyhole size={23} />
          <div>
            <strong>
              {session.state === "signed-in"
                ? "This session belongs to another wallet or chain"
                : "Sign in with your wallet to see proposals"}
            </strong>
            <p>
              Use the sign-in above. Only the wallet that owns a research
              profile can see or decide its proposals.
            </p>
          </div>
        </div>
      )}
      {error && (
        <p className="agent-account-error" role="alert">
          {error.replaceAll("_", " ")}. Nothing was sent.
        </p>
      )}
      {walletMatches && proposals && (
        <div className="proposals-layout">
          <div className="proposals-list">
            <h3>
              Proposals <span>({proposals.length})</span>
            </h3>
            {!proposals.length ? (
              <p className="agent-account-empty">
                No proposals yet. A research agent connected through your hosted
                profile can send one with agent_strategy_propose.
              </p>
            ) : (
              <ul>
                {proposals.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="proposals-list-item"
                      aria-pressed={selected?.id === p.id}
                      disabled={busy}
                      onClick={() => void open(p.id)}
                    >
                      <strong>{p.title}</strong>
                      <span>
                        {KIND_LABEL[p.kind]} · {p.agent.label}
                      </span>
                      <span className="proposals-status" data-status={p.status}>
                        {STATUS_LABEL[p.status]}
                      </span>
                      <small>{expiryText(p.expiresAt, now)}</small>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {selected && (
            <article
              className="proposals-detail"
              aria-labelledby="proposal-detail-title"
              data-status={selected.status}
            >
              <p className="ws-kicker">{KIND_LABEL[selected.kind]}</p>
              <h3 id="proposal-detail-title">{selected.title}</h3>
              <p className="proposals-meta">
                From {selected.agent.label} ·{" "}
                <span
                  className="proposals-status"
                  data-status={selected.status}
                >
                  {STATUS_LABEL[selected.status]}
                </span>
              </p>
              <p className="proposals-expiry">
                {expiryText(selected.expiresAt, now)}
              </p>
              <p
                className="proposals-provenance"
                data-signed={
                  selected.provenance || selected.agent.builtIn
                    ? "true"
                    : "false"
                }
              >
                {selected.agent.builtIn
                  ? "Drafted by PrigenFi's own agent, inside your mandate. It follows fixed rules and cannot sign or move funds."
                  : selected.provenance
                    ? `Signed by your agent. PrigenFi verified its post-quantum signature (${selected.provenance.algorithm}, key ${selected.provenance.fingerprint.slice(0, 16)}…).`
                    : "Not signed. Anyone holding this agent's access key could have sent it. Add the agent's key in its profile to require signatures."}
              </p>
              <h4>Why the agent suggests it</h4>
              <p>{selected.proposal.rationale}</p>
              {selected.kind === "confidential-vault-deposit" && (
                <>
                  <h4>What it would do</h4>
                  <ul>
                    <li>
                      Vault: {selected.policy.vault?.name ?? "unknown"} (Sepolia
                      testnet)
                    </li>
                    <li>
                      Confidential asset:{" "}
                      {selected.policy.vault?.confidentialAsset ?? "unknown"}
                    </li>
                    <li>
                      Suggested size:{" "}
                      {selected.proposal.sizingHint
                        ? SIZING_LABEL[selected.proposal.sizingHint]
                        : "none"}
                      . The agent never sees or sets an amount.
                    </li>
                    <li>
                      Vault check when proposed:{" "}
                      {selected.policy.vaultStatus
                        ? `${selected.policy.vaultStatus.acceptsDeposits ? "deposit batch open" : "no open deposit batch"}${selected.policy.vaultStatus.blockNumber ? ` at block ${selected.policy.vaultStatus.blockNumber}` : ""}`
                        : "unavailable"}
                      . Check again before you sign anything.
                    </li>
                  </ul>
                  <h4>Risks you should know</h4>
                  <ul>
                    {(selected.proposal.riskNotesAcknowledged ?? []).map(
                      (code) => (
                        <li key={code}>{RISK_LABEL[code] ?? code}</li>
                      ),
                    )}
                  </ul>
                </>
              )}
              {selected.kind === "research-only" && (
                <p>
                  Research area: {selected.proposal.market ?? "unspecified"}
                </p>
              )}
              <h4>Sources the agent cites</h4>
              <ul className="proposals-references">
                {selected.proposal.researchReferences.map((r) => (
                  <li key={r.url + r.observedAt}>
                    <a href={r.url} target="_blank" rel="noopener noreferrer">
                      {r.source}
                    </a>{" "}
                    · observed {new Date(r.observedAt).toLocaleString()}
                    <br />
                    {r.summary}
                  </li>
                ))}
              </ul>
              <div className="proposals-meaning">
                <ShieldCheck size={18} aria-hidden="true" />
                <p>
                  {selected.approvalMeaning}{" "}
                  {selected.kind === "confidential-vault-deposit"
                    ? DEPOSIT_NEXT_STEP
                    : "Nothing has been sent."}
                </p>
              </div>
              {selected.status === "pending" &&
                Date.parse(selected.expiresAt) > now &&
                (confirm ? (
                  <div className="agent-account-actions">
                    <button
                      type="button"
                      className={
                        confirm === "approve"
                          ? "agent-account-primary"
                          : "agent-account-danger"
                      }
                      disabled={busy || !walletMatches}
                      onClick={() => void decide(confirm)}
                    >
                      {confirm === "approve"
                        ? "Confirm approval"
                        : "Confirm rejection"}
                    </button>
                    <button
                      type="button"
                      className="agent-account-secondary"
                      disabled={busy}
                      onClick={() => setConfirm(null)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="agent-account-actions">
                    <button
                      type="button"
                      className="agent-account-primary"
                      disabled={busy || !walletMatches}
                      onClick={() => setConfirm("approve")}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      className="agent-account-secondary"
                      disabled={busy || !walletMatches}
                      onClick={() => setConfirm("reject")}
                    >
                      Reject
                    </button>
                  </div>
                ))}
              {selected.status === "approved" && (
                <div className="agent-account-actions">
                  <button
                    type="button"
                    className="agent-account-secondary"
                    disabled={busy || !walletMatches}
                    onClick={() => void decide("withdraw")}
                  >
                    Withdraw approval
                  </button>
                </div>
              )}
              {outcome?.id === selected.id && (
                <p role="status" className="proposals-outcome">
                  {outcome.text}
                </p>
              )}
              {selected.kind === "confidential-vault-deposit" &&
                (selected.evidence?.length ?? 0) > 0 && (
                  <>
                    <h4>Linked transactions</h4>
                    <ol className="proposals-evidence">
                      {selected.evidence?.map((e) => (
                        <li key={e.txHash}>
                          {e.label}:{" "}
                          <code title={e.txHash}>
                            {e.txHash.slice(0, 10)}…{e.txHash.slice(-6)}
                          </code>{" "}
                          in Sepolia block {e.blockNumber}
                          {e.batchId !== null && `, batch ${e.batchId}`}
                        </li>
                      ))}
                    </ol>
                  </>
                )}
              {selected.kind === "confidential-vault-deposit" &&
                selected.status === "approved" && (
                  <form
                    className="agent-account-form proposals-evidence-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void linkEvidence(evidenceStep, evidenceHash);
                    }}
                  >
                    <p>
                      <a
                        className="ws-pill-button"
                        href={`/vaults?proposal=${encodeURIComponent(selected.id)}${selected.proposal.vaultId ? `&vault=${encodeURIComponent(selected.proposal.vaultId)}` : ""}`}
                      >
                        Deposit in the app
                      </a>{" "}
                      links the join and claim automatically. Or, after you sign
                      a deposit step in your own wallet elsewhere, link its
                      transaction here. PrigenFi checks it on Sepolia and keeps
                      only the hash, block and contract, never the amount.
                    </p>
                    <label>
                      Step{" "}
                      <select
                        value={evidenceStep}
                        onChange={(e) =>
                          setEvidenceStep(e.target.value as EvidenceStep)
                        }
                      >
                        {EVIDENCE_STEPS.map((step) => (
                          <option key={step.value} value={step.value}>
                            {step.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Transaction hash{" "}
                      <input
                        autoComplete="off"
                        spellCheck={false}
                        pattern="0x[0-9a-fA-F]{64}"
                        placeholder="0x…"
                        value={evidenceHash}
                        onChange={(e) => setEvidenceHash(e.target.value)}
                      />
                    </label>
                    <button
                      type="submit"
                      className="agent-account-secondary"
                      disabled={busy || !walletMatches || !evidenceHash}
                    >
                      Link transaction
                    </button>
                  </form>
                )}
              {selected.decisions && (
                <>
                  <h4>History</h4>
                  <ol className="proposals-history">
                    {selected.decisions.map((d) => (
                      <li key={`${d.at}-${d.action}`}>
                        {new Date(d.at).toLocaleString()}:{" "}
                        {d.actor === "owner"
                          ? "you"
                          : d.actor === "agent"
                            ? "agent"
                            : "system"}{" "}
                        {d.action}
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </article>
          )}
        </div>
      )}
    </section>
  );
}
