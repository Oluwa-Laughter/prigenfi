"use client";

import { type FormEvent, useState } from "react";
import {
  CircleSlash,
  ListChecks,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import {
  previewSessionPermission,
  SESSION_MAX_CALLS,
  SESSION_MAX_DURATION_SECONDS,
  type SessionGrantRejection,
  type SessionPermissionPreview,
  sessionPermissionRequestSchema,
} from "@prigenfi/shared/session-permission";

const REJECTION_TEXT: Record<SessionGrantRejection, string> = {
  INVALID_AGENT:
    "The agent address is empty or is the account or executor itself.",
  INVALID_TARGET:
    "The target is the account, the executor or the agent. A session can never manage the account's own signers or modules.",
  FORBIDDEN_SELECTOR:
    "This function moves, approves or wraps tokens, changes modules or upgrades contracts. Sessions may never call it.",
  INVALID_WINDOW: `The time window has ended, is empty, or is longer than ${SESSION_MAX_DURATION_SECONDS / 86400} days.`,
  INVALID_CALL_LIMIT: `The call limit must be between 1 and ${SESSION_MAX_CALLS}.`,
};

const REMAINING_TEXT = {
  TARGET_HAS_CODE: "The target address must hold a deployed contract.",
  EXECUTOR_INSTALLED:
    "The session executor module must already be installed on the account.",
} as const;

const BLOCKER_TEXT: Record<string, string> = {
  PROTOTYPE_EXECUTOR_UNAUDITED_ANVIL_ONLY:
    "The session executor is an unaudited prototype that runs only on a local Anvil chain.",
  OWNER_USEROPERATION_FLOW_NOT_ENABLED:
    "PrigenFi does not yet build or ask you to sign the owner UserOperation that would grant it.",
  NO_VERIFIED_CONFIDENTIAL_VENUE:
    "No confidential trading venue has been verified end to end.",
  NO_ENCRYPTED_AMOUNT_BUDGET:
    "Sessions cannot yet cap amounts, encrypted or otherwise.",
};

export const GRANT_DISABLED_REASON =
  "Granting is turned off. This page only previews a session. PrigenFi cannot sign, submit or install anything for you yet, because the session executor is an unaudited local prototype and owner signing is not built.";

type Field =
  | "account"
  | "executor"
  | "agent"
  | "target"
  | "selector"
  | "maxCalls"
  | "purpose";

export function SessionPermissionPreviewPanel() {
  const [chainId, setChainId] = useState<31337 | 11155111>(31337);
  const [values, setValues] = useState<Record<Field, string>>({
    account: "",
    executor: "",
    agent: "",
    target: "",
    selector: "",
    maxCalls: "1",
    purpose: "",
  });
  const [startsInHours, setStartsInHours] = useState("0");
  const [durationHours, setDurationHours] = useState("24");
  const [issues, setIssues] = useState<string[]>([]);
  const [preview, setPreview] = useState<SessionPermissionPreview | null>(null);

  const set = (field: Field) => (value: string) =>
    setValues((current) => ({ ...current, [field]: value }));

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const now = Math.floor(Date.now() / 1000);
    const validAfter = now + Math.round(Number(startsInHours) * 3600);
    const validUntil = validAfter + Math.round(Number(durationHours) * 3600);
    const parsed = sessionPermissionRequestSchema.safeParse({
      chainId,
      account: values.account.trim(),
      executor: values.executor.trim(),
      agent: values.agent.trim(),
      target: values.target.trim(),
      selector: values.selector.trim(),
      validAfter,
      validUntil,
      maxCalls: Number(values.maxCalls),
      purpose: values.purpose.trim() || undefined,
    });
    if (!parsed.success) {
      setPreview(null);
      setIssues(
        parsed.error.issues.map(
          (issue) =>
            `${String(issue.path[0] ?? "input")}: ${issue.message.replaceAll("_", " ").toLowerCase()}`,
        ),
      );
      return;
    }
    setIssues([]);
    setPreview(previewSessionPermission(parsed.data, now));
  }

  const addressField = (field: Field, label: string, hint: string) => (
    <label>
      {label}{" "}
      <input
        autoComplete="off"
        spellCheck={false}
        inputMode="text"
        required
        pattern="0x[0-9a-fA-F]{40}"
        placeholder="0x…"
        value={values[field]}
        onChange={(e) => set(field)(e.target.value)}
      />
      <small>{hint}</small>
    </label>
  );

  return (
    <section
      className="agent-account-section session-preview"
      aria-labelledby="session-preview-heading"
    >
      <div className="ws-section-row">
        <div>
          <p className="ws-kicker">Owner review</p>
          <h2 id="session-preview-heading">Preview an agent permission</h2>
          <p>
            See exactly what a narrow agent session would allow, checked against
            the session executor's rules, before anything could be granted.
            Nothing here leaves your browser.
          </p>
        </div>
      </div>
      <form className="agent-account-form" onSubmit={review} noValidate>
        <label>
          Network{" "}
          <select
            value={chainId}
            onChange={(e) =>
              setChainId(Number(e.target.value) as 31337 | 11155111)
            }
          >
            <option value={31337}>Local Anvil (31337)</option>
            <option value={11155111}>Sepolia testnet (11155111)</option>
          </select>
        </label>
        {addressField(
          "account",
          "Your smart account",
          "The account the session would act from.",
        )}
        {addressField(
          "executor",
          "Session executor module",
          "The module that would hold the session.",
        )}
        {addressField(
          "agent",
          "Agent address",
          "The only address allowed to use the session.",
        )}
        {addressField(
          "target",
          "Target contract",
          "The single contract the agent could call.",
        )}
        <label>
          Function selector{" "}
          <input
            autoComplete="off"
            spellCheck={false}
            required
            pattern="0x[0-9a-fA-F]{8}"
            placeholder="0x12345678"
            value={values.selector}
            onChange={(e) => set("selector")(e.target.value)}
          />
          <small>
            The first 4 bytes of the one function the agent could call.
          </small>
        </label>
        <div className="session-preview-row">
          <label>
            Starts in (hours){" "}
            <input
              type="number"
              min={0}
              max={168}
              step={1}
              value={startsInHours}
              onChange={(e) => setStartsInHours(e.target.value)}
            />
          </label>
          <label>
            Lasts (hours){" "}
            <input
              type="number"
              min={1}
              max={168}
              step={1}
              value={durationHours}
              onChange={(e) => setDurationHours(e.target.value)}
            />
          </label>
          <label>
            Call limit{" "}
            <input
              type="number"
              min={1}
              max={SESSION_MAX_CALLS}
              step={1}
              value={values.maxCalls}
              onChange={(e) => set("maxCalls")(e.target.value)}
            />
          </label>
        </div>
        <label>
          Your note (optional){" "}
          <input
            autoComplete="off"
            maxLength={80}
            value={values.purpose}
            onChange={(e) => set("purpose")(e.target.value)}
            placeholder="Why you would grant this"
          />
        </label>
        <button type="submit" className="agent-account-secondary">
          <ListChecks size={16} aria-hidden="true" /> Review permission
        </button>
      </form>

      {issues.length > 0 && (
        <div className="agent-account-error" role="alert">
          <p>Check these fields. Nothing was previewed:</p>
          <ul>
            {issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </div>
      )}

      {preview && (
        <div
          className="session-preview-result"
          data-status={preview.status}
          aria-live="polite"
        >
          <p className="session-preview-status">
            {preview.status === "reviewable" ? (
              <>
                <ShieldCheck size={18} aria-hidden="true" /> Passes the checks
                that can run without the chain
              </>
            ) : (
              <>
                <TriangleAlert size={18} aria-hidden="true" /> The executor
                would reject this session
              </>
            )}
          </p>
          {preview.rejections.length > 0 && (
            <ul aria-label="Rejection reasons">
              {preview.rejections.map((code) => (
                <li key={code}>
                  {REJECTION_TEXT[code]}
                  {code === "FORBIDDEN_SELECTOR" &&
                    preview.forbiddenSelectorLabel &&
                    ` (${preview.forbiddenSelectorLabel})`}
                </li>
              ))}
            </ul>
          )}
          <h3>What it would allow</h3>
          <ul>
            {preview.summary.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <h3>Still checked on-chain</h3>
          <ul>
            {preview.onchainChecksRemaining.map((code) => (
              <li key={code}>{REMAINING_TEXT[code]}</li>
            ))}
          </ul>
          <h3>Why it cannot be granted yet</h3>
          <ul>
            {preview.blockers.map((code) => (
              <li key={code}>{BLOCKER_TEXT[code] ?? code}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="session-preview-grant">
        <button
          type="button"
          className="agent-account-primary"
          disabled
          aria-describedby="session-grant-disabled-reason"
        >
          <CircleSlash size={16} aria-hidden="true" /> Grant session
        </button>
        <p id="session-grant-disabled-reason">{GRANT_DISABLED_REASON}</p>
      </div>
    </section>
  );
}
