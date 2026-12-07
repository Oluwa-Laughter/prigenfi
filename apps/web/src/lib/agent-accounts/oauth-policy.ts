import { createHash, timingSafeEqual } from "node:crypto";
import { BlockList, isIP } from "node:net";
import { z } from "zod";

/**
 * Pure (no database, no `next/*`) rules for the OAuth 2.1 authorization
 * server that protects the hosted owner-scoped MCP endpoint `/api/mcp`.
 *
 * Built against the MCP authorization specification revision 2026-07-28
 * (https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
 * and the documents it requires: OAuth 2.1 (draft-ietf-oauth-v2-1-13),
 * RFC 9728 protected resource metadata, RFC 8414 authorization server
 * metadata, RFC 8707 resource indicators, RFC 9207 `iss`, RFC 7009
 * revocation, RFC 7591 dynamic registration (deprecated by MCP, kept for
 * compatibility) and OAuth Client ID Metadata Documents.
 *
 * A token from this server is research-profile access only. It is never a
 * wallet signature, a spending permission or an execution right.
 */

export const OAUTH_SCOPE = "prigenfi.research";
export const ACCESS_TOKEN_TTL_SECONDS = 600;
export const CODE_TTL_SECONDS = 60;
/** EOA grants (and their refresh tokens) live at most this long. */
export const GRANT_MAX_HOURS = 24;
export const MCP_RESOURCE_PATH = "/api/mcp";

export const accessTokenPattern = /^pfa_[a-f0-9]{64}$/;
export const refreshTokenPattern = /^pfr_[a-f0-9]{64}$/;
export const dcrClientIdPattern = /^pfc_[a-f0-9]{32}$/;

/** OAuth is opt-in and additionally requires the hosted MCP flag. */
export function oauthEnabled(
  env: Record<string, string | undefined> = process.env,
) {
  return (
    env.PRIGENFI_MCP_HTTP_ENABLED === "true" &&
    env.PRIGENFI_MCP_OAUTH_ENABLED === "true"
  );
}

export function oauthEndpoints(origin: string) {
  return {
    issuer: origin,
    resource: origin + MCP_RESOURCE_PATH,
    resourceMetadata:
      origin + "/.well-known/oauth-protected-resource" + MCP_RESOURCE_PATH,
    authorization: origin + "/oauth/authorize",
    token: origin + "/api/oauth/token",
    revocation: origin + "/api/oauth/revoke",
    registration: origin + "/api/oauth/register",
  };
}

/** RFC 9728 document for the MCP endpoint. */
export function protectedResourceMetadata(origin: string) {
  const e = oauthEndpoints(origin);
  return {
    resource: e.resource,
    authorization_servers: [e.issuer],
    scopes_supported: [OAUTH_SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "PrigenFi owner-scoped research MCP",
    resource_documentation: origin + "/docs",
  };
}

/** RFC 8414 document. PKCE S256 only; public clients only. */
export function authorizationServerMetadata(origin: string) {
  const e = oauthEndpoints(origin);
  return {
    issuer: e.issuer,
    authorization_endpoint: e.authorization,
    token_endpoint: e.token,
    revocation_endpoint: e.revocation,
    registration_endpoint: e.registration,
    scopes_supported: [OAUTH_SCOPE],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    service_documentation: origin + "/docs",
  };
}

/** `WWW-Authenticate` challenge (RFC 6750 section 3, RFC 9728 section 5.1). */
export function wwwAuthenticate(
  origin: string,
  error?: "invalid_token" | "invalid_request",
) {
  const parts = [
    `resource_metadata="${oauthEndpoints(origin).resourceMetadata}"`,
    `scope="${OAUTH_SCOPE}"`,
  ];
  if (error) parts.push(`error="${error}"`);
  return "Bearer " + parts.join(", ");
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * A redirect URI must be HTTPS or loopback HTTP (MCP communication security),
 * absolute, with no fragment or user information.
 */
export function validRedirectUri(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 8 || value.length > 512)
    return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash || value.includes("#") || url.username || url.password)
    return false;
  if (url.protocol === "https:") return url.hostname.length > 0;
  return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
}

export function isLoopbackRedirect(value: string) {
  try {
    return LOOPBACK_HOSTS.has(new URL(value).hostname);
  } catch {
    return false;
  }
}

