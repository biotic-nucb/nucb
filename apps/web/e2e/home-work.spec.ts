import { expect, test, type Page } from "@playwright/test";

const time = (hour: number) =>
  `2026-10-24T${hour.toString().padStart(2, "0")}:00:00.000Z`;
const draft = {
  id: "draft_KD6W5K1BB5",
  kind: "draft",
  title: "Draft to finish",
  label: "New document draft",
  documentType: "component",
  updatedAt: time(12),
  reviewStatus: "saved",
  reviewable: true,
  href: "/editorial-drafts/draft_KD6W5K1BB5/preview",
  targets: [],
};
const saved = {
  id: "saved-one",
  kind: "saved-edits",
  title: "Saved revision",
  label: "Saved edits",
  documentType: "component",
  updatedAt: time(10),
  reviewStatus: null,
  reviewable: false,
  href: "/documents/doc_XRM845WSDE/edit",
  targets: [],
  savedEdit: { documentId: "doc_XRM845WSDE", id: "saved-one", rowVersion: 1 },
};
const comment = {
  id: "00000000-0000-4000-8000-000000000002",
  documentId: "doc_XRM845WSDE",
  documentTitle: "Document with feedback",
  author: "Reader",
  authorId: "reader",
  excerpt: "Please clarify this.",
  relationship: "On your document",
  close: { rowVersion: 1 },
  href: "/documents/doc_XRM845WSDE#comment-00000000-0000-4000-8000-000000000002",
  createdAt: time(13),
  updatedAt: time(13),
};

async function setup(page: Page, drafts = true, paginated = false) {
  const state = {
    commentsFail: false,
    closed: false,
    discarded: false,
  };
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/auth/dev/users"))
      return route.fulfill({ json: { users: [] } });
    if (url.pathname.endsWith("/auth/me"))
      return route.fulfill({
        json: {
          id: "user",
          displayName: "Contributor",
          email: "user@example.com",
          emailVerified: true,
        },
      });
    if (url.pathname.endsWith("/home/work")) {
      if (url.searchParams.get("filter") === "drafts")
        return route.fulfill({
          json: { items: drafts ? [draft] : [], nextCursor: null },
        });
      const items = drafts ? [draft, saved] : [saved];
      return route.fulfill({
        json: {
          items: paginated
            ? url.searchParams.has("cursor")
              ? state.discarded
                ? []
                : [saved]
              : [draft]
            : items,
          nextCursor:
            paginated && !state.discarded && !url.searchParams.has("cursor")
              ? "work-next"
              : null,
        },
      });
    }
    if (
      url.pathname.endsWith("/saved-edits") &&
      route.request().method() === "DELETE"
    ) {
      state.discarded = true;
      return route.fulfill({ json: {} });
    }
    if (url.pathname.endsWith("/home/discussions")) {
      if (state.commentsFail)
        return route.fulfill({
          status: 500,
          json: { title: "Comments unavailable" },
        });
      const secondPage = url.searchParams.has("cursor");
      return route.fulfill({
        json: {
          items: state.closed
            ? []
            : paginated
              ? secondPage
                ? [
                    {
                      ...comment,
                      id: "00000000-0000-4000-8000-000000000003",
                      createdAt: time(9),
                    },
                  ]
                : [
                    comment,
                    {
                      ...comment,
                      id: "00000000-0000-4000-8000-000000000004",
                      createdAt: time(11),
                    },
                  ]
              : [comment],
          nextCursor:
            paginated && !secondPage && !state.closed ? comment.id : null,
        },
      });
    }
    if (url.pathname.endsWith(`/comments/${comment.id}/close`)) {
      state.closed = true;
      return route.fulfill({ json: {} });
    }
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  return state;
}

test("old Your work links open Home without exposing another page", async ({
  page,
}) => {
  await setup(page);
  for (const path of [
    "/work",
    "/work?view=in-progress",
    "/work?view=discussions",
  ]) {
    await page.goto(path);
    await expect(page).toHaveURL("/");
    await expect(
      page.getByRole("heading", { level: 1, name: "Home" }),
    ).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Your work views" }),
    ).toHaveCount(0);
  }
});

test("Home pages through work and discussions independently and recovers after a discard", async ({
  page,
}) => {
  await setup(page, true, true);
  await page.goto("/");
  const work = page.getByRole("table", { name: "Work items" });
  const comments = page.getByRole("table", { name: "Your discussions" });
  await expect(work.getByRole("rowheader")).toHaveText([draft.title]);
  await expect(comments.getByRole("rowheader")).toHaveCount(2);
  const workPager = page.getByRole("navigation", {
    name: "Work items pagination",
  });
  const commentsPager = page.getByRole("navigation", {
    name: "Your discussions pagination",
  });
  await workPager.getByRole("button", { name: "Next" }).click();
  await expect(work.getByRole("rowheader")).toHaveText([saved.title]);
  await expect(comments.getByRole("rowheader")).toHaveCount(2);
  await commentsPager.getByRole("button", { name: "Next" }).click();
  await expect(comments.getByRole("rowheader")).toHaveCount(1);
  await expect(
    commentsPager.getByRole("button", { name: "Next" }),
  ).toBeDisabled();
  await expect(work.getByRole("rowheader")).toHaveText([saved.title]);

  page.once("dialog", (dialog) => dialog.accept());
  await work.getByRole("button", { name: "Discard edits" }).click();
  await expect(work.getByRole("rowheader")).toHaveText([draft.title]);
  await expect(workPager).toHaveCount(0);
  await expect(commentsPager.getByRole("status")).toHaveText("Page 2");
  await commentsPager.getByRole("button", { name: "Previous" }).click();
  await expect(comments.getByRole("rowheader")).toHaveCount(2);
});

test("a discussion load failure leaves saved edits available and can be retried", async ({
  page,
}) => {
  const state = await setup(page, false);
  state.commentsFail = true;
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText(
    "Couldn’t load this section",
  );
  await expect(
    page.getByRole("table", { name: "Work items" }).getByRole("rowheader"),
  ).toHaveText([saved.title]);
  await expect(
    page.getByRole("button", { name: "Publish all drafts", exact: true }),
  ).toHaveCount(0);
  state.commentsFail = false;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    page
      .getByRole("table", { name: "Your discussions" })
      .getByRole("rowheader"),
  ).toHaveText([comment.documentTitle]);
});
