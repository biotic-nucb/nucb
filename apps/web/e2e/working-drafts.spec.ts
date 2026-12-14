import { expect, test } from "@playwright/test";
import {
  mockWorkingDraft,
  workingDocId as doc,
  workingDraftId,
} from "./fixtures/working-draft.js";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
});

test("keeps the document and unfinished comment mounted during draft polling", async ({
  page,
}) => {
  await mockWorkingDraft(page, { hasWork: false });
  await page.goto(`/documents/${doc}#comment-example`);
  const body = page.locator(".document-body");
  await expect(body).toContainText("Published text.");
  const originalBody = await body.elementHandle();
  await page.getByRole("button", { name: "Comment on page" }).click();
  const comment = page.getByRole("textbox", { name: "Your comment" });
  await comment.fill("An unfinished comment");
  await page.clock.install({ time: new Date("2026-10-28T12:00:00Z") });
  await page.clock.pauseAt(new Date("2026-10-28T12:00:01Z"));

  let finishCheck = () => {};
  await page.route(
    `**/api/v1/documents/${doc}/working-draft`,
    async (route) => {
      await new Promise<void>((resolve) => {
        finishCheck = resolve;
      });
      await route.fulfill({
        json: {
          hasWork: false,
          selectedDraftGuid: null,
          items: [],
          savedEdits: null,
        },
      });
    },
  );
  const refresh = page.waitForRequest(`**/documents/${doc}/working-draft`);
  await page.clock.runFor(5000);
  await refresh;
  await page.clock.runFor(50);
  await expect(body).toBeVisible();
  await expect(comment).toHaveValue("An unfinished comment");
  expect(await originalBody!.evaluate((node) => node.isConnected)).toBe(true);
  await expect(page.getByText("Checking your working draft…")).toHaveCount(0);

  const refreshed = page.waitForResponse(`**/documents/${doc}/working-draft`);
  finishCheck();
  await refreshed;
  await page.clock.runFor(50);
  await expect(comment).toHaveValue("An unfinished comment");
  expect(await originalBody!.evaluate((node) => node.isConnected)).toBe(true);
});

test("ordinary document visits resume agent work in the same full editor", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page);
  state.agentRevising = true;
  await page.goto(`/documents/${doc}`);
  await expect(page).toHaveURL(`/documents/${doc}/edit`);
  await expect(page.getByLabel("MyST source")).toContainText(
    "Our shared draft.",
  );
  await expect(
    page.getByText("Your AI-agent is revising this draft.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Publish", exact: true }),
  ).toBeEnabled();
  await page
    .getByLabel("MyST source")
    .fill("# My document\n\nMy manual continuation.\n");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect.poll(() => state.content).toContain("My manual continuation.");
  expect(state.saves[0]).toMatchObject({ revision: 1 });
  await page.reload();
  await expect(page.getByLabel("MyST source")).toContainText(
    "My manual continuation.",
  );
  await page.getByRole("button", { name: "View published version" }).click();
  await expect(page.locator(".document-body")).toContainText("Published text.");
  await page.reload();
  await expect(page).toHaveURL(`/documents/${doc}?view=published`);
  await page.getByRole("link", { name: "Resume editing your draft" }).click();
  await expect(page.getByLabel("MyST source")).toContainText(
    "My manual continuation.",
  );
});

test("publishes the user's latest typing directly and checks the saved revision", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page);
  await page.goto(`/documents/${doc}/edit`);
  await page
    .getByLabel("MyST source")
    .fill("# My document\n\nReady to publish.\n");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.locator(".document-body")).toContainText(
    "Ready to publish.",
  );
  await expect(
    page.getByRole("button", { name: "Edit document", exact: true }),
  ).toBeEnabled();
  expect(state.publications).toEqual([
    { workspaceRevision: 2, commentChoices: {} },
  ]);
  expect(state.saves).toHaveLength(1);
});

test("keeps newer local typing when an agent save arrives and combines the changes", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page);
  await page.goto(`/documents/${doc}`);
  await page
    .getByLabel("MyST source")
    .fill("# My document\n\nMy current typing.\n");
  state.content = "# My document\n\nAgent addition.\n";
  state.revision++;
  state.workspaceRevision++;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByText("A newer version arrived while you were editing."),
  ).toBeVisible();
  await expect(page.getByLabel("MyST source")).toContainText(
    "My current typing.",
  );
  await expect(
    page.getByRole("button", { name: "Publish", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Combine changes" }).click();
  await expect(page.getByLabel("MyST source")).toContainText("Agent addition.");
  await expect(page.getByLabel("MyST source")).toContainText(
    "My current typing.",
  );
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect.poll(() => state.saves.length).toBe(1);
  expect(state.saves[0]?.revision).toBe(2);
});

test("resolves a conflict with newer published content in the working editor", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page);
  state.conflictOnPublish = true;
  await page.goto(`/documents/${doc}`);
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByLabel("MyST source")).toContainText("<<<<<<< theirs");
  await expect(
    page.getByRole("button", { name: "Resolve conflicts to publish" }),
  ).toBeDisabled();
  await page
    .getByLabel("MyST source")
    .fill("# My document\n\nCombined wording.\n");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.locator(".document-body")).toContainText(
    "Combined wording.",
  );
  expect(state.saves[0]?.publishedBaseVersion).toBe(4);
});

