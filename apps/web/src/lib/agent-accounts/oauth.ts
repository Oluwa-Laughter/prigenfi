import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpsRequest } from "node:https";
import { agentAccountsConfig } from "./config";
import { agentDb } from "./db";
import type { RemoteResearchScope } from "./mcp";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  type AuthorizationCheck,
  type AuthorizationParams,
  accessTokenPattern,
  CODE_TTL_SECONDS,
  checkAuthorization,
  dcrClientIdPattern,
  GRANT_MAX_HOURS,
  isCimdClientId,
  isPublicAddress,
  type OAuthClient,
  oauthEnabled,
  oauthEndpoints,
  parseCimdDocument,
  pkceS256Matches,
  refreshTokenPattern,
  resourceMatches,
  grantedScope,
  type ValidatedAuthorization,
} from "./oauth-policy";
import {
  type CurrentAuthSession,
  randomToken,
  sha256,
  validateContractSession,
} from "./session";

/**
 * Database side of the MCP OAuth 2.1 authorization server (migration 0010).
 * Codes, access tokens and refresh tokens are stored as SHA-256 hashes only
 * and never logged. Every access-token use re-checks the grant, the research
 * profile, the configured chain, the audience and, for a smart account, the
 * consenting session's ERC-1271 signature against current chain state.
 */

const MAX_CIMD_BYTES = 5120;
const cimdCache = new Map<string, { at: number; client: OAuthClient | null }>();
const CIMD_CACHE_MS = 300_000;

/**
 * Fetch a Client ID Metadata Document with SSRF guards: https only, public
 * unicast addresses only (checked at connect time, so DNS rebinding cannot
 * swap in a private address), no redirects, 5 s timeout, 5 KiB cap.
 */
function fetchCimd(url: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      url,
      {
        method: "GET",
        headers: { accept: "application/json" },
        timeout: 5000,
        lookup: (hostname, options, callback) => {
          dnsLookup(hostname, { all: true }, (error, addresses) => {
            const list = addresses as LookupAddress[] | undefined;
            if (error || !list?.length)
              return callback(error ?? new Error("CIMD_DNS"), "", 4);
            if (!list.every((entry) => isPublicAddress(entry.address)))
              return callback(new Error("CIMD_ADDRESS_NOT_PUBLIC"), "", 4);
            if ((options as { all?: boolean }).all)
              return (
                callback as unknown as (
                  e: Error | null,
                  a: LookupAddress[],
                ) => void
              )(null, list);
            callback(null, list[0].address, list[0].family);
          });
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error("CIMD_STATUS"));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_CIMD_BYTES) {
            req.destroy();
            reject(new Error("CIMD_TOO_LARGE"));
          } else chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            reject(new Error("CIMD_JSON"));
          }
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("CIMD_TIMEOUT")));
    req.on("error", reject);
    req.end();
  });
}

/** A dynamically registered client from Postgres, or a CIMD client by URL. */
export async function resolveOAuthClient(
  clientId: string | undefined,
): Promise<OAuthClient | null> {
  if (!clientId) return null;
  if (dcrClientIdPattern.test(clientId)) {
    const rows = await agentDb()<
      { client_id: string; client_name: string; redirect_uris: string[] }[]
    >`SELECT client_id,client_name,redirect_uris FROM prigenfi_oauth_clients
      WHERE client_id=${clientId}`;
    return rows.length
      ? {
          clientId: rows[0].client_id,
          clientName: rows[0].client_name,
          redirectUris: rows[0].redirect_uris,
          kind: "dcr",
        }
      : null;
  }
  if (!isCimdClientId(clientId)) return null;
  const cached = cimdCache.get(clientId);
  if (cached && Date.now() - cached.at < CIMD_CACHE_MS) return cached.client;
  let client: OAuthClient | null = null;
  try {
    client = parseCimdDocument(await fetchCimd(clientId), clientId);
  } catch {
    client = null;
  }
  if (cimdCache.size > 500) cimdCache.clear();
  cimdCache.set(clientId, { at: Date.now(), client });
  return client;
}

