import { defineConfig, devices } from "@playwright/test";

// PLAYWRIGHT_PORT lets an isolated run use its own `next start` instead of a
// developer server already listening on the default port 3000.
const port = Number(process.env.PLAYWRIGHT_PORT ?? 3000);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error("PLAYWRIGHT_PORT must be an unprivileged TCP port");
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/browser",
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  use: {
    baseURL,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        channel: process.env.PLAYWRIGHT_CHROME_CHANNEL,
      },
    },
  ],
  webServer: {
    command: `pnpm --filter @prigenfi/web start --port ${port}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 30000,
    // Browser tests must not depend on an external Sepolia RPC from
    // apps/web/.env.local. A non-https value deterministically exercises the
    // real "server RPC invalid -> live status unavailable" path (process env
    // wins over .env files in Next.js).
    env: { SEPOLIA_RPC_URL: "http://127.0.0.1:9/" },
  },
});
