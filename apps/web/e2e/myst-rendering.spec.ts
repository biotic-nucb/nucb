import { mockWorkingDraft, workingDraftId } from "./fixtures/working-draft.js";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const specimen = readFileSync(
  new URL("./fixtures/myst-rendering.md", import.meta.url),
  "utf8",
);
const documentId = "doc_W2CBT7ATX9";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/v1/documents/*/working-draft", (route) =>
    route.fulfill({
      json: {
        hasWork: false,
        selectedDraftGuid: null,
        items: [],
        savedEdits: null,
      },
    }),
  );
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      json: {
        id: "00000000-0000-4000-8000-000000000001",
        displayName: "demoauthor",
        email: "demoauthor@example.com",
        emailVerified: true,
      },
    }),
  );
  await page.route(`**/api/v1/documents/${documentId}`, (route) =>
    route.fulfill({
      json: {
        id: documentId,
        slug: "myst-rendering-specimen",
        title: "MyST rendering specimen",
        owner: "demoauthor",
        documentType: "guide",
        contentMyst: specimen,
        currentVersion: 1,
        canEditDirectly: true,
        createdAt: "2026-10-08T15:00:00.000Z",
        updatedAt: "2026-10-08T15:00:00.000Z",
      },
    }),
  );
  for (const resource of ["comments", "proposals", "revisions"]) {
    await page.route(
      `**/api/v1/documents/${documentId}/${resource}**`,
      (route) => route.fulfill({ json: { items: [], nextCursor: null } }),
    );
  }
  // Keep image sizing deterministic and avoid network dependencies in this suite.
  await page.route("https://example.test/diagram.png", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="240"><rect width="640" height="240" fill="#dbeafe"/></svg>',
    }),
  );
});

test("renders each equation once visually while preserving accessible MathML", async ({
  page,
}) => {
  await page.goto(`documents/${documentId}`);
  const math = page.locator(".myst-content .katex");
  await expect(math).toHaveCount(8);
  const styles = await math.evaluateAll((elements) =>
    elements.map((element) => {
      const accessible = element.querySelector(".katex-mathml")!;
      const visible = element.querySelector(".katex-html")!;
      const size = accessible.getBoundingClientRect();
      return {
        font: getComputedStyle(element).fontFamily,
        accessiblePosition: getComputedStyle(accessible).position,
        accessibleOverflow: getComputedStyle(accessible).overflow,
        accessibleWidth: size.width,
        accessibleHeight: size.height,
        hasMathML: !!accessible.querySelector("math"),
        visibleWidth: visible.getBoundingClientRect().width,
        htmlAriaHidden: visible.getAttribute("aria-hidden"),
      };
    }),
  );
  for (const style of styles) {
    expect(style.font).toContain("KaTeX_Main");
    expect(style.accessiblePosition).toBe("absolute");
    expect(style.accessibleOverflow).toBe("hidden");
    expect(style.accessibleWidth).toBeLessThanOrEqual(1);
    expect(style.accessibleHeight).toBeLessThanOrEqual(1);
    expect(style.hasMathML).toBe(true);
    expect(style.visibleWidth).toBeGreaterThan(1);
    expect(style.htmlAriaHidden).toBe("true");
  }
  await expect(
    page.locator(".myst-content .katex-display .frac-line").first(),
  ).toHaveCSS("border-top-style", "solid");
  await page.evaluate(() => document.fonts.ready);
  expect(
    await page.evaluate(() => document.fonts.check("16px KaTeX_Main")),
  ).toBe(true);

  // The editable preview uses the same styles, not a separate rendering path.
  await mockWorkingDraft(page, {
    documentId,
    content: specimen,
    fallback: true,
  });
  await page.goto(`documents/${documentId}/edit`);
  await expect(math).toHaveCount(8);
  await expect(math.first().locator(".katex-mathml")).toHaveCSS(
    "position",
    "absolute",
  );
});

test("styles callouts, tables, lists, typography, and highlighted code", async ({
  page,
}) => {
  await page.goto(`documents/${documentId}`);
  const root = page.locator(".myst-content");
  const note = root.locator(".myst-admonition-note").first();
  const warning = root.locator(".myst-admonition-warning");
  await expect(note).toHaveCSS("border-left-width", "4px");
  await expect(note).toHaveCSS("border-left-style", "solid");
  expect(
    await note.evaluate((el) => getComputedStyle(el).borderLeftColor),
  ).not.toBe(
    await warning.evaluate((el) => getComputedStyle(el).borderLeftColor),
  );
  const icon = await note.locator("svg").boundingBox();
  expect(icon!.width).toBeLessThanOrEqual(32);
  expect(icon!.height).toBeLessThanOrEqual(32);
  const dropdown = root.locator("details.myst-admonition");
  await expect(dropdown).not.toHaveAttribute("open");
  await dropdown.locator("summary").click();
  await expect(dropdown).toHaveAttribute("open");
  await expect(dropdown.getByText(/This content is revealed/)).toBeVisible();

  await expect(root.locator("table")).toHaveCSS("border-collapse", "collapse");
  await expect(root.locator("th").first()).toHaveCSS("padding-left", "8px");
  await expect(root.locator("tbody td").nth(1)).toHaveCSS(
    "text-align",
    "center",
  );
  await expect(root.locator("tbody td").nth(2)).toHaveCSS(
    "text-align",
    "right",
  );
  await expect(root.locator("ul").first()).toHaveCSS("list-style-type", "disc");
  await expect(root.locator("ol")).toHaveCSS("list-style-type", "decimal");
  await expect(root.getByRole("checkbox").first()).toBeChecked();
  await expect(root.getByRole("checkbox").nth(1)).not.toBeChecked();
  await expect(root.locator("del")).toHaveText("deleted text");
  await expect(root.locator("del")).toHaveCSS(
    "text-decoration-line",
    "line-through",
  );
  await expect(root.locator("dd").first()).toHaveCSS("margin-left", "32px");
  await expect(root.locator("blockquote")).toHaveCSS(
    "border-left-width",
    "4px",
  );
  await expect(root.locator("hr")).toHaveCSS("border-top-width", "1px");
  await expect(root.locator("pre").first()).toContainText(
    "return passages / seconds",
  );
  await expect(root.locator("[data-line-number]")).toHaveCount(2);
  await expect(root.locator("[data-highlight='true']")).toHaveCount(1);
  const highlighted = root.locator("[data-highlight='true']");
  expect(
    await highlighted.evaluate(
      (el) => getComputedStyle(el, "::after").backgroundColor,
    ),
  ).not.toBe("rgba(0, 0, 0, 0)");
  await expect(page.getByRole("button", { name: "Edit document" })).toHaveCSS(
    "background-color",
    "rgb(49, 87, 213)",
  );
});

test("renders figures and diagrams and resolves footnotes and reference popovers", async ({
  page,
}) => {
  await page.goto(`documents/${documentId}`);
  const root = page.locator(".myst-content");
  const figure = root.locator("#specimen-figure");
  const image = figure.getByRole("img");
  await expect(image).toHaveCSS("width", "320px");
  await expect(figure.locator("figcaption")).toContainText(
    /Figure\s+1:\s*A centered figure with a caption\./,
  );
  await expect(root.locator(".mermaid-diagram svg")).toBeVisible();
  await root.locator(".mermaid-diagram summary").click();
  await expect(root.locator(".mermaid-diagram pre")).toContainText(
    "flowchart LR",
  );
  const footnote = root.getByRole("link", { name: "Link to Footnote" });
  await footnote.click();
  await expect(page).toHaveURL(/#fn-specimen$/);
  await expect(root.locator("#fn-specimen")).toContainText(
    "This footnote text should be accessible from its reference.",
  );
  await footnote.hover();
  const popover = page.locator(".hover-card-content");
  await expect(popover).toContainText(
    "This footnote text should be accessible",
  );
  // Portalled content lies outside .myst-content but must still receive theme styles.
  expect(await popover.evaluate((el) => !!el.closest(".myst-content"))).toBe(
    false,
  );
  await expect(popover.locator(".hover-document")).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );
  await expect(popover.locator(".hover-document")).toHaveCSS(
    "border-style",
    "solid",
  );
  await expect(popover.locator(".hover-document")).toHaveCSS(
    "font-size",
    "14px",
  );
});

test("keeps math, figures, tables, and popovers within a narrow viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`documents/${documentId}`);
  await expect(
    page.locator(".myst-content .mermaid-diagram svg"),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("link", { name: "Link to Footnote" }).hover();
  const popover = page.locator(".hover-card-content");
  await expect(popover).toBeVisible();
  const bounds = await popover.boundingBox();
  expect(bounds!.width).toBeLessThanOrEqual(390 - 32);
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
});

test("shows located errors in the editable preview while preserving source", async ({
  page,
}) => {
  await mockWorkingDraft(page, {
    documentId,
    content: specimen,
    fallback: true,
  });
  await page.goto(`documents/${documentId}/edit`);
  const editor = page.getByRole("textbox", {
    name: "MyST source",
    exact: true,
  });
  await editor.fill(
    '# Title\n\n```{include} missing.md\n```\n\n$\\noSuchCommand{x}$\n\n<img src="https://example.com/x.png">',
  );
  await expect(page.locator(".myst-diagnostics")).toContainText(
    "Unsupported directive 'include'",
  );
  await expect(page.locator(".myst-diagnostics")).toContainText(
    "Math cannot render",
  );
  await expect(page.locator(".myst-diagnostics")).toContainText(
    "HTML elements are not supported",
  );
  await expect(page.locator(".myst-diagnostics")).toContainText("line 3");
  await expect(
    page.locator('.myst-content img[src="https://example.com/x.png"]'),
  ).toHaveCount(0);
  await expect(editor).toContainText("missing.md");
});

test("keeps document URLs under the deployment base and external links free of previews", async ({
  page,
}) => {
  const externalRequests: string[] = [];
  page.on("request", (request) => {
    if (/wikipedia|doi\.org|api\.github|scicrunch/.test(request.url()))
      externalRequests.push(request.url());
  });
  await page.goto(`documents/${documentId}`);
  const base = new URL(page.url()).pathname.replace(/documents\/.*/, "");
  await expect(
    page.getByRole("link", { name: "another document", exact: true }),
  ).toHaveAttribute("href", `${base}documents/doc_C8VQN2S4WY`);
  await page.getByRole("link", { name: "Author, year", exact: true }).hover();
  await expect(page.locator("iframe")).toHaveCount(0);
  expect(externalRequests).toEqual([]);
  await expect(
    page.locator(".myst-diagnostics [data-severity=error]"),
  ).toHaveCount(0);
  await expect(page.locator(".myst-content")).toContainText(
    "The number of passages per unit time.",
  );
});

test("resolves managed image and attachment paths in the private editor preview", async ({
  page,
}) => {
  const name = "asset_Q7M4W8K2XP_AEBAGBAFAYD2.png";
  const requests: string[] = [];
  await page.route(`**/assets/${name}`, (route) => {
    requests.push(route.request().url());
    return route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="40"><rect width="100" height="40"/></svg>',
    });
  });
  await mockWorkingDraft(page, {
    documentId,
    content: specimen,
    fallback: true,
  });
  await page.goto(`documents/${documentId}/edit`);
  const editor = page.getByRole("textbox", {
    name: "MyST source",
    exact: true,
  });
  await editor.fill(
    `# Title\n\n![Plot][asset]\n\n[Download plot][asset]\n\n[asset]: ./assets/${name}`,
  );
  const root = page.locator(".myst-content");
  await expect(
    root.getByRole("img", { name: "Plot", exact: true }),
  ).toHaveAttribute("src", /^blob:/);
  await expect(
    root.getByRole("link", { name: "Download plot", exact: true }),
  ).toHaveAttribute("href", /^blob:/);
  // Both consumers resolve the asset; development StrictMode may replay their effects.
  expect(requests.length).toBeGreaterThanOrEqual(2);
  expect(requests.every((url) => url.includes(name))).toBe(true);
});

