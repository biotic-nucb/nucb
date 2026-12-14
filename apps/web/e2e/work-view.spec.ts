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
  document: {
    id: "doc_XRM845WSDE",
    title: "Document with feedback",
    documentType: "component",
  },
  body: "Please clarify this.",
  safeExcerpt: "A passage",
  author: "Reader",
  authorId: "reader",
  disposition: "open",
  anchorHealth: "attached",
  rowVersion: 1,
  canClose: true,
  createdAt: time(13),
  updatedAt: time(13),
};

async function setup(page: Page, drafts = true, paginated = false) {
  const state = {
    commentsFail: false,
    closed: false,
    requests: [] as string[],
  };
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    state.requests.push(url.pathname + url.search);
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
              ? [saved]
              : [draft]
            : items,
          nextCursor:
            paginated && !url.searchParams.has("cursor") ? "work-next" : null,
        },
      });
    }
    if (url.pathname.endsWith("/comments/pending")) {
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

for (const width of [375, 1280])
  test(`Your work defaults to one mixed list and filters explicitly at ${width}px`, async ({
    page,
  }) => {
    const state = await setup(page);
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/work");
    const tabs = page.getByRole("navigation", { name: "Your work views" });
    const list = page.getByRole("list", { name: "Work items" });
    await expect(tabs.getByRole("link")).toHaveText([
      "All",
      "Edits in progress",
      "Discussions",
    ]);
    await expect(
      tabs.getByRole("link", { name: "All", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(list.locator(":scope > li")).toHaveCount(3);
    await expect(list.locator(":scope > li .record-title")).toHaveText([
      comment.document.title,
      draft.title,
      saved.title,
    ]);
    await expect(page.getByRole("combobox")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Publish all drafts", exact: true }),
    ).toBeEnabled();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `/tmp/biotic-work-all-${width}.png`,
      fullPage: true,
    });

    await tabs
      .getByRole("link", { name: "Edits in progress", exact: true })
      .click();
    await expect(list.locator(":scope > li")).toHaveCount(2);
    await expect(list.locator(".comment-card")).toHaveCount(0);
    await tabs.getByRole("link", { name: "Discussions", exact: true }).click();
    await expect(list.locator(":scope > li")).toHaveCount(1);
    await expect(list.locator(".document-row")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Publish all drafts", exact: true }),
    ).toBeEnabled();
    await tabs.getByRole("link", { name: "All", exact: true }).click();
    await list.getByRole("button", { name: "Close", exact: true }).click();
    await expect(list.locator(".comment-card")).toHaveCount(0);
    await expect(list.locator(".document-row")).toHaveCount(2);
    expect(
      state.requests
        .filter((request) => request.includes("/comments/pending"))
        .every((request) => request.includes("scope=mine")),
    ).toBe(true);
  });

test("Publish all drafts stays visible and disabled with only saved edits and discussions", async ({
  page,
}) => {
  await setup(page, false);
  await page.goto("/work?scope=all");
  const button = page.getByRole("button", {
    name: "Publish all drafts",
    exact: true,
  });
  await expect(button).toBeVisible();
  await expect(button).toBeDisabled();
  await page
    .getByRole("navigation", { name: "Your work views" })
    .getByRole("link", { name: "Discussions", exact: true })
    .click();
  await expect(button).toBeDisabled();
});

test("mixed pagination keeps both streams in recent order without skipping entries", async ({
  page,
}) => {
  await setup(page, true, true);
  await page.goto("/work");
  const rows = page
    .getByRole("list", { name: "Work items" })
    .locator(":scope > li");
  await expect(rows).toHaveCount(2);
  await expect(rows.locator(".record-title")).toHaveText([
    comment.document.title,
    draft.title,
  ]);
  await page
    .getByRole("button", { name: "Load more activity", exact: true })
    .click();
  await expect(rows).toHaveCount(5);
  await expect(rows.locator(".record-title")).toHaveText([
    comment.document.title,
    draft.title,
    comment.document.title,
    saved.title,
    comment.document.title,
  ]);
  await expect(
    page.getByRole("button", { name: "Load more activity", exact: true }),
  ).toHaveCount(0);
});

test("a discussion load failure leaves edits available and can be retried", async ({
  page,
}) => {
  const state = await setup(page);
  state.commentsFail = true;
  await page.goto("/work");
  await expect(page.getByRole("alert")).toContainText(
    "Couldn’t load this section",
  );
  await expect(
    page.getByRole("list", { name: "Work items" }).locator(".document-row"),
  ).toHaveCount(2);
  state.commentsFail = false;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    page.getByRole("list", { name: "Work items" }).locator(".comment-card"),
  ).toHaveCount(1);
});
