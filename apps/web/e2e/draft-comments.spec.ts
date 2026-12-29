import { expect, test, type Page } from "@playwright/test";

const draftId = "draft_KD6W5K1BB5",
  docGuid = "doc_XRM845WSDE";
const authorId = "00000000-0000-4000-8000-000000000001";
const inheritedId = "00000000-0000-4000-8000-000000000002";
const timestamp = "2026-10-19T14:00:00.000Z";
const quote =
  "Sol was here 1\n\nsol was here 2\n\nLine added by the manual download/upload method 1";
const content = `# Test document\n\n${quote}\n`;
const extraCommentId = (number: number) =>
  `00000000-0000-4000-8000-${String(number + 10).padStart(12, "0")}`;

async function mock(
  page: Page,
  conflict = false,
  view: "draft" | "main" = "draft",
  anchorQuote = quote,
  paginated = false,
) {
  let closed = false;
  const comments = [
    {
      id: inheritedId,
      body: "Inherited feedback",
      origin: "inherited",
      sourceCommentId: authorId,
      disposition: "open",
      closureReason: null,
      rowVersion: 2,
      author: { id: authorId, displayName: "demoauthor" },
    },
    {
      id: "00000000-0000-4000-8000-000000000003",
      body: "Closed draft feedback",
      origin: "draft",
      sourceCommentId: null,
      disposition: "closed",
      closureReason: "dismissed",
      rowVersion: 1,
      author: { id: authorId, displayName: "demoauthor" },
    },
  ].map((c) => ({
    ...c,
    anchorHealth: "attached",
    currentAnchor: {
      anchorRevision: 1,
      startOffset: content.indexOf(anchorQuote),
      endOffset: content.indexOf(anchorQuote) + anchorQuote.length,
      exactSource: anchorQuote,
      visibleQuote: anchorQuote,
      prefixSource: "# Test document\n\n",
      suffixSource: "\n",
    },
    safeExcerpt: anchorQuote,
    createdAt: timestamp,
    updatedAt: timestamp,
  }));
  if (paginated) {
    comments.push(
      ...Array.from({ length: 10 }, (_, index) => ({
        ...comments[0]!,
        id: extraCommentId(index + 1),
        body: `Feedback ${index + 1}`,
      })),
    );
  }
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    let body: unknown = { items: [] };
    if (path === "/api/v1/auth/me")
      body = {
        id: authorId,
        displayName: "demoauthor",
        email: "demoauthor@example.com",
        emailVerified: true,
      };
    else if (path === `/api/v1/documents/${docGuid}`)
      body = {
        id: docGuid,
        title: "Test document",
        slug: "test-document",
        documentType: "guide",
        owner: "demoauthor",
        contentMyst: content,
        currentVersion: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
        canEditDirectly: true,
      };
    else if (path === `/api/v1/documents/${docGuid}/comments`) {
      const remaining = url.searchParams.has("cursor");
      let batch = comments;
      if (paginated) batch = remaining ? comments.slice(6) : comments.slice(0, 6);
      body = {
        items: batch.map((comment) => ({
          ...comment,
          documentId: docGuid,
          author: comment.author.displayName,
          authorId: comment.author.id,
        })),
        nextCursor: paginated && !remaining ? batch.at(-1)?.id : null,
      };
    } else if (path.endsWith("/close")) {
      const comment = comments.find(({ id }) =>
        path.endsWith(`/comments/${id}/close`),
      );
      if (comment) {
        expect(route.request().postDataJSON()).toEqual({
          rowVersion: comment.rowVersion,
        });
        Object.assign(comment, {
          disposition: "closed",
          closureReason: null,
          rowVersion: comment.rowVersion + 1,
        });
        body = comment;
      }
    } else if (path.endsWith("/preview/accept")) {
      closed = true;
      body = {
        draftGuid: draftId,
        status: "committed",
        proposals: [
          {
            proposalId: "proposal_T8VQN2S4WY",
            docGuid,
            integrationStatus: "current",
            status: "open",
            autoAccepted: false,
            autoAcceptError: null,
          },
        ],
      };
    } else if (path.endsWith("/preview"))
      body = {
        draftGuid: draftId,
        subject: "Comment test draft",
        instructions: "Review",
        status: closed ? "committed" : "in_progress",
        reviewStatus: closed ? "approved" : "awaiting_review",
        workspaceRevision: 3,
        previewRevision: 1,
        approvedRevision: null,
        feedbackSequence: 3,
        expiresAt: null,
        previewedAt: timestamp,
        approvedAt: null,
        readOnly: closed,
        agentRevising: false,
        acceptAction: conflict ? "publish" : "propose",
        proposalIds: [],
        proposals: [],
        documents: [
          {
            docGuid,
            operation: "update",
            baseVersion: 1,
            title: "Test document",
            contentMyst: content,
            baseContentMyst: content,
            contentSha256: "a".repeat(64),
            revision: 1,
            etag: '"draft-document-1"',
            updatedAt: timestamp,
            lastEditor: { type: "agent", userId: authorId },
            acceptAction: conflict ? "publish" : "propose",
            comments,
            commentConflicts: conflict
              ? [
                  {
                    commentId: inheritedId,
                    mainBody: "Main wording",
                    draftBody: "Draft wording",
                    mainRowVersion: 4,
                    draftRowVersion: 2,
                  },
                ]
              : [],
          },
        ],
      };
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
  await page.goto(
    view === "main"
      ? `/documents/${docGuid}`
      : `/editorial-drafts/${draftId}/preview`,
  );
  return page.getByRole("complementary", {
    name: view === "main" ? "Document comments" : "Preview feedback",
  });
}

