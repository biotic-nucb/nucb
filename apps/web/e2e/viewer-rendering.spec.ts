import { readFileSync } from "node:fs";
import { test, expect, type Locator } from "@playwright/test";
import { viewerCatalog } from "@nucb/viewers";
import { mockWorkingDraft } from "./fixtures/working-draft.js";
const id = "doc_W2CBT7ATX9";
const asset = "asset_A7KRM3V9WX_ABCDEFGHIJ.fasta";
const source = `# Viewer specimen\n\n:::{viewer} seqviz@1\n:alt: Selected construct sequence.\n:label: fig-sequence\n:caption: A circular sequence view.\n\n{"inputs":{"sequence":"./assets/${asset}"},"options":{"record":"second","layout":"circular"}}\n:::\n\n[Sequence](#fig-sequence)`;
function annotation(viewer: Locator, name: string) {
  // Short features may suppress their painted label; their tooltip names remain.
  return viewer
    .locator("title")
    .filter({ hasText: name })
    .locator("..")
    .locator("path.la-vz-annotation")
    .first();
}
async function setup(page: import("@playwright/test").Page, text = source) {
  await mockWorkingDraft(page, {
    documentId: id,
    content: text,
    hasWork: false,
    fallback: true,
  });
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
  await page.route(`**/api/v1/documents/${id}`, (route) =>
    route.fulfill({
      json: {
        id,
        slug: "viewer-specimen",
        title: "Viewer specimen",
        owner: "demoauthor",
        documentType: "guide",
        contentMyst: text,
        currentVersion: 1,
        canEditDirectly: true,
        createdAt: "2026-10-27T15:00:00.000Z",
        updatedAt: "2026-10-27T15:00:00.000Z",
      },
    }),
  );
  await page.route(`**/api/v1/documents/${id}/saved-edits`, (route) =>
    route.fulfill({ json: { savedEdits: null } }),
  );
  for (const resource of ["comments", "proposals", "revisions"])
    await page.route(`**/api/v1/documents/${id}/${resource}**`, (route) =>
      route.fulfill({ json: { items: [], nextCursor: null } }),
    );
  await page.route("**/api/v1/viewers/catalog", (route) =>
    route.fulfill({ json: viewerCatalog }),
  );
  await page.route(`**/assets/${asset}`, (route) =>
    route.fulfill({
      contentType: "application/octet-stream",
      body: ">first\nACTG\n>second Selected construct\nACTGACTGACTGACTGACTGACTGACTGACTG",
    }),
  );
}
test("renders the pinned viewer in document and editing previews without external requests", async ({
  page,
  baseURL,
}) => {
  await setup(page);
  const errors: string[] = [];
  const external: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== new URL(baseURL!).origin)
      external.push(request.url());
  });
  const bundle = page.waitForResponse((response) =>
    /viewer-bundles\/seqviz-.*\.js/.test(response.url()),
  );
  await page.goto(`documents/${id}`);
  const loadedBundle = await bundle;
  expect(loadedBundle.status()).toBe(200);
  expect(new URL(loadedBundle.url()).search).toBe("");
  const viewer = page.locator(".installed-viewer");
  await expect(
    viewer.getByText("Selected construct sequence.", { exact: true }),
  ).toBeVisible();
  await expect(viewer.locator("svg").first()).toBeVisible();
  await expect(viewer.getByText("A circular sequence view.")).toBeVisible();
  await expect(
    viewer.getByRole("link", { name: "Download sequence" }),
  ).toHaveAttribute("href", new RegExp(asset));
  await page.screenshot({
    path: "test-results/viewer-document.png",
    fullPage: true,
  });
  await page.goto(`documents/${id}/edit`);
  await expect(viewer.locator("svg").first()).toBeVisible();
  await page.getByText("Insert viewer", { exact: true }).click();
  await expect(page.getByLabel("Viewer installation")).toHaveValue("seqviz@1");
  await page.getByLabel(/^sequence asset path/).fill(`./assets/${asset}`);
  await page.getByLabel(/^record:/).fill("second");
  await page.getByText("Advanced viewer settings", { exact: true }).click();
  await page
    .getByLabel(/^annotations:/)
    .fill('[{"name":"Inserted promoter","start":0,"end":6,"color":"#2563eb"}]');
  await page.getByLabel(/^zoom:/).fill('{"linear":65}');
  await page.getByLabel(/^showComplement:/).selectOption("false");
  await page
    .getByLabel("Accessible description")
    .fill("Inserted sequence viewer.");
  await page
    .getByRole("button", { name: "Insert seqviz@1", exact: true })
    .click();
  await expect(page.locator(".installed-viewer")).toHaveCount(2);
  await expect(
    page
      .locator(".installed-viewer")
      .getByText("Inserted sequence viewer.", { exact: true }),
  ).toBeVisible();
  await expect(
    annotation(page.locator(".installed-viewer"), "Inserted promoter"),
  ).toBeVisible();
  await expect(page.locator("vite-error-overlay")).toHaveCount(0);
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});
test("keeps downloads and the document usable when input validation or viewer loading fails", async ({
  page,
}) => {
  await setup(page);
  await page.route(`**/assets/${asset}`, (route) =>
    route.fulfill({ body: "not FASTA" }),
  );
  await page.goto(`documents/${id}`);
  await expect(
    page.locator(".installed-viewer").getByRole("status"),
  ).toContainText("Expected FASTA");
  await expect(
    page.getByRole("heading", { name: "Viewer specimen", exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Download sequence" }),
  ).toBeVisible();
});
test("does not execute disabled installations and shows the administrator reason", async ({
  page,
}) => {
  await setup(page);
  const catalog = structuredClone(viewerCatalog);
  catalog.viewers[0].releases[0].status = "disabled";
  catalog.viewers[0].releases[0].reason = "Temporarily disabled by developer.";
  await page.route("**/api/v1/viewers/catalog", (route) =>
    route.fulfill({ json: catalog }),
  );
  const bundles: string[] = [];
  page.on("request", (r) => {
    if (/viewer-bundles\/seqviz/.test(r.url())) bundles.push(r.url());
  });
  await page.goto(`documents/${id}`);
  await expect(
    page.locator(".installed-viewer").getByRole("status"),
  ).toHaveText("Temporarily disabled by developer.");
  expect(bundles).toEqual([]);
});

test("renders a sequence at the supported residue limit", async ({ page }) => {
  await setup(page, source.replace('"circular"', '"linear"'));
  await page.route(`**/assets/${asset}`, (route) =>
    route.fulfill({ body: ">second limit\n" + "ACTG".repeat(12500) }),
  );
  await page.goto(`documents/${id}`);
  await expect(page.locator(".installed-viewer svg").first()).toBeVisible();
  await expect(
    page.locator(".installed-viewer").getByRole("status"),
  ).toHaveCount(0);
});

test("renders declarative features, restriction sites, translations, search, and selection", async ({
  page,
  baseURL,
}) => {
  const text = ">construct\nATGAAAGAATTCTTTGGGCCCAAATGCGTACGTACGTACGTACGTACGT";
  const options = {
    viewer: "both_flip",
    seqType: "dna",
    name: "Annotated construct",
    annotations: [
      {
        name: "Test promoter",
        start: 0,
        end: 6,
        direction: 1,
        color: "#2563eb",
      },
    ],
    primers: [{ name: "Forward primer", start: 1, end: 7, direction: 1 }],
    translations: [{ name: "Coding region", start: 0, end: 18, direction: 1 }],
    highlights: [{ start: 6, end: 12, color: "#fde047" }],
    enzymes: [
      "EcoRI",
      { name: "Custom cutter", rseq: "GGGCCC", fcut: 3, rcut: 3 },
    ],
    search: { query: "GAATTC", mismatch: 0 },
    colors: ["#2563eb"],
    bpColors: { A: "#16a34a", 0: "red" },
    zoom: { linear: 65 },
    selection: { start: 0, end: 3 },
    showComplement: false,
    showIndex: true,
    rotateOnScroll: false,
  };
  const document = `# Viewer specimen\n\n:::{viewer} seqviz@1\n:alt: Annotated construct.\n:height: 650\n\n${JSON.stringify({ inputs: { sequence: `./assets/${asset}` }, options })}\n:::`;
  await setup(page, document);
  await page.route(`**/assets/${asset}`, (route) =>
    route.fulfill({ body: text }),
  );
  const errors: string[] = [];
  const external: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (r) => {
    if (new URL(r.url()).origin !== new URL(baseURL!).origin)
      external.push(r.url());
  });
  await page.goto(`documents/${id}`);
  const viewer = page.locator(".installed-viewer");
  await expect(annotation(viewer, "Test promoter")).toBeVisible();
  await expect(annotation(viewer, "Test promoter")).toHaveAttribute(
    "fill",
    "#2563eb",
  );
  await expect(
    viewer.locator(".la-vz-cut-site-text").filter({ hasText: "EcoRI" }).first(),
  ).toBeVisible();
  await expect(
    viewer
      .locator(".la-vz-cut-site-text")
      .filter({ hasText: "Custom cutter" })
      .first(),
  ).toBeVisible();
  await expect(
    viewer.getByTestId("la-vz-linear-aa-translation").first(),
  ).toBeVisible();
  await expect(viewer.locator(".la-vz-comp-seq")).toHaveCount(0);
  await expect(viewer.getByRole("status")).toHaveCount(0);
  const selection = viewer.getByTestId("la-vz-selection-block").first();
  const initialWidth = await selection.getAttribute("width");
  await viewer
    .getByRole("button", { name: "Click to interact", exact: true })
    .click();
  await annotation(viewer, "Test promoter").click();
  await expect
    .poll(() => selection.getAttribute("width"))
    .not.toBe(initialWidth);
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
  await page.screenshot({
    path: "test-results/viewer-features.png",
    fullPage: true,
  });
});

test("renders GenBank annotations from a managed asset", async ({ page }) => {
  const file = "asset_A7KRM3V9WX_ABCDEFGHIJ.gb";
  const gb = readFileSync(
    new URL("../../../viewers/test-fixtures/construct.gb", import.meta.url),
    "utf8",
  );
  const document = `# Viewer specimen\n\n:::{viewer} seqviz@1\n:alt: GenBank features.\n\n${JSON.stringify({ inputs: { sequence: `./assets/${file}` }, options: { viewer: "linear" } })}\n:::`;
  await setup(page, document);
  await page.route(`**/assets/${file}`, (route) => route.fulfill({ body: gb }));
  await page.goto(`documents/${id}`);
  const viewer = page.locator(".installed-viewer");
  await expect(annotation(viewer, "Test promoter")).toBeVisible();
  await expect(annotation(viewer, "Test CDS")).toBeVisible();
  await expect(annotation(viewer, "Origin crossing")).toBeVisible();
  await expect(viewer.getByRole("status")).toHaveCount(0);
});

async function wheelOver(
  page: import("@playwright/test").Page,
  locator: Locator,
  delta: number,
) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Missing wheel target");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, delta);
  // Wheel scrolling completes on the compositor after input dispatch returns.
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
}

