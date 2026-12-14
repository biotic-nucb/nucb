import { mockWorkingDraft } from "./fixtures/working-draft.js";
import { expect, test, type Page } from "@playwright/test";

const id = "doc_W2CBT7ATX9";
const user = {
  id: "00000000-0000-4000-8000-000000000001",
  displayName: "demoauthor",
  email: "demoauthor@example.com",
  emailVerified: true,
};
const original = "# Original\n\nOriginal paragraph.\n";
const changed = "# Changed\n\nNew paragraph.\n";
async function setup(
  page: Page,
  options: {
    owner?: boolean;
    current?: number;
    stale?: boolean;
    uncertain?: boolean;
    failSave?: boolean;
  } = {},
) {
  let current = options.current ?? 2;
  let published = changed;
  const owner = options.owner ?? true;
  const writes: Array<{ path: string; body: Record<string, unknown> }> = [];
  const row = (revision: number) => ({
    revision,
    parentRevision: revision > 1 ? revision - 1 : null,
    createdAt: "2026-10-20T12:00:00Z",
    createdBy: "Jane",
    changeSummary: "Published source",
    linesAdded: 2,
    linesDeleted: 1,
    titleChanged: true,
    revertedToRevision: null,
    revertReason: null,
  });
  const document = () => ({
    id,
    slug: "revision-test",
    title: published === original ? "Original" : "Changed",
    documentType: "component",
    owner: "demoauthor",
    owners: [{ userId: user.id, displayName: "demoauthor" }],
    currentVersion: current,
    contentMyst: published,
    canEditDirectly: owner,
    updatedAt: "2026-10-27T12:00:00Z",
    createdAt: "2026-10-20T12:00:00Z",
  });
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/api/v1", "");
    const method = route.request().method();
    if (method !== "GET")
      writes.push({ path, body: route.request().postDataJSON() });
    if (path === "/auth/me") return route.fulfill({ json: user });
    if (path === `/documents/${id}`) return route.fulfill({ json: document() });
    if (path === `/documents/${id}/saved-edits`) {
      if (method === "PUT")
        return route.fulfill(
          options.failSave
            ? {
                status: 409,
                json: { detail: "Saved edits changed in another tab" },
              }
            : { json: { id: "saved", rowVersion: 1 } },
        );
      return route.fulfill({ json: { savedEdits: null } });
    }
    if (path === `/documents/${id}/revisions`) {
      const cursor = Number(url.searchParams.get("cursor") ?? current + 1);
      const revisions = Array.from(
        { length: Math.min(100, cursor - 1) },
        (_, i) => row(cursor - i - 1),
      );
      return route.fulfill({
        json: {
          items: revisions,
          currentRevision: current,
          canRevert: owner,
          nextCursor: cursor > 101 ? cursor - 100 : null,
        },
      });
    }
    if (path.match(/\/revisions\/\d+$/)) {
      const revision = Number(path.split("/").pop());
      const content = revision === 1 ? original : changed;
      return route.fulfill({
        json: {
          ...row(revision),
          title: revision === 1 ? "Original" : "Changed",
          contentMyst: content,
          currentRevision: current,
          canRevert: owner,
          matchesCurrent: content === published,
        },
      });
    }
    if (path === `/documents/${id}/compare`)
      return route.fulfill({
        json: {
          from: Number(url.searchParams.get("from")),
          to: Number(url.searchParams.get("to")),
          title: { previous: "Original", next: "Changed", changed: true },
          lines: [
            {
              kind: "deletion",
              value: "Original paragraph.",
              oldLine: 3,
              newLine: null,
            },
            {
              kind: "addition",
              value: "New paragraph.",
              oldLine: null,
              newLine: 3,
            },
          ],
        },
      });
    if (path === `/documents/${id}/restore`) {
      if (
        options.stale &&
        writes.filter((write) => write.path.endsWith("/restore")).length === 1
      ) {
        current = 3;
        return route.fulfill({
          status: 409,
          json: {
            code: "DOCUMENT_ADVANCED",
            detail: "The document changed.",
            currentRevision: 3,
          },
        });
      }
      current++;
      published = original;
      if (options.uncertain) return route.abort("failed");
      return route.fulfill({ json: document() });
    }
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  return {
    writes,
    setCurrent: (value: number) => {
      current = value;
    },
  };
}

