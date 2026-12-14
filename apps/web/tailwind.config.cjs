const path = require("node:path");

// `myst-to-react` ships Tailwind utility classes in its compiled output, so Tailwind
// must scan the installed package (resolved through pnpm's symlink) to emit them.
const mystToReactDist = path.dirname(require.resolve("myst-to-react"));
const mystTheme = require("@myst-theme/styles");

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class",
  // NucleusB owns its own base styles in `src/styles/global.css`; Tailwind's preflight
  // would reset them out from under the app, so only utilities/components are emitted.
  corePlugins: { preflight: false },
  content: [
    path.join(mystToReactDist, "**/*.js"),
    path.join(__dirname, "src/**/*.{ts,tsx}"),
  ],
  theme: { extend: mystTheme.themeExtensions },
  plugins: [require("@tailwindcss/typography")],
};
