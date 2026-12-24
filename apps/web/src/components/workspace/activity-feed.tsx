"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Bell,
  CheckCheck,
  History,
  RefreshCw,
  Webhook,
} from "lucide-react";
import { useConnection } from "wagmi";
import { type OwnerPhase, useOwnerJson } from "./use-owner-json";
import { vaultName } from "@/lib/vault-names";

type ChainStatus =
  "unchecked" | "missing" | "reorged" | "failed" | "confirmed" | "final";
type Item =
  | {
      type: "control";
      at: string;
      action: keyof typeof CONTROL;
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
      chainStatus: ChainStatus;
      confirmations: number;
      reorgCount: number;
      batchId: string | null;
      batchState: string | null;
      checkedAt: string | null;
    };
type Activity = {
  owner: { address: string; chainId: number };
  items: Item[];
};
type Notifications = {
  owner: { address: string; chainId: number };
  unread: number;
  notifications: {
    id: string;
    kind: string;
    title: string;
    payload: Record<string, string | null>;
    createdAt: string;
    read: boolean;
    webhook: "queued" | "delivered" | "failed" | null;
  }[];
};

const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
const short = (value: string) => `${value.slice(0, 10)}…${value.slice(-6)}`;

const ACTION: Record<string, string> = {
  proposed: "Agent proposed",
  approved: "You approved",
  rejected: "You rejected",
  withdrawn: "You withdrew approval for",
  expired: "Expired:",
};
const CONTROL = {
  paused: "You paused all agents",
  resumed: "You resumed your agents",
  "mandate-set": "You set your agent mandate",
  "mandate-removed": "You removed your agent mandate",
  "agent-started": "You started the PrigenFi agent",
  "agent-stopped": "The PrigenFi agent was switched off",
} as const;
const STEP: Record<string, string> = {
  "operator-grant": "Operator grant",
  "deposit-join": "Deposit join",
  claim: "Claim",
};
function chainLabel(item: Extract<Item, { type: "transaction" }>) {
  switch (item.chainStatus) {
    case "unchecked":
      return "Not checked yet by the reconciler";
    case "missing":
      return "Not found in a canonical block";
    case "reorged":
      return "Dropped by a chain reorganization; waiting for re-inclusion";
    case "failed":
      return "Reverted on chain";
    case "confirmed":
      return `${item.confirmations} confirmation${item.confirmations === 1 ? "" : "s"}, not final yet`;
    case "final":
      return "Final";
  }
}

function OwnerGate({ phase, what }: { phase: OwnerPhase; what: string }) {
  return (
    <div className="ws-owner-empty" role="status">
      <div className="ws-owner-empty-symbol">
        <History size={22} />
      </div>
      <div>
        <strong>
          {phase === "connect"
            ? `Connect a wallet to see your ${what}`
            : phase === "loading"
              ? `Loading your ${what}…`
              : phase === "sign-in"
                ? `Sign in to see your ${what}`
                : `Your ${what} is unavailable right now`}
        </strong>
        <p>
          {phase === "sign-in"
            ? "A wallet connection alone is not a session. Sign in through My agents."
            : phase === "unavailable"
              ? "The account database may not be configured on this deployment. Nothing is shown in its place."
              : "Only records of the signed-in wallet are shown."}
        </p>
        {phase === "sign-in" && (
          <Link href="/agents" className="ws-text-link">
            Open wallet sign-in <ArrowUpRight size={15} />
          </Link>
        )}
      </div>
    </div>
  );
}

