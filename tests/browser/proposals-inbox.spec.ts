import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { createWalletClient, http, type Address } from "viem";
import { foundry } from "viem/chains";
import { ephemeralAgentIdentity } from "../helpers/agent-identity";

// No screenshots, video or traces. The signed-in flow runs only against a
// disposable local Anvil + Postgres; it never touches a public chain.
const WIDTHS = [320, 360, 390, 430, 768, 1024, 1440];

async function expectNoOverflow(page: Page, label: string) {
  const report = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(report.scroll, label).toBeLessThanOrEqual(report.viewport + 1);
}

for (const width of WIDTHS) {
  test(`proposals inbox shows no owner data without a session at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/agents");
    const inbox = page.locator("section.proposals-inbox");
    await expect(
      inbox.getByRole("heading", { name: "Agent proposals" }),
    ).toBeVisible();
    await expect(inbox).toContainText(
      "Approving records your agreement only: it is not a signature, not a transaction",
    );
    // Either the service is unavailable or the owner must sign in; never a
    // sample proposal or an enabled decision control.
    await expect(
      inbox.getByText(
        /Proposals are unavailable|Sign in with your wallet to see proposals/,
      ),
    ).toBeVisible();
    await expect(inbox.getByRole("button", { name: /Approve/ })).toHaveCount(0);
    await expect(inbox.locator(".proposals-list-item")).toHaveCount(0);
    await expectNoOverflow(page, `signed-out inbox at ${width}px`);
  });
}

for (const width of WIDTHS) {
  test(`quantum readiness is shown without overclaiming at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/privacy");
    const posture = page.getByRole("region", {
      name: "How ready PrigenFi is for quantum computers",
    });
    await expect(posture).toContainText("not quantum-safe end to end");
    for (const title of [
      "Post-quantum today",
      "Ready to upgrade",
      "Still exposed",
      "Not established",
    ])
      await expect(posture.getByRole("heading", { name: title })).toBeVisible();
    await expect(posture.locator('[data-group="exposed"]')).toContainText(
      "secp256k1",
    );
    await expectNoOverflow(page, `quantum readiness at ${width}px`);
  });
}

const signedInFlow =
  process.env.LOCAL_INTEGRATION === "1" &&
  !!process.env.PRIGENFI_DATABASE_URL &&
  process.env.PRIGENFI_AUTH_CHAIN_ID === "31337";

type Deployment = { rpcUrl: string };
type Seed = {
  cookie: { name: string; value: string };
  owner: Address;
  rpcUrl: string;
  agentId: string;
};

