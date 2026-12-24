/**
 * Structured server logs: one JSON object per line. Every field passes
 * through `redactLogFields`, so a log line never holds an amount, balance,
 * token, signature, key, cookie, URL or full wallet address, even when a
 * caller passes one by mistake.
 */
export type LogLevel = "info" | "warn" | "error";

const SENSITIVE_KEY =
  /(amount|balance|value|price|qty|quantity|token|signature|sig$|secret|password|passphrase|key|calldata|data$|cookie|authorization|bearer|proof|seed|mnemonic|private|session|nonce|message|url|uri|origin|email|ip$|address)/i;
const ADDRESS = /0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g;
const LONG_HEX = /0x[0-9a-fA-F]{41,}/g;
const BARE_LONG_HEX = /\b[0-9a-fA-F]{48,}\b/g;
// Every PrigenFi credential prefix (prf_ keys and all pf?_ tokens/secrets).
const CREDENTIAL = /\b(prf|pf[a-z])_[A-Za-z0-9_-]{8,}/g;
const BEARER = /\bBearer\s+\S+/gi;
const URL_LIKE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"']+/gi;
const MAX_STRING = 200;
const MAX_DEPTH = 3;

const shortHex = (hex: string) => `${hex.slice(0, 6)}…${hex.slice(-4)}`;

/** Removes anything that could be a secret, an amount or a full address. */
export function redactLogString(value: string): string {
  return value
    .replace(URL_LIKE, "[url]")
    .replace(BEARER, "[credential]")
    .replace(CREDENTIAL, "[credential]")
    .replace(LONG_HEX, (hex) => shortHex(hex))
    .replace(ADDRESS, (hex) => shortHex(hex))
    .replace(BARE_LONG_HEX, "[hex]")
    .slice(0, MAX_STRING);
}

export function redactLogFields(value: unknown, depth = 0): unknown {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number")
    return Number.isFinite(value) ? value : String(value);
  if (typeof value === "bigint") return "[bigint]";
  if (typeof value === "string") return redactLogString(value);
  if (depth >= MAX_DEPTH) return "[nested]";
  if (Array.isArray(value))
    return value.slice(0, 20).map((item) => redactLogFields(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, 30))
      out[key] = SENSITIVE_KEY.test(key)
        ? "[redacted]"
        : redactLogFields(item, depth + 1);
    return out;
  }
  return "[unsupported]";
}

/** A short, safe code for an error: never its message, which can hold URLs. */
export function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^[A-Z0-9_]{2,64}$/.test(code)) return code;
  const message = error instanceof Error ? error.message : "";
  if (/^[A-Z][A-Z0-9_]{2,63}$/.test(message)) return message;
  const name = error instanceof Error ? error.name : "";
  return /^[A-Za-z]{2,40}$/.test(name) ? name : "UNKNOWN_ERROR";
}

type Sink = (level: LogLevel, line: string) => void;
let sink: Sink = (level, line) =>
  (level === "info" ? process.stdout : process.stderr).write(`${line}\n`);

/** Tests replace the sink to read what would be written. */
export function setLogSink(next: Sink | null) {
  sink =
    next ??
    ((level, line) =>
      (level === "info" ? process.stdout : process.stderr).write(`${line}\n`));
}

export function logEvent(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
) {
  const line = JSON.stringify({
    time: new Date().toISOString(),
    level,
    event: redactLogString(event).slice(0, 80),
    ...(redactLogFields(fields) as Record<string, unknown>),
  });
  try {
    sink(level, line);
  } catch {
    // Logging must never break a request or a job.
  }
}

/**
 * Optional error reporting. Off unless PRIGENFI_ERROR_REPORT_URL is an https
 * URL. Sends only the event name, an error code and the service name: never a
 * message, stack, request, address or amount. Fire-and-forget, 3 s timeout.
 */
export function reportError(
  event: string,
  error: unknown,
  env: Record<string, string | undefined> = process.env,
  post: typeof fetch = fetch,
) {
  const code = errorCode(error);
  logEvent("error", event, { code });
  const target = env.PRIGENFI_ERROR_REPORT_URL;
  if (!target) return Promise.resolve(false);
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return Promise.resolve(false);
  }
  if (url.protocol !== "https:" || url.username || url.password)
    return Promise.resolve(false);
  const body = JSON.stringify({
    service: "prigenfi-web",
    event: redactLogString(event).slice(0, 80),
    code,
    time: new Date().toISOString(),
  });
  return post(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  }).then(
    (response) => response.ok,
    () => false,
  );
}
