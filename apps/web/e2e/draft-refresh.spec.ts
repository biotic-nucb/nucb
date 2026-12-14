import { expect, test, type Page } from "@playwright/test";

const documentId = "doc_XRM845WSDE";
const draftId = "draft_KD6W5K1BB5";
const timestamp = "2026-10-08T14:00:00.000Z";

async function mockDraft(page: Page) {
  const state = {
    closed: false,
    discarded: false,
    published: false,
    draftContent: "# Test document\n\nPublished change.\n",
    baseContent: "# Test document\n\nOriginal text.\n",
    operation: "update",
    publishError: null as string | null,
  };
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown;
    if (path === "/api/v1/auth/me") {
      body = {
        id: "00000000-0000-4000-8000-000000000001",
        displayName: "demoauthor",
        email: "demoauthor@example.com",
        emailVerified: true,
      };
    } else if (path === `/api/v1/documents/${documentId}`) {
      body = {
        id: documentId,
        slug: "test-document",
        title: "Test document",
        owner: "demoauthor",
        documentType: "component",
        contentMyst: state.published
          ? "# Test document\n\nPublished change.\n"
          : "# Test document\n\nOriginal text.\n",
        currentVersion: state.published ? 2 : 1,
        createdAt: timestamp,
        updatedAt: timestamp,
        canEditDirectly: true,
      };
    } else if (path === `/api/v1/documents/${documentId}/working-draft`) {
      body =
        route.request().method() === "POST"
          ? { draftGuid: draftId }
          : {
              hasWork: !state.closed,
              selectedDraftGuid: state.closed ? null : draftId,
              items: state.closed
                ? []
                : [
                    {
                      draftGuid: draftId,
                      title: "Test document",
                      targetCount: 1,
                      updatedAt: timestamp,
                      agentActive: false,
                      lastEditor: "agent",
                    },
                  ],
              savedEdits: null,
            };
    } else if (path === `/api/v1/documents/${documentId}/drafts`) {
      body = {
        items: state.closed
          ? []
          : [
              {
                draftGuid: draftId,
                subject: "Pending test draft",
                reviewStatus: "awaiting_review",
                updatedAt: timestamp,
              },
            ],
      };
    } else if (path === `/api/v1/editorial-drafts/${draftId}/preview`) {
      body = {
        draftGuid: draftId,
        subject: "Pending test draft",
        instructions: "Add a test sentence.",
        status: state.discarded
          ? "cancelled"
          : state.closed
            ? "committed"
            : "in_progress",
        reviewStatus: state.closed ? "approved" : "awaiting_review",
        workspaceRevision: 1,
        previewRevision: 1,
        approvedRevision: state.closed ? 1 : null,
        feedbackSequence: 0,
        expiresAt: null,
        previewedAt: timestamp,
        approvedAt: state.closed ? timestamp : null,
        readOnly: state.closed,
        agentRevising: false,
        acceptAction: "publish",
        proposalIds:
          state.closed && state.publishError ? ["proposal_T8VQN2S4WY"] : [],
        proposals:
          state.closed && state.publishError
            ? [{ proposalId: "proposal_T8VQN2S4WY", docGuid: documentId }]
            : [],
        documents: [
          {
            docGuid: documentId,
            operation: state.operation,
            baseVersion: 1,
            title: "Test document",
            contentMyst: state.draftContent,
            baseContentMyst: state.baseContent,
            contentSha256: "a".repeat(64),
            revision: 1,
            etag: '"draft-document-1"',
            updatedAt: timestamp,
            lastEditor: { type: "agent", userId: null },
            acceptAction: "publish",
            comments: [],
          },
        ],
      };
    } else if (path === `/api/v1/editorial-drafts/${draftId}/preview/discard`) {
      expect(route.request().method()).toBe("POST");
      state.closed = true;
      state.discarded = true;
      body = { draftGuid: draftId, status: "cancelled" };
    } else if (path === `/api/v1/editorial-drafts/${draftId}/preview/accept`) {
      state.closed = true;
      state.published = !state.publishError;
      body = {
        draftGuid: draftId,
        status: "committed",
        proposals: [
          {
            proposalId: "proposal_T8VQN2S4WY",
            docGuid: documentId,
            integrationStatus: "accepted",
            status: state.published ? "accepted" : "open",
            autoAccepted: state.published,
            autoAcceptError: state.publishError,
          },
        ],
      };
    } else {
      body = { items: [], nextCursor: null };
    }
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
  return state;
}

