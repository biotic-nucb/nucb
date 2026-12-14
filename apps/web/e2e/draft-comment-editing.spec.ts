import { expect, test, type Locator } from "@playwright/test";
import {
  mockWorkingDraft,
  workingDocId as doc,
} from "./fixtures/working-draft.js";

async function selectPassage(paragraph: Locator) {
  await paragraph.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
}

for (const revision of [0, 1]) {
  test(`comments on a selected passage while editing revision ${revision}`, async ({
    page,
  }) => {
    const quote = "A passage to discuss while editing.";
    const state = await mockWorkingDraft(page, {
      revision,
      content: `# My document\n\n${quote}\n`,
    });
    await page.goto(`/documents/${doc}/edit`);
    const panel = page.getByRole("complementary", { name: "Preview feedback" });
    const action = panel.getByRole("button", {
      name: "Comment on selection",
      exact: true,
    });
    await expect(
      panel.getByRole("button", { name: "Comment on page", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Save the initial source to enable draft comments."),
    ).toHaveCount(0);
    const paragraph = page.locator(".editor .myst-content p").first();
    await expect(paragraph).toHaveText(quote);
    await selectPassage(paragraph);
    await expect(action).toBeEnabled();
    await action.click();
    await expect(panel.locator(".comment-composer blockquote")).toHaveText(
      quote,
    );
    await panel.getByLabel("Your comment").fill("Please clarify this passage.");
    await panel
      .getByRole("button", { name: "Add comment", exact: true })
      .click();
    await expect(panel.locator(".comment-body")).toHaveText(
      "Please clarify this passage.",
    );
    expect(state.saves).toHaveLength(revision === 0 ? 1 : 0);
    expect(state.commentWrites[0]).toMatchObject({
      baseRevision: 1,
      anchor: { anchorRevision: 1, exactSource: quote },
    });
    expect(state.publications).toHaveLength(0);
    await expect(
      page
        .getByRole("group", { name: "Preview views" })
        .getByRole("button", { name: "Edit", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  });
}

test("saves new text before attaching a comment and preserves both after a failed save", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page, { revision: 0 });
  state.failSave = true;
  await page.goto(`/documents/${doc}/edit`);
  const quote = "A newly written passage that has never been saved.";
  const source = page.getByLabel("MyST source", { exact: true });
  await source.fill(`# My document\n\n${quote}\n`);
  const paragraph = page.locator(".editor .myst-content p").first();
  await expect(paragraph).toHaveText(quote);
  await selectPassage(paragraph);
  const panel = page.getByRole("complementary", { name: "Preview feedback" });
  await panel
    .getByRole("button", { name: "Comment on selection", exact: true })
    .click();
  await expect(
    panel.getByText(
      "Adding this comment also saves the draft text it refers to.",
    ),
  ).toBeVisible();
  await panel
    .getByLabel("Your comment")
    .fill("Keep this feedback if saving fails.");
  await panel.getByRole("button", { name: "Add comment", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText(
    "Your text is preserved.",
  );
  await expect(panel.getByLabel("Your comment")).toHaveValue(
    "Keep this feedback if saving fails.",
  );
  await expect(source).toContainText(quote);
  expect(state.commentWrites).toHaveLength(0);
  state.failSave = false;
  await panel.getByRole("button", { name: "Add comment", exact: true }).click();
  await expect(panel.locator(".comment-body")).toHaveText(
    "Keep this feedback if saving fails.",
  );
  expect(state.saves[0]).toMatchObject({
    revision: 0,
    contentMyst: `# My document\n\n${quote}\n`,
  });
  expect(state.commentWrites[0]).toMatchObject({
    baseRevision: 1,
    anchor: { exactSource: quote, anchorRevision: 1 },
  });
  expect(state.publications).toHaveLength(0);
});

test("allows a page comment on the first rendered draft while preserving unsaved editor text", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page, { revision: 0 });
  const initial = state.content;
  await page.goto(`/documents/${doc}/edit`);
  const source = page.getByLabel("MyST source", { exact: true });
  await source.fill("# My document\n\nUnsaved local text that must be kept.\n");
  await page
    .getByRole("group", { name: "Preview views" })
    .getByRole("button", { name: "Rendered", exact: true })
    .click();
  const panel = page.getByRole("complementary", { name: "Preview feedback" });
  await panel
    .getByRole("button", { name: "Comment on page", exact: true })
    .click();
  await panel
    .getByLabel("Your comment")
    .fill("General feedback on the rendered version.");
  await panel.getByRole("button", { name: "Add comment", exact: true }).click();
  await expect(panel.locator(".comment-body")).toHaveText(
    "General feedback on the rendered version.",
  );
  expect(state.content).toBe(initial);
  expect(state.commentWrites[0]).toMatchObject({
    baseRevision: 1,
    anchor: null,
  });
  await page
    .getByRole("group", { name: "Preview views" })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  await expect(source).toContainText("Unsaved local text that must be kept.");
  await expect(
    page.getByRole("button", { name: "Save draft", exact: true }),
  ).toBeEnabled();
});