export async function registerOAuthClient(input: {
  clientName: string;
  redirectUris: string[];
}) {
  const clientId = "pfc_" + randomToken().slice(0, 32);
  const rows = await agentDb()<{ created_at: Date }[]>`
    INSERT INTO prigenfi_oauth_clients (client_id,client_name,redirect_uris)
    VALUES (${clientId},${input.clientName},${input.redirectUris})
    RETURNING created_at`;
  return {
    clientId,
    issuedAt: Math.floor(rows[0].created_at.getTime() / 1000),
  };
}

export async function validateAuthorizationRequest(
  params: AuthorizationParams,
): Promise<AuthorizationCheck> {
  const cfg = agentAccountsConfig();
  const client = await resolveOAuthClient(params.client_id);
  return checkAuthorization(params, client, cfg.origin);
}

export type ConsentProfile = {
  id: string;
  label: string;
  host: string;
  allowedNetworks: string[];
  allowedMarkets: string[];
  expiresAt: string;
};

/** Live research profiles the signed-in owner can bind a grant to. */
export async function consentProfiles(owner: {
  address: string;
  chainId: number;
}): Promise<ConsentProfile[]> {
  const rows = await agentDb()<
    {
      id: string;
      label: string;
      host: string;
      allowed_networks: string[];
      allowed_markets: string[];
      expires_at: Date;
    }[]
  >`SELECT id,label,host,allowed_networks,allowed_markets,expires_at
    FROM prigenfi_research_agents
    WHERE owner_address=${owner.address} AND chain_id=${owner.chainId}
      AND host<>'prigenfi' AND revoked_at IS NULL AND expires_at>now()
    ORDER BY created_at DESC LIMIT 20`;
  return rows.map((row) => ({
    id: row.id,
    label: row.label,
    host: row.host,
    allowedNetworks: row.allowed_networks,
    allowedMarkets: row.allowed_markets,
    expiresAt: row.expires_at.toISOString(),
  }));
}

/**
 * Store a one-time code for an owner-approved request, bound to the chosen
 * profile and, for a smart account, to the consenting live session.
 * Returns null when the profile is not one of the owner's live profiles.
 */
export async function issueAuthorizationCode(
  request: ValidatedAuthorization,
  auth: CurrentAuthSession,
  agentId: string,
): Promise<string | null> {
  const code = randomToken();
  const rows = await agentDb()<{ code_hash: string }[]>`
    INSERT INTO prigenfi_oauth_codes
      (code_hash,client_id,redirect_uri,code_challenge,resource,scope,agent_id,
       owner_address,chain_id,auth_kind,auth_session_hash,expires_at)
    SELECT ${sha256(code)},${request.client.clientId},${request.redirectUri},
      ${request.codeChallenge},${request.resource},${request.scope},a.id,
      a.owner_address,a.chain_id,${auth.authKind},
      ${auth.authKind === "erc1271" ? auth.tokenHash : null},
      now()+make_interval(secs=>${CODE_TTL_SECONDS})
    FROM prigenfi_research_agents a
    WHERE a.id=${agentId} AND a.owner_address=${auth.address}
      AND a.host<>'prigenfi'
      AND a.chain_id=${auth.chainId} AND a.revoked_at IS NULL AND a.expires_at>now()
      AND NOT EXISTS (SELECT 1 FROM prigenfi_owner_pauses s
        WHERE s.owner_address=a.owner_address AND s.chain_id=a.chain_id)
    RETURNING code_hash`;
  return rows.length ? code : null;
}

export type TokenResult = { status: number; body: Record<string, unknown> };
const oauthError = (error: string, status = 400): TokenResult => ({
  status,
  body: { error },
});

type GrantRow = {
  id: string;
  client_id: string;
  agent_id: string;
  owner_address: string;
  chain_id: number;
  auth_kind: "eoa" | "erc1271";
  auth_session_hash: string | null;
  resource: string;
  scope: string;
  expires_at: Date;
};

/** For a smart-account grant, the consenting session must still validate. */
async function grantSessionValid(grant: {
  auth_kind: string;
  auth_session_hash: string | null;
  owner_address: string;
  chain_id: number;
}) {
  if (grant.auth_kind === "eoa") return true;
  if (grant.auth_kind !== "erc1271" || !grant.auth_session_hash) return false;
  return !!(await validateContractSession(grant.auth_session_hash, {
    address: grant.owner_address,
    chainId: grant.chain_id,
  }));
}