async function openDocumentAndPausePolling(page: Page) {
  await page.clock.install();
  await page.goto(`/documents/${documentId}?view=published`);
  await expect(page.getByLabel("Your working draft")).toBeVisible();
  await expect(page.getByText("Original text.", { exact: true })).toBeVisible();
  await page.clock.pauseAt(
    await page.evaluate(() => new Date(Date.now() + 10)),
  );
}

test("Compare highlights draft additions and deletions without editing controls", async ({
  page,
}) => {
  await mockDraft(page);
  await page.goto(`/editorial-drafts/${draftId}/preview`);
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Compare", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: "Rendered", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  const comparison = page.locator(".markdown-diff-viewer");
  await expect(comparison.locator(".cm-deletedChunk")).toContainText(
    "Original text.",
  );
  await expect(comparison.locator(".cm-changedLine")).toContainText(
    "Published change.",
  );
  await expect(comparison.locator(".cm-deletedChunk")).toHaveCSS(
    "background-color",
    "rgb(252, 232, 232)",
  );
  await expect(comparison.locator(".cm-changedLine")).toHaveCSS(
    "background-color",
    "rgb(231, 247, 235)",
  );
  await expect(comparison.locator(".cm-content")).toHaveAttribute(
    "contenteditable",
    "false",
  );
  await expect(comparison.getByRole("button")).toHaveCount(0);
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.locator(".guide-source")).toContainText(
    "Published change.",
  );
  await expect(page.locator(".guide-source")).not.toContainText(
    "Original text.",
  );
});

test("Compare shows a new document as additions", async ({ page }) => {
  const state = await mockDraft(page);
  state.operation = "create";
  state.baseContent = "";
  await page.goto(`/editorial-drafts/${draftId}/preview`);
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: /New document starts empty/ }),
  ).toBeVisible();
  const comparison = page.locator(".markdown-diff-viewer");
  await expect(comparison.locator(".cm-changedLine")).toContainText([
    "# Test document",
    "",
    "Published change.",
  ]);
  await expect(comparison.locator(".cm-deletedLine")).toHaveCount(0);
});

test("Compare shows removed content when the draft only deletes lines", async ({
  page,
}) => {
  const state = await mockDraft(page);
  state.draftContent = "# Test document\n";
  await page.goto(`/editorial-drafts/${draftId}/preview`);
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  const comparison = page.locator(".markdown-diff-viewer");
  await expect(comparison.locator(".cm-deletedChunk")).toContainText(
    "Original text.",
  );
  await expect(comparison.locator(".cm-changedLine")).toHaveCount(0);
});

test("Compare explains when the draft matches its published base", async ({
  page,
}) => {
  const state = await mockDraft(page);
  state.draftContent = state.baseContent;
  await page.goto(`/editorial-drafts/${draftId}/preview`);
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(
    page.getByText("No changes from the published version.", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".markdown-diff-viewer")).toHaveCount(0);
});

