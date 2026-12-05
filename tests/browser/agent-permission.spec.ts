import { test, expect, type Page } from "@playwright/test";

// Distinct, syntactically valid addresses. They are typed into a preview that
// never leaves the browser; nothing is signed, sent or granted.
const ACCOUNT = "0x" + "a1".repeat(20);
const EXECUTOR = "0x" + "b2".repeat(20);
const AGENT = "0x" + "c3".repeat(20);
const TARGET = "0x" + "d4".repeat(20);

async function expectNoOverflow(page: Page, label: string) {
  const report = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(report.scroll, label).toBeLessThanOrEqual(report.viewport + 1);
}

async function fillPreview(page: Page, selector: string) {
  const form = page.locator("section.session-preview form");
  await form.getByLabel("Your smart account").fill(ACCOUNT);
  await form.getByLabel("Session executor module").fill(EXECUTOR);
  await form.getByLabel("Agent address").fill(AGENT);
  await form.getByLabel("Target contract").fill(TARGET);
  await form.getByLabel("Function selector").fill(selector);
  await form.getByRole("button", { name: "Review permission" }).click();
}

for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
  test(`owner permission preview and vault catalog at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/agents");
    const preview = page.locator("section.session-preview");
    await expect(
      preview.getByRole("heading", { name: "Preview an agent permission" }),
    ).toBeVisible();

    // The grant control is always disabled and explains why in plain language.
    const grant = preview.getByRole("button", { name: "Grant session" });
    await expect(grant).toBeDisabled();
    await expect(grant).toHaveAccessibleDescription(
      /Granting is turned off\. This page only previews a session\./,
    );

    // Invalid input is reported, not previewed.
    await preview
      .locator("form")
      .getByRole("button", { name: "Review permission" })
      .click();
    await expect(preview.getByRole("alert")).toContainText(
      "Nothing was previewed",
    );

    // A token-moving function is refused with the reason.
    await fillPreview(page, "0xa9059cbb");
    const result = preview.locator(".session-preview-result");
    await expect(result).toHaveAttribute("data-status", "would-be-rejected");
    await expect(result).toContainText(
      "The executor would reject this session",
    );
    await expect(result).toContainText("(ERC-20 transfer)");
    await expectNoOverflow(page, `rejected preview at ${width}px`);

    // A narrow, allowed session is reviewable but still cannot be granted.
    await fillPreview(page, "0x12345678");
    await expect(result).toHaveAttribute("data-status", "reviewable");
    await expect(result).toContainText(
      "Passes the checks that can run without the chain",
    );
    await expect(result).toContainText(
      "The session executor module must already be installed on the account.",
    );
    await expect(result).toContainText(
      "PrigenFi does not yet build or ask you to sign the owner UserOperation",
    );
    await expect(grant).toBeDisabled();
    await expectNoOverflow(page, `reviewable preview at ${width}px`);

    // Read-only vault catalog from the pinned registry; live status is either
    // a real server-side check or explicitly unavailable.
    const vaults = page.locator("section.vault-catalog");
    await expect(
      vaults.getByRole("heading", { name: "Confidential vaults" }),
    ).toBeVisible();
    await expect(vaults.locator(".vault-catalog-list li")).toHaveCount(15);
    const live = vaults.locator(".vault-catalog-live");
    await expect(live).toHaveText(
      /^Live status: (unavailable\. .+|matches registry at Sepolia block \d+\.|does not match registry at Sepolia block \d+\.|unavailable at Sepolia block \d+\.)$/,
    );
    if ((await live.getAttribute("data-live-status")) === "unavailable")
      await expect(vaults.locator(".vault-catalog-status").first()).toHaveText(
        /Unavailable/,
      );
    await expect(
      vaults.getByRole("button", { name: /deposit|redeem/i }),
    ).toHaveCount(0);
    await expectNoOverflow(page, `vault catalog at ${width}px`);
  });
}

test("vault API never exposes an RPC endpoint and never enables deposits", async ({
  request,
}) => {
  const response = await request.get("/api/confidential-vaults");
  expect(response.ok()).toBe(true);
  const body = await response.text();
  expect(body).not.toContain("://");
  const json = JSON.parse(body) as {
    depositsEnabled: boolean;
    executionAllowed: boolean;
    vaults: unknown[];
    live: { status: string };
  };
  expect(json.depositsEnabled).toBe(false);
  expect(json.executionAllowed).toBe(false);
  expect(json.vaults).toHaveLength(15);
  expect(["consistent", "inconsistent", "unavailable"]).toContain(
    json.live.status,
  );
});
