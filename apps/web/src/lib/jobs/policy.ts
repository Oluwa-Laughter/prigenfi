import { createHmac } from "node:crypto";

/**
 * Pure policy for durable jobs and owner notifications: retry backoff,
 * periodic schedules, webhook signing and URL rules, and the "no amounts"
 * payload guard. No database or network access here.
 */

export const JOB_KINDS = [
  "proposal-sweep",
  "evidence-reconcile",
  "vault-health",
  "research-freshness",
  "webhook-delivery",
  "prigenfi-agent",
] as const;
export type JobKind = (typeof JOB_KINDS)[number];

/** Periodic jobs and their cadence; one job per time bucket (idempotent). */
export const PERIODIC_JOBS: { kind: JobKind; everySeconds: number }[] = [
  { kind: "proposal-sweep", everySeconds: 60 },
  { kind: "evidence-reconcile", everySeconds: 60 },
  { kind: "vault-health", everySeconds: 600 },
  { kind: "research-freshness", everySeconds: 600 },
  { kind: "prigenfi-agent", everySeconds: 900 },
];

export function periodicDedupeKey(
  kind: JobKind,
  everySeconds: number,
  now: Date,
) {
  const bucket = Math.floor(now.getTime() / 1000 / everySeconds);
  return `${kind}:${everySeconds}:${bucket}`;
}

export const JOB_LEASE_SECONDS = 120;
export const BACKOFF_BASE_SECONDS = 30;
export const BACKOFF_CAP_SECONDS = 3600;

/**
 * Exponential backoff after the given (1-based) failed attempt, capped, with
 * up to 20% jitter so retrying workers do not move in lockstep.
 */
export function backoffSeconds(
  attempt: number,
  random: () => number = Math.random,
) {
  const n = Math.max(1, Math.floor(attempt));
  const raw = Math.min(
    BACKOFF_CAP_SECONDS,
    BACKOFF_BASE_SECONDS * 2 ** (n - 1),
  );
  const jitter = Math.floor(raw * 0.2 * Math.min(1, Math.max(0, random())));
  return Math.min(BACKOFF_CAP_SECONDS, raw + jitter);
}

/** Error codes stored on a job: short, uppercase, never exception text. */
export function jobErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return /^[A-Z0-9_:-]{1,80}$/.test(message) ? message : "JOB_FAILED";
}

/** Keeper is "late" when a joined batch is still open this long after the join block. */
export const KEEPER_LATE_SECONDS = 6 * 60 * 60;
/** Approvals and pending decisions expiring within this window raise a notification. */
export const EXPIRING_WINDOW_SECONDS = 24 * 60 * 60;

export const NOTIFICATION_KINDS = [
  "proposal-new",
  "approval-expiring",
  "batch-finalized",
  "keeper-late",
  "vault-paused",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const NOTIFICATION_TITLES: Record<NotificationKind, string> = {
  "proposal-new": "New agent proposal awaiting your decision",
  "approval-expiring": "A proposal decision or approval expires soon",
  "batch-finalized": "A vault batch you joined is finalized",
  "keeper-late": "A vault batch you joined is waiting longer than expected",
  "vault-paused": "Deposits to a vault you use are paused",
};

const FORBIDDEN_KEYS =
  /^(amount|amounts|calldata|callData|data|signature|privateKey|secret|value)$/;
/** Notification and job payloads carry identifiers and states only. */
export function assertNoAmountKeys(payload: Record<string, unknown>) {
  for (const [key, value] of Object.entries(payload)) {
    if (FORBIDDEN_KEYS.test(key)) throw new Error("PAYLOAD_KEY_FORBIDDEN");
    if (value !== null && typeof value === "object")
      assertNoAmountKeys(value as Record<string, unknown>);
  }
  return payload;
}

export const WEBHOOK_SIGNATURE_HEADER = "x-prigenfi-signature";
export const WEBHOOK_TOLERANCE_SECONDS = 300;

/**
 * Signature header: `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "t.body")>`.
 * The receiver recomputes it and rejects timestamps outside a 5-minute window.
 */
export function signWebhook(secret: string, body: string, timestamp: number) {
  const mac = createHmac("sha256", secret)
    .update(`${timestamp}.${body}`, "utf8")
    .digest("hex");
  return `t=${timestamp},v1=${mac}`;
}

/** Receiver-side check, exported for owners' reference and for tests. */
export function verifyWebhookSignature(
  secret: string,
  body: string,
  header: string | null,
  nowSeconds: number,
) {
  const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header ?? "");
  if (!match) return false;
  const t = Number(match[1]);
  if (Math.abs(nowSeconds - t) > WEBHOOK_TOLERANCE_SECONDS) return false;
  const expected = signWebhook(secret, body, t).split("v1=")[1];
  let diff = 0;
  for (let i = 0; i < expected.length; i++)
    diff |= expected.charCodeAt(i) ^ match[2].charCodeAt(i);
  return diff === 0;
}

/**
 * Owner webhook URLs: https, no credentials, no fragment, at most 300
 * characters. Plain http is accepted only for a loopback host while the app
 * itself runs on localhost (local tests). Public-address checks happen again
 * at connect time, after DNS resolution.
 */
export function validWebhookUrl(
  value: unknown,
  appOrigin: string,
): value is string {
  if (typeof value !== "string" || value.length < 10 || value.length > 300)
    return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password || url.hash) return false;
  if (url.protocol === "https:") return !isLoopbackHost(url.hostname);
  const appLocal = isLoopbackHost(new URL(appOrigin).hostname);
  return url.protocol === "http:" && appLocal && isLoopbackHost(url.hostname);
}

export function isLoopbackHost(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1";
}