/** Mint an access token and a fresh refresh token for a live grant. */
async function mintTokens(
  tx: ReturnType<typeof agentDb>,
  grant: GrantRow,
): Promise<TokenResult> {
  const access = "pfa_" + randomToken();
  const refresh = "pfr_" + randomToken();
  const rows = await tx<{ access_expires: Date }[]>`
    INSERT INTO prigenfi_oauth_tokens (token_hash,grant_id,kind,expires_at)
    VALUES (${sha256(access)},${grant.id},'access',
      least(now()+make_interval(secs=>${ACCESS_TOKEN_TTL_SECONDS}),${grant.expires_at})),
      (${sha256(refresh)},${grant.id},'refresh',${grant.expires_at})
    RETURNING expires_at AS access_expires`;
  const expiresIn = Math.max(
    1,
    Math.floor((rows[0].access_expires.getTime() - Date.now()) / 1000),
  );
  return {
    status: 200,
    body: {
      access_token: access,
      token_type: "Bearer",
      expires_in: Math.min(expiresIn, ACCESS_TOKEN_TTL_SECONDS),
      refresh_token: refresh,
      scope: grant.scope,
    },
  };
}

async function exchangeCode(form: URLSearchParams): Promise<TokenResult> {
  const cfg = agentAccountsConfig();
  const code = form.get("code") ?? "";
  const clientId = form.get("client_id") ?? "";
  if (!/^[a-f0-9]{64}$/.test(code) || !clientId)
    return oauthError("invalid_request");
  const sql = agentDb();
  const codeHash = sha256(code);
  const used = await sql<
    {
      client_id: string;
      redirect_uri: string;
      code_challenge: string;
      resource: string;
      scope: string;
      agent_id: string;
      owner_address: string;
      chain_id: number;
      auth_kind: "eoa" | "erc1271";
      auth_session_hash: string | null;
    }[]
  >`UPDATE prigenfi_oauth_codes SET used_at=now()
    WHERE code_hash=${codeHash} AND used_at IS NULL AND expires_at>now()
    RETURNING client_id,redirect_uri,code_challenge,resource,scope,agent_id,
      owner_address,chain_id,auth_kind,auth_session_hash`;
  if (!used.length) {
    // A replayed code revokes everything issued from it (OAuth 2.1 4.1.3).
    await sql`UPDATE prigenfi_oauth_grants SET revoked_at=now()
      WHERE origin_code_hash=${codeHash} AND revoked_at IS NULL`;
    return oauthError("invalid_grant");
  }
  const row = used[0];
  if (row.client_id !== clientId) return oauthError("invalid_grant");
  const redirectUri = form.get("redirect_uri");
  if (redirectUri !== null && redirectUri !== row.redirect_uri)
    return oauthError("invalid_grant");
  if (!pkceS256Matches(form.get("code_verifier"), row.code_challenge))
    return oauthError("invalid_grant");
  const resource = form.get("resource");
  if (resource !== null && !resourceMatches(resource, cfg.origin))
    return oauthError("invalid_target");
  if (row.chain_id !== cfg.chainId) return oauthError("invalid_grant");
  let sessionExpires: Date | null = null;
  if (row.auth_kind === "erc1271") {
    if (!row.auth_session_hash) return oauthError("invalid_grant");
    const session = await validateContractSession(row.auth_session_hash, {
      address: row.owner_address,
      chainId: row.chain_id,
    });
    if (!session) return oauthError("invalid_grant");
    sessionExpires = session.expiresAt;
  }
  return sql.begin(async (tx): Promise<TokenResult> => {
    const grants = await tx<GrantRow[]>`
      INSERT INTO prigenfi_oauth_grants
        (client_id,agent_id,owner_address,chain_id,auth_kind,auth_session_hash,
         resource,scope,origin_code_hash,expires_at)
      SELECT ${row.client_id},a.id,a.owner_address,a.chain_id,${row.auth_kind},
        ${row.auth_session_hash},${row.resource},${row.scope},${codeHash},
        least(a.expires_at,now()+make_interval(hours=>${GRANT_MAX_HOURS}),
          ${sessionExpires ?? new Date("9999-01-01T00:00:00.000Z")})
      FROM prigenfi_research_agents a
      WHERE a.id=${row.agent_id} AND a.owner_address=${row.owner_address}
        AND a.chain_id=${row.chain_id} AND a.revoked_at IS NULL AND a.expires_at>now()
        AND NOT EXISTS (SELECT 1 FROM prigenfi_owner_pauses s
        WHERE s.owner_address=a.owner_address AND s.chain_id=a.chain_id)
      RETURNING id,client_id,agent_id,owner_address,chain_id,auth_kind,
        auth_session_hash,resource,scope,expires_at`;
    if (!grants.length) return oauthError("invalid_grant");
    return mintTokens(tx, grants[0]);
  });
}

