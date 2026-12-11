import { defineConfig, devices } from "@playwright/test";

const demoOrigin = process.env.DOCLENS_DEMO_ORIGIN;
if (demoOrigin) {
  const url = new URL(demoOrigin);
  if (process.env.RECORD_BROWSER_TEST !== "1" || url.origin !== demoOrigin || url.protocol !== "http:" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new Error("Live demo recording requires RECORD_BROWSER_TEST=1 and a local HTTP origin.");
  }
}

export default defineConfig({
  testDir: "./tests/e2e",
  ...(demoOrigin ? { testMatch: "**/demo.spec.ts" } : {}),
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  expect: { timeout: 12000 },
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: demoOrigin ?? "http://127.0.0.1:3100",
    trace: "retain-on-failure",
    video: process.env.RECORD_BROWSER_TEST === "1" ? "on" : "off",
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } } : {}),
  },
  webServer: demoOrigin ? [] : [
    {
      command: "node --import tsx tests/e2e/server.ts",
      url: "http://127.0.0.1:4401/health/ready",
      env: { DOCLENS_BROWSER_TEST: "1" },
      gracefulShutdown: { signal: "SIGTERM", timeout: 4000 },
    },
    {
      command: "node --import tsx server.ts",
      cwd: "./apps/web",
      url: "http://127.0.0.1:3100",
      env: { PORT: "3100", WEB_HOST: "127.0.0.1", API_INTERNAL_URL: "http://127.0.0.1:4401", APP_ORIGIN: "http://127.0.0.1:3100" },
      gracefulShutdown: { signal: "SIGTERM", timeout: 4000 },
    },
  ],
});