test("asks which existing copy to continue and preserves the other alternative", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page);
  state.ambiguous = true;
  await page.goto(`/documents/${doc}`);
  await expect(
    page.getByRole("heading", { name: "Choose your working draft" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Continue your older saved edits" }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: `My document · ${workingDraftId}` })
    .click();
  await expect(page.getByLabel("MyST source")).toContainText(
    "Our shared draft.",
  );
  expect(state.chosen).toBe(workingDraftId);
  expect(state.ambiguous).toBe(true);
});

test("retains typing on failed saves and retries the keyboard save without publication", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page);
  state.failSave = true;
  await page.goto(`/documents/${doc}`);
  const source = page.getByLabel("MyST source");
  await source.fill("# My document\n\nKeep this typing.\n");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Your text is preserved.",
  );
  await expect(source).toContainText("Keep this typing.");
  state.failSave = false;
  await source.press("ControlOrMeta+s");
  await expect.poll(() => state.saves.length).toBe(1);
  expect(state.publications).toHaveLength(0);
});

test("the login-free workspace edits the same draft without login or publication controls", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page);
  await page.goto(`/workspace/${workingDraftId}`);
  await expect(
    page.getByText(/same one available on the account website/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Publish/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Sign in/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page
    .getByLabel("MyST source")
    .fill("# My document\n\nSaved via the editing link.\n");
  await page
    .getByRole("button", { name: "Save my edits", exact: true })
    .click();
  await expect
    .poll(() => state.content)
    .toContain("Saved via the editing link.");
  await page.goto(`/documents/${doc}`);
  await expect(page.getByLabel("MyST source")).toContainText(
    "Saved via the editing link.",
  );
});

test("discard distinguishes unsaved edits from the whole draft", async ({
  page,
}, testInfo) => {
  const state = await mockWorkingDraft(page);
  await page.goto(`/documents/${doc}/edit`);
  const discard = page.getByRole("button", { name: "Discard", exact: true });
  await expect(
    page.getByRole("group", { name: "Discard options" }),
  ).toHaveCount(0);
  await discard.click();
  const options = page.getByRole("group", { name: "Discard options" });
  const edits = options.getByRole("button", {
    name: "Discard unsaved edits",
    exact: true,
  });
  await expect(edits).toBeDisabled();
  await expect(edits).toHaveAccessibleDescription(
    /Saved changes and agent work are kept/,
  );
  await expect(
    options.getByRole("button", { name: "Discard entire draft", exact: true }),
  ).toHaveAccessibleDescription(/published document stays unchanged/);
  await page.screenshot({
    path: testInfo.outputPath("discard-options-desktop.png"),
  });
  await page.keyboard.press("Escape");
  await expect(discard).toBeFocused();
  const source = page.getByLabel("MyST source", { exact: true });
  await source.fill("# My document\n\nUnsaved text to revert.");
  await discard.click();
  await edits.click();
  await expect(source).toContainText("Our shared draft.");
  expect(state.content).toContain("Our shared draft.");
  expect(state.closed).toBe(false);
  await expect(discard).toBeFocused();
  await discard.click();
  page.once("dialog", (dialog) => dialog.dismiss());
  await options
    .getByRole("button", { name: "Discard entire draft", exact: true })
    .click();
  expect(state.closed).toBe(false);
  await discard.click();
  page.once("dialog", (dialog) => dialog.accept());
  await options
    .getByRole("button", { name: "Discard entire draft", exact: true })
    .click();
  await expect(
    page.getByText("This draft was discarded.", { exact: true }),
  ).toBeVisible();
  expect(state.published).toBe("# My document\n\nPublished text.\n");
});

