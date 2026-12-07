import { expect, test, type Page } from "@playwright/test";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionResult,
  type Hex,
  parseAbi,
} from "viem";

const multicallAbi = parseAbi([
  "struct Call3 { address target; bool allowFailure; bytes callData; }",
  "struct Result { bool success; bytes returnData; }",
  "function aggregate3(Call3[] calls) payable returns (Result[] returnData)",
]);
const DECIMALS = "0x313ce567";
const decimalsResult = encodeAbiParameters([{ type: "uint8" }], [6]);

/** Answer only decimals(); every other read fails, as an unavailable RPC. */
function stubCall(data: string | undefined): Hex | null {
  if (data === DECIMALS) return decimalsResult;
  if (data?.startsWith("0x82ad56cb")) {
    const { args } = decodeFunctionData({
      abi: multicallAbi,
      data: data as Hex,
    });
    return encodeFunctionResult({
      abi: multicallAbi,
      functionName: "aggregate3",
      result: args[0].map((c) =>
        c.callData === DECIMALS
          ? { success: true, returnData: decimalsResult }
          : { success: false, returnData: "0x" as Hex },
      ),
    });
  }
  return null;
}

/*
 * In-app confidential vault flow. The wallet is mocked ONLY at the EIP-1193
 * transport (window.ethereum) and never signs. Every off-origin request is
 * intercepted: a minimal JSON-RPC stub answers eth_chainId and the token
 * `decimals()` call, refuses everything else (so live checks and batch reads
 * fail, and the UI must say "unavailable"), and the Zama relayer is aborted.
 * No Anvil, no Sepolia, no relayer.
 */
const OWNER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const BATCHER = "0xF66Fc55060DF981449Fa746e8F58bD003370bE28";
const AMOUNT = "12.345678"; // 12345678 base units = 0xbc614e
const AMOUNT_FORMS = [AMOUNT, "12345678", "bc614e", "12.35"];

async function setup(page: Page, bodies: string[]) {
  await page.addInitScript((owner) => {
    let connected = window.sessionStorage.getItem("mock-connected") === "1";
    const signing: string[] = [];
    Object.defineProperty(window, "__prigenfiSigning", { value: signing });
    const ethereum = {
      isMetaMask: true,
      on: () => undefined,
      removeListener: () => undefined,
      request: async ({ method }: { method: string }) => {
        if (method === "eth_requestAccounts") {
          connected = true;
          window.sessionStorage.setItem("mock-connected", "1");
          return [owner];
        }
        if (method === "eth_accounts") return connected ? [owner] : [];
        if (method === "eth_chainId") return "0xaa36a7";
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
        throw new Error("UNSUPPORTED_IN_TEST");
      },
    };
    Object.defineProperty(window, "ethereum", { value: ethereum });
  }, OWNER);
  page.on("request", (request) => {
    const body = request.postData();
    if (body) bodies.push(`${request.url()} ${body}`);
  });
  await page.route(
    (url) => url.hostname !== "127.0.0.1" && url.hostname !== "localhost",
    async (route) => {
      const request = route.request();
      if (request.method() !== "POST") return route.abort();
      let payload: { id?: number; method?: string; params?: unknown[] };
      try {
        payload = JSON.parse(request.postData() ?? "");
      } catch {
        return route.abort();
      }
      const reply = (result: unknown) =>
        route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({ jsonrpc: "2.0", id: payload.id, result }),
        });
      if (payload.method === "eth_chainId") return reply("0xaa36a7");
      const call = payload.params?.[0] as { data?: string } | undefined;
      const answer =
        payload.method === "eth_call" ? stubCall(call?.data) : null;
      if (answer) return reply(answer);
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: payload.id,
          error: { code: -32000, message: "unavailable in test" },
        }),
      });
    },
  );
}

test("vault flow: wallet gate, prompt plan, privacy choice, fail-closed live check, no amount leaves the browser", async ({
  page,
}) => {
  const bodies: string[] = [];
  await setup(page, bodies);
  await page.goto(
    "/vaults?proposal=7f1c3c56-8b2e-4a8e-9a41-6a0f1f5b2c3d&vault=steakhouse_confidential_prime_usdc",
  );
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Deposit privately.",
  );
  await expect(page.locator("[data-proposal-link]")).toBeVisible();
  await page.getByRole("button", { name: "Connect wallet" }).last().click();

  const flow = page.locator(".vault-flow");
  await expect(flow).toBeVisible();
  await expect(
    flow.getByRole("combobox", { name: "Vault", exact: true }),
  ).toHaveValue("steakhouse_confidential_prime_usdc");
  // Single-vault deposit: one join transaction plus a permit signature.
  await expect(page.getByTestId("vault-prompt-plan")).toContainText(
    "confirm 2 times",
  );
  await expect(page.getByTestId("vault-prompt-plan")).toContainText(
    "1 join transaction",
  );
  // Group mode explains the trade-off and needs a second vault.
  await flow.getByLabel(/Group through the Zama router/).check();
  await expect(flow.locator(".vault-flow-group")).toBeVisible();
  await flow.getByLabel(/Single vault/).check();

  await flow.getByLabel(/Amount/).fill(AMOUNT);
  await flow.getByRole("button", { name: "Check vault and deposit" }).click();
  await expect(flow.getByRole("alert")).toContainText("Nothing was signed");
  await expect(flow.getByLabel(/Amount/)).toHaveValue(AMOUNT);

  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __prigenfiSigning: string[] })
          .__prigenfiSigning,
    ),
  ).toEqual([]);
  for (const body of bodies)
    for (const form of AMOUNT_FORMS)
      expect(body.toLowerCase(), body.slice(0, 120)).not.toContain(form);
  expect(bodies.some((b) => b.includes("/api/proposals/"))).toBe(false);
});

