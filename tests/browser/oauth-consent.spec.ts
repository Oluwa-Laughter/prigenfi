import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { createWalletClient, http } from "viem";
import { foundry } from "viem/chains";

// No screenshots, video or traces. The signed-in consent flow runs only
// against disposable local Anvil + Postgres; the client callback is served by
// a Playwright route, never a real third party.
const WIDTHS = [320, 360, 390, 430, 768, 1024, 1440];
const CALLBACK = "http://127.0.0.1:47393/cb";

async function expectNoOverflow(page: Page, label: string) {
  const report = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(report.scroll, label).toBeLessThanOrEqual(report.viewport + 1);
}

for (const width of WIDTHS) {
  test(`OAuth consent refuses an unknown client without redirecting at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(
      "/oauth/authorize?response_type=code&client_id=pfc_" +
        "0".repeat(32) +
        "&redirect_uri=" +
        encodeURIComponent("https://evil.example/cb"),
    );
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toHaveText(
      /This authorization request is invalid|Agent authorization is not enabled|Authorization is unavailable/,
    );
    await expect(page.getByRole("button", { name: /Approve/ })).toHaveCount(0);
    await expect(page.locator('a[href^="https://evil.example"]')).toHaveCount(
      0,
    );
    expect(new URL(page.url()).host).not.toBe("evil.example");
    await expectNoOverflow(page, `invalid request at ${width}px`);
  });
}

const signedInFlow =
  process.env.LOCAL_INTEGRATION === "1" &&
  !!process.env.PRIGENFI_DATABASE_URL &&
  process.env.PRIGENFI_AUTH_CHAIN_ID === "31337" &&
  process.env.PRIGENFI_MCP_HTTP_ENABLED === "true" &&
  process.env.PRIGENFI_MCP_OAUTH_ENABLED === "true";

test.describe("signed-in OAuth consent", () => {
  test.skip(
    !signedInFlow,
    "requires LOCAL_INTEGRATION=1, OAuth flags, local Anvil and disposable Postgres",
  );
  let cookie: { name: string; value: string };
  let clientId: string;
  let label: string;
  test.beforeAll(async ({ baseURL }) => {
    const base = baseURL as string;
    const d = JSON.parse(await readFile(".local/deployment.json", "utf8")) as {
      rpcUrl: string;
    };
    const wallet = createWalletClient({
      chain: foundry,
      transport: http(d.rpcUrl),
    });
    const owner = (await wallet.getAddresses())[7];
    const post = async (path: string, body: unknown, c = "") => {
      const res = await fetch(base + path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: base,
          ...(c ? { cookie: c } : {}),
        },
        body: JSON.stringify(body),
      });
      return {
        status: res.status,
        json: (await res.json()) as Record<string, unknown>,
        cookie: (res.headers.get("set-cookie") ?? "").split(";")[0],
      };
    };
    const challenge = await post("/api/auth/challenge", {
      address: owner,
      chainId: 31337,
    });
    expect(challenge.status).toBe(200);
    const message = challenge.json.message as string;
    const signature = await wallet.signMessage({ account: owner, message });
    const verified = await post("/api/auth/verify", { message, signature });
    expect(verified.status).toBe(200);
    label = "Browser OAuth profile " + randomBytes(3).toString("hex");
    const profile = await post(
      "/api/agents",
      {
        label,
        host: "claude",
        allowedNetworks: ["base"],
        allowedMarkets: ["stablecoins"],
        durationDays: 1,
      },
      verified.cookie,
    );
    expect(profile.status).toBe(201);
    const registered = await post("/api/oauth/register", {
      client_name: "Browser consent test host",
      redirect_uris: [CALLBACK],
    });
    expect(registered.status).toBe(201);
    clientId = registered.json.client_id as string;
    const [name, value] = verified.cookie.split("=");
    cookie = { name, value };
  });

  for (const width of WIDTHS) {
    test(`owner chooses one profile and approves at ${width}px`, async ({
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
      await page.route(`${CALLBACK}**`, (route) =>
        route.fulfill({ status: 200, contentType: "text/plain", body: "ok" }),
      );
      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256")
        .update(verifier)
        .digest("base64url");
      const params = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: CALLBACK,
        code_challenge: challenge,
        code_challenge_method: "S256",
        state: "browser-" + width,
        scope: "prigenfi.research",
        resource: `${baseURL}/api/mcp`,
      });
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/oauth/authorize?${params}`);
      await expect(
        page.getByRole("heading", { name: "Authorize an agent connection" }),
      ).toBeVisible();
      await expect(page.getByText("127.0.0.1:47393").first()).toBeVisible();
      await expect(page.getByRole("note")).toContainText(
        "address on your own computer",
      );
      await expect(
        page.getByText("It is not a wallet signature"),
      ).toBeVisible();
      const approve = page.getByRole("button", {
        name: "Approve research access",
      });
      await expect(approve).toBeDisabled();
      await expectNoOverflow(page, `consent at ${width}px`);
      await page.getByRole("radio", { name: new RegExp(label) }).check();
      await expect(approve).toBeEnabled();
      const box = await approve.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await approve.click();
      await page.waitForURL(`${CALLBACK}**`);
      const back = new URL(page.url());
      expect(back.searchParams.get("state")).toBe("browser-" + width);
      expect(back.searchParams.get("iss")).toBe(baseURL);
      expect(back.searchParams.get("code")).toMatch(/^[0-9a-f]{64}$/);
    });
  }
});
