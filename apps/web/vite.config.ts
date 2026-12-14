import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // Deployment builds use a high-entropy, unlisted path as their public base.
  // Vite's default (/) keeps local development unchanged.
  base: process.env.VITE_BASE_PATH ?? "/",
  plugins: [react()],
  define: {
    "import.meta.env.VITE_WORKSPACE_MODE": JSON.stringify(
      process.env.WORKSPACE_DEV ? "true" : "false",
    ),
  },
  preview: {
    // Match deployment policy in the focused production browser regression.
    headers: process.env.MYST_REGRESSION
      ? {
          "Content-Security-Policy":
            "default-src 'self'; img-src 'self' blob: https:; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'self'",
        }
      : {},
  },
  server: {
    proxy: process.env.WORKSPACE_DEV
      ? {
          "/api/v1/workspace/": {
            target: "http://127.0.0.1:3000",
            changeOrigin: false,
          },
          "/api/v1/viewers": {
            target: "http://127.0.0.1:3000",
            changeOrigin: false,
          },
        }
      : undefined,
    port: process.env.WORKSPACE_DEV ? 5184 : 5183,
    strictPort: true,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    exclude: ["e2e/**", "node_modules/**", "dist/**"],
  },
});
