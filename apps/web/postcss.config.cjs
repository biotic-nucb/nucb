const prefixSelector = require("postcss-prefix-selector");

/** Element carrying rendered MyST output; see `MystPreview`. */
const MYST_SCOPE = ".myst-content";

/** Selectors that must stay global — they carry Tailwind's own custom properties. */
const GLOBAL_SELECTORS = [/^:root$/, /^html$/, /^body$/];

module.exports = {
  plugins: [
    // Inline `@import` before Tailwind runs so `@myst-theme/styles` partials land in the
    // right layer order.
    require("postcss-import"),
    require("tailwindcss/nesting"),
    require("tailwindcss"),
    // `@myst-theme/styles` claims generic global class names (`.button`, `.link`,
    // `.article`, `.content`) that collide with NucleusB's own chrome, and the Tailwind
    // utilities it pulls in are only ever used by MyST output. Confine the whole sheet to
    // the MyST container rather than letting it style the app.
    prefixSelector({
      prefix: MYST_SCOPE,
      includeFiles: [/styles[\\/]myst\.css$/],
      exclude: GLOBAL_SELECTORS,
      transform(prefix, selector, prefixedSelector) {
        // MyST reference/footnote popovers are portalled to document.body. They need
        // the same scoped styles without making the theme global across app chrome.
        if (
          selector.startsWith(prefix) ||
          selector.startsWith(".hover-card-content")
        )
          return selector;
        return prefixedSelector.replace(
          prefix,
          `:is(${prefix}, .hover-card-content)`,
        );
      },
    }),
    require("autoprefixer"),
  ],
};