async function refreshGrant(form: URLSearchParams): Promise<TokenResult> {
  const cfg = agentAccountsConfig();
  const token = form.get("refresh_token") ?? "";
  const clientId = form.get("client_id") ?? "";
  if (!refreshTokenPattern.test(token) || !clientId)
    return oauthError("invalid_request");
  const resource = form.get("resource");
  if (resource !== null && !resourceMatches(resource, cfg.origin))
    return oauthError("invalid_target");
  if (form.get("scope") !== null && !grantedScope(form.get("scope")))
    return oauthError("invalid_scope");
  const sql = agentDb();
  const tokenHash = sha256(token);
  const rotated = await sql<{ grant_id: string }[]>`
    UPDATE prigenfi_oauth_tokens SET used_at=now()
    WHERE token_hash=${tokenHash} AND kind='refresh' AND used_at IS NULL
      AND revoked_at IS NULL AND expires_at>now()
    RETURNING grant_id`;
  if (!rotated.length) {
    // Reuse of a rotated refresh token: revoke the entire grant.
    await sql`UPDATE prigenfi_oauth_grants g SET revoked_at=now()
      FROM prigenfi_oauth_tokens t
      WHERE t.token_hash=${tokenHash} AND t.kind='refresh'
        AND t.used_at IS NOT NULL AND t.grant_id=g.id AND g.revoked_at IS NULL`;
    return oauthError("invalid_grant");
  }
  const grants = await sql<GrantRow[]>`
    SELECT g.id,g.client_id,g.agent_id,g.owner_address,g.chain_id,g.auth_kind,
      g.auth_session_hash,g.resource,g.scope,g.expires_at
    FROM prigenfi_oauth_grants g JOIN prigenfi_research_agents a ON a.id=g.agent_id
    WHERE g.id=${rotated[0].grant_id} AND g.revoked_at IS NULL AND g.expires_at>now()
      AND a.revoked_at IS NULL AND a.expires_at>now() AND a.chain_id=${cfg.chainId}
      AND NOT EXISTS (SELECT 1 FROM prigenfi_owner_pauses s
        WHERE s.owner_address=a.owner_address AND s.chain_id=a.chain_id)`;
  const grant = grants[0];
  if (!grant) return oauthError("invalid_grant");
  if (grant.client_id !== clientId) {
    await sql`UPDATE prigenfi_oauth_grants SET revoked_at=now() WHERE id=${grant.id}`;
    return oauthError("invalid_grant");
  }
  if (resource !== null && resource !== grant.resource)
    return oauthError("invalid_target");
  if (!(await grantSessionValid(grant))) return oauthError("invalid_grant");
  return sql.begin((tx) => mintTokens(tx, grant));
}

/** Token endpoint body (application/x-www-form-urlencoded). */
export async function tokenEndpoint(form: URLSearchParams) {
  if (!oauthEnabled()) return oauthError("temporarily_unavailable", 503);
  const grantType = form.get("grant_type");
  if (grantType === "authorization_code") return exchangeCode(form);
  if (grantType === "refresh_token") return refreshGrant(form);
  return oauthError("unsupported_grant_type");
}

/**
 * RFC 7009 revocation. Revoking either token revokes the whole grant. Unknown
 * tokens are a successful no-op; a token of another client is refused.
 */
