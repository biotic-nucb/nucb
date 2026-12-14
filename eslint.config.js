import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "viewers/*/*/dist/**",
      "viewers/*/*/.biotic/adapter.ts",
      "viewers/src/generated.ts",
      "viewers/src/generated/**",
      "apps/web/public/viewer-bundles/**",
    ],
  },
  {
    // Build-tool configs (PostCSS, Tailwind) must stay CommonJS.
    files: ["**/*.cjs"],
    languageOptions: { globals: globals.node, sourceType: "commonjs" },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
);
