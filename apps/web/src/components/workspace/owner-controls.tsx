"use client";

import { useState } from "react";
import Link from "next/link";
import { CirclePause, CirclePlay, SlidersHorizontal } from "lucide-react";
import type { MandateRules } from "@prigenfi/shared/owner-mandate";
import { useOwnerJson } from "./use-owner-json";

type Controls = {
  owner: { address: string; chainId: number };
  pausedAt: string | null;
  mandateStatus: "not-set" | "active" | "expired";
  mandate: { rules: MandateRules; createdAt: string; expiresAt: string } | null;
  vaults: { id: string; name: string; asset: string }[];
};
type Stopped = {
  accessKeys: number;
  signIns: number;
  pendingProposals: number;
};

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;
const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });
const EVERY = { 1: "hour", 24: "day", 168: "week" } as const;

/** The owner's pause switch and standing limits for agent proposals. */
export function OwnerControls() {
  const { phase, data, reload } = useOwnerJson<Controls>("/api/owner-controls");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmPause, setConfirmPause] = useState(false);
  const [editing, setEditing] = useState(false);

  async function send(
    body: unknown,
    done: (stopped: Stopped | null) => string,
  ) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/owner-controls", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error("REFUSED");
      const result = (await response.json()) as { stopped: Stopped | null };
      setNotice(done(result.stopped));
      setEditing(false);
    } catch {
      setError(
        "That change was not saved. Your previous settings still apply. Try again",
      );
    } finally {
      setConfirmPause(false);
      setBusy(false);
      reload();
    }
  }

  if (!data)
    return (
      <section
        className="owner-controls"
        data-owner-controls={phase}
        aria-label="Agent controls"
      >
        <p className="activity-empty">
          {phase === "loading" ? (
            "Loading your agent controls…"
          ) : phase === "unavailable" ? (
            "Agent controls are unavailable right now. Nothing has changed."
          ) : (
            <>
              Sign in with your wallet to pause your agents or set their limits.{" "}
              <Link href="/agents">Open wallet sign-in</Link>
            </>
          )}
        </p>
      </section>
    );

  const paused = data.pausedAt !== null;
  const rules = data.mandate?.rules;
  return (
    <section
      className="owner-controls"
      data-owner-controls="ready"
      aria-label="Agent controls"
    >
      {error && (
        <p className="agent-account-error" role="alert">
          {error}.
        </p>
      )}
      {notice && (
        <p className="owner-controls-notice" role="status">
          {notice}
        </p>
      )}
      <article data-paused={paused}>
        <h2>
          {paused ? (
            <CirclePause size={20} aria-hidden="true" />
          ) : (
            <CirclePlay size={20} aria-hidden="true" />
          )}{" "}
          {paused ? "All agents are paused" : "Pause all agents"}
        </h2>
        <p>
          {paused
            ? "No agent can connect or send you proposals. When you resume, reconnect each agent with a new key or sign-in; the old ones stay cancelled."
            : "Cancels every agent key and sign-in, and closes proposals waiting for you. Proposals you already approved and your deposits are not affected."}
        </p>
        {paused ? (
          <button
            type="button"
            className="agent-account-primary"
            disabled={busy}
            onClick={() =>
              void send(
                { action: "resume" },
                () => "Resumed. Reconnect the agents you want to use.",
              )
            }
          >
            Resume agents
          </button>
        ) : confirmPause ? (
          <>
            <button
              type="button"
              className="agent-account-danger"
              disabled={busy}
              onClick={() =>
                void send({ action: "pause" }, (s) =>
                  s
                    ? `Paused. Cancelled ${count(s.accessKeys, "agent key", "agent keys")} and ${count(s.signIns, "sign-in", "sign-ins")}, and closed ${count(s.pendingProposals, "waiting proposal", "waiting proposals")}.`
                    : "Paused.",
                )
              }
            >
              Confirm: pause all agents
            </button>
            <button
              type="button"
              className="agent-account-secondary"
              disabled={busy}
              onClick={() => setConfirmPause(false)}
            >
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            className="agent-account-danger"
            disabled={busy}
            onClick={() => setConfirmPause(true)}
          >
            Pause all agents
          </button>
        )}
      </article>
      <article data-mandate={data.mandateStatus}>
        <h2>
          <SlidersHorizontal size={20} aria-hidden="true" /> Your agent mandate
        </h2>
        <p>
          Limits on which deposits agents may suggest. A mandate never lets an
          agent move funds: you still approve and sign every deposit yourself.
        </p>
        {data.mandate && rules && !editing ? (
          <>
            {data.mandateStatus === "expired" && (
              <p className="agent-account-error">
                Expired on {day(data.mandate.expiresAt)}. Agents cannot suggest
                deposits until you renew or remove it.
              </p>
            )}
            <dl>
              <div>
                <dt>Vaults</dt>
                <dd>
                  {rules.allowedVaultIds.length
                    ? rules.allowedVaultIds
                        .map(
                          (id) =>
                            data.vaults.find((vault) => vault.id === id)
                              ?.name ?? id,
                        )
                        .join(", ")
                    : "None. Agents may only send research"}
                </dd>
              </div>
              <div>
                <dt>Largest size</dt>
                <dd>
                  {rules.maxSizingHint === "small"
                    ? "Small, up to about 5% of your portfolio"
                    : "Medium, up to about 15% of your portfolio"}
                </dd>
              </div>
              <div>
                <dt>How often</dt>
                <dd>
                  At most once{" "}
                  {rules.hoursBetweenVaultProposals === 1 ? "an" : "a"}{" "}
                  {EVERY[rules.hoursBetweenVaultProposals]} for each vault,
                  across all agents
                </dd>
              </div>
              <div>
                <dt>Late settlement</dt>
                <dd>
                  {rules.stopWhenKeeperLate
                    ? "Stop suggestions for a vault while your batch there is overdue"
                    : "Keep allowing suggestions"}
                </dd>
              </div>
              {data.mandateStatus === "active" && (
                <div>
                  <dt>Ends</dt>
                  <dd>
                    {day(data.mandate.expiresAt)}. After that, deposit
                    suggestions stop until you renew it
                  </dd>
                </div>
              )}
            </dl>
            <button
              type="button"
              className="agent-account-primary"
              disabled={busy}
              onClick={() => setEditing(true)}
            >
              {data.mandateStatus === "expired" ? "Renew mandate" : "Change"}
            </button>
            <button
              type="button"
              className="agent-account-secondary"
              disabled={busy}
              onClick={() =>
                void send(
                  { action: "remove-mandate" },
                  () =>
                    "Mandate removed. Agents may suggest deposits into any listed vault.",
                )
              }
            >
              Remove mandate
            </button>
          </>
        ) : editing ? (
          <MandateForm
            vaults={data.vaults}
            initial={rules}
            busy={busy}
            onCancel={() => setEditing(false)}
            onSave={(next, durationDays) =>
              void send(
                { action: "set-mandate", rules: next, durationDays },
                () => "Mandate saved. It applies to every new proposal.",
              )
            }
          />
        ) : (
          <>
            <p>
              <strong>Not set.</strong> Agents may suggest deposits into any
              listed vault.
            </p>
            <button
              type="button"
              className="agent-account-primary"
              disabled={busy}
              onClick={() => setEditing(true)}
            >
              Set a mandate
            </button>
          </>
        )}
      </article>
    </section>
  );
}

