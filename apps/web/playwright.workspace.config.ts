import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "workspace-live.spec.ts",
  timeout: 60_000,
  workers: 1,
  use: { baseURL: "http://localhost:5184", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "pnpm --dir ../.. dev",
    url: "http://localhost:5184",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
