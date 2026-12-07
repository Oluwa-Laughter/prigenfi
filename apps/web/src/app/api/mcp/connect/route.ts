import { agentAccountsConfig } from "@/lib/agent-accounts/config";
import { remoteMcpEnabled } from "@/lib/agent-accounts/mcp";
import { publicMcpEnabled } from "@/lib/agent-accounts/public-mcp";
import {
  oauthEnabled,
  oauthEndpoints,
} from "@/lib/agent-accounts/oauth-policy";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  try {
    const config = agentAccountsConfig();
    return Response.json(
      {
        publicResearch: {
          enabled: publicMcpEnabled(),
          endpoint: publicMcpEnabled()
            ? `${config.origin}/api/mcp/public`
            : null,
          authentication: "none",
        },
        walletScopedResearch: {
          enabled: remoteMcpEnabled(),
          endpoint: remoteMcpEnabled() ? `${config.origin}/api/mcp` : null,
          authentication: "expiring-owner-issued-bearer",
          oauth: {
            enabled: oauthEnabled(),
            protectedResourceMetadata: oauthEnabled()
              ? oauthEndpoints(config.origin).resourceMetadata
              : null,
          },
        },
        skillsPath: "/skills/index.json",
        executionAllowed: false,
      },
      { headers },
    );
  } catch {
    return Response.json(
      {
        publicResearch: {
          enabled: false,
          endpoint: null,
          authentication: "none",
        },
        walletScopedResearch: {
          enabled: false,
          endpoint: null,
          authentication: "expiring-owner-issued-bearer",
          oauth: { enabled: false, protectedResourceMetadata: null },
        },
        skillsPath: "/skills/index.json",
        executionAllowed: false,
      },
      { headers },
    );
  }
}
