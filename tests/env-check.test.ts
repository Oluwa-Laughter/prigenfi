import { describe, expect, it } from "vitest";
import {
  assessOperatorEnvironment,
  parseEnvFile,
  scanEnvFilesForKeys,
} from "../scripts/env-check-core";

const SECRET_VALUES = [
  "postgres://user:SuperSecretPassw0rd@db.internal.example:5432/prigenfi",
  "a".repeat(64),
  "https://sepolia.provider.example/v3/PROVIDER_KEY_123456",
  "placeholder-not-a-real-signing-key",
];

const goodBackend = {
  PRIGENFI_DATABASE_URL: SECRET_VALUES[0],
  PRIGENFI_APP_ORIGIN: "https://app.prigenfi.example",
  PRIGENFI_AUTH_CHAIN_ID: "11155111",
  PRIGENFI_AUTH_RPC_URL: SECRET_VALUES[2],
  PRIGENFI_AUTH_PROOF_KEY: SECRET_VALUES[1],
};
const find = (
  checks: ReturnType<typeof assessOperatorEnvironment>,
  name: string,
) => checks.find((check) => check.name === name);

describe("operator environment check", () => {
  it("never echoes configured values, hosts or secrets", () => {
    const checks = assessOperatorEnvironment({
      ...goodBackend,
      DEPLOYER_PRIVATE_KEY: SECRET_VALUES[3],
      PRIGENFI_VENUE_PRIMARY_RPC: SECRET_VALUES[2],
      PRIGENFI_ASSESS_SEPOLIA_RPC: SECRET_VALUES[2],
    });
    const output = JSON.stringify(checks);
    for (const value of SECRET_VALUES) expect(output).not.toContain(value);
    expect(output).not.toContain("provider.example");
    expect(output).not.toContain("db.internal");
  });

  it("accepts a complete HTTPS testnet backend", () => {
    const checks = assessOperatorEnvironment(goodBackend);
    expect(find(checks, "account-service")?.status).toBe("ok");
    expect(find(checks, "PRIGENFI_AUTH_PROOF_KEY")?.status).toBe("ok");
    expect(
      checks.some((c) => c.status === "danger" || c.status === "invalid"),
    ).toBe(false);
  });

  it("flags signing secrets and NEXT_PUBLIC server secrets as danger", () => {
    const checks = assessOperatorEnvironment({
      SEPOLIA_PRIVATE_KEY: "x",
      WALLET_MNEMONIC: "x",
      NEXT_PUBLIC_DATABASE_URL: "x",
    });
    expect(
      checks
        .filter((c) => c.status === "danger")
        .map((c) => c.name)
        .sort(),
    ).toEqual([
      "NEXT_PUBLIC_DATABASE_URL",
      "SEPOLIA_PRIVATE_KEY",
      "WALLET_MNEMONIC",
    ]);
  });

  it("rejects what the app itself rejects", () => {
    for (const bad of [
      { PRIGENFI_APP_ORIGIN: "http://app.prigenfi.example" },
      { PRIGENFI_APP_ORIGIN: "https://app.prigenfi.example/path" },
      { PRIGENFI_AUTH_CHAIN_ID: "1" },
    ]) {
      expect(
        find(
          assessOperatorEnvironment({ ...goodBackend, ...bad }),
          "account-service",
        )?.status,
      ).toBe("invalid");
    }
    expect(
      find(
        assessOperatorEnvironment({
          ...goodBackend,
          PRIGENFI_AUTH_PROOF_KEY: "short",
        }),
        "PRIGENFI_AUTH_PROOF_KEY",
      )?.status,
    ).toBe("invalid");
    expect(
      find(
        assessOperatorEnvironment({
          ...goodBackend,
          PRIGENFI_AUTH_PROOF_KEY: undefined,
        }),
        "PRIGENFI_AUTH_PROOF_KEY",
      )?.status,
    ).toBe("warning");
  });

  it("requires independent venue RPC operators and HTTPS-only hosted MCP", () => {
    const sameHost = assessOperatorEnvironment({
      PRIGENFI_VENUE_PRIMARY_RPC: "https://rpc.example/a",
      PRIGENFI_VENUE_SECONDARY_RPC: "https://rpc.example/b",
    });
    expect(find(sameHost, "independence")?.status).toBe("invalid");
    const insecureMcp = assessOperatorEnvironment({
      PRIGENFI_MCP_HTTP_ENABLED: "true",
      PRIGENFI_APP_ORIGIN: "http://localhost:3000",
    });
    expect(find(insecureMcp, "PRIGENFI_MCP_HTTP_ENABLED")?.status).toBe(
      "danger",
    );
    expect(
      find(assessOperatorEnvironment({}), "PRIGENFI_PUBLIC_MCP_ENABLED")
        ?.status,
    ).toBe("ok");
  });

  it("keeps error reporting off unless an https URL is set", () => {
    const check = (value: string | undefined) =>
      assessOperatorEnvironment({
        ...goodBackend,
        PRIGENFI_ERROR_REPORT_URL: value,
      }).find((c) => c.name === "PRIGENFI_ERROR_REPORT_URL");
    expect(check(undefined)?.status).toBe("ok");
    expect(check(undefined)?.detail).toMatch(/^Off/);
    expect(check("https://errors.example/ingest")?.detail).toMatch(/^On/);
    expect(check("http://errors.example")?.status).toBe("invalid");
    expect(check("https://user:pass@errors.example")?.status).toBe("invalid");
    expect(JSON.stringify(check("https://errors.example/x"))).not.toContain(
      "errors.example",
    );
  });

  it("reports Sepolia readiness by name only", () => {
    const sepolia = (env: Record<string, string | undefined>, name: string) =>
      assessOperatorEnvironment(env).find(
        (c) => c.group === "sepolia" && c.name === name,
      );
    expect(sepolia(goodBackend, "PRIGENFI_AUTH_CHAIN_ID")?.status).toBe("ok");
    expect(sepolia(goodBackend, "SEPOLIA_RPC_URL")?.status).toBe("warning");
    expect(
      sepolia(
        { ...goodBackend, SEPOLIA_RPC_URL: SECRET_VALUES[2] },
        "SEPOLIA_RPC_URL",
      )?.status,
    ).toBe("ok");
    expect(
      sepolia(
        { ...goodBackend, SEPOLIA_RPC_URL: "http://rpc.example" },
        "SEPOLIA_RPC_URL",
      )?.status,
    ).toBe("invalid");
    expect(
      sepolia(
        { ...goodBackend, PRIGENFI_AUTH_RPC_URL: "http://127.0.0.1:8545" },
        "PRIGENFI_AUTH_RPC_URL",
      )?.status,
    ).toBe("invalid");
    expect(
      sepolia(
        { ...goodBackend, PRIGENFI_AUTH_CHAIN_ID: "31337" },
        "PRIGENFI_AUTH_CHAIN_ID",
      )?.status,
    ).toBe("warning");
    const output = JSON.stringify(
      assessOperatorEnvironment({
        ...goodBackend,
        SEPOLIA_RPC_URL: SECRET_VALUES[2],
      }),
    );
    expect(output).not.toContain("provider.example");
  });

  it("parses env files without interpreting them", () => {
    expect(
      parseEnvFile(
        "# comment\nexport A=1\nB='two words'\nC=\"3\"\n  \nnot a line\nD=$(rm -rf /)",
      ),
    ).toEqual({ A: "1", B: "two words", C: "3", D: "$(rm -rf /)" });
  });
});