test("opens a pinned read-only historical document and preserves history comparison navigation", async ({
  page,
}, testInfo) => {
  await page.addInitScript(() =>
    window.localStorage.setItem(
      "nucb.local-state",
      JSON.stringify({ version: 1, appearance: { darkMode: true } }),
    ),
  );
  const state = await setup(page);
  await page.goto(`/documents/${id}/history?from=1&to=2`);
  await page.getByRole("link", { name: "Revision 1", exact: true }).click();
  await expect(page).toHaveURL(/\/revisions\/1\?history=/);
  await expect(
    page.getByText("Viewing revision 1 · Read-only", { exact: true }),
  ).toBeVisible();
  await expect(page.locator("article")).toContainText("Original paragraph.");
  await expect(
    page.getByRole("button", { name: "Prev", exact: true }),
  ).toBeDisabled();
  await expect(page.getByRole("link", { name: "Edit document" })).toHaveCount(
    0,
  );
  await expect(page.getByText("Owners", { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.locator("article")).toContainText("Original paragraph.");
  await page.getByRole("link", { name: "Next", exact: true }).click();
  await expect(
    page.getByText("Current revision", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("revision-control-panel.png"),
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: testInfo.outputPath("revision-control-panel-mobile.png"),
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  state.setCurrent(3);
  await page.reload();
  await expect(
    page.getByText("Viewing revision 2 · Read-only", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Historical revision", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Document navigation" })
    .getByRole("link", { name: /Revision history/ })
    .click();
  await expect(page).toHaveURL(`/documents/${id}/history?from=1&to=2`);
  expect(state.writes).toHaveLength(0);
});

test("reviews the reverse diff and publishes with an optional reason", async ({
  page,
}) => {
  const { writes } = await setup(page);
  await page.goto(`/documents/${id}/history`);
  await page
    .getByRole("link", {
      name: "Revert to this version (revision 1)",
      exact: true,
    })
    .click();
  await expect(page.locator(".diff-line.addition")).toContainText(
    "Original paragraph.",
  );
  await expect(page.locator(".diff-line.deletion")).toContainText(
    "New paragraph.",
  );
  await expect(page.getByText("Changed → Original")).toBeVisible();
  await page.getByLabel("Reason (optional)").fill("Recover the reviewed text");
  await page
    .getByRole("button", { name: "Revert to revision 1", exact: true })
    .click();
  await expect(page).toHaveURL(`/documents/${id}`);
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Reverted to revision 1 as revision 3." }),
  ).toBeVisible();
  expect(writes).toEqual([
    {
      path: `/documents/${id}/restore`,
      body: {
        revision: 1,
        baseRevision: 2,
        reason: "Recover the reviewed text",
      },
    },
  ]);
});

test("requires another explicit confirmation after a stale review, preserving the reason", async ({
  page,
}) => {
  const { writes } = await setup(page, { stale: true });
  await page.goto(`/documents/${id}/revisions/1/revert`);
  await page.getByLabel("Reason (optional)").fill("Recover text");
  await page
    .getByRole("button", { name: "Revert to revision 1", exact: true })
    .click();
  await expect(
    page.getByText(
      "The document changed. Review the updated comparison and confirm again.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Revision 3 → 1" }),
  ).toBeVisible();
  await expect(page.getByLabel("Reason (optional)")).toHaveValue(
    "Recover text",
  );
  expect(writes).toHaveLength(1);
  await page
    .getByRole("button", { name: "Revert to revision 1", exact: true })
    .click();
  await expect(page).toHaveURL(`/documents/${id}`);
  expect(writes[1]?.body).toEqual({
    revision: 1,
    baseRevision: 3,
    reason: "Recover text",
  });
});

test("does not repeat publication after an uncertain network outcome", async ({
  page,
}) => {
  const { writes } = await setup(page, { uncertain: true });
  await page.goto(`/documents/${id}/revisions/1/revert`);
  await page
    .getByRole("button", { name: "Revert to revision 1", exact: true })
    .click();
  await expect(
    page.getByText("This revision already matches the current document."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Revert to revision 1", exact: true }),
  ).toBeDisabled();
  expect(writes).toHaveLength(1);
});

test("lets non-owners read history but hides Revert and prevents the direct review action", async ({
  page,
}) => {
  const { writes } = await setup(page, { owner: false });
  await page.goto(`/documents/${id}/history`);
  await expect(page.getByRole("link", { name: /Revert/ })).toHaveCount(0);
  await page.getByRole("link", { name: "Revision 1", exact: true }).click();
  await expect(page.locator("article")).toContainText("Original paragraph.");
  await expect(
    page.getByRole("link", { name: "Revert to this version", exact: true }),
  ).toHaveCount(0);
  await page.goto(`/documents/${id}/revisions/1/revert`);
  await expect(
    page.getByText("Only document owners may revert."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Revert to revision 1" }),
  ).toBeDisabled();
  expect(writes).toHaveLength(0);
});

test("loads revisions older than 100 while keeping comparison selections and the current badge", async ({
  page,
}) => {
  await setup(page, { current: 102 });
  await page.goto(`/documents/${id}/history?from=101&to=102`);
  await expect(
    page.getByRole("link", { name: "Revision 1", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Load older revisions" }).click();
  await expect(
    page.getByRole("link", { name: "Revision 1", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".current-badge")).toHaveText("Current");
  await expect(
    page.getByLabel("Select revision 102 as the later revision"),
  ).toBeChecked();
  await expect(
    page.getByLabel("Select revision 101 as the earlier revision"),
  ).toBeChecked();
  await expect(page).toHaveURL(`/documents/${id}/history?from=101&to=102`);
});

test("handles single-revision documents and invalid revision URLs", async ({
  page,
}) => {
  await setup(page, { current: 1 });
  await page.goto(`/documents/${id}/history`);
  await expect(
    page.getByText("This document has one revision.", { exact: false }),
  ).toBeVisible();
  await page.goto(`/documents/${id}/revisions/no-such-revision`);
  await expect(page.getByRole("alert")).toHaveText("Revision not found.");
});

test("cancels review by keyboard without publishing", async ({ page }) => {
  const { writes } = await setup(page);
  await page.goto(`/documents/${id}/revisions/1/revert`);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(`/documents/${id}/revisions/1`);
  expect(writes).toHaveLength(0);
});

for (const failSave of [false, true]) {
  test(`protects dirty editor work before revert${failSave ? " when saving fails" : ""}`, async ({
    page,
  }) => {
    await setup(page);
    const state = await mockWorkingDraft(page, {
      documentId: id,
      content: changed,
    });
    state.failSave = failSave;
    await page.route(`**/api/v1/documents/${id}/revisions`, (route) =>
      route.fulfill({
        json: {
          items: [
            {
              revision: 1,
              createdAt: "2026-10-20T12:00:00Z",
              createdBy: "Jane",
            },
          ],
        },
      }),
    );
    await page.goto(`/documents/${id}/edit`);
    await page
      .getByLabel("MyST source")
      .fill("# Changed\n\nPrivate unfinished work.\n");
    await page
      .getByText("Revert to an earlier revision", { exact: true })
      .click();
    await page.getByRole("link", { name: "Revert", exact: true }).click();
    const dialog = page.getByRole("dialog", {
      name: "Keep your unsaved changes?",
    });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByLabel("MyST source")).toContainText(
      "Private unfinished work.",
    );
    await page.getByRole("link", { name: "Revert", exact: true }).click();
    await dialog
      .getByRole("button", { name: "Save draft and continue" })
      .click();
    if (failSave) {
      await expect(dialog.getByRole("alert")).toContainText(
        "Your text is preserved.",
      );
      await expect(page).toHaveURL(`/documents/${id}/edit`);
      await expect(page.getByLabel("MyST source")).toContainText(
        "Private unfinished work.",
      );
      expect(state.saves).toHaveLength(0);
    } else {
      await expect(page).toHaveURL(`/documents/${id}/revisions/1/revert`);
      expect(state.saves).toEqual([
        { contentMyst: "# Changed\n\nPrivate unfinished work.\n", revision: 1 },
      ]);
    }
  });
}