for (const view of ["main", "draft"] as const) {
  test(`pages through ${view} comments and opens linked feedback on its page`, async ({
    page,
  }) => {
    const panel = await mock(page, false, view, quote, true);
    const pager = panel.getByRole("navigation", {
      name: /comments pagination/i,
    });
    const cards = panel.getByRole("listitem");
    const next = pager.getByRole("button", { name: "Next", exact: true });
    const previous = pager.getByRole("button", {
      name: "Previous",
      exact: true,
    });
    await expect(panel.getByText("11 open", { exact: true })).toBeVisible();
    await expect(cards).toHaveCount(10);
    await expect(previous).toBeDisabled();
    await next.click();
    await expect(pager.getByRole("status")).toHaveText("Page 2");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("Feedback 10");
    await expect(next).toBeDisabled();
    await previous.click();
    await expect(cards).toHaveCount(10);

    const target = extraCommentId(10);
    await page.goto(`${page.url()}#comment-${target}`);
    const linked = panel.locator(`#comment-${target}`);
    await expect(linked).toHaveClass(/focused/);
    await expect(pager.getByRole("status")).toHaveText("Page 2");
    await panel.getByLabel("Include closed").check();
    await expect(pager.getByRole("status")).toHaveText("Page 1");
    await expect(panel.getByText("Closed draft feedback")).toBeVisible();
    await panel.getByLabel("Include closed").uncheck();
    await next.click();
    await linked.getByRole("button", { name: "Close", exact: true }).click();
    await expect(cards).toHaveCount(10);
    await expect(panel.getByText("10 open", { exact: true })).toBeVisible();
    await expect(pager).toHaveCount(0);
  });
}

test("shows origins, filters closed history, and closes permanently within a proposal", async ({
  page,
}) => {
  const panel = await mock(page);
  const status = panel.getByRole("button", { name: "Comment status: Open" });
  await expect(panel.getByRole("tooltip")).toHaveCount(0);
  await status.hover();
  await expect(
    panel
      .getByRole("tooltip")
      .getByText("Inherited from main", { exact: false }),
  ).toBeVisible();
  await status.press("Escape");
  await expect(panel.getByRole("tooltip")).toHaveCount(0);
  await expect(
    panel.getByText("Closed draft feedback", { exact: true }),
  ).toHaveCount(0);
  await expect(
    panel.getByText(/Comments and closures stay with this draft\/proposal/),
  ).toBeVisible();
  await panel.getByLabel("Include closed").check();
  await expect(
    panel.getByText("Closed draft feedback", { exact: true }),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Comment status: Closed" }).hover();
  await expect(
    panel.getByRole("tooltip").getByText("Added in draft", { exact: false }),
  ).toBeVisible();
  await panel
    .getByRole("button", { name: "Comment status: Closed" })
    .press("Escape");
  await panel.getByLabel("Include closed").uncheck();
  await expect(
    panel.getByRole("button", { name: "Edit", exact: true }),
  ).toBeVisible();
  await expect(panel.getByRole("button", { name: /Close as/ })).toHaveCount(0);
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await expect(
    panel.getByText("Inherited feedback", { exact: true }),
  ).toHaveCount(0);
  await panel.getByLabel("Include closed").check();
  await expect(
    panel.getByText("Inherited feedback", { exact: true }),
  ).toBeVisible();
  await expect(panel.getByText(/closed \(addressed\)/)).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: "Reopen", exact: true }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: "Comment status: Closed" }),
  ).toHaveCount(2);
  await panel
    .getByRole("button", { name: "Comment status: Closed" })
    .first()
    .hover();
  await expect(
    panel.getByRole("tooltip").getByText(/Closed permanently/),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Edit", exact: true }),
  ).toHaveCount(0);
});

