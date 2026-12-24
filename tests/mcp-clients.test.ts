import { describe, expect, it } from "vitest";
import {
  MCP_CLIENTS,
  mcpSetup,
  TOKEN_ENV,
} from "../apps/web/src/lib/mcp-clients";

const URL_PUBLIC = "https://prigenfi.example/api/mcp/public";
const URL_OWNER = "https://prigenfi.example/api/mcp";

describe("MCP client setup", () => {
  it("covers several clients, not only one vendor", () => {
    expect(MCP_CLIENTS.map((c) => c.id)).toEqual([
      "claude",
      "claude-code",
      "chatgpt",
      "codex",
      "vscode",
      "gemini",
      "other",
    ]);
  });

  it("gives every client steps for both access levels", () => {
    for (const { id } of MCP_CLIENTS)
      for (const oauth of [false, true]) {
        const pub = mcpSetup(id, "public", URL_PUBLIC, { oauth });
        const own = mcpSetup(id, "owner", URL_OWNER, { oauth });
        expect(pub.steps.length, id).toBeGreaterThan(0);
        expect(own.steps.length, id).toBeGreaterThan(0);
      }
  });

  it("never asks for a key on public research", () => {
    for (const { id } of MCP_CLIENTS) {
      const text = JSON.stringify(mcpSetup(id, "public", URL_PUBLIC));
      expect(text, id).not.toContain("Authorization");
      expect(text, id).not.toContain(TOKEN_ENV);
    }
  });

  it("reads owner keys from the environment or a marked placeholder, never inline", () => {
    for (const { id } of MCP_CLIENTS) {
      const setup = mcpSetup(id, "owner", URL_OWNER);
      const code = setup.snippet?.code ?? "";
      if (!code.includes("Authorization")) continue;
      expect(
        code.includes(`\${${TOKEN_ENV}}`) || code.includes("<your-access-key>"),
        id,
      ).toBe(true);
    }
    expect(mcpSetup("codex", "owner", URL_OWNER).snippet?.code).toBe(
      `codex mcp add prigenfi --url ${URL_OWNER} --bearer-token-env-var ${TOKEN_ENV}`,
    );
    expect(mcpSetup("claude-code", "owner", URL_OWNER).snippet?.code).toBe(
      `claude mcp add --transport http prigenfi ${URL_OWNER} --header "Authorization: Bearer \${${TOKEN_ENV}}"`,
    );
  });

  it("emits valid JSON configs", () => {
    for (const id of ["vscode", "gemini", "other"] as const)
      for (const access of ["public", "owner"] as const) {
        const code = mcpSetup(id, access, URL_OWNER).snippet?.code ?? "";
        expect(() => JSON.parse(code), `${id}/${access}`).not.toThrow();
      }
  });

  it("does not offer ChatGPT key access it does not support", () => {
    const setup = mcpSetup("chatgpt", "owner", URL_OWNER, { oauth: false });
    expect(setup.snippet).toBeUndefined();
    expect(setup.steps.join(" ")).toMatch(/OAuth or no sign-in/);
  });
});