describe("env:check --all signing-material scan", () => {
  const fakeKey = "ab".repeat(32);
  const phrase = Array.from({ length: 12 }, () => "word").join(" ");
  it("fails on key-like names even when empty, and never returns values", () => {
    const findings = scanEnvFilesForKeys([
      {
        file: ".env",
        text: `PRIVATE_KEY=\nDEPLOYER_KEY=${fakeKey}\nexport MNEMONIC="${phrase}"\nETH_PK=1\n`,
      },
    ]);
    expect(findings.map((f) => f.name)).toEqual([
      "PRIVATE_KEY",
      "DEPLOYER_KEY",
      "MNEMONIC",
      "ETH_PK",
    ]);
    expect(JSON.stringify(findings)).not.toContain(fakeKey);
    expect(JSON.stringify(findings)).not.toContain("word");
  });
  it("flags raw-key and seed-phrase values under innocent names", () => {
    const findings = scanEnvFilesForKeys([
      {
        file: "apps/web/.env.local",
        text: `HELPER=0x${fakeKey}\nNOTE=${phrase}\n`,
      },
    ]);
    expect(findings).toEqual([
      {
        file: "apps/web/.env.local",
        name: "HELPER",
        reason: "VALUE_LOOKS_LIKE_PRIVATE_KEY",
      },
      {
        file: "apps/web/.env.local",
        name: "NOTE",
        reason: "VALUE_LOOKS_LIKE_SEED_PHRASE",
      },
    ]);
  });
  it("accepts the auth proof key and ordinary configuration", () => {
    expect(
      scanEnvFilesForKeys([
        {
          file: "apps/web/.env.local",
          text: `PRIGENFI_AUTH_PROOF_KEY=${fakeKey}\nPRIGENFI_AUTH_CHAIN_ID=11155111\nSEPOLIA_RPC_URL=https://rpc.example/v3/abc\nPRIGENFI_DATABASE_URL=postgres://u:p@h/db\n`,
        },
      ]),
    ).toEqual([]);
  });
});