for (const view of ["main", "draft"] as const)
  test(`lets the closed-comment filter override a linked comment in ${view}`, async ({
    page,
  }) => {
    const panel = await mock(page, false, view);
    const details = panel.locator(":scope > details");
    const summary = details.locator(":scope > summary");
    await expect(summary).toHaveText("Comments 1 open");
    await summary.press("Space");
    await expect(details).toHaveJSProperty("open", false);
    await expect(
      panel.getByText("Inherited feedback", { exact: true }),
    ).toBeHidden();

    const closedId = "00000000-0000-4000-8000-000000000003";
    await page.goto(`${page.url()}#comment-${closedId}`);
    const filter = panel.getByLabel("Include closed");
    const closedComment = panel.getByText("Closed draft feedback", {
      exact: true,
    });
    await expect(filter).toBeChecked();
    await expect(closedComment).toBeVisible();
    await expect(details).toHaveJSProperty("open", true);
    await expect(summary).toHaveText("Comments 1 open");
    await page.evaluate(() => {
      const scrollIntoView = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (...args) {
        document.documentElement.dataset.commentScrolled = "true";
        scrollIntoView.apply(this, args);
      };
    });

    await filter.uncheck();
    await expect(filter).not.toBeChecked();
    await expect(closedComment).toHaveCount(0);
    await expect(
      panel.getByText("Inherited feedback", { exact: true }),
    ).toBeVisible();
    await filter.check();
    await expect(closedComment).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-comment-scrolled",
      "true",
    );

    // Navigating to another comment should still reveal it.
    await page.goto(`${page.url().split("#")[0]}#comment-${inheritedId}`);
    await expect(page.locator("html")).toHaveAttribute(
      "data-comment-scrolled",
      "true",
    );
    await expect(panel.locator(`#comment-${inheritedId}`)).toHaveClass(
      /focused/,
    );
  });

test("folds work in the editor without losing edits or an unsent comment", async ({
  page,
}, testInfo) => {
  const panel = await mock(page);
  const work = page.getByRole("button", { name: /^(Hide|Show) work sidebar$/ });
  await expect(work).toHaveAttribute("aria-expanded", "true");
  await expect(work).toHaveText(">>");
  await expect(work).toHaveAccessibleDescription("1 open feedback thread");
  await expect(
    page.getByRole("heading", { name: "Work", exact: true }),
  ).toHaveCount(0);
  await page
    .getByLabel("MyST source", { exact: true })
    .fill(`${content}\nUnsaved text.`);
  await panel
    .getByRole("button", { name: "Comment page", exact: true })
    .click();
  await panel.getByLabel("Your comment").fill("Unsent feedback");
  const details = panel.locator(":scope > details");
  const summary = details.locator(":scope > summary");
  await expect(summary).toHaveText("Comments 1 open");
  await expect(panel.getByText("Feedback", { exact: true })).toHaveCount(0);
  await summary.press("Space");
  await expect(details).toHaveJSProperty("open", false);
  await expect(panel.getByLabel("Your comment")).toBeHidden();
  await summary.press("Enter");
  await expect(panel.getByLabel("Your comment")).toHaveValue("Unsent feedback");
  const before = await page.locator(".draft-preview-document").boundingBox();
  await work.click();
  await expect(panel).toBeHidden();
  const after = await page.locator(".draft-preview-document").boundingBox();
  expect(after!.width).toBeGreaterThan(before!.width);
  await work.click();
  await expect(panel.getByLabel("Your comment")).toHaveValue("Unsent feedback");
  await expect(page.getByLabel("MyST source", { exact: true })).toContainText(
    "Unsaved text.",
  );
  await page.screenshot({
    path: testInfo.outputPath("editor-work-sidebar.png"),
    fullPage: true,
  });
  await work.focus();
  await page.keyboard.press("Space");
  await expect(work).toHaveAttribute("aria-expanded", "false");
});

