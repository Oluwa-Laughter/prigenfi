/**
 * How to add PrigenFi's remote MCP server to common MCP clients.
 *
 * Formats were checked against each vendor's documentation on 2026-12-24:
 * - Claude custom connectors: support.claude.com/en/articles/11175166
 * - Claude Code: code.claude.com/docs/en/mcp
 * - ChatGPT developer mode: developers.openai.com/api/docs/guides/developer-mode
 * - VS Code (GitHub Copilot): code.visualstudio.com/docs/agents/reference/mcp-configuration
 * - Gemini CLI: github.com/google-gemini/gemini-cli docs/tools/mcp-server.md
 * - Codex: `codex mcp add --url --bearer-token-env-var` (existing guide)
 * Anything else gets the common `mcpServers` JSON shape and a pointer to its
 * own documentation; we do not publish paths we could not verify.
 *
 * Tokens never appear in generated text: commands read them from the
 * PRIGENFI_MCP_TOKEN environment variable or show a clearly marked placeholder.
 */

export type McpAccess = "public" | "owner";
export type McpClientId =
  | "claude"
  | "claude-code"
  | "chatgpt"
  | "codex"
  | "vscode"
  | "gemini"
  | "other";

export type McpSetup = {
  /** Plain-language steps, in order. */
  steps: string[];
  /** Copyable command or config, if this client has one. */
  snippet?: { label: string; code: string };
  /** A limit the owner should know before choosing this client. */
  note?: string;
};

export const MCP_CLIENTS: { id: McpClientId; name: string; kind: string }[] = [
  { id: "claude", name: "Claude", kind: "Web, desktop and mobile apps" },
  { id: "claude-code", name: "Claude Code", kind: "Terminal and IDE" },
  { id: "chatgpt", name: "ChatGPT", kind: "Developer mode" },
  { id: "codex", name: "Codex", kind: "Terminal" },
  { id: "vscode", name: "VS Code", kind: "GitHub Copilot agent mode" },
  { id: "gemini", name: "Gemini CLI", kind: "Terminal" },
  {
    id: "other",
    name: "Any MCP client",
    kind: "Cursor, Windsurf, Zed and more",
  },
];

export const TOKEN_ENV = "PRIGENFI_MCP_TOKEN";
const SERVER = { public: "prigenfi-public", owner: "prigenfi" } as const;

function json(value: unknown) {
  return JSON.stringify(value, null, 2);
}

export function mcpSetup(
  client: McpClientId,
  access: McpAccess,
  url: string,
  options: { oauth: boolean } = { oauth: false },
): McpSetup {
  const name = SERVER[access];
  const owner = access === "owner";
  const bearer = `Bearer \${${TOKEN_ENV}}`;
  const keyStep = `Create a one-time access key on My agents and keep it in your environment as ${TOKEN_ENV}. Never paste it into a chat, a URL or a shared file.`;
  switch (client) {
    case "claude":
      return {
        steps: [
          "Open Settings → Connectors and choose Add custom connector (on Team and Enterprise plans an owner adds it under Organization settings → Connectors).",
          "Paste the server URL.",
          owner
            ? options.oauth
              ? "Leave sign-in on OAuth. Claude opens a PrigenFi page where you sign in with your wallet and choose one research profile."
              : "Choose API key as the sign-in method, send it as Authorization: Bearer, and paste a one-time key from My agents."
            : "Choose no sign-in. Public research needs no key.",
          "Check that the connector lists only read-only research tools.",
        ],
      };
    case "claude-code":
      return {
        steps: owner
          ? [
              keyStep,
              "Run this in your terminal (add --scope user to use it in every project):",
            ]
          : [
              "Run this in your terminal (add --scope user to use it in every project):",
            ],
        snippet: {
          label: "Claude Code command",
          code: owner
            ? `claude mcp add --transport http ${name} ${url} --header "Authorization: ${bearer}"`
            : `claude mcp add --transport http ${name} ${url}`,
        },
        note: owner
          ? "Single quotes would stop your shell from reading the variable; keep the double quotes."
          : undefined,
      };
    case "chatgpt":
      return owner && !options.oauth
        ? {
            steps: [
              "ChatGPT's custom MCP servers accept OAuth or no sign-in, not access keys.",
              "Use the public research server in ChatGPT, or a client from this list that supports keys.",
            ],
            note: "Profile-scoped access in ChatGPT needs the operator to enable MCP sign-in (OAuth).",
          }
        : {
            steps: [
              "Turn on developer mode, then add a custom MCP server from the plugins page.",
              "Paste the server URL.",
              owner
                ? "Choose OAuth. ChatGPT opens a PrigenFi page where you sign in with your wallet and choose one research profile."
                : "Choose No authentication.",
              "Accept the warning about custom servers only after checking the tool list.",
            ],
          };
    case "codex":
      return {
        steps: owner
          ? [keyStep, "Run this in your terminal:"]
          : ["Run this in your terminal:"],
        snippet: {
          label: "Codex command",
          code: owner
            ? `codex mcp add ${name} --url ${url} --bearer-token-env-var ${TOKEN_ENV}`
            : `codex mcp add ${name} --url ${url}`,
        },
        note: `Check it with codex mcp get ${name} or /mcp inside Codex.`,
      };
    case "vscode":
      return {
        steps: [
          ...(owner ? [keyStep] : []),
          "Open Chat: Open Customizations → MCP Servers → Add Server → HTTP, or add this to .mcp.json (workspace) or your personal Copilot MCP config:",
        ],
        snippet: {
          label: "VS Code MCP config",
          code: json({
            mcpServers: {
              [name]: {
                type: "http",
                url,
                ...(owner ? { headers: { Authorization: bearer } } : {}),
              },
            },
          }),
        },
        note: owner
          ? "Do not commit a workspace file that holds a real key; the ${…} reference keeps it in your environment."
          : undefined,
      };
    case "gemini":
      return {
        steps: [
          ...(owner
            ? [
                "Create a one-time access key on My agents.",
                "Add this to ~/.gemini/settings.json (your user file, never a project file), replacing the placeholder with the key:",
              ]
            : [
                "Add this to ~/.gemini/settings.json or .gemini/settings.json:",
              ]),
        ],
        snippet: {
          label: "Gemini CLI settings",
          code: json({
            mcpServers: {
              [name]: {
                httpUrl: url,
                ...(owner
                  ? { headers: { Authorization: "Bearer <your-access-key>" } }
                  : {}),
              },
            },
          }),
        },
        note: owner
          ? "Gemini CLI documents variables only for local servers, so the key sits in the file. Keep the file private and revoke the key if it leaks."
          : undefined,
      };
    case "other":
      return {
        steps: [
          ...(owner ? [keyStep] : []),
          "Add a remote (Streamable HTTP) server in your client's MCP settings. Most clients accept this JSON shape; check their docs for the file location and how they read environment variables:",
        ],
        snippet: {
          label: "Generic MCP config",
          code: json({
            mcpServers: {
              [name]: {
                type: "http",
                url,
                ...(owner ? { headers: { Authorization: bearer } } : {}),
              },
            },
          }),
        },
        note: owner
          ? options.oauth
            ? "Clients that support MCP sign-in (OAuth) need only the URL."
            : undefined
          : "No key is needed for public research.",
      };
  }
}