test("reports Mermaid failures as nonblocking warnings with source fallback", async ({
  page,
}) => {
  await mockWorkingDraft(page, {
    documentId,
    content: specimen,
    fallback: true,
  });
  await page.goto(`documents/${documentId}/edit`);
  await page
    .getByRole("textbox", { name: "MyST source", exact: true })
    .fill("# Title\n\n```{mermaid}\ninvalid diagram syntax\n```");
  await expect(
    page.locator('.myst-diagnostics [data-severity="warning"]'),
  ).toContainText("Diagram could not be rendered");
  await expect(
    page.locator('.myst-diagnostics [data-severity="error"]'),
  ).toHaveCount(0);
  await page.locator(".mermaid-diagram summary").click();
  await expect(page.locator(".mermaid-diagram pre")).toContainText(
    "invalid diagram syntax",
  );
});

test("renders image attachments inline and other attachments as download links", async ({
  page,
}) => {
  const imageName = "asset_A7KRM3V9WX_ABCDEFGHIJ.png";
  const fileName = "asset_A7KRM3V9WX_ABCDEFGHIJ.gb";
  await page.route(`**/api/v1/documents/${documentId}`, (route) =>
    route.fulfill({
      json: {
        id: documentId,
        title: "Attachments",
        owner: "demoauthor",
        documentType: "guide",
        contentMyst: `# Attachments\n\n![Plot](./assets/${imageName})\n\n[Download sequence](./assets/${fileName})\n\n![Embedded sequence](./assets/${fileName})\n`,
        currentVersion: 1,
        canEditDirectly: true,
      },
    }),
  );
  await page.route(`**/assets/${imageName}`, (route) =>
    route.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    }),
  );
  await page.goto(`documents/${documentId}`);
  const root = page.locator(".myst-content");
  await expect(root.getByRole("img", { name: "Plot" })).toBeVisible();
  for (const name of ["Download sequence", "Download Embedded sequence"]) {
    const link = root.getByRole("link", { name, exact: true });
    await expect(link).toHaveAttribute(
      "href",
      new RegExp(`/assets/${fileName}$`),
    );
    await expect(link).toHaveAttribute("download");
  }
  await expect(root.locator("img")).toHaveCount(1);
});

