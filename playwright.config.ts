import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser",
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  use: {
    baseURL: "http://127.0.0.1:3000",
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
    command: "pnpm --filter @prigenfi/web start",
    url: "http://127.0.0.1:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 30000,
    // Browser tests must not depend on an external Sepolia RPC from
    // apps/web/.env.local. A non-https value deterministically exercises the
    // real "server RPC invalid -> live status unavailable" path (process env
    // wins over .env files in Next.js).
    env: { SEPOLIA_RPC_URL: "http://127.0.0.1:9/" },
  },
});
