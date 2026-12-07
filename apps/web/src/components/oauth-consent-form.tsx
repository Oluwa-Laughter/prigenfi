"use client";

import { useState } from "react";

type Profile = {
  id: string;
  label: string;
  host: string;
  allowedNetworks: string[];
  allowedMarkets: string[];
  expiresAt: string;
};

/**
 * Explicit owner consent: choose exactly one research profile, then approve
 * or deny. The decision is posted same-origin; the server re-validates the
 * whole request and returns the registered redirect to navigate to.
 */
export function OAuthConsentForm({
  request,
  profiles,
  returnHost,
}: {
  request: Record<string, string>;
  profiles: Profile[];
  returnHost: string;
}) {
  const [agentId, setAgentId] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(decision: "approve" | "deny") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/oauth/authorize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          request,
          decision,
          ...(decision === "approve" ? { agentId } : {}),
        }),
      });
      const body = (await res.json()) as {
        redirectTo?: string;
        error?: string;
      };
      if (res.ok && body.redirectTo) {
        window.location.assign(body.redirectTo);
        return;
      }
      setError(
        body.error === "SIGN_IN_REQUIRED"
          ? "Your sign-in has ended. Sign in again on Agents, then reload this page."
          : body.error === "PROFILE_NOT_AVAILABLE"
            ? "That research profile is no longer available."
            : "The decision could not be recorded. Nothing was authorized.",
      );
    } catch {
      setError("The decision could not be recorded. Nothing was authorized.");
    }
    setBusy(false);
  }

  if (profiles.length === 0)
    return (
      <div className="oauth-consent-empty">
        <p>
          You have no live research profile to connect. Create one on{" "}
          <a className="ws-text-link" href="/agents">
            Agents
          </a>
          , then reload this page.
        </p>
        <button
          type="button"
          className="oauth-consent-button oauth-consent-button-secondary"
          disabled={busy}
          onClick={() => decide("deny")}
        >
          Deny and return to {returnHost}
        </button>
      </div>
    );

  return (
    <form
      className="oauth-consent-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (agentId) void decide("approve");
      }}
    >
      <fieldset>
        <legend>Choose one research profile</legend>
        {profiles.map((profile) => (
          <label key={profile.id} className="oauth-consent-profile">
            <input
              type="radio"
              name="agentId"
              value={profile.id}
              checked={agentId === profile.id}
              onChange={() => setAgentId(profile.id)}
            />
            <span>
              <strong>{profile.label}</strong>
              <span className="oauth-consent-profile-scope">
                Networks: {profile.allowedNetworks.join(", ")} · Markets:{" "}
                {profile.allowedMarkets.join(", ")} · Expires{" "}
                {new Date(profile.expiresAt).toUTCString()}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      {error ? (
        <p className="oauth-consent-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="oauth-consent-actions">
        <button
          type="submit"
          className="oauth-consent-button"
          disabled={busy || !agentId}
        >
          Approve research access
        </button>
        <button
          type="button"
          className="oauth-consent-button oauth-consent-button-secondary"
          disabled={busy}
          onClick={() => decide("deny")}
        >
          Deny
        </button>
      </div>
      {!agentId ? (
        <p className="oauth-consent-hint">
          Select a profile to enable approval.
        </p>
      ) : null}
    </form>
  );
}
