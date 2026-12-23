"use client";

import { useState } from "react";
import { Fingerprint } from "lucide-react";

export type IdentityKey = {
  algorithm: "ML-DSA-65";
  fingerprint: string;
  registeredAt: string;
};

const ERROR: Record<string, string> = {
  PRIVATE_KEY_REFUSED:
    "That is a private key. It was not sent. Paste the public key instead, and keep the private key on the agent's device",
  INVALID_PUBLIC_KEY:
    "That is not an ML-DSA-65 public key. Paste the whole block, including the BEGIN and END lines",
  PROFILE_NOT_AVAILABLE: "This profile has expired or was revoked",
  RATE_LIMITED: "Too many changes. Wait a minute, then try again",
};

/**
 * Owner control for an agent's post-quantum identity. Only a PUBLIC key is
 * ever sent; pasted private keys are stopped in the browser.
 */
export function AgentIdentityKey({
  profileId,
  identityKey,
  disabled,
  onChanged,
}: {
  profileId: string;
  identityKey: IdentityKey | null;
  disabled: boolean;
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [pem, setPem] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);

  async function send(method: "PUT" | "DELETE") {
    setError("");
    if (method === "PUT" && /PRIVATE KEY/i.test(pem)) {
      setPem("");
      setError(ERROR.PRIVATE_KEY_REFUSED);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(
        `/api/agents/${encodeURIComponent(profileId)}/identity-key`,
        {
          method,
          credentials: "same-origin",
          cache: "no-store",
          ...(method === "PUT"
            ? {
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ publicKeyPem: pem }),
              }
            : {}),
        },
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(ERROR[data.error ?? ""] ?? "The key could not be changed");
        return;
      }
      setPem("");
      setOpen(false);
      setConfirmRemove(false);
      await onChanged();
    } catch {
      setError("The key could not be changed");
    } finally {
      setBusy(false);
    }
  }

  const blocked = disabled || busy;
  return (
    <div className="agent-account-mcp-controls agent-identity">
      <strong>
        <Fingerprint size={15} aria-hidden="true" /> Quantum-safe agent identity
      </strong>
      {identityKey ? (
        <p>
          On. Only proposals signed by this agent's own key reach your inbox, so
          a stolen access key is not enough. {identityKey.algorithm} key{" "}
          <code title={identityKey.fingerprint}>
            {identityKey.fingerprint.slice(0, 16)}…
          </code>
        </p>
      ) : (
        <p>
          Off. Anyone holding this agent's access key could send you proposals.
          Add the agent's public key to require its signature.
        </p>
      )}
      {error && (
        <p className="agent-account-error" role="alert">
          {error}.
        </p>
      )}
      {open ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void send("PUT");
          }}
        >
          <p>
            On the agent's device, with OpenSSL 3.5 or later, create a key and
            print its public half:
          </p>
          <code className="agent-account-mcp-command">
            openssl genpkey -algorithm ML-DSA-65 -out agent-identity.pem
          </code>
          <code className="agent-account-mcp-command">
            openssl pkey -in agent-identity.pem -pubout
          </code>
          <label>
            Agent public key
            <textarea
              required
              rows={5}
              spellCheck={false}
              autoComplete="off"
              value={pem}
              onChange={(event) => setPem(event.target.value)}
              placeholder="-----BEGIN PUBLIC KEY-----"
            />
          </label>
          <button
            type="submit"
            className="agent-account-primary"
            disabled={blocked || !pem.trim()}
          >
            {busy ? "Saving…" : "Require signed proposals"}
          </button>
          <button
            type="button"
            className="agent-account-secondary"
            onClick={() => {
              setOpen(false);
              setPem("");
              setError("");
            }}
          >
            Cancel
          </button>
        </form>
      ) : (
        <div className="agent-account-actions">
          <button
            type="button"
            className="agent-account-secondary"
            disabled={blocked}
            onClick={() => setOpen(true)}
          >
            {identityKey ? "Replace key" : "Add agent key"}
          </button>
          {identityKey && (
            <button
              type="button"
              className="agent-account-danger"
              disabled={blocked}
              onClick={() =>
                confirmRemove ? void send("DELETE") : setConfirmRemove(true)
              }
            >
              {confirmRemove ? "Confirm: accept unsigned" : "Remove key"}
            </button>
          )}
        </div>
      )}
      <small>
        This identifies the agent. It never signs transactions or gives access
        to your funds.
      </small>
    </div>
  );
}