for (const event of ["focus", "visibilitychange"]) {
  test(`refreshes a recently polled document on ${event} before the next poll`, async ({
    page,
  }) => {
    const state = await mockDraft(page);
    await openDocumentAndPausePolling(page);
    state.closed = true;
    state.published = true;

    const responses = Promise.all([
      page.waitForResponse(`**/api/v1/documents/${documentId}`),
      page.waitForResponse(`**/api/v1/documents/${documentId}/working-draft`),
    ]);
    await page.evaluate((name) => {
      if (name === "visibilitychange") {
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          value: "hidden",
        });
        document.dispatchEvent(new Event(name, { bubbles: true }));
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          value: "visible",
        });
        document.dispatchEvent(new Event(name, { bubbles: true }));
      } else {
        window.dispatchEvent(new Event(name));
      }
    }, event);
    await responses;
    await page.clock.runFor(50);
    await expect(page.getByLabel("Your working draft")).toHaveCount(0);
    await expect(
      page.getByText("Published change.", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/Version 2/)).toBeVisible();
  });
}

test("refreshes cached drafts when returning from a published draft", async ({
  page,
}) => {
  await mockDraft(page);
  await page.goto(`/documents/${documentId}?view=published`);
  await expect(page.getByLabel("Your working draft")).toBeVisible();
  const previewResponse = page.waitForResponse(
    `**/api/v1/editorial-drafts/${draftId}/preview`,
  );
  await page.getByRole("link", { name: "Resume editing your draft" }).click();
  await previewResponse;

  const draftResponse = page.waitForResponse(
    `**/api/v1/documents/${documentId}/working-draft`,
  );
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await draftResponse;
  await expect(page).toHaveURL(`/documents/${documentId}?view=published`);
  await expect(page.getByLabel("Your working draft")).toHaveCount(0);
  await expect(
    page.getByText("Published change.", { exact: true }),
  ).toBeVisible();
});

test("shows a publication failure as an error and preserves the proposal link", async ({
  page,
}) => {
  const state = await mockDraft(page);
  state.publishError = "ASSET_NOT_FOUND";
  await page.goto(`/editorial-drafts/${draftId}/preview`);
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText(
    "Publishing failed. Your changes are saved as a proposal",
  );
  await expect(alert).toContainText("Publishing error: ASSET_NOT_FOUND");
  await expect(
    alert.getByRole("link", { name: "View proposal" }),
  ).toBeVisible();
  await expect(alert).toHaveClass(/error/);
  await expect(page).toHaveURL(`/editorial-drafts/${draftId}/preview`);
  expect(state.published).toBe(false);
});

test("shows draft GUIDs and deletes a draft from its document without publishing", async ({
  page,
}) => {
  const state = await mockDraft(page);
  let attempts = 0;
  await page.route(
    `**/api/v1/editorial-drafts/${draftId}/preview/discard`,
    async (route) => {
      attempts++;
      if (attempts === 1) {
        await route.fulfill({
          status: 500,
          contentType: "application/problem+json",
          body: JSON.stringify({
            detail: "Could not discard draft. Try again.",
            code: "TEST_FAILURE",
          }),
        });
      } else {
        state.closed = true;
        state.discarded = true;
        await route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({ draftGuid: draftId, status: "cancelled" }),
        });
      }
    },
  );
  await page.goto(`/documents/${documentId}`);
  const panel = page.locator("main");
  await panel.getByText("Draft details", { exact: true }).click();
  await expect(panel.locator(".draft-preview-id")).toHaveText(draftId);
  const trash = panel.getByRole("button", {
    name: "Discard entire draft",
    exact: true,
  });
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await trash.click();
  expect(attempts).toBe(0);
  await expect(panel).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await trash.click();
  await expect(panel.getByRole("alert")).toContainText(
    "Could not discard draft. Try again.",
  );
  await expect(panel.locator(".draft-preview-id")).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await trash.click();
  await expect(
    panel.getByText("This draft was discarded.", { exact: true }),
  ).toBeVisible();
  expect(attempts).toBe(2);
  expect(state.published).toBe(false);
  await page.getByRole("button", { name: "View published version" }).click();
  await expect(page.locator(".document-body")).toContainText("Original text.");
});