/** The hostname shown to the owner on the consent screen. */
export function redirectHost(value: string) {
  try {
    return new URL(value).host;
  } catch {
    return "invalid";
  }
}

/**
 * The only accepted audience is the canonical MCP endpoint URL. Uppercase
 * scheme/host are accepted (URL parsing lowercases them); query, fragment,
 * user information and any other path are rejected.
 */
export function resourceMatches(value: unknown, origin: string) {
  if (typeof value !== "string" || value.length > 512) return false;
  try {
    const url = new URL(value);
    return (
      !url.search &&
      !url.hash &&
      !value.includes("#") &&
      !url.username &&
      !url.password &&
      url.origin === origin &&
      url.pathname === MCP_RESOURCE_PATH
    );
  } catch {
    return false;
  }
}

/**
 * Requested scopes must be a subset of the single research scope plus the
 * optional `offline_access` signal. Returns the granted scope or null.
 */
export function grantedScope(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return OAUTH_SCOPE;
  if (typeof value !== "string" || value.length > 200) return null;
  const items = value.split(" ").filter(Boolean);
  if (items.some((item) => item !== OAUTH_SCOPE && item !== "offline_access"))
    return null;
  return OAUTH_SCOPE;
}

const verifierPattern = /^[A-Za-z0-9\-._~]{43,128}$/;
export const codeChallengePattern = /^[A-Za-z0-9_-]{43}$/;

/** PKCE S256: BASE64URL(SHA256(code_verifier)) === code_challenge. */
export function pkceS256Matches(verifier: unknown, challenge: string) {
  if (typeof verifier !== "string" || !verifierPattern.test(verifier))
    return false;
  const computed = Buffer.from(
    createHash("sha256").update(verifier, "ascii").digest("base64url"),
  );
  const expected = Buffer.from(challenge);
  return (
    computed.length === expected.length && timingSafeEqual(computed, expected)
  );
}

/**
 * Client ID Metadata Document identifiers: an https URL with a path, no
 * fragment, user information, IP literal or localhost host.
 */
export function isCimdClientId(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 512) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.pathname !== "/" &&
      !url.hash &&
      !value.includes("#") &&
      !url.username &&
      !url.password &&
      (url.port === "" || url.port === "443") &&
      isIP(url.hostname.replace(/^\[|\]$/g, "")) === 0 &&
      url.hostname !== "localhost" &&
      !url.hostname.endsWith(".localhost") &&
      url.hostname.includes(".")
    );
  } catch {
    return false;
  }
}

/**
 * Server-side fetches (CIMD) may connect only to public unicast addresses.
 * Separate lists: Node's BlockList matches IPv4 addresses against IPv6
 * IPv4-mapped rules, so mapped forms are handled explicitly below.
 */
const nonPublic = new BlockList();
const nonPublic6 = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  nonPublic.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  nonPublic6.addSubnet(net, prefix, "ipv6");

export function isPublicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !nonPublic.check(address, "ipv4");
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return !nonPublic.check(mapped[1], "ipv4");
    // Any other IPv4-mapped or IPv4-compatible spelling is refused outright.
    if (/^::(ffff:)?[0-9a-f]{1,4}:[0-9a-f]{1,4}$/i.test(address)) return false;
    return !nonPublic6.check(address, "ipv6");
  }
  return false;
}

export type OAuthClient = {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  kind: "dcr" | "cimd";
};

const clientName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\p{Cc}]+$/u);

/** RFC 7591 registration request: public clients using PKCE only. */
export const registrationSchema = z.object({
  redirect_uris: z
    .array(z.string())
    .min(1)
    .max(5)
    .refine((uris) => uris.every(validRedirectUri)),
  client_name: clientName.optional(),
  token_endpoint_auth_method: z.literal("none").optional(),
  grant_types: z
    .array(z.enum(["authorization_code", "refresh_token"]))
    .min(1)
    .optional(),
  response_types: z.array(z.literal("code")).min(1).optional(),
});