test("groups the document header and moves supporting details into Work", async ({
  page,
}, testInfo) => {
  await page.addInitScript(() =>
    window.localStorage.setItem(
      "nucb.local-state",
      JSON.stringify({ version: 1, appearance: { darkMode: true } }),
    ),
  );
  await mockWorkingDraft(page);
  await page.goto(`/documents/${doc}/edit`);
  const header = page.locator(".document-page-header");
  await expect(
    header.getByRole("navigation", { name: "Document navigation" }),
  ).toBeVisible();
  await expect(
    header.getByText(`Unpublished ${workingDraftId}`, { exact: true }),
  ).toBeVisible();
  await expect(
    header.getByRole("button", { name: "Save draft", exact: true }),
  ).toBeVisible();
  await expect(
    header.getByRole("button", { name: "Publish", exact: true }),
  ).toBeVisible();
  await expect(header.locator(".draft-preview-id")).toHaveCount(0);
  await expect(
    page.locator(".draft-explainer, .preview-review-actions"),
  ).toHaveCount(0);
  const toolbar = header.locator(".document-workspace-toolbar");
  await expect(
    toolbar.getByRole("group", { name: "Preview views" }),
  ).toBeVisible();
  await expect(toolbar.getByRole("button", { name: /^Work\b/ })).toBeVisible();
  expect(
    (await page.locator(".draft-preview-document").boundingBox())!.y,
  ).toBeLessThan(350);
  const sidebar = page.getByRole("complementary", {
    name: "Document work",
    exact: true,
  });
  await expect(
    sidebar.getByRole("region", { name: "Manual agent file sync" }),
  ).toHaveCount(0);
  await sidebar.getByText("Draft details", { exact: true }).click();
  await expect(sidebar.locator(".draft-preview-id")).toHaveText(workingDraftId);
  await expect(sidebar.getByText(/anyone granted draft access/)).toBeVisible();
  const actions = header.getByRole("group", {
    name: "Document actions",
    exact: true,
  });
  await expect(
    header.getByRole("button", { name: "More document actions" }),
  ).toHaveCount(0);
  await expect(
    actions.getByRole("button", { name: "Change document type", exact: true }),
  ).toHaveCount(0);
  await expect(
    actions.getByRole("button", { name: "Discard", exact: true }),
  ).toBeVisible();
  await expect(
    actions.getByRole("link", { name: "History", exact: true }),
  ).toBeVisible();
  await expect(
    header
      .getByRole("navigation")
      .getByRole("link", { name: "History", exact: true }),
  ).toHaveCount(0);
  const controls = toolbar.getByRole("group", {
    name: "Workspace controls",
    exact: true,
  });
  const syncToggle = controls.getByRole("button", {
    name: "Manual agent file sync",
    exact: true,
  });
  await expect(controls.locator(":scope > :first-child")).toHaveText(
    "Manual agent file sync",
  );
  await expect(controls.locator(":scope > :last-child")).toContainText("Work");
  const sync = page.getByRole("region", {
    name: "Manual agent file sync",
    exact: true,
  });
  await expect(sync).toBeHidden();
  await syncToggle.click();
  await expect(sync).toBeVisible();
  await expect(
    sync.getByRole("button", { name: "Download AI Context", exact: true }),
  ).toBeEnabled();
  await syncToggle.click();
  await expect(sync).toBeHidden();
  await page
    .getByLabel("MyST source", { exact: true })
    .fill("# My document\n\nUnsaved header test.");
  await expect(header.getByRole("status")).toHaveText("Unsaved changes");
  await header.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(header.getByRole("status")).toHaveText(/Draft saved/);
  await expect(page.locator(".myst-preview")).not.toContainText(
    "Updating preview and diagnostics…",
  );
  await page.screenshot({
    path: testInfo.outputPath("compact-document-header.png"),
    fullPage: true,
  });
});

test("fits the discard dropdown on mobile and keeps file sync beside Work", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkingDraft(page);
  await page.goto(`/documents/${doc}/edit`);
  const header = page.locator(".document-page-header");
  await expect(
    header.getByRole("button", { name: "Publish", exact: true }),
  ).toBeInViewport();
  const source = page.getByLabel("MyST source", { exact: true });
  await source.fill("# My document\n\nUnsaved mobile changes.");
  const discard = header.getByRole("button", { name: "Discard", exact: true });
  await discard.click();
  const options = page.getByRole("group", { name: "Discard options" });
  await expect(
    options.getByText(/Saved changes and agent work are kept/),
  ).toBeVisible();
  const bounds = await options.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: testInfo.outputPath("discard-options-mobile.png"),
  });
  await page.keyboard.press("Escape");
  await expect(discard).toBeFocused();
  await expect(source).toContainText("Unsaved mobile changes.");
  const controls = header.getByRole("group", {
    name: "Workspace controls",
    exact: true,
  });
  const syncBounds = await controls
    .getByRole("button", { name: "Manual agent file sync", exact: true })
    .boundingBox();
  const workBounds = await controls
    .getByRole("button", { name: /^Work\b/ })
    .boundingBox();
  expect(syncBounds!.x + syncBounds!.width).toBeLessThan(workBounds!.x);
  expect(syncBounds!.y).toBeCloseTo(workBounds!.y, 0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await header.getByRole("button", { name: /^Work\b/ }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath("compact-document-header-mobile.png"),
  });
});

