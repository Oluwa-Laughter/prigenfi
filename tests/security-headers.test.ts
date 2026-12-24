import { describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "../apps/web/next.config";

const directives = (csp: string) =>
  Object.fromEntries(
    csp.split("; ").map((d) => {
      const [name, ...values] = d.split(" ");
      return [name, values];
    }),
  );

describe("content security policy", () => {
  it("allows only what the Zama SDK and wallet need in production", () => {
    const csp = directives(contentSecurityPolicy({ NODE_ENV: "production" }));
    expect(csp["default-src"]).toEqual(["'self'"]);
    expect(csp["script-src"]).toContain("'wasm-unsafe-eval'");
    expect(csp["script-src"]).not.toContain("'unsafe-eval'");
    expect(csp["worker-src"]).toEqual(["'self'", "blob:"]);
    expect(csp["connect-src"]).toEqual([
      "'self'",
      "https://relayer.testnet.zama.org",
      // FHE public key and CRS for in-browser encryption (relayer /v2/keyurl).
      "https://zama-mpc-testnet-public-efd88e2b.s3.eu-west-1.amazonaws.com",
      "https://ethereum-sepolia-rpc.publicnode.com",
      "http://127.0.0.1:8545",
    ]);
    expect(csp["frame-ancestors"]).toEqual(["'none'"]);
    expect(csp["object-src"]).toEqual(["'none'"]);
  });
  it("uses only the origin of a configured RPC, never its path or key", () => {
    const csp = contentSecurityPolicy({
      NODE_ENV: "production",
      NEXT_PUBLIC_SEPOLIA_RPC_URL: "https://rpc.example/v3/SECRET_PATH",
    });
    expect(csp).toContain("https://rpc.example");
    expect(csp).not.toContain("SECRET_PATH");
  });
  it("adds eval and websockets only in next dev", () => {
    const csp = directives(contentSecurityPolicy({ NODE_ENV: "development" }));
    expect(csp["script-src"]).toContain("'unsafe-eval'");
    expect(csp["connect-src"]).toContain("ws:");
  });
});
