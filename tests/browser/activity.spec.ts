import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Address, createWalletClient, http } from "viem";
import { foundry } from "viem/chains";

// No screenshots, video or traces. The signed-in flow runs only against a
// disposable local Anvil + Postgres.
const WIDTHS = [320, 360, 390, 430, 768, 1024, 1440];

async function expectNoOverflow(page: Page, label: string) {
  const report = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(report.scroll, label).toBeLessThanOrEqual(report.viewport + 1);
}

for (const width of WIDTHS) {
  test(`activity and owner home show no owner data without a session at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/activity");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Every permission leaves a trail.",
    );
    await expect(page.locator("[data-activity-feed]")).toHaveAttribute(
      "data-activity-feed",
      /connect|sign-in|unavailable/,
    );
    await expect(page.locator("[data-notifications]")).toHaveAttribute(
      "data-notifications",
      /connect|sign-in|unavailable/,
    );
    await expect(page.locator(".activity-list li")).toHaveCount(0);
    await expectNoOverflow(page, `/activity signed out at ${width}px`);
    await page.goto("/dashboard");
    await expect(page.locator("[data-owner-home]")).toHaveAttribute(
      "data-owner-home",
      /connect|sign-in|unavailable/,
    );
    await expect(page.locator(".owner-home-tile")).toHaveCount(0);
    await expectNoOverflow(page, `/dashboard signed out at ${width}px`);
  });
}

const signedInFlow =
  process.env.LOCAL_INTEGRATION === "1" &&
  !!process.env.PRIGENFI_DATABASE_URL &&
  process.env.PRIGENFI_AUTH_CHAIN_ID === "31337";

test.describe("signed-in activity, notifications, webhook and owner home", () => {
  test.skip(
    !signedInFlow,
    "requires LOCAL_INTEGRATION=1, local Anvil deployment and disposable Postgres",
  );
  let owner: Address;
  let rpcUrl: string;
  let cookie: { name: string; value: string };
  test.beforeAll(async ({ baseURL }) => {
    rpcUrl = (
      JSON.parse(await readFile(".local/deployment.json", "utf8")) as {
        rpcUrl: string;
      }
    ).rpcUrl;
    const wallet = createWalletClient({
      chain: foundry,
      transport: http(rpcUrl),
    });
    owner = (await wallet.getAddresses())[5];
    const post = async (path: string, body: unknown) => {
      const res = await fetch(`${baseURL}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: baseURL as string,
        },
        body: JSON.stringify(body),
      });
      return {
        json: (await res.json()) as Record<string, unknown>,
        cookie: (res.headers.get("set-cookie") ?? "").split(";")[0],
      };
    };
    const challenge = await post("/api/auth/challenge", {
      address: owner,
      chainId: 31337,
    });
    const message = challenge.json.message as string;
    const signature = await wallet.signMessage({ account: owner, message });
    const verified = await post("/api/auth/verify", { message, signature });
    const [name, value] = verified.cookie.split("=");
    cookie = { name, value };
  });

  for (const width of WIDTHS) {
    test(`owner reads activity, clears notifications, sets a webhook at ${width}px`, async ({
      page,
      context,
      baseURL,
    }) => {
      const out = execFileSync(
        resolve("node_modules/.bin/tsx"),
        [
          resolve("tests/helpers/seed-browser-activity.ts"),
          owner,
          `${width}px`,
        ],
        { encoding: "utf8", env: process.env },
      );
      const { tx } = JSON.parse(out.trim()) as { tx: string };
      await context.addCookies([
        {
          ...cookie,
          url: baseURL as string,
          httpOnly: true,
          sameSite: "Strict",
        },
      ]);
      await page.addInitScript(
        ({ owner, rpcUrl }) => {
          let connected = false;
          const signing: string[] = [];
          Object.defineProperty(window, "__prigenfiSigning", {
            value: signing,
          });
          const ethereum = {
            isMetaMask: true,
            on: () => undefined,
            removeListener: () => undefined,
            request: async ({
              method,
              params,
            }: {
              method: string;
              params?: unknown[];
            }) => {
              if (method === "eth_requestAccounts") {
                connected = true;
                return [owner];
              }
              if (method === "eth_accounts") return connected ? [owner] : [];
              if (method === "eth_chainId") return "0x7a69";
              if (method === "wallet_requestPermissions")
                return [{ parentCapability: "eth_accounts" }];
              if (method === "wallet_getPermissions") return [];
              if (
                method.startsWith("eth_send") ||
                method.startsWith("eth_sign") ||
                method === "personal_sign"
              ) {
                signing.push(method);
                throw new Error("UNEXPECTED_SIGNING_REQUEST");
              }
              const response = await fetch(rpcUrl, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  jsonrpc: "2.0",
                  id: 1,
                  method,
                  params: params ?? [],
                }),
              }).then((r) => r.json());
              if (response.error) throw new Error(response.error.message);
              return response.result;
            },
          };
          Object.defineProperty(window, "ethereum", { value: ethereum });
        },
        { owner, rpcUrl },
      );
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/activity");
      await page.locator(".ws-wallet-button").first().click();

      const notes = page.locator("[data-notifications]");
      await expect(notes).toHaveAttribute("data-notifications", "ready");
      await expect(notes.locator("li.is-unread").first()).toContainText(
        "A vault batch you joined is finalized",
      );
      await notes.getByRole("button", { name: "Mark all read" }).click();
      await expect(notes.locator("li.is-unread")).toHaveCount(0);

      const feed = page.locator("[data-activity-feed]");
      await expect(feed).toHaveAttribute("data-activity-feed", "ready");
      const linked = feed.locator(`li[data-chain-status="final"]`).filter({
        has: page.locator(`a[href$="${tx}"]`),
      });
      await expect(linked).toContainText("Deposit join transaction linked");
      await expect(linked).toContainText("Final");
      await expect(linked).toContainText("reorgs seen: 1");
      await expect(linked).toContainText("batch 2121: finalized");
      await expect(feed).toContainText("You approved a vault deposit proposal");
      await expectNoOverflow(page, `/activity signed in at ${width}px`);

      // Webhook: secret shown once, never again; then removed.
      await page
        .getByLabel(/Webhook URL|Replace URL/)
        .fill(`https://hooks.example.com/${width}`);
      await page.getByRole("button", { name: "Save webhook" }).click();
      const secret = page.locator(".activity-secret code");
      await expect(secret).toHaveText(/^pfw_[0-9a-f]{64}$/);
      await expect(page.locator("[data-webhook=configured]")).toContainText(
        `https://hooks.example.com/${width}`,
      );
      await expectNoOverflow(page, `/activity webhook at ${width}px`);
      await page.reload();
      await page.locator(".ws-wallet-button").first().click();
      await expect(page.locator("[data-webhook=configured]")).toBeVisible();
      await expect(page.locator(".activity-secret")).toHaveCount(0);
      await page
        .locator("[data-webhook=configured]")
        .getByRole("button", { name: "Remove" })
        .click();
      await expect(page.locator("[data-webhook=configured]")).toHaveCount(0);
      await expect(page.locator("[data-email=unavailable]")).toBeVisible();

      await page.goto("/dashboard");
      await page.locator(".ws-wallet-button").first().click();
      const home = page.locator("[data-owner-home]");
      await expect(home).toHaveAttribute("data-owner-home", "ready");
      await expect(home.locator(".owner-home-tile")).toHaveCount(4);
      await expect(home).toContainText("Linked transactions");
      // Agent activity chart: real seeded decisions, counts only.
      const chart = page.getByRole("region", { name: "Agent activity" });
      await expect(chart).toBeVisible();
      const total = (label: string) =>
        chart.locator(".chart-totals > div", { hasText: label }).locator("dd");
      expect(Number(await total("Proposed").textContent())).toBeGreaterThan(0);
      expect(
        Number(await total("Approved by you").textContent()),
      ).toBeGreaterThan(0);
      expect(
        Number(await total("Transactions you linked").textContent()),
      ).toBeGreaterThan(0);
      await expect(
        chart.locator(".recharts-bar-rectangle").first(),
      ).toBeVisible();
      await expect(chart.locator(".chart-legend li")).toHaveCount(4);
      await chart.getByText("Show as table").click();
      await expect(chart.locator("tbody tr").first()).toBeVisible();
      await expect(chart).not.toContainText("$");
      await expectNoOverflow(page, `/dashboard signed in at ${width}px`);
      expect(
        await page.evaluate(
          () =>
            (window as unknown as { __prigenfiSigning: string[] })
              .__prigenfiSigning,
        ),
      ).toEqual([]);
    });
  }
});
