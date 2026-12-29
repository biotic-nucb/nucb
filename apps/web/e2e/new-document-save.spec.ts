import { expect, test, type Page } from "@playwright/test";

const draftId = "draft_KD6W5K1BB5";
const docId = "doc_XRM845WSDE";
const href = `/editorial-drafts/${draftId}/preview`;
const timestamp = "2026-10-24T12:00:00Z";

async function setup(page: Page) {
  const state = {
    saved: null as null | { contentMyst: string; documentType: string },
    saves: 0,
    publications: 0,
    published: null as null | {
      slug: string;
      documentType: string;
      contentMyst: string;
    },
    failSave: false,
    sharedWith: "",
  };
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1", "");
    if (path === "/auth/me")
      return route.fulfill({
        json: {
          id: "writer",
          displayName: "Writer",
          email: "writer@example.test",
          emailVerified: true,
        },
      });
    if (
      path === `/editorial-drafts/${draftId}/owners` &&
      route.request().method() === "POST"
    ) {
      state.sharedWith = route.request().postDataJSON().identifier;
      return route.fulfill({ status: 201, json: {} });
    }
    if (path === "/documents/drafts") {
      state.saves++;
      if (state.failSave)
        return route.fulfill({
          status: 500,
          json: { title: "Unable to save right now" },
        });
      state.saved = route.request().postDataJSON();
      return route.fulfill({
        status: 201,
        json: { draftGuid: draftId, docGuid: docId, href },
      });
    }
    if (path === "/documents" && route.request().method() === "POST") {
      state.publications++;
      state.published = route.request().postDataJSON();
      return route.fulfill({ status: 201, json: { id: docId } });
    }
    if (path.endsWith("/accept")) state.publications++;
    const title =
      /^# (.+)$/m.exec(state.saved?.contentMyst ?? "")?.[1] ?? "Untitled draft";
    if (path === "/home/work")
      return route.fulfill({
        json: {
          items: state.saved
            ? [
                {
                  id: draftId,
                  kind: "draft",
                  title,
                  label: "New document draft",
                  reviewable: true,
                  reviewStatus: "saved",
                  updatedAt: timestamp,
                  href,
                  targets: [{ id: docId, title, operation: "create" }],
                },
              ]
            : [],
          nextCursor: null,
        },
      });
    if (path === href)
      return route.fulfill({
        json: {
          draftGuid: draftId,
          subject: title,
          instructions: "Continue writing this document.",
          status: "in_progress",
          reviewStatus: "saved",
          workspaceRevision: 1,
          previewRevision: 1,
          approvedRevision: null,
          feedbackSequence: 0,
          expiresAt: null,
          previewedAt: timestamp,
          approvedAt: null,
          readOnly: false,
          canManage: true,
          draftOwnership: {
            requesterId: "writer",
            owners: [
              { userId: "writer", displayName: "Writer" },
              ...(state.sharedWith
                ? [{ userId: "invited", displayName: state.sharedWith }]
                : []),
            ],
          },
          agentRevising: false,
          acceptAction: "publish",
          proposalIds: [],
          proposals: [],
          documents: [
            {
              docGuid: docId,
              operation: "create",
              baseVersion: null,
              title,
              contentMyst: state.saved!.contentMyst,
              contentSha256: "hash",
              revision: 1,
              etag: "draft-1",
              updatedAt: timestamp,
              lastEditor: { type: "user", userId: "writer" },
              baseContentMyst: "",
              acceptAction: "publish",
              commentConflicts: [],
              comments: [],
            },
          ],
        },
      });
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  return state;
}

