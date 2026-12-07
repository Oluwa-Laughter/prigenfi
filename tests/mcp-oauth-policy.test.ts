import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  authorizationServerMetadata,
  checkAuthorization,
  clientRedirect,
  grantedScope,
  isCimdClientId,
  isPublicAddress,
  OAUTH_SCOPE,
  type OAuthClient,
  oauthEnabled,
  parseCimdDocument,
  pkceS256Matches,
  protectedResourceMetadata,
  registrationSchema,
  resourceMatches,
  validRedirectUri,
  wwwAuthenticate,
} from "../apps/web/src/lib/agent-accounts/oauth-policy";

const origin = "https://app.prigenfi.example";
const client: OAuthClient = {
  clientId: "pfc_" + "a".repeat(32),
  clientName: "Test host",
  redirectUris: ["http://127.0.0.1:4567/callback"],
  kind: "dcr",
};
const verifier = "x".repeat(43) + "-._~ABC123";
const challenge = createHash("sha256").update(verifier).digest("base64url");
const good = {
  response_type: "code",
  client_id: client.clientId,
  redirect_uri: client.redirectUris[0],
  code_challenge: challenge,
  code_challenge_method: "S256",
  state: "s1",
  scope: OAUTH_SCOPE,
  resource: origin + "/api/mcp",
};

describe("MCP OAuth metadata (RFC 9728 / RFC 8414)", () => {
  it("advertises one audience-bound resource and an S256-only public-client AS", () => {
    expect(protectedResourceMetadata(origin)).toMatchObject({
      resource: origin + "/api/mcp",
      authorization_servers: [origin],
      scopes_supported: [OAUTH_SCOPE],
      bearer_methods_supported: ["header"],
    });
    const as = authorizationServerMetadata(origin);
    expect(as.issuer).toBe(origin);
    expect(as.code_challenge_methods_supported).toEqual(["S256"]);
    expect(as.token_endpoint_auth_methods_supported).toEqual(["none"]);
    expect(as.response_types_supported).toEqual(["code"]);
    expect(as.grant_types_supported).toEqual([
      "authorization_code",
      "refresh_token",
    ]);
    expect(as.authorization_response_iss_parameter_supported).toBe(true);
    expect(as.client_id_metadata_document_supported).toBe(true);
    expect(JSON.stringify(as)).not.toContain("offline_access");
    expect(wwwAuthenticate(origin, "invalid_token")).toBe(
      `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp", scope="${OAUTH_SCOPE}", error="invalid_token"`,
    );
  });

  it("is off unless both the hosted MCP and OAuth flags are set", () => {
    expect(oauthEnabled({})).toBe(false);
    expect(oauthEnabled({ PRIGENFI_MCP_OAUTH_ENABLED: "true" })).toBe(false);
    expect(
      oauthEnabled({
        PRIGENFI_MCP_OAUTH_ENABLED: "true",
        PRIGENFI_MCP_HTTP_ENABLED: "true",
      }),
    ).toBe(true);
  });
});

describe("authorization request validation", () => {
  it("accepts a well-formed PKCE S256 request for the MCP resource", () => {
    const result = checkAuthorization(good, client, origin);
    expect(result.kind).toBe("ok");
    if (result.kind === "ok")
      expect(result.request.resource).toBe(origin + "/api/mcp");
  });

  it("never redirects for an unknown client or an unregistered redirect URI", () => {
    expect(checkAuthorization(good, null, origin)).toEqual({
      kind: "fatal",
      error: "UNKNOWN_CLIENT",
    });
    for (const redirect_uri of [
      "http://127.0.0.1:4567/callback/extra",
      "http://127.0.0.1:4568/callback",
      "https://evil.example/callback",
      undefined,
    ])
      expect(
        checkAuthorization({ ...good, redirect_uri }, client, origin).kind,
      ).toBe("fatal");
  });

  it("rejects plain PKCE, missing PKCE, other response types, scopes and audiences", () => {
    const err = (patch: Record<string, string | undefined>) => {
      const r = checkAuthorization({ ...good, ...patch }, client, origin);
      return r.kind === "redirect-error" ? r.error : r.kind;
    };
    expect(err({ code_challenge_method: "plain" })).toBe("invalid_request");
    expect(err({ code_challenge_method: undefined })).toBe("invalid_request");
    expect(err({ code_challenge: "short" })).toBe("invalid_request");
    expect(err({ response_type: "token" })).toBe("unsupported_response_type");
    expect(err({ scope: "wallet:sign" })).toBe("invalid_scope");
    expect(err({ scope: `${OAUTH_SCOPE} offline_access` })).toBe("ok");
    expect(err({ resource: undefined })).toBe("invalid_target");
    expect(err({ resource: origin + "/api/mcp/public" })).toBe(
      "invalid_target",
    );
    expect(err({ resource: "https://other.example/api/mcp" })).toBe(
      "invalid_target",
    );
    expect(err({ resource: origin + "/api/mcp?x=1" })).toBe("invalid_target");
    expect(err({ resource: origin + "/api/mcp#f" })).toBe("invalid_target");
  });

  it("returns iss and state on every client redirect (RFC 9207)", () => {
    const url = new URL(
      clientRedirect(client.redirectUris[0], origin, {
        code: "c",
        state: "s1",
      }),
    );
    expect(url.searchParams.get("iss")).toBe(origin);
    expect(url.searchParams.get("state")).toBe("s1");
  });
});

