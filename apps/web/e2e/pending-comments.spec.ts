import { expect, test } from "@playwright/test";

const docGuid = "doc_XFYR4EV86J";
const authorId = "00000000-0000-4000-8000-000000000001";
const commentId = "00000000-0000-4000-8000-000000000002";
const timestamp = "2026-10-23T14:00:00.000Z";
const comment = {
  id: commentId,
  documentId: docGuid,
  body: "Add examples to this style guide.",
  disposition: "open",
  closureReason: null,
  currentAnchor: null,
  anchorHealth: "unanchored",
  anchorFailureCode: null,
  safeExcerpt: "",
  rowVersion: 1,
  author: "demoauthor",
  authorId,
  agentName: "Review agent",
  createdAt: timestamp,
  updatedAt: timestamp,
};

test("creates a general page comment on someone else's style guide", async ({
  page,
}) => {
  let created = false;
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = { items: [] };
    if (path.endsWith("/auth/me"))
      body = {
        id: authorId,
        displayName: "demoauthor",
        email: "demoauthor@example.com",
        emailVerified: true,
      };
    else if (path === `/api/v1/documents/${docGuid}`)
      body = {
        id: docGuid,
        title: "Definition style guide",
        slug: "definition-specification",
        documentType: "document_spec",
        owner: "system",
        canEditDirectly: false,
        currentVersion: 3,
        contentMyst:
          "# Definition style guide\n\nExplain the document conventions.\n",
        createdAt: timestamp,
        updatedAt: timestamp,
      };
    else if (path.endsWith("/comments")) {
      if (route.request().method() === "POST") {
        expect(route.request().postDataJSON()).toEqual({
          body: comment.body,
          baseRevision: 3,
          anchor: null,
        });
        created = true;
        body = comment;
      } else body = { items: created ? [comment] : [] };
    }
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
  await page.goto(`/documents/${docGuid}`);
  await page
    .getByRole("button", { name: "Comment page", exact: true })
    .click();
  await page.getByRole("textbox", { name: "Your comment" }).fill(comment.body);
  await page.getByRole("button", { name: "Add comment", exact: true }).click();
  const card = page.locator(".comment-card");
  await expect(card).toContainText(comment.body);
  await expect(card.locator(".record-metadata")).toContainText(
    "General page comment",
  );
  await expect(card.locator(".comment-help")).toHaveCount(0);
  await expect(card).toContainText("demoauthor via Review agent");
  await expect(card.getByRole("blockquote")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Your comment" })).toHaveCount(
    0,
  );
});

test("pages through pending comments and closes feedback", async ({
  page,
}) => {
  const secondCommentId = "00000000-0000-4000-8000-000000000003";
  const closed = new Set<string>();
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const closingId = url.pathname.split("/").at(-2);
    let body: unknown = { items: [] };
    if (url.pathname.endsWith("/auth/me"))
      body = {
        id: authorId,
        displayName: "demoauthor",
        email: "demoauthor@example.com",
        emailVerified: true,
      };
    else if (url.pathname.endsWith("/home/discussions")) {
      const id =
        url.searchParams.has("cursor") || closed.has(commentId)
          ? secondCommentId
          : commentId;
      body = {
        items: closed.has(id)
          ? []
          : [
              {
                id,
                documentId: docGuid,
                documentTitle: "Definition style guide",
                author: comment.author,
                authorId,
                excerpt: id === secondCommentId
                  ? "Clarify these conventions."
                  : comment.body,
                relationship: "Your comment",
                createdAt: comment.createdAt,
                href: `/documents/${docGuid}#comment-${id}`,
                close: { rowVersion: 1 },
              },
            ],
        nextCursor:
          id === commentId && !closed.has(secondCommentId) ? commentId : null,
      };
    } else if (url.pathname.endsWith("/close") && closingId) {
      expect(route.request().postDataJSON()).toEqual({ rowVersion: 1 });
      closed.add(closingId);
      body = { ...comment, id: closingId, disposition: "closed" };
    }
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Home", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(comment.body, { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Definition style guide" }),
  ).toHaveAttribute("href", `/documents/${docGuid}#comment-${commentId}`);
  await expect(
    page.getByRole("combobox", { name: "Comment collection" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Publish all drafts", exact: true }),
  ).toHaveCount(0);
  const pager = page.getByRole("navigation", {
    name: "Your discussions pagination",
  });
  await pager.getByRole("button", { name: "Next", exact: true }).click();
  await expect(
    page.getByText("Clarify these conventions.", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "/tmp/biotic-pending-comments.png",
    fullPage: true,
  });
  const close = page.getByRole("button", { name: "Close", exact: true });
  await close.click();
  await expect(page.getByText(comment.body, { exact: true })).toBeVisible();
  await expect(pager).toHaveCount(0);
  await close.click();
  await expect(
    page.getByText("No open discussions on your documents or comments.", {
      exact: true,
    }),
  ).toBeVisible();
});