test("publishes a Component without configuring the optional viewer", async ({
  page,
}) => {
  const state = await setup(page);
  await page.goto("/documents/new");
  await page.getByLabel("Document type").selectOption("component");
  await page
    .getByRole("textbox", { name: "MyST source", exact: true })
    .fill("# Test1");
  await expect(page.getByText("Insert viewer", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Publish document", exact: true })
    .click();
  await expect
    .poll(() => state.published)
    .toEqual({
      slug: "test1",
      documentType: "component",
      contentMyst: "# Test1",
    });
  await expect(page).toHaveURL(`/documents/${docId}`);
  expect(state.publications).toBe(1);
});

for (const source of [
  "# My unfinished document\n\nMore to write.\n",
  "Unfinished notes without a title.\n",
]) {
  test(`saves ${source.startsWith("#") ? "a new document" : "incomplete source"} privately and restores it from Home`, async ({
    page,
  }) => {
    const state = await setup(page);
    await page.goto("/documents/new");
    const save = page.getByRole("button", {
      name: "Save draft",
      exact: true,
    });
    await expect(save).toBeDisabled();
    await page.getByLabel("Document type").selectOption("definition");
    await page
      .getByRole("textbox", { name: "MyST source", exact: true })
      .fill(source);
    await expect(save).toBeEnabled();
    const sidebar = page.locator("#document-work-sidebar");
    const owners = sidebar.getByRole("complementary", {
      name: "Document ownership",
    });
    await owners.getByText("Owners", { exact: true }).click();
    await expect(owners.getByText("Writer", { exact: true })).toBeVisible();
    await sidebar.getByText("Draft details", { exact: true }).click();
    await expect(sidebar.getByText("Not saved yet")).toBeVisible();
    await expect(
      sidebar.getByText("Save this document as a draft to add comments."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Hide work sidebar" }).click();
    await expect(sidebar).toBeHidden();
    await expect(page.getByLabel("MyST source")).toBeVisible();
    if (!source.startsWith("#"))
      await expect(
        page.getByRole("button", { name: "Publish document", exact: true }),
      ).toBeDisabled();
    await save.click();
    await expect(page).toHaveURL("/");
    expect(state.saved).toEqual({
      documentType: "definition",
      contentMyst: source,
    });
    expect(state.saves).toBe(1);
    expect(state.publications).toBe(0);
    await page.reload();
    await page
      .getByRole("link", { name: "Resume editing", exact: true })
      .click();
    await expect(page).toHaveURL(href);
    await expect(sidebar).toBeHidden();
    await page.getByRole("button", { name: "Show work sidebar" }).click();
    await owners.getByText("Owners", { exact: true }).click();
    await expect(owners.getByText("Writer", { exact: true })).toBeVisible();
    await expect(
      sidebar.getByRole("button", { name: "Comment page" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Source", exact: true }).click();
    await expect(page.locator(".guide-source")).toHaveText(source);
    await expect(
      page.getByRole("button", { name: "Publish", exact: true }),
    ).toBeVisible();
    expect(state.publications).toBe(0);
  });
}

test("saves before adding a draft owner and opens the ownership panel", async ({
  page,
}) => {
  const state = await setup(page);
  await page.goto("/documents/new");
  const panel = page.getByRole("complementary", { name: "Document ownership" });
  await panel.getByText("Owners", { exact: true }).click();
  const startSharing = panel.getByRole("button", {
    name: "Save draft to add owners",
  });
  await expect(startSharing).toBeDisabled();
  await page.getByLabel("Document type").selectOption("definition");
  await startSharing.click();
  await expect(page).toHaveURL(href);
  await panel
    .getByRole("combobox", { name: "Add user or group" })
    .fill("New co-owner");
  await panel.getByRole("button", { name: "Add", exact: true }).click();
  await expect(panel.getByText("New co-owner", { exact: true })).toBeVisible();
  expect(state.sharedWith).toBe("New co-owner");
  expect(state.saves).toBe(1);
  expect(state.publications).toBe(0);
});

test("opens the published document from an earlier draft invitation", async ({ page }) => {
  await setup(page);
  await page.route(`**/api/v1${href}`, (route) =>
    route.fulfill({
      status: 409,
      json: { code: "DRAFT_PUBLISHED", documentId: docId },
    }),
  );
  await page.goto(href);
  await expect(page).toHaveURL(`/documents/${docId}?view=published`);
});

test("keeps new-document source after a failed save and lets the save shortcut retry without publishing", async ({
  page,
}) => {
  const state = await setup(page);
  state.failSave = true;
  await page.goto("/documents/new");
  await page.getByLabel("Document type").selectOption("component");
  const source = "# Keep my new document\n\nDo not lose this text.\n";
  const editor = page.getByRole("textbox", {
    name: "MyST source",
    exact: true,
  });
  await editor.fill(source);
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Unable to save right now",
  );
  await expect(editor.locator(".cm-line")).toHaveText(source.split("\n"));
  await expect(page).toHaveURL("/documents/new");
  expect(state.publications).toBe(0);
  state.failSave = false;
  await editor.press("ControlOrMeta+s");
  await expect(page).toHaveURL("/");
  expect(state.saved).toEqual({
    documentType: "component",
    contentMyst: source,
  });
  expect(state.saves).toBe(2);
  expect(state.publications).toBe(0);
});