describe("PKCE, scope, resource and redirect rules", () => {
  it("verifies S256 only with the exact verifier", () => {
    expect(pkceS256Matches(verifier, challenge)).toBe(true);
    expect(pkceS256Matches(verifier + "a", challenge)).toBe(false);
    expect(pkceS256Matches("short", challenge)).toBe(false);
    expect(pkceS256Matches(challenge, challenge)).toBe(false);
  });

  it("grants only the research scope", () => {
    expect(grantedScope(undefined)).toBe(OAUTH_SCOPE);
    expect(grantedScope("offline_access")).toBe(OAUTH_SCOPE);
    expect(grantedScope("admin")).toBeNull();
  });

  it("matches the canonical resource, accepting uppercase scheme and host", () => {
    expect(resourceMatches(origin + "/api/mcp", origin)).toBe(true);
    expect(
      resourceMatches("HTTPS://APP.PRIGENFI.EXAMPLE/api/mcp", origin),
    ).toBe(true);
    expect(resourceMatches(origin + "/api/mcp/", origin)).toBe(false);
    expect(resourceMatches(origin, origin)).toBe(false);
  });

  it("allows only https or loopback http redirect URIs", () => {
    expect(validRedirectUri("https://host.example/cb")).toBe(true);
    expect(validRedirectUri("http://localhost:3000/cb")).toBe(true);
    expect(validRedirectUri("http://[::1]:3000/cb")).toBe(true);
    expect(validRedirectUri("http://host.example/cb")).toBe(false);
    expect(validRedirectUri("https://host.example/cb#frag")).toBe(false);
    expect(validRedirectUri("https://u:p@host.example/cb")).toBe(false);
    expect(validRedirectUri("myapp://callback")).toBe(false);
  });

  it("registers only public clients without client secrets", () => {
    expect(
      registrationSchema.safeParse({
        redirect_uris: ["http://127.0.0.1:1/cb"],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
      }).success,
    ).toBe(true);
    expect(
      registrationSchema.safeParse({
        redirect_uris: ["http://127.0.0.1:1/cb"],
        token_endpoint_auth_method: "client_secret_basic",
      }).success,
    ).toBe(false);
    expect(
      registrationSchema.safeParse({
        redirect_uris: ["http://127.0.0.1:1/cb"],
        grant_types: ["client_credentials"],
      }).success,
    ).toBe(false);
    expect(registrationSchema.safeParse({ redirect_uris: [] }).success).toBe(
      false,
    );
  });
});

describe("Client ID Metadata Documents and SSRF guards", () => {
  it("accepts only https client ids with a path on a public DNS name", () => {
    expect(isCimdClientId("https://client.example/oauth/meta.json")).toBe(true);
    for (const bad of [
      "http://client.example/meta.json",
      "https://client.example/",
      "https://127.0.0.1/meta.json",
      "https://[::1]/meta.json",
      "https://localhost/meta.json",
      "https://x.localhost/meta.json",
      "https://client.example:8443/meta.json",
      "https://client.example/meta.json#x",
      "https://intranet/meta.json",
    ])
      expect(isCimdClientId(bad), bad).toBe(false);
  });

  it("validates the document's client_id against its URL exactly", () => {
    const url = "https://client.example/oauth/meta.json";
    const doc = {
      client_id: url,
      client_name: "Example",
      redirect_uris: ["http://127.0.0.1:3000/callback"],
      token_endpoint_auth_method: "none",
    };
    expect(parseCimdDocument(doc, url)).toEqual({
      clientId: url,
      clientName: "Example",
      redirectUris: doc.redirect_uris,
      kind: "cimd",
    });
    expect(parseCimdDocument({ ...doc, client_id: url + "x" }, url)).toBeNull();
    expect(
      parseCimdDocument(
        { ...doc, token_endpoint_auth_method: "private_key_jwt" },
        url,
      ),
    ).toBeNull();
    expect(
      parseCimdDocument(
        { ...doc, redirect_uris: ["http://evil.example/"] },
        url,
      ),
    ).toBeNull();
    expect(
      parseCimdDocument({ ...doc, client_name: undefined }, url),
    ).toBeNull();
  });

  it("classifies private, loopback, link-local and mapped addresses as non-public", () => {
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "fe80::1",
      "fd00::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "not-an-ip",
    ])
      expect(isPublicAddress(ip), ip).toBe(false);
    expect(isPublicAddress("93.184.216.34")).toBe(true);
    expect(isPublicAddress("2606:4700:4700::1111")).toBe(true);
  });
});