test("requires activation for wheel controls and returns input to the document", async ({
  page,
}) => {
  const text = source.replace(
    '"layout":"circular"',
    '"layout":"circular","annotations":[{"name":"Marker","start":0,"end":6}]',
  );
  await setup(page, text + "\n\n" + "Document text.\n\n".repeat(60));
  await page.goto(`documents/${id}`);
  const viewer = page.locator(".installed-viewer");
  const shell = viewer.locator(".viewer-interaction");
  const canvas = viewer.locator(".viewer-canvas");
  const circular = viewer.getByTestId("la-vz-viewer-circular");
  const activation = viewer.getByRole("button", {
    name: "Click to interact",
    exact: true,
  });
  const marker = circular.locator(".la-vz-circular-annotations > g").first();
  await expect(marker).toBeVisible();
  await viewer.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await expect(activation).toHaveCSS("opacity", "0");
  await viewer.locator(".viewer-surface").hover();
  await expect(activation).toHaveCSS("opacity", "1");
  await page.screenshot({
    path: "test-results/viewer-interaction-overlay.png",
  });
  await expect(canvas).toHaveAttribute("inert", "");
  const original = await marker.getAttribute("transform");
  const initialScroll = await page.evaluate(() => window.scrollY);
  await wheelOver(page, circular, 120);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(initialScroll);
  await expect(marker).toHaveAttribute("transform", original!);

  // The entire overlay activates the canvas, including clicks away from its label.
  await activation.click({ position: { x: 12, y: 12 } });
  await expect(activation).toBeHidden();
  await expect(shell).toHaveAttribute("data-active", "true");
  await expect(canvas.locator(".la-vz-viewer-event-router")).toBeFocused();
  const activeScroll = await page.evaluate(() => window.scrollY);
  await wheelOver(page, circular, 300);
  await expect(marker).not.toHaveAttribute("transform", original!);
  expect(await page.evaluate(() => window.scrollY)).toBe(activeScroll);

  // Browser zoom gestures bypass the library and are not canceled by the host.
  const rotated = await marker.getAttribute("transform");
  expect(
    await circular.evaluate((element) =>
      element.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          deltaY: 300,
        }),
      ),
    ),
  ).toBe(true);
  await expect(marker).toHaveAttribute("transform", rotated!);
  const description = viewer.getByText("Selected construct sequence.", {
    exact: true,
  });
  await description.scrollIntoViewIfNeeded();
  const outsideScroll = await page.evaluate(() => window.scrollY);
  await wheelOver(page, description, 120);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(outsideScroll);
  await expect(marker).toHaveAttribute("transform", rotated!);
  await expect(shell).toHaveAttribute("data-active", "true");
  await page.keyboard.press("Escape");
  await expect(shell).toHaveAttribute("data-active", "false");

  await expect(
    viewer.getByRole("button", { name: "Click to interact", exact: true }),
  ).toBeFocused();

  // Enter activates from the keyboard; Tab exits without trapping focus.
  await page.keyboard.press("Enter");
  await expect(canvas.locator(".la-vz-viewer-event-router")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    viewer.getByRole("link", { name: "Download sequence" }),
  ).toBeFocused();
  await expect(shell).toHaveAttribute("data-active", "false");

  await page.keyboard.press("Shift+Tab");
  await expect(activation).toBeFocused();
  await expect(activation).toHaveCSS("opacity", "1");
  await page.keyboard.press("Space");
  await expect(shell).toHaveAttribute("data-active", "true");
  await page.keyboard.press("Escape");

  await viewer
    .getByRole("button", { name: "Click to interact", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Viewer specimen", exact: true })
    .first()
    .click();
  await expect(shell).toHaveAttribute("data-active", "false");
});

