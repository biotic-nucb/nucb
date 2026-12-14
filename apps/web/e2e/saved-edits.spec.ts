import { expect, test } from "@playwright/test";
import {
  mockWorkingDraft,
  workingDocId as doc,
} from "./fixtures/working-draft.js";

for (const owner of [true, false]) {
  test(`resumes and ${owner ? "publishes" : "proposes"} a person's saved working draft`, async ({
    page,
  }) => {
    const state = await mockWorkingDraft(page, { owner });
    await page.goto(`/documents/${doc}/edit`);
    await page
      .getByLabel("MyST source")
      .fill("# My document\n\nWork to finish later.\n");
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.publications).toHaveLength(0);
    await page.goto(`/documents/${doc}`);
    await expect(page).toHaveURL(`/documents/${doc}/edit`);
    await expect(page.getByLabel("MyST source")).toContainText(
      "Work to finish later.",
    );
    await page.reload();
    await expect(page.getByLabel("MyST source")).toContainText(
      "Work to finish later.",
    );
    await page
      .getByRole("button", {
        name: owner ? "Publish" : "Propose to owner",
        exact: true,
      })
      .click();
    if (owner)
      await expect(page.locator(".document-body")).toContainText(
        "Work to finish later.",
      );
    else
      await expect(
        page.getByText("Sent to the owner as a change proposal."),
      ).toBeVisible();
    expect(state.publications).toHaveLength(1);
  });
}

test("choosing the published view protects unsaved typing and retains the last saved draft", async ({
  page,
}) => {
  await mockWorkingDraft(page);
  await page.goto(`/documents/${doc}`);
  await page
    .getByLabel("MyST source")
    .fill("# My document\n\nUnsaved typing.\n");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "View published version" }).click();
  await expect(page.getByLabel("MyST source")).toContainText("Unsaved typing.");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "View published version" }).click();
  await expect(page.locator(".document-body")).toContainText("Published text.");
  await page.getByRole("link", { name: "Resume editing your draft" }).click();
  await expect(page.getByLabel("MyST source")).toContainText(
    "Our shared draft.",
  );
  await expect(page.getByLabel("MyST source")).not.toContainText(
    "Unsaved typing.",
  );
});

test("a failed working-draft lookup offers retry and an explicit published view", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page);
  state.failLoad = true;
  await page.goto(`/documents/${doc}`);
  await expect(page.getByRole("alert")).toContainText(
    "Couldn’t load your working draft.",
  );
  await expect(page.locator(".document-body")).toHaveCount(0);
  await page.getByRole("link", { name: "View published version" }).click();
  await expect(page.locator(".document-body")).toContainText("Published text.");
  state.failLoad = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("link", { name: "Resume editing your draft" }).click();
  await expect(page.getByLabel("MyST source")).toContainText(
    "Our shared draft.",
  );
});

test("a reader without personal work sees published content and starts a draft only on edit", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page, {
    hasWork: false,
    revision: 0,
    content: "# My document\n\nPublished text.\n",
  });
  await page.goto(`/documents/${doc}`);
  await expect(page.locator(".document-body")).toContainText("Published text.");
  await expect(page.getByLabel("MyST source")).toHaveCount(0);
  await page.getByRole("button", { name: "Edit document" }).click();
  await page.getByRole("link", { name: "Manual edit" }).click();
  await page.getByLabel("MyST source").fill("# My document\n\nMy new draft.\n");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.locator(".document-body")).toContainText("My new draft.");
  expect(state.saves[0]?.revision).toBe(0);
});

test("notices newer published versions without replacing the draft and fits mobile", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page);
  await page.goto(`/documents/${doc}`);
  await page
    .getByLabel("MyST source")
    .fill("# My document\n\nMy current writing.\n");
  state.publishedVersion = 4;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByText(/The published document is now version 4/),
  ).toBeVisible();
  await expect(page.getByLabel("MyST source")).toContainText(
    "My current writing.",
  );
  await expect(page.getByLabel("Rendered MyST preview")).toContainText(
    "My current writing.",
  );
  await page.getByLabel("MyST source").blur();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: test.info().outputPath("shared-draft-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: test.info().outputPath("shared-draft-mobile.png"),
    fullPage: true,
  });
});
