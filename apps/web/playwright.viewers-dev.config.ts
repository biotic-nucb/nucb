import { defineConfig } from "@playwright/test";
import config from "./playwright.config.js";

// Exercise Vite's transform middleware, which is absent from `vite preview`.
const base = process.env.VIEWER_DEV_BASE_PATH ?? "/biotic-test/";
export default defineConfig({
  ...config,
  testIgnore: [],
  testMatch: "viewer-rendering.spec.ts",
  use: { ...config.use, baseURL: `http://127.0.0.1:5184${base}` },
  webServer: {
    command: `VITE_BASE_PATH=${base} VITE_API_URL=${base}api/v1 pnpm exec vite --host 127.0.0.1 --port 5184 --strictPort`,
    url: `http://127.0.0.1:5184${base}`,
    reuseExistingServer: false,
  },
});
