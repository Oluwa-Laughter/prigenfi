import { expect, type Page, test } from "@playwright/test";

// First-time path, draft legal pages and footers. No screenshots, video or
// traces: DOM, accessibility and layout assertions only.
const WIDTHS = [320, 360, 390, 430, 768, 1024, 1440];

async function expectNoOverflow(page: Page, label: string) {
  const report = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(report.scroll, label).toBeLessThanOrEqual(report.viewport + 1);
}

for (const width of WIDTHS) {
  test(`get-started path fits and starts at connect at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/dashboard");
    const journey = page.getByRole("region", { name: "Get started" });
    await expect(journey).toBeVisible();
    const steps = journey.getByRole("list").getByRole("button");
    await expect(steps).toHaveCount(6);
    await expect(steps.first()).toHaveAttribute("aria-current", "step");
    await expect(page.locator("#journey-detail")).toContainText(
      "What stays private",
    );
    for (const box of await steps.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { w: r.width, h: r.height };
      }),
    )) {
      expect(box.h).toBeGreaterThanOrEqual(44);
      expect(box.w).toBeGreaterThan(0);
    }
    await expectNoOverflow(page, `dashboard at ${width}px`);
  });

  test(`draft legal pages are marked and fit at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of [
      "/legal/terms",
      "/legal/privacy-policy",
      "/legal/risk-disclosure",
    ]) {
      await page.goto(path);
      await expect(page.getByRole("note")).toContainText(
        "Draft for legal review",
      );
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectNoOverflow(page, `${path} at ${width}px`);
    }
  });
}

test("the journey works with the keyboard alone", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto("/dashboard");
  const steps = page
    .getByRole("region", { name: "Get started" })
    .getByRole("list")
    .getByRole("button");
  await steps.nth(0).focus();
  // Tab forward through the step buttons and open step 6 with Enter.
  for (let i = 0; i < 5; i++) await page.keyboard.press("Tab");
  await expect(steps.nth(5)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(steps.nth(5)).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#journey-detail")).toContainText(
    "encrypted in the browser",
  );
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Space");
  await expect(steps.nth(4)).toHaveAttribute("aria-expanded", "true");
  const outline = await steps
    .nth(4)
    .evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).not.toBe("none");
});

test("risk disclosure covers what the owner must know", async ({ page }) => {
  await page.goto("/legal/risk-disclosure");
  for (const heading of [
    "Test assets only",
    "Third-party vault curators",
    "Keeper delays",
    "What stays public",
    "The PrigenFi agent follows rules, not judgement",
    "Not quantum-safe end to end",
  ])
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
});

test("legal links are in the marketing and workspace footers", async ({
  page,
}) => {
  for (const path of ["/", "/dashboard", "/vaults"]) {
    await page.goto(path);
    const footer = page.getByRole("contentinfo");
    await expect(
      footer.getByRole("link", { name: /Terms/ }),
      path,
    ).toHaveAttribute("href", "/legal/terms");
    await expect(
      footer.getByRole("link", { name: /Risk disclosure/ }),
      path,
    ).toHaveAttribute("href", "/legal/risk-disclosure");
  }
});