export async function revokeEndpoint(
  form: URLSearchParams,
): Promise<TokenResult> {
  const token = form.get("token") ?? "";
  const clientId = form.get("client_id") ?? "";
  if (!token || !clientId) return oauthError("invalid_request");
  if (!accessTokenPattern.test(token) && !refreshTokenPattern.test(token))
    return { status: 200, body: {} };
  const sql = agentDb();
  const rows = await sql<{ grant_id: string; client_id: string }[]>`
    SELECT t.grant_id,g.client_id FROM prigenfi_oauth_tokens t
    JOIN prigenfi_oauth_grants g ON g.id=t.grant_id
    WHERE t.token_hash=${sha256(token)}`;
  if (!rows.length) return { status: 200, body: {} };
  if (rows[0].client_id !== clientId) return oauthError("invalid_client", 401);
  await sql`UPDATE prigenfi_oauth_grants SET revoked_at=now()
    WHERE id=${rows[0].grant_id} AND revoked_at IS NULL`;
  return { status: 200, body: {} };
}

/**
 * Resource-server check for one MCP HTTP exchange: the token must be a live
 * access token whose grant is for THIS resource (audience), whose profile is
 * live on the configured chain and, for a smart account, whose consenting
 * session still validates. Consumes the grant's 30-request/minute budget.
 */
export async function authorizeOAuthAccess(
  token: string,
): Promise<RemoteResearchScope | null> {
  if (!oauthEnabled() || !accessTokenPattern.test(token)) return null;
  const cfg = agentAccountsConfig();
  const audience = oauthEndpoints(cfg.origin).resource;
  const sql = agentDb();
  const tokenHash = sha256(token);
  const found = await sql<
    {
      grant_id: string;
      resource: string;
      auth_kind: string;
      auth_session_hash: string | null;
      owner_address: string;
      chain_id: number;
    }[]
  >`SELECT g.id AS grant_id,g.resource,g.auth_kind,g.auth_session_hash,
      g.owner_address,g.chain_id
    FROM prigenfi_oauth_tokens t
    JOIN prigenfi_oauth_grants g ON g.id=t.grant_id
    JOIN prigenfi_research_agents a ON a.id=g.agent_id
    WHERE t.token_hash=${tokenHash} AND t.kind='access' AND t.revoked_at IS NULL
      AND t.expires_at>now() AND g.revoked_at IS NULL AND g.expires_at>now()
      AND a.revoked_at IS NULL AND a.expires_at>now()
      AND a.chain_id=${cfg.chainId} AND g.chain_id=${cfg.chainId}
      AND a.owner_address=g.owner_address
      AND NOT EXISTS (SELECT 1 FROM prigenfi_owner_pauses s
        WHERE s.owner_address=a.owner_address AND s.chain_id=a.chain_id)
      LIMIT 1`;
  const grant = found[0];
  // Audience binding (RFC 8707): a token for any other resource is rejected.
  if (!grant || grant.resource !== audience) return null;
  if (!(await grantSessionValid(grant))) return null;
  const rows = await sql<
    {
      agent_id: string;
      label: string;
      host: string;
      allowed_networks: string[];
      allowed_markets: string[];
      expires_at: Date;
      owner_address: string;
      chain_id: number;
    }[]
  >`UPDATE prigenfi_oauth_grants g
    SET last_used_at=now(),
      window_count=CASE WHEN g.window_started_at>now()-interval '1 minute'
        THEN g.window_count+1 ELSE 1 END,
      window_started_at=CASE WHEN g.window_started_at>now()-interval '1 minute'
        THEN g.window_started_at ELSE now() END
    FROM prigenfi_research_agents a
    WHERE g.id=${grant.grant_id} AND a.id=g.agent_id AND g.revoked_at IS NULL
      AND g.expires_at>now() AND a.revoked_at IS NULL AND a.expires_at>now()
      AND a.chain_id=${cfg.chainId} AND g.resource=${audience}
      AND (g.window_started_at<=now()-interval '1 minute' OR g.window_count<30)
    RETURNING a.id AS agent_id,a.label,a.host,a.allowed_networks,a.allowed_markets,
      a.expires_at,a.owner_address,a.chain_id`;
  if (!rows.length) return null;
  const r = rows[0];
  return {
    agentId: r.agent_id,
    label: r.label,
    host: r.host,
    allowedNetworks: r.allowed_networks,
    allowedMarkets: r.allowed_markets,
    expiresAt: r.expires_at.toISOString(),
    ownerAddress: r.owner_address,
    chainId: r.chain_id,
  };
}