test("deletes owned new-document drafts before and after agent edits", async ({
  page,
}) => {
  await mockDraft(page);
  const waiting = "draft_T8VQN2S4WY";
  let items = [waiting, draftId].map((id, index) => ({
    id,
    kind: "draft",
    title: index
      ? "New document ready for review"
      : "New document waiting for edits",
    label: "New document draft",
    reviewStatus: index ? "awaiting_review" : null,
    reviewable: Boolean(index),
    updatedAt: timestamp,
    href: `/editorial-drafts/${id}/preview`,
    targets: [],
  }));
  const deleted: string[] = [];
  await page.route("**/api/v1/home/work?*", (route) =>
    route.fulfill({ json: { items, nextCursor: null } }),
  );
  await page.route("**/api/v1/editorial-drafts/*/preview/discard", (route) => {
    expect(route.request().method()).toBe("POST");
    const id = new URL(route.request().url()).pathname.split("/")[4];
    deleted.push(id);
    items = items.filter((draft) => draft.id !== id);
    return route.fulfill({ json: { draftGuid: id, status: "cancelled" } });
  });
  await page.goto("/work?view=in-progress&filter=drafts");
  const panel = page.getByRole("region", { name: "In progress" });
  await expect(
    panel.getByRole("link", { name: "Resume editing", exact: true }),
  ).toHaveCount(2);
  const waitingRow = panel
    .getByRole("listitem")
    .filter({ hasText: "New document waiting for edits" });
  page.once("dialog", (dialog) => dialog.dismiss());
  await waitingRow
    .getByRole("button", { name: "Delete draft", exact: true })
    .click();
  expect(deleted).toEqual([]);
  page.once("dialog", (dialog) => dialog.accept());
  await waitingRow
    .getByRole("button", { name: "Delete draft", exact: true })
    .click();
  await expect(waitingRow).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.accept());
  await panel
    .getByRole("button", { name: "Delete draft", exact: true })
    .click();
  await expect(panel.getByText("No unfinished work.")).toBeVisible();
  expect(deleted).toEqual([waiting, draftId]);
});

test("downloads and uploads manual AI context from Review draft", async ({
  page,
}) => {
  const state = await mockDraft(page);
  await page.route(
    `**/api/v1/editorial-drafts/${draftId}/ai-context`,
    async (route) => {
      if (route.request().method() === "GET") {
        await route.fulfill({
          contentType: "application/zip",
          body: Buffer.from("test archive"),
        });
      } else {
        expect(route.request().postDataBuffer()!.toString()).toContain(
          'filename="document.md"',
        );
        state.draftContent = "# Test document\n\nOffline revision.\n";
        await route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({ status: "submitted", warnings: [] }),
        });
      }
    },
  );
  await page.goto(`/documents/${documentId}`);
  await expect(page.getByLabel("MyST source")).toBeVisible();
  const sync = page.getByRole("region", {
    name: "Manual agent file sync",
    exact: true,
  });
  await expect(sync).toBeHidden();
  await page
    .getByRole("button", { name: "Manual agent file sync", exact: true })
    .click();
  await expect(sync).toBeVisible();
  await expect(sync.locator(".agent-workflow-prompt code")).toContainText(
    `Work on NucleusB draft ${draftId}`,
  );
  await expect(sync.locator(".agent-workflow-prompt code")).toContainText(
    "Read comments.md",
  );
  await expect(sync.locator(".agent-workflow-prompt code")).toContainText(
    "[YOUR INSTRUCTIONS HERE]",
  );
  const downloading = page.waitForEvent("download");
  await sync.getByRole("button", { name: "Download AI Context" }).click();
  expect((await downloading).suggestedFilename()).toBe(
    `${draftId}-ai-context.zip`,
  );
  await expect(sync.getByRole("status")).toContainText(
    `Downloaded context for ${draftId}`,
  );
  await sync
    .getByRole("button", { name: "Upload AI Context", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Upload AI context" });
  await expect(
    dialog.getByText(`Uploading to draft ${draftId}.`),
  ).toBeVisible();
  await dialog.getByLabel("AI context files").setInputFiles({
    name: "document.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Test document\n\nOffline revision.\n"),
  });
  await dialog.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByText("Offline revision.", { exact: true }),
  ).toBeVisible();
  expect(state.published).toBe(false);

  await page
    .getByRole("group", { name: "Preview views" })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "MyST source" })
    .fill("# Test document\n\nUnsaved browser edit.");
  await expect(
    sync.getByRole("button", { name: "Download AI Context" }),
  ).toBeDisabled();
  await expect(
    sync.getByRole("button", { name: "Upload AI Context", exact: true }),
  ).toBeDisabled();
  await expect(
    sync.getByText(
      "Save or discard your edits before downloading or uploading AI context.",
    ),
  ).toBeVisible();
});