/** Validate a fetched Client ID Metadata Document against its URL. */
export function parseCimdDocument(
  document: unknown,
  url: string,
): OAuthClient | null {
  const parsed = z
    .object({
      client_id: z.string(),
      client_name: clientName,
      redirect_uris: z.array(z.string()).min(1).max(10),
      token_endpoint_auth_method: z.literal("none").optional(),
      grant_types: z.array(z.string()).optional(),
      response_types: z.array(z.string()).optional(),
    })
    .safeParse(document);
  if (!parsed.success) return null;
  const doc = parsed.data;
  if (doc.client_id !== url) return null;
  if (!doc.redirect_uris.every(validRedirectUri)) return null;
  if (doc.grant_types && !doc.grant_types.includes("authorization_code"))
    return null;
  if (doc.response_types && !doc.response_types.includes("code")) return null;
  return {
    clientId: url,
    clientName: doc.client_name,
    redirectUris: doc.redirect_uris,
    kind: "cimd",
  };
}

/** Authorization request query (OAuth 2.1 section 4.1.1 + RFC 8707). */
export type AuthorizationParams = {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  state?: string;
  scope?: string;
  resource?: string;
};

export function authorizationParams(
  get: (key: string) => string | null | undefined,
): AuthorizationParams {
  const read = (key: string) => {
    const value = get(key);
    return typeof value === "string" ? value : undefined;
  };
  return {
    response_type: read("response_type"),
    client_id: read("client_id"),
    redirect_uri: read("redirect_uri"),
    code_challenge: read("code_challenge"),
    code_challenge_method: read("code_challenge_method"),
    state: read("state"),
    scope: read("scope"),
    resource: read("resource"),
  };
}

export type ValidatedAuthorization = {
  client: OAuthClient;
  redirectUri: string;
  codeChallenge: string;
  state: string | null;
  scope: string;
  resource: string;
};

export type AuthorizationCheck =
  /** Unknown client or unregistered redirect: NEVER redirect (open redirect). */
  | { kind: "fatal"; error: string }
  /** Client and redirect are trusted; report the error to the client. */
  | {
      kind: "redirect-error";
      client: OAuthClient;
      redirectUri: string;
      state: string | null;
      error: string;
      description: string;
    }
  | { kind: "ok"; request: ValidatedAuthorization };

/**
 * Validate an authorization request once its client is resolved. Exact
 * redirect URI match; PKCE S256 required; the resource must be the MCP
 * endpoint; the scope must be the research scope.
 */
export function checkAuthorization(
  params: AuthorizationParams,
  client: OAuthClient | null,
  origin: string,
): AuthorizationCheck {
  if (!client) return { kind: "fatal", error: "UNKNOWN_CLIENT" };
  const redirectUri = params.redirect_uri;
  if (
    !redirectUri ||
    !validRedirectUri(redirectUri) ||
    !client.redirectUris.includes(redirectUri)
  )
    return { kind: "fatal", error: "REDIRECT_URI_NOT_REGISTERED" };
  const state =
    params.state && params.state.length <= 512 ? params.state : null;
  const fail = (error: string, description: string): AuthorizationCheck => ({
    kind: "redirect-error",
    client,
    redirectUri,
    state,
    error,
    description,
  });
  if (params.state !== undefined && params.state.length > 512)
    return fail("invalid_request", "state is too long");
  if (params.response_type !== "code")
    return fail("unsupported_response_type", "only response_type=code");
  if (params.code_challenge_method !== "S256")
    return fail(
      "invalid_request",
      "PKCE with code_challenge_method=S256 is required",
    );
  if (
    !params.code_challenge ||
    !codeChallengePattern.test(params.code_challenge)
  )
    return fail("invalid_request", "code_challenge is missing or malformed");
  const scope = grantedScope(params.scope);
  if (!scope) return fail("invalid_scope", "unsupported scope");
  if (!params.resource || !resourceMatches(params.resource, origin))
    return fail(
      "invalid_target",
      "resource must be the PrigenFi MCP endpoint URL",
    );
  return {
    kind: "ok",
    request: {
      client,
      redirectUri,
      codeChallenge: params.code_challenge,
      state,
      scope,
      resource: oauthEndpoints(origin).resource,
    },
  };
}

/** Redirect back to the client with `iss` (RFC 9207) and `state`. */
export function clientRedirect(
  redirectUri: string,
  origin: string,
  values: Record<string, string | null | undefined>,
) {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(values))
    if (value) url.searchParams.set(key, value);
  url.searchParams.set("iss", oauthEndpoints(origin).issuer);
  return url.toString();
}
