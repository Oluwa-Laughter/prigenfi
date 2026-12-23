import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("user-first product and low-data browser policy", () => {
  it("does not capture or persist browser screenshots", () => {
    for (const file of [
      "tests/browser/product.spec.ts",
      "tests/browser/responsive.spec.ts",
    ]) {
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(/page\.screenshot\s*\(/);
      expect(source).not.toMatch(/docs\/evidence\/.*\.png/);
    }
    const config = readFileSync("playwright.config.ts", "utf8");
    expect(config).toContain('screenshot: "off"');
    expect(config).toContain('video: "off"');
    expect(config).toContain('trace: "off"');
    const evidenceFiles = readdirSync("docs/evidence");
    expect(
      evidenceFiles.filter((name) => /\.(png|jpe?g|webp|mp4)$/i.test(name)),
    ).toEqual([]);
  });

  it("keeps RFQ infrastructure out of consumer privacy navigation", () => {
    const page = readFileSync(
      "apps/web/src/app/(workspace)/privacy/page.tsx",
      "utf8",
    );
    const chrome = readFileSync(
      "apps/web/src/components/workspace/chrome.tsx",
      "utf8",
    );
    expect(page).not.toMatch(/SwapVenueStatus|ConfidentialSwap|\bRFQ\b|proxy/i);
    expect(chrome).not.toContain('href: "/vault"');
    expect(chrome).toContain(
      'aria-label={navCollapsed ? "Expand sidebar" : "Collapse sidebar"}',
    );
    expect(chrome).toContain('aria-label="Open navigation"');
  });

  it("keeps the legacy public AgentVault out of the product UI", () => {
    // The dev-only AgentVault contracts and their tests stay; the UI is gone.
    expect(existsSync("apps/web/src/app/(workspace)/vault")).toBe(false);
    expect(existsSync("apps/web/src/components/dashboard.tsx")).toBe(false);
    const offenders = execSync(
      "grep -rlE 'href=\"/vault\"|agentVaultAbi|vaultFactoryAbi|deployContract' apps/web/src || true",
    )
      .toString()
      .trim();
    expect(offenders).toBe("");
    expect(readFileSync("README.md", "utf8")).toContain(
      "The PrigenFi app never asks you to deploy a contract.",
    );
  });
});