test("attaches a GenBank file as a Markdown download link", async ({
  page,
}) => {
  const name = "asset_A7KRM3V9WX_ABCDEFGHIJ.gb";
  let uploaded = false;
  await page.route(
    `**/api/v1/editorial-drafts/${workingDraftId}/preview/assets`,
    async (route) => {
      expect(route.request().headers()["content-type"]).toContain(
        "multipart/form-data",
      );
      expect(route.request().postDataBuffer()?.toString()).toContain(
        'filename="sequence.gb"',
      );
      expect(route.request().postDataBuffer()?.toString()).toContain(
        "LOCUS       sequence",
      );
      uploaded = true;
      await route.fulfill({
        status: 201,
        json: {
          name,
          sourcePath: `./assets/${name}`,
          mediaType: "application/octet-stream",
        },
      });
    },
  );
  await mockWorkingDraft(page, {
    documentId,
    content: specimen,
    fallback: true,
  });
  await page.goto(`documents/${documentId}/edit`);
  await expect(page.getByRole("button", { name: "Attach file" })).toBeVisible();
  await page.locator('.editor-pane input[type="file"]').setInputFiles({
    name: "sequence.gb",
    mimeType: "",
    buffer: Buffer.from("LOCUS       sequence\nORIGIN\n        1 acgt\n//\n"),
  });
  const link = page
    .locator(".myst-content")
    .getByRole("link", { name: `Download ${name}`, exact: true });
  await expect(link).toHaveAttribute("href", new RegExp(`/assets/${name}$`));
  await expect(link).toHaveAttribute("download");
  expect(uploaded).toBe(true);
});
