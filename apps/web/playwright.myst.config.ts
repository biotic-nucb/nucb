import { defineConfig } from "@playwright/test";
import config from "./playwright.config.js";

export default defineConfig({
  ...config,
  testIgnore: [],
  testMatch: ["myst-rendering.spec.ts", "viewer-rendering.spec.ts"],
  use: { ...config.use, baseURL: "http://127.0.0.1:5184/biotic-test/" },
  webServer: {
    command:
      "VITE_BASE_PATH=/biotic-test/ VITE_API_URL=/biotic-test/api/v1 pnpm build && VITE_BASE_PATH=/biotic-test/ MYST_REGRESSION=1 pnpm exec vite preview --host 127.0.0.1 --port 5184 --strictPort",
    url: "http://127.0.0.1:5184/biotic-test/",
    reuseExistingServer: false,
    timeout: 120000,
  },
});