test("keeps published draft status beside Work and feedback last in both modes", async ({
  page,
}, testInfo) => {
  await mockWorkingDraft(page);
  await page.goto(`/documents/${doc}?view=published`);
  const toolbar = page.locator(".document-workspace-toolbar");
  const status = toolbar.getByRole("group", {
    name: "Your working draft",
    exact: true,
  });
  await expect(status).toContainText("Viewing published version.");
  await expect(
    page.getByRole("button", { name: "Edit document", exact: true }),
  ).toBeDisabled();
  await expect(
    status.getByRole("link", {
      name: "Resume editing your draft",
      exact: true,
    }),
  ).toBeVisible();
  const sidebar = page.getByRole("complementary", {
    name: "Document work",
    exact: true,
  });
  await expect(sidebar.getByLabel("Your working draft")).toHaveCount(0);
  await expect(sidebar.locator(":scope > :last-child")).toHaveAttribute(
    "aria-label",
    "Document comments",
  );
  await toolbar.getByRole("button", { name: /^Work\b/ }).click();
  await expect(sidebar).toBeHidden();
  await expect(status).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("published-draft-toolbar.png"),
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    status.getByRole("link", {
      name: "Resume editing your draft",
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: testInfo.outputPath("published-draft-toolbar-mobile.png"),
  });
  await status
    .getByRole("link", { name: "Resume editing your draft", exact: true })
    .click();
  await expect(page.getByLabel("MyST source", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Work\b/ }).click();
  await expect(sidebar.locator(":scope > :last-child")).toHaveAttribute(
    "aria-label",
    "Preview feedback",
  );
  const details = sidebar.locator(".document-draft-details");
  await details.locator("summary").click();
  await expect(details.locator(".draft-preview-id")).toHaveText(workingDraftId);
});

test("closes the edit menu when a resumable draft becomes available", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page, { hasWork: false });
  await page.goto(`/documents/${doc}?view=published`);
  const edit = page.getByRole("button", { name: "Edit document", exact: true });
  await expect(edit).toBeEnabled();
  await edit.click();
  await expect(
    page.getByRole("link", { name: "Manual edit", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "AI-assisted edit", exact: true }),
  ).toBeVisible();
  state.hasWork = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(edit).toBeDisabled();
  await expect(
    page.getByRole("link", { name: "Manual edit", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "AI-assisted edit", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Resume editing your draft", exact: true }),
  ).toBeVisible();
  state.hasWork = false;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(edit).toBeEnabled();
  await expect(edit).toHaveAttribute("aria-expanded", "false");
});

test("enables Save draft only for unsaved text and disables it after save or undo", async ({
  page,
}) => {
  const original = "# My document\n\nPublished text.\n";
  const state = await mockWorkingDraft(page, {
    content: original,
    revision: 0,
  });
  const writes: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (
      (request.method() === "PUT" &&
        path.endsWith(`/preview/documents/${doc}`)) ||
      (request.method() === "POST" && path.endsWith("/preview/save"))
    )
      writes.push(path);
  });
  await page.goto(`/documents/${doc}/edit`);
  const source = page.getByLabel("MyST source", { exact: true });
  const save = page.getByRole("button", { name: "Save draft", exact: true });
  const publish = page.getByRole("button", { name: "Publish", exact: true });
  await expect(source).toContainText("Published text.");
  await expect(save).toBeDisabled();
  await expect(publish).toBeDisabled();
  await source.press("ControlOrMeta+s");
  expect(writes).toHaveLength(0);
  await source.fill("# My document\n\nAn unsaved change.\n");
  await expect(save).toBeEnabled();
  await expect(publish).toBeEnabled();
  await source.fill(original);
  await expect(save).toBeDisabled();
  await expect(publish).toBeDisabled();
  await source.fill("# My document\n\nReady to save.\n");
  await save.click();
  await expect(
    page.locator(".document-header-metadata").getByRole("status"),
  ).toHaveText(/Draft saved/);
  await expect(save).toBeDisabled();
  await expect(publish).toBeEnabled();
  expect(state.saves).toHaveLength(1);
  await source.press("ControlOrMeta+s");
  expect(writes).toHaveLength(1);
  await page.reload();
  await expect(source).toContainText("Ready to save.");
  await expect(save).toBeDisabled();
  await expect(publish).toBeEnabled();
  state.content = "# My document\n\nSaved agent changes.\n";
  state.revision++;
  state.workspaceRevision++;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(source).toContainText("Saved agent changes.");
  await expect(save).toBeDisabled();
  await expect(publish).toBeEnabled();
  expect(writes).toHaveLength(1);
});