test("contains native panel scrolling and keeps activation local to one viewer", async ({
  page,
}) => {
  const linear = source
    .replace('"circular"', '"linear"')
    .replaceAll("fig-sequence", "fig-linear");
  await setup(
    page,
    source + "\n\n" + linear + "\n\n" + "Document text.\n\n".repeat(60),
  );
  await page.route(`**/assets/${asset}`, (route) =>
    route.fulfill({
      body: ">second long\n" + "ACTG".repeat(1000),
    }),
  );
  await page.goto(`documents/${id}`);
  const viewers = page.locator(".installed-viewer");
  const circularViewer = viewers.nth(0);
  const linearViewer = viewers.nth(1);
  const scroller = linearViewer.getByTestId("la-vz-viewer-linear");
  await expect(scroller).toHaveCSS("overscroll-behavior", "contain");
  await circularViewer
    .getByRole("button", { name: "Click to interact", exact: true })
    .click();
  await linearViewer
    .getByRole("button", { name: "Click to interact", exact: true })
    .click();
  await expect(circularViewer.locator(".viewer-canvas")).toHaveAttribute(
    "inert",
    "",
  );
  const pagePosition = await page.evaluate(() => window.scrollY);
  const start = await scroller.evaluate((element) => element.scrollTop);
  await wheelOver(page, scroller, 220);
  await expect
    .poll(() => scroller.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(start);
  expect(await page.evaluate(() => window.scrollY)).toBe(pagePosition);
  for (const edge of ["bottom", "top"]) {
    await scroller.evaluate((element, value) => {
      element.scrollTop = value === "bottom" ? element.scrollHeight : 0;
    }, edge);
    await wheelOver(page, scroller, edge === "bottom" ? 200 : -200);
    expect(await page.evaluate(() => window.scrollY)).toBe(pagePosition);
  }
  await page.screenshot({ path: "test-results/viewer-interaction-active.png" });
  await page.keyboard.press("Escape");
  const inactiveTop = await scroller.evaluate((element) => element.scrollTop);
  await wheelOver(page, scroller, 120);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(pagePosition);
  expect(await scroller.evaluate((element) => element.scrollTop)).toBe(
    inactiveTop,
  );

  // An active circular viewer with rotation disabled leaves wheel input to the page.
  await setup(
    page,
    source.replace('"circular"', '"circular","rotateOnScroll":false') +
      "\n\n" +
      "Document text.\n\n".repeat(60),
  );
  await page.reload();
  await page
    .getByRole("button", { name: "Click to interact", exact: true })
    .click();
  const disabledPosition = await page.evaluate(() => window.scrollY);
  await wheelOver(page, page.getByTestId("la-vz-viewer-circular"), 120);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(disabledPosition);
});