async function seedOwner(baseURL: string): Promise<Seed> {
  const d = JSON.parse(
    await readFile(".local/deployment.json", "utf8"),
  ) as Deployment;
  const wallet = createWalletClient({
    chain: foundry,
    transport: http(d.rpcUrl),
  });
  const owner = (await wallet.getAddresses())[8];
  const post = async (path: string, body: unknown, cookie = "") => {
    const response = await fetch(baseURL + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: baseURL,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      json: (await response.json()) as Record<string, unknown>,
      cookie: (response.headers.get("set-cookie") ?? "").split(";")[0],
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
  const profile = await post(
    "/api/agents",
    {
      label: "Browser proposal agent",
      host: "claude",
      allowedNetworks: ["base"],
      allowedMarkets: ["stablecoins", "defi"],
      durationDays: 1,
    },
    verified.cookie,
  );
  expect(profile.status).toBe(201);
  const [name, value] = verified.cookie.split("=");
  return {
    cookie: { name, value },
    owner,
    rpcUrl: d.rpcUrl,
    agentId: (profile.json.agent as { id: string }).id,
  };
}

/**
 * Create one research-only and one deposit proposal for the seeded owner via
 * the server store, in a tsx child process (the Playwright loader cannot
 * import the pinned registry JSON). See tests/helpers/seed-browser-proposals.ts.
 */
function seedProposals(seed: Seed, tag: string) {
  const out = execFileSync(
    resolve("node_modules/.bin/tsx"),
    [
      resolve("tests/helpers/seed-browser-proposals.ts"),
      seed.agentId,
      seed.owner,
      tag,
    ],
    { encoding: "utf8", env: process.env },
  );
  expect(JSON.parse(out.trim())).toEqual({ seeded: 2 });
}

test.describe("signed-in proposals inbox", () => {
  test.skip(
    !signedInFlow,
    "requires LOCAL_INTEGRATION=1, local Anvil deployment and disposable Postgres",
  );
  let seed: Seed;
  test.beforeAll(async ({ baseURL }) => {
    seed = await seedOwner(baseURL as string);
  });

  for (const width of WIDTHS) {
    test(`owner approves and rejects proposals at ${width}px`, async ({
      page,
      context,
      baseURL,
    }) => {
      const tag = `${width}px`;
      seedProposals(seed, tag);
      await context.addCookies([
        {
          name: seed.cookie.name,
          value: seed.cookie.value,
          url: baseURL as string,
          httpOnly: true,
          sameSite: "Strict",
        },
      ]);
      await page.addInitScript(
        ({ owner, rpcUrl }) => {
          const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
          let connected = false;
          const signing: string[] = [];
          Object.defineProperty(window, "__prigenfiSigning", {
            value: signing,
          });
          const ethereum = {
            isMetaMask: true,
            on: (name: string, fn: (...args: unknown[]) => void) =>
              listeners.set(name, [...(listeners.get(name) ?? []), fn]),
            removeListener: (name: string, fn: (...args: unknown[]) => void) =>
              listeners.set(
                name,
                (listeners.get(name) ?? []).filter((f) => f !== fn),
              ),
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
              if (method === "wallet_switchEthereumChain") return null;
              // Signing or sending is never expected on this page.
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
        { owner: seed.owner, rpcUrl: seed.rpcUrl },
      );
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/agents");
      await page.locator(".ws-wallet-button").first().click();
      const inbox = page.locator("section.proposals-inbox");
      const depositItem = inbox
        .locator(".proposals-list-item")
        .filter({ hasText: `Park idle stablecoins ${tag}` });
      await expect(depositItem).toBeVisible();
      await expect(depositItem).toContainText("Confidential vault deposit");
      await expect(depositItem).toContainText("Waiting for you");
      await expect(depositItem).toContainText(/Expires in (1|2) h/);
      await expectNoOverflow(page, `inbox list at ${width}px`);

      await depositItem.click();
      const detail = inbox.locator(".proposals-detail");
      await expect(
        detail.getByRole("heading", { name: `Park idle stablecoins ${tag}` }),
      ).toBeVisible();
      await expect(detail).toContainText(
        "Small: up to about 5% of your portfolio",
      );
      await expect(detail).toContainText(
        "The agent never sees or sets an amount.",
      );
      await expect(detail).toContainText(
        "Settlement waits for an off-chain keeper",
      );
      await expect(detail).toContainText(/Expires in (1|2) h/);
      await expect(detail).toContainText("History");
      // No amount input anywhere in the inbox.
      await expect(inbox.locator("input")).toHaveCount(0);
      await expectNoOverflow(page, `deposit detail at ${width}px`);

      await detail.getByRole("button", { name: "Approve" }).click();
      await detail.getByRole("button", { name: "Confirm approval" }).click();
      const outcome = detail.getByRole("status");
      await expect(outcome).toContainText(
        /you will sign the deposit yourself in your wallet; nothing has been sent/i,
      );
      await expect(detail).toHaveAttribute("data-status", "approved");
      await expect(depositItem).toContainText("Approved by you");
      await expect(
        detail.getByRole("button", { name: "Withdraw approval" }),
      ).toBeVisible();
      await expectNoOverflow(page, `approved detail at ${width}px`);

      // Approved deposits can link the owner's own transactions. The only
      // input is a transaction hash; never an amount. This local owner signed
      // in on Anvil, so the server refuses the evidence (Sepolia only).
      const evidenceForm = detail.locator(".proposals-evidence-form");
      await expect(evidenceForm).toContainText("never the amount");
      await expect(inbox.locator("input")).toHaveCount(1);
      await expect(inbox.getByLabel(/amount/i)).toHaveCount(0);
      await evidenceForm.getByLabel("Step").selectOption("deposit-join");
      await evidenceForm
        .getByLabel("Transaction hash")
        .fill(`0x${"ab".repeat(32)}`);
      await evidenceForm
        .getByRole("button", { name: "Link transaction" })
        .click();
      await expect(inbox.getByRole("alert")).toContainText(
        "does not match this step",
      );
      await expect(detail.locator(".proposals-evidence")).toHaveCount(0);
      await expectNoOverflow(page, `evidence form at ${width}px`);

      const researchItem = inbox
        .locator(".proposals-list-item")
        .filter({ hasText: `Watch vault batches ${tag}` });
      await researchItem.click();
      await expect(
        detail.getByRole("heading", { name: `Watch vault batches ${tag}` }),
      ).toBeVisible();
      await detail.getByRole("button", { name: "Reject" }).click();
      await detail.getByRole("button", { name: "Confirm rejection" }).click();
      await expect(detail.getByRole("status")).toContainText(
        "Rejected. The agent can see that you declined. Nothing has been sent.",
      );
      await expect(detail).toHaveAttribute("data-status", "rejected");
      await expect(detail.getByRole("button", { name: "Approve" })).toHaveCount(
        0,
      );
      await expectNoOverflow(page, `rejected detail at ${width}px`);

      // Unsigned proposals say so, and the owner can require a signature.
      await expect(detail.locator(".proposals-provenance")).toContainText(
        "Not signed.",
      );
      const identity = page
        .locator(".agent-account-entry")
        .filter({ hasText: "Browser proposal agent" })
        .locator(".agent-identity");
      await expect(identity).toContainText("Off.");
      const keyRequests: string[] = [];
      page.on("request", (request) => {
        if (request.url().endsWith("/identity-key"))
          keyRequests.push(request.postData() ?? "");
      });
      await identity.getByRole("button", { name: "Add agent key" }).click();
      await expectNoOverflow(page, `identity form at ${width}px`);
      const label = "PRIVATE KEY";
      await identity
        .getByLabel("Agent public key")
        .fill(`-----BEGIN ${label}-----\nAAAA\n-----END ${label}-----`);
      await identity
        .getByRole("button", { name: "Require signed proposals" })
        .click();
      await expect(identity.getByRole("alert")).toContainText(
        "It was not sent",
      );
      await expect(identity.getByLabel("Agent public key")).toHaveValue("");
      expect(keyRequests).toEqual([]);
      await identity
        .getByLabel("Agent public key")
        .fill(ephemeralAgentIdentity().publicKeyPem);
      await identity
        .getByRole("button", { name: "Require signed proposals" })
        .click();
      await expect(identity).toContainText("On.");
      await expectNoOverflow(page, `identity on at ${width}px`);
      await identity.getByRole("button", { name: "Remove key" }).click();
      await identity
        .getByRole("button", { name: "Confirm: accept unsigned" })
        .click();
      await expect(identity).toContainText("Off.");
      // Approving and rejecting never asked the wallet to sign or send.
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
