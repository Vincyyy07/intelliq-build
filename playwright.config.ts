import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  timeout: 60000,
  expect: { timeout: 7000 },
  workers: 2,
  fullyParallel: true,
  reporter: "list",
  use: {
    baseURL: process.env.INTELLIQ_TEST_URL || "http://localhost:5173",
    viewport: { width: 1440, height: 960 },
    headless: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: { args: ["--no-sandbox"] },
  },
  webServer: process.env.INTELLIQ_TEST_URL
    ? undefined
    : {
        command: "npm run dev -- --host 0.0.0.0 --port 5173",
        url: "http://localhost:5173",
        reuseExistingServer: true,
      },
});