export function NotificationCenter() {
  const { phase, data, reload } =
    useOwnerJson<Notifications>("/api/notifications");
  const [busy, setBusy] = useState(false);
  async function markAll() {
    setBusy(true);
    try {
      await fetch("/api/notifications", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
    } finally {
      setBusy(false);
      reload();
    }
  }
  return (
    <section
      className="activity-panel"
      aria-labelledby="notifications-heading"
      data-notifications={data ? "ready" : phase}
    >
      <div className="activity-panel-head">
        <h2 id="notifications-heading">
          <Bell size={18} aria-hidden="true" /> Notifications
          {data && data.unread > 0 && (
            <span className="activity-badge">{data.unread} unread</span>
          )}
        </h2>
        {data && (
          <div className="activity-panel-actions">
            <button
              type="button"
              onClick={reload}
              className="ws-overview-refresh"
            >
              <RefreshCw size={15} /> Refresh
            </button>
            {data.unread > 0 && (
              <button
                type="button"
                className="ws-overview-refresh"
                disabled={busy}
                onClick={markAll}
              >
                <CheckCheck size={15} /> Mark all read
              </button>
            )}
          </div>
        )}
      </div>
      {!data ? (
        <OwnerGate phase={phase} what="notifications" />
      ) : data.notifications.length === 0 ? (
        <p className="activity-empty">
          No notifications yet. New proposals, expiring approvals, finalized
          batches, late keepers and paused vaults appear here.
        </p>
      ) : (
        <ul className="activity-list">
          {data.notifications.map((n) => (
            <li key={n.id} className={n.read ? "is-read" : "is-unread"}>
              <span className="activity-when">{time(n.createdAt)}</span>
              <strong>{n.title}</strong>
              <span className="activity-detail">
                {n.payload.vaultId ? vaultName(n.payload.vaultId) : null}
                {n.payload.batchId ? ` · batch ${n.payload.batchId}` : null}
                {n.payload.proposalId ? (
                  <>
                    {" "}
                    <Link href="/agents">
                      Proposal {n.payload.proposalId.slice(0, 8)}
                    </Link>
                  </>
                ) : null}
                {n.webhook ? ` · webhook ${n.webhook}` : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type WebhookState = {
  owner: { address: string; chainId: number };
  available: boolean;
  webhook: {
    url: string;
    createdAt: string;
    lastDeliveryAt: string | null;
    lastFailureAt: string | null;
  } | null;
  signing: { header: string; scheme: string; toleranceSeconds: number };
  email: { available: false; reason: string };
};

export function WebhookSettings() {
  const wallet = useConnection();
  const [state, setState] = useState<WebhookState | null>(null);
  const [status, setStatus] = useState<
    "loading" | "sign-in" | "unavailable" | "ready"
  >("loading");
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    void revision;
    // Re-read when the connected wallet changes.
    void wallet.address;
    void wallet.chainId;
    const controller = new AbortController();
    fetch("/api/notifications/webhook", {
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (res.status === 401) return setStatus("sign-in");
        if (!res.ok) return setStatus("unavailable");
        setState((await res.json()) as WebhookState);
        setStatus("ready");
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("unavailable");
      });
    return () => controller.abort();
  }, [revision, wallet.address, wallet.chainId]);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const res = await fetch("/api/notifications/webhook", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    }).catch(() => null);
    if (!res?.ok) {
      setError(
        res?.status === 400
          ? "Use an https URL without credentials."
          : "The webhook could not be saved. Nothing changed.",
      );
      return;
    }
    const body = (await res.json()) as { secret: string };
    setSecret(body.secret);
    setUrl("");
    setRevision((r) => r + 1);
  }
  async function remove() {
    await fetch("/api/notifications/webhook", {
      method: "DELETE",
      credentials: "same-origin",
    }).catch(() => null);
    setSecret(null);
    setRevision((r) => r + 1);
  }
  if (
    status !== "ready" ||
    !state ||
    state.owner.address.toLowerCase() !== wallet.address?.toLowerCase() ||
    state.owner.chainId !== wallet.chainId
  )
    return null;
  return (
    <section className="activity-panel" aria-labelledby="webhook-heading">
      <div className="activity-panel-head">
        <h2 id="webhook-heading">
          <Webhook size={18} aria-hidden="true" /> Webhook
        </h2>
      </div>
      {!state.available ? (
        <p className="activity-empty">
          Webhooks are unavailable on this deployment (no operator encryption
          key is configured).
        </p>
      ) : (
        <>
          <p className="activity-note">
            Each notification is POSTed as JSON (identifiers and states only, no
            amounts) and signed with HMAC-SHA256 in the{" "}
            <code>{state.signing.header}</code> header:{" "}
            <code>{state.signing.scheme}</code>. Reject timestamps older than{" "}
            {state.signing.toleranceSeconds / 60} minutes.
          </p>
          {state.webhook && (
            <p className="activity-note" data-webhook="configured">
              Sending to <code>{state.webhook.url}</code>
              {state.webhook.lastDeliveryAt
                ? ` · last delivered ${time(state.webhook.lastDeliveryAt)}`
                : " · nothing delivered yet"}
              {state.webhook.lastFailureAt
                ? ` · last failure ${time(state.webhook.lastFailureAt)}`
                : null}{" "}
              <button type="button" className="ws-text-link" onClick={remove}>
                Remove
              </button>
            </p>
          )}
          {secret && (
            <div className="activity-secret" role="status">
              <strong>Signing secret, shown once:</strong>
              <code>{secret}</code>
              <span>
                Store it now. PrigenFi keeps it only encrypted and cannot show
                it again.
              </span>
            </div>
          )}
          <form className="activity-webhook-form" onSubmit={save}>
            <label htmlFor="webhook-url">
              {state.webhook
                ? "Replace URL (rotates the secret)"
                : "Webhook URL"}
            </label>
            <input
              id="webhook-url"
              type="url"
              inputMode="url"
              required
              placeholder="https://example.com/prigenfi"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            <button type="submit" className="ws-pill-button">
              Save webhook
            </button>
          </form>
          {error && (
            <p role="alert" className="activity-error">
              {error}
            </p>
          )}
        </>
      )}
      <p className="activity-note" data-email="unavailable">
        Email notifications are unavailable: no email provider is configured.
      </p>
    </section>
  );
}

export function ActivityFeed() {
  const { phase, data, reload } = useOwnerJson<Activity>("/api/activity");
  return (
    <section
      className="activity-panel"
      aria-labelledby="activity-heading"
      data-activity-feed={data ? "ready" : phase}
    >
      <div className="activity-panel-head">
        <h2 id="activity-heading">
          <History size={18} aria-hidden="true" /> Activity
        </h2>
        {data && (
          <button
            type="button"
            onClick={reload}
            className="ws-overview-refresh"
          >
            <RefreshCw size={15} /> Refresh
          </button>
        )}
      </div>
      {!data ? (
        <OwnerGate phase={phase} what="activity" />
      ) : data.items.length === 0 ? (
        <p className="activity-empty">
          No activity yet. Proposal decisions and the transactions you link to
          approved proposals appear here, with their chain status.
        </p>
      ) : (
        <ul className="activity-list">
          {data.items.map((item) =>
            item.type === "control" ? (
              <li key={`c-${item.action}-${item.at}`}>
                <span className="activity-when">{time(item.at)}</span>
                <strong>{CONTROL[item.action]}</strong>
              </li>
            ) : item.type === "decision" ? (
              <li key={`d-${item.proposalId}-${item.action}-${item.at}`}>
                <span className="activity-when">{time(item.at)}</span>
                <strong>
                  {ACTION[item.action] ?? item.action}{" "}
                  {item.proposalKind === "confidential-vault-deposit"
                    ? `a vault deposit proposal${item.vaultId ? ` (${vaultName(item.vaultId)})` : ""}`
                    : "a research proposal"}
                </strong>
                <span className="activity-detail">
                  Proposal {item.proposalId.slice(0, 8)} · by {item.actor}
                </span>
              </li>
            ) : (
              <li key={`t-${item.txHash}`} data-chain-status={item.chainStatus}>
                <span className="activity-when">{time(item.at)}</span>
                <strong>
                  {STEP[item.step] ?? item.step} transaction linked
                  {item.vaultId ? ` (${vaultName(item.vaultId)})` : ""}
                </strong>
                <span className="activity-detail">
                  <a
                    href={`https://sepolia.etherscan.io/tx/${item.txHash}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {short(item.txHash)}
                  </a>{" "}
                  · {chainLabel(item)}
                  {item.reorgCount > 0
                    ? ` · reorgs seen: ${item.reorgCount}`
                    : null}
                  {item.batchId
                    ? ` · batch ${item.batchId}: ${item.batchState ?? "state not read yet"}`
                    : null}
                </span>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}
