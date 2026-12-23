import { readFile } from "node:fs/promises";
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
  test(`owner controls stay closed without a session at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/settings");
    await expect(page.locator("[data-owner-controls]")).toHaveAttribute(
      "data-owner-controls",
      /connect|sign-in|unavailable/,
    );
    await expect(
      page.getByRole("button", { name: /Pause all agents|Set a mandate/ }),
    ).toHaveCount(0);
    await expectNoOverflow(page, `settings signed out at ${width}px`);
  });
}

const signedInFlow =
  process.env.LOCAL_INTEGRATION === "1" &&
  !!process.env.PRIGENFI_DATABASE_URL &&
  process.env.PRIGENFI_AUTH_CHAIN_ID === "31337";

test.describe("signed-in owner controls", () => {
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
    owner = (await wallet.getAddresses())[1];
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
    test(`owner sets a mandate, pauses and resumes at ${width}px`, async ({
      page,
      context,
      baseURL,
    }) => {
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
      await page.goto("/settings");
      await page.locator(".ws-wallet-button").first().click();
      const controls = page.locator("[data-owner-controls=ready]");
      const mandate = controls.locator("[data-mandate]");
      await expect(mandate).toHaveAttribute("data-mandate", "not-set");

      await expect(
        controls
          .locator("[data-agent]")
          .getByRole("button", { name: "Turn on" }),
      ).toBeDisabled();
      await mandate.getByRole("button", { name: "Set a mandate" }).click();
      await expect(mandate).toContainText("agents may only send research");
      await mandate.getByLabel(/Steakhouse Confidential Prime USDC/).check();
      await mandate.getByLabel("How often").selectOption("168");
      // The mandate never asks for an amount.
      await expect(mandate.locator("input:not([type=checkbox])")).toHaveCount(
        0,
      );
      await expectNoOverflow(page, `mandate form at ${width}px`);
      await mandate.getByRole("button", { name: "Save mandate" }).click();
      await expect(mandate).toHaveAttribute("data-mandate", "active");
      await expect(mandate).toContainText("Steakhouse Confidential Prime USDC");
      await expect(mandate).toContainText("At most once a week");
      await expectNoOverflow(page, `mandate at ${width}px`);

      const agent = controls.locator("[data-agent]");
      await agent.getByRole("button", { name: "Turn on" }).click();
      await expect(agent).toHaveAttribute("data-agent", "on");
      await expect(agent).toContainText("It has not run yet.");
      // Layout of a finished run; only the display is simulated here. The real
      // job is covered by pnpm test:owner-controls.
      await page.route("**/api/owner-controls", async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        const response = await route.fetch();
        const body = await response.json();
        const results = ["selected", "too-soon", "off-peg", "keeper-late"];
        body.runtime = {
          startedAt: new Date().toISOString(),
          lastRunAt: new Date().toISOString(),
          lastOutcome: "no-eligible-vault",
          checks: results.map((result, i) => ({
            vaultId: body.vaults[i].id,
            result,
          })),
        };
        await route.fulfill({ response, json: body });
      });
      await page.reload();
      await page.locator(".ws-wallet-button").first().click();
      await expect(agent).toContainText("Suggested recently");
      await expectNoOverflow(page, `agent results at ${width}px`);
      await page.unroute("**/api/owner-controls");
      await page.reload();
      await page.locator(".ws-wallet-button").first().click();

      await controls.getByRole("button", { name: "Pause all agents" }).click();
      await controls.getByRole("button", { name: "Cancel" }).click();
      await expect(controls.locator("[data-paused]")).toHaveAttribute(
        "data-paused",
        "false",
      );
      await controls.getByRole("button", { name: "Pause all agents" }).click();
      await controls
        .getByRole("button", { name: "Confirm: pause all agents" })
        .click();
      await expect(controls.getByRole("status")).toContainText(
        "Paused. Cancelled 0 agent keys",
      );
      await expect(controls.locator("[data-paused]")).toContainText(
        "All agents are paused",
      );
      await expectNoOverflow(page, `paused at ${width}px`);
      await page.goto("/dashboard");
      await page.locator(".ws-wallet-button").first().click();
      await expect(page.locator(".owner-home-paused")).toContainText(
        "All your agents are paused",
      );
      await expectNoOverflow(page, `paused dashboard at ${width}px`);

      await page.getByRole("link", { name: "Resume in settings" }).click();
      await controls.getByRole("button", { name: "Resume agents" }).click();
      await expect(controls.getByRole("status")).toContainText("Resumed.");
      // Resuming does not switch PrigenFi's own agent back on.
      await expect(agent).toHaveAttribute("data-agent", "off");
      await mandate.getByRole("button", { name: "Remove mandate" }).click();
      await expect(mandate).toHaveAttribute("data-mandate", "not-set");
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
