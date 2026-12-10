import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  expect: { timeout: 12000 },
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:3100",
    trace: "retain-on-failure",
    video: process.env.RECORD_BROWSER_TEST === "1" ? "on" : "off",
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } } : {}),
  },
  webServer: [
    {
      command: "node --import tsx tests/e2e/server.ts",
      url: "http://127.0.0.1:4401/health/ready",
      env: { DOCLENS_BROWSER_TEST: "1" },
      gracefulShutdown: { signal: "SIGTERM", timeout: 4000 },
    },
    {
      command: "node ../../node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3100",
      cwd: "./apps/web",
      url: "http://127.0.0.1:3100",
      env: { API_INTERNAL_URL: "http://127.0.0.1:4401", APP_ORIGIN: "http://127.0.0.1:3100" },
      gracefulShutdown: { signal: "SIGTERM", timeout: 4000 },
    },
  ],
});