test("keeps manual file sync available while waiting for the first draft", async ({
  page,
}) => {
  await mockDraft(page);
  await page.route(`**/api/v1/editorial-drafts/${draftId}/preview`, (route) =>
    route.fulfill({
      status: 409,
      contentType: "application/problem+json",
      body: JSON.stringify({
        code: "DRAFT_PREVIEW_NOT_READY",
        detail: "Your AI-agent has not submitted a draft yet",
      }),
    }),
  );
  await page.goto(`/editorial-drafts/${draftId}/preview`);
  await expect(
    page.getByText("Your AI-agent has not submitted a draft yet.", {
      exact: true,
    }),
  ).toBeVisible();
  const sync = page.getByRole("region", { name: "Manual agent file sync" });
  const panel = sync.locator("details");
  await expect(panel).not.toHaveAttribute("open");
  await expect(
    sync.getByRole("button", { name: "Download AI Context" }),
  ).not.toBeVisible();
  await sync.locator("summary").click();
  await expect(panel).toHaveAttribute("open");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("nucb.local-state") ?? "null")
            ?.draftPreview?.manualFileSyncExpanded,
      ),
    )
    .toBe(true);
  await page.reload();
  await expect(panel).toHaveAttribute("open");
  await expect(
    page.getByRole("button", { name: "Download AI Context" }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Upload AI Context", exact: true }),
  ).toBeEnabled();
  await sync.locator("summary").click();
  await expect(panel).not.toHaveAttribute("open");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("nucb.local-state") ?? "null")
            ?.draftPreview?.manualFileSyncExpanded,
      ),
    )
    .toBe(false);
  await page.reload();
  await expect(panel).not.toHaveAttribute("open");
});

test("hides manual file sync for a closed draft", async ({ page }) => {
  const state = await mockDraft(page);
  state.closed = true;
  await page.goto(`/editorial-drafts/${draftId}/preview`);
  await expect(page.locator(".draft-preview-heading h1")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Download AI Context" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Upload AI Context", exact: true }),
  ).toHaveCount(0);
});

test("refreshes cached drafts when re-entering the document after an external change", async ({
  page,
}) => {
  const state = await mockDraft(page);
  await openDocumentAndPausePolling(page);
  await page.getByRole("link", { name: "History", exact: true }).click();
  await page.clock.runFor(50);
  // The document must unmount before navigating back can exercise remount refresh.
  await expect(
    page.getByRole("heading", { name: "Revision history", exact: true }),
  ).toBeVisible();
  state.closed = true;
  state.published = true;
  const responses = Promise.all([
    page.waitForResponse(`**/api/v1/documents/${documentId}`),
    page.waitForResponse(`**/api/v1/documents/${documentId}/working-draft`),
  ]);
  await page.goBack();
  await responses;
  await page.clock.runFor(50);
  await expect(page.getByLabel("Your working draft")).toHaveCount(0);
  await expect(
    page.getByText("Published change.", { exact: true }),
  ).toBeVisible();
});