function MandateForm({
  vaults,
  initial,
  busy,
  onSave,
  onCancel,
}: {
  vaults: Controls["vaults"];
  initial: MandateRules | undefined;
  busy: boolean;
  onSave: (rules: MandateRules, durationDays: number) => void;
  onCancel: () => void;
}) {
  const [allowed, setAllowed] = useState<string[]>(
    initial?.allowedVaultIds ?? [],
  );
  const [size, setSize] = useState(initial?.maxSizingHint ?? "small");
  const [hours, setHours] = useState(initial?.hoursBetweenVaultProposals ?? 24);
  const [keeper, setKeeper] = useState(initial?.stopWhenKeeperLate ?? true);
  const [days, setDays] = useState(30);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave(
          {
            allowedVaultIds: allowed,
            maxSizingHint: size,
            hoursBetweenVaultProposals: hours,
            stopWhenKeeperLate: keeper,
          },
          days,
        );
      }}
    >
      <fieldset>
        <legend>Vaults agents may suggest</legend>
        <div className="agent-account-options">
          {vaults.map((vault) => (
            <label key={vault.id}>
              <input
                type="checkbox"
                checked={allowed.includes(vault.id)}
                onChange={(event) =>
                  setAllowed((current) =>
                    event.target.checked
                      ? [...current, vault.id]
                      : current.filter((id) => id !== vault.id),
                  )
                }
              />
              {vault.name} ({vault.asset})
            </label>
          ))}
        </div>
        {!allowed.length && (
          <small>With no vault selected, agents may only send research.</small>
        )}
      </fieldset>
      <label>
        Largest size
        <select
          value={size}
          onChange={(event) => setSize(event.target.value as typeof size)}
        >
          <option value="small">Small, up to about 5% of your portfolio</option>
          <option value="medium">
            Medium, up to about 15% of your portfolio
          </option>
        </select>
      </label>
      <label>
        How often, for each vault
        <select
          value={hours}
          onChange={(event) =>
            setHours(Number(event.target.value) as typeof hours)
          }
        >
          <option value={1}>At most once an hour</option>
          <option value={24}>At most once a day</option>
          <option value={168}>At most once a week</option>
        </select>
      </label>
      <label>
        Lasts for
        <select
          value={days}
          onChange={(event) => setDays(Number(event.target.value))}
        >
          <option value={7}>7 days</option>
          <option value={30}>30 days</option>
          <option value={90}>90 days</option>
        </select>
      </label>
      <label className="owner-controls-check">
        <input
          type="checkbox"
          checked={keeper}
          onChange={(event) => setKeeper(event.target.checked)}
        />
        Stop suggestions for a vault while my batch there is overdue
      </label>
      <div>
        <button type="submit" className="agent-account-primary" disabled={busy}>
          {busy ? "Saving…" : "Save mandate"}
        </button>
        <button
          type="button"
          className="agent-account-secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