test("remembers work visibility across published, draft, and rendered views", async ({
  page,
}) => {
  await mock(page, false, "main", "Sol was here 1");
  const work = page.getByRole("button", { name: /^(Hide|Show) work sidebar$/ });
  await work.click();
  await expect(work).toHaveAttribute("aria-expanded", "false");
  await page.goto(`/editorial-drafts/${draftId}/preview`);
  await expect(work).toHaveAttribute("aria-expanded", "false");
  await page.reload();
  await expect(work).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Rendered", exact: true }).click();
  await expect(
    page.getByRole("complementary", { name: "Document work", exact: true }),
  ).toBeHidden();
  await page
    .locator(".draft-preview-document")
    .getByText("Sol was here 1", { exact: true })
    .click();
  await expect(work).toHaveAttribute("aria-expanded", "true");
  const comment = page.locator(`#comment-${inheritedId}`);
  await expect(comment).toHaveClass(/focused/);
  await expect(comment).toBeVisible();
  const summary = page
    .getByRole("complementary", { name: "Preview feedback" })
    .locator(":scope > details > summary");
  await summary.click();
  await expect(comment).toBeHidden();
  await page
    .locator(".draft-preview-document")
    .getByText("Sol was here 1", { exact: true })
    .click();
  await expect(comment).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  await expect(work).toHaveAttribute("aria-expanded", "true");
  await page.goto(`/documents/${docGuid}?view=published`);
  await expect(work).toHaveAttribute("aria-expanded", "true");

  const publishedSummary = page
    .getByRole("complementary", { name: "Document comments" })
    .locator(":scope > details > summary");
  const passage = page
    .locator(".document-body")
    .getByText("Sol was here 1", { exact: true });
  await passage.click();
  await expect(comment).toHaveClass(/focused/);
  await publishedSummary.click();
  await expect(comment).toBeHidden();
  await passage.click();
  await expect(comment).toBeVisible();
});

test("keeps feedback and source/preview controls usable on a narrow screen", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = await mock(page);
  const work = page.getByRole("button", { name: /^(Hide|Show) work sidebar$/ });
  await expect(
    panel.getByRole("listitem").filter({ hasText: "Inherited feedback" }),
  ).toBeVisible();
  await expect(panel.getByRole("table")).toHaveCount(0);
  const layout = page.getByRole("group", { name: "Editor layout" });
  await expect(layout).toBeVisible();
  await work.click();
  await expect(page.getByLabel("MyST source", { exact: true })).toBeVisible();
  await layout.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.getByLabel("MyST source", { exact: true })).toBeHidden();
  await expect(
    page.getByRole("region", { name: "Rendered MyST preview" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(work).toBeInViewport();
  await work.click();
  await expect(panel).toBeVisible();
  await expect(panel.locator(":scope > details > summary")).toBeInViewport();
  await page.screenshot({
    path: testInfo.outputPath("mobile-work-sidebar.png"),
  });
});

test("requires an explicit versioned comment wording choice before publication", async ({
  page,
}) => {
  await mock(page, true);
  const publish = page.getByRole("button", { name: "Publish", exact: true });
  await expect(publish).toBeDisabled();
  await page.getByRole("radio", { name: "Draft: Draft wording" }).check();
  await expect(publish).toBeEnabled();
  page.on("dialog", (dialog) => dialog.accept());
  const request = page.waitForRequest((request) =>
    request.url().endsWith("/preview/accept"),
  );
  await publish.click();
  expect((await request).postDataJSON()).toMatchObject({
    workspaceRevision: 3,
    commentChoices: {
      [inheritedId]: {
        mainRowVersion: 4,
        draftRowVersion: 2,
        selection: "draft",
      },
    },
  });
});

test("separates the anchor, comment, and author in published comments", async ({
  page,
}, testInfo) => {
  const panel = await mock(page, false, "main");
  await expect(panel.getByRole("table")).toHaveCount(0);
  const card = panel.getByRole("listitem").first();
  await expect(card.locator("blockquote")).toHaveText(quote);
  await expect(card.locator("blockquote")).toHaveCSS(
    "border-left-width",
    "3px",
  );
  await expect(card.locator(".comment-body")).toHaveText("Inherited feedback");
  const header = card.locator(".comment-header");
  await expect(
    header.getByRole("button", { name: "Close", exact: true }),
  ).toBeVisible();
  await expect(
    header.getByRole("button", { name: "Edit", exact: true }),
  ).toBeVisible();
  await expect(header.getByLabel("Comment author: demoauthor")).toBeVisible();
  await card.screenshot({
    path: testInfo.outputPath("published-comment-card.png"),
  });
  const status = header.getByRole("button", { name: "Comment status: Open" });
  await status.focus();
  await expect(card.getByRole("tooltip")).toContainText(
    "Linked to the quoted passage",
  );
  await status.press("Escape");
  await expect(card.getByRole("tooltip")).toHaveCount(0);
  await status.click();
  await expect(card.getByRole("tooltip")).toBeVisible();
  await card.getByRole("tooltip").hover();
  await expect(card.getByRole("tooltip")).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("comment-status-popup.png"),
  });
  await status.press("Escape");
  await header.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(
    card.getByRole("textbox", { name: "Comment", exact: true }),
  ).toBeVisible();
  expect(
    await card.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await card.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.setViewportSize({ width: 375, height: 812 });
  expect(
    await card.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await card.screenshot({
    path: testInfo.outputPath("mobile-comment-card.png"),
  });
});