test("batch tracker reads only browser-stored refs and shows unavailable, never a fake state", async ({
  page,
}) => {
  const bodies: string[] = [];
  await setup(page, bodies);
  await page.addInitScript(
    ({ owner, batcher }) => {
      window.localStorage.setItem(
        `prigenfi:vault-batches:v1:11155111:${owner.toLowerCase()}`,
        JSON.stringify([
          {
            vaultId: "steakhouse_confidential_prime_usdc",
            side: "deposit",
            chainId: 11155111,
            batcher,
            batchId: "2121",
            txHash: `0x${"ab".repeat(32)}`,
            joinedAt: "2026-12-07T16:00:00.000Z",
          },
        ]),
      );
    },
    { owner: OWNER, batcher: BATCHER },
  );
  await page.goto("/vaults");
  await page.getByRole("button", { name: "Connect wallet" }).last().click();
  const batch = page.locator(".vault-batch");
  await expect(batch).toContainText("Deposit batch 2121");
  await expect(batch).toContainText("Batch state unavailable");
  await expect(batch.getByRole("button", { name: "Claim" })).toHaveCount(0);
  await batch.getByRole("button", { name: "Forget in this browser" }).click();
  await expect(page.locator(".vault-batch")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      Object.keys(window.localStorage).filter((k) =>
        k.startsWith("prigenfi:vault-batches"),
      ),
    ),
  ).toHaveLength(1);
  // The server never saw a batch reference.
  expect(
    bodies.filter((b) => b.includes("2121") && b.includes("/api/")),
  ).toEqual([]);

  // /portfolio builds positions from the same browser-only refs (the init
  // script re-seeds the ref on navigation). Nothing is decrypted until the
  // owner asks, and no estimate is shown without a finalized batch.
  await page.goto("/portfolio");
  const positions = page.locator(".vault-positions");
  await expect(positions).toContainText("Steakhouse Confidential Prime USDC");
  await expect(
    positions.getByRole("button", { name: "Decrypt my csteakcUSDC balance" }),
  ).toBeVisible();
  await expect(positions).toContainText("Batch state unavailable");
  await expect(positions).not.toContainText("≈");
});

for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
  test(`connected vault flow and batch tracker fit at ${width}px`, async ({
    page,
  }) => {
    const bodies: string[] = [];
    await setup(page, bodies);
    await page.addInitScript(
      ({ owner, batcher }) => {
        window.localStorage.setItem(
          `prigenfi:vault-batches:v1:11155111:${owner.toLowerCase()}`,
          JSON.stringify([
            {
              vaultId: "steakhouse_confidential_prime_usdc",
              side: "deposit",
              chainId: 11155111,
              batcher,
              batchId: "2121",
              txHash: `0x${"ab".repeat(32)}`,
              joinedAt: "2026-12-07T16:00:00.000Z",
            },
          ]),
        );
      },
      { owner: OWNER, batcher: BATCHER },
    );
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/vaults");
    await page.getByRole("button", { name: "Connect wallet" }).last().click();
    const flow = page.locator(".vault-flow");
    await expect(page.getByTestId("vault-prompt-plan")).toBeVisible();
    await flow.getByLabel(/Group through the Zama router/).check();
    await expect(flow.locator(".vault-flow-group")).toBeVisible();
    await expect(page.locator(".vault-batch")).toContainText(
      "Batch state unavailable",
    );
    const report = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    expect(report.scroll, `/vaults at ${width}px`).toBeLessThanOrEqual(
      report.viewport + 1,
    );
    await page.goto("/portfolio");
    await expect(page.locator(".vault-positions")).toBeVisible();
    const portfolio = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    expect(portfolio.scroll, `/portfolio at ${width}px`).toBeLessThanOrEqual(
      portfolio.viewport + 1,
    );
  });
}
