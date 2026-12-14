import { expect, test, type Page } from "@playwright/test";
const timestamp = "2026-10-23T12:00:00.000Z";
const user = {
  id: "home-user",
  displayName: "Contributor",
  email: "contributor@example.com",
  emailVerified: true,
};
const draft = {
  id: "draft_KD6W5K1BB5",
  kind: "draft",
  title: "Unfinished revision",
  label: "Draft revision",
  documentType: "component",
  updatedAt: timestamp,
  reviewStatus: "awaiting_review",
  reviewable: true,
  href: "/editorial-drafts/draft_KD6W5K1BB5/preview",
  targets: [
    { id: "doc_XRM845WSDE", title: "Shared document", operation: "update" },
  ],
};
const publication = {
  id: "doc_XRM845WSDE",
  title: "Community publication",
  documentType: "component",
  owner: "Owner",
  currentVersion: 3,
  publishedVersion: 3,
  publishedAt: timestamp,
  actor: "Publisher",
  contributor: "Writer",
  changeSummary: "A real recorded change",
  openCommentCount: 0,
  pendingRevisionCount: 0,
  hasSavedEdits: false,
};
async function setup(page: Page, failWork = false) {
  const state = {
    failWork,
    signedIn: true,
    hasSavedEdits: false,
    work: [
      draft,
      {
        ...draft,
        id: "draft_T8VQN2S4WY",
        title: "Still waiting",
        reviewStatus: null,
        reviewable: false,
      },
    ],
    requests: [] as string[],
  };
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/api/v1", "");
    state.requests.push(url.pathname + url.search);
    if (path === "/auth/dev/users")
      return route.fulfill({ json: { users: [] } });
    if (path === "/auth/me" && !state.signedIn)
      return route.fulfill({ status: 401, json: { title: "Sign in" } });
    if (path.startsWith("/auth/")) {
      if (path === "/auth/logout") state.signedIn = false;
      if (path === "/auth/login") state.signedIn = true;
      return route.fulfill({ json: user });
    }
    if (path === "/home/work") {
      if (state.failWork)
        return route.fulfill({
          status: 500,
          json: { title: "Work unavailable" },
        });
      return route.fulfill({
        json: {
          items: state.work.slice(0, Number(url.searchParams.get("limit"))),
          nextCursor: null,
        },
      });
    }
    if (path === "/home/publications")
      return route.fulfill({
        json: {
          items: [
            {
              ...publication,
              hasSavedEdits: state.hasSavedEdits,
              title: url.searchParams.get("q") || publication.title,
            },
          ],
          nextCursor: null,
        },
      });
    if (path === "/home/discussions")
      return route.fulfill({
        json: {
          items: [
            {
              id: "comment-id",
              documentId: publication.id,
              documentTitle: publication.title,
              author: "Reader",
              authorId: "reader-user",
              excerpt: "Please clarify the convention.",
              relationship: "On your document",
              createdAt: timestamp,
              href: `/documents/${publication.id}#comment-comment-id`,
            },
          ],
          nextCursor: null,
        },
      });
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  return state;
}
test("Home keeps work, published changes and discussions distinct and links directly", async ({
  page,
}) => {
  await setup(page);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: "Home" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([
    "Continue your work",
    "Recently changed",
    "Your discussions",
  ]);
  await expect(
    page
      .locator(".document-row")
      .filter({ hasText: draft.title })
      .getByRole("link", { name: "Resume editing" }),
  ).toHaveAttribute("href", draft.href);
  await expect(
    page
      .locator(".document-row")
      .filter({ hasText: "Still waiting" })
      .getByRole("link", { name: "Resume editing" }),
  ).toBeVisible();
  await expect(page.getByText("Draft started", { exact: true })).toBeVisible();
  const publicationCard = page
    .locator(".document-row")
    .filter({ hasText: publication.title });
  await expect(publicationCard.locator(".record-author")).toHaveText(
    "Publisher",
  );
  await expect(publicationCard).not.toContainText("Published by");
  await expect(publicationCard).not.toContainText("Version 3");
  await expect(
    publicationCard.getByRole("link", { name: "History", exact: true }),
  ).toHaveAttribute("href", `/documents/${publication.id}/history`);
  await expect(publicationCard).toContainText("Contribution by Writer");
  await expect(publicationCard).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );
  await expect(page.locator(".comment-card")).toHaveCSS(
    "background-color",
    "rgb(255, 251, 237)",
  );
  await expect(page.locator(".comment-card .record-title")).toHaveAttribute(
    "href",
    `/documents/${publication.id}#comment-comment-id`,
  );
  for (const name of [
    "All your work",
    "View all changes",
    "View all discussions",
  ])
    await expect(page.getByRole("link", { name })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Publish all drafts" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "New document" }).click();
  await expect(
    page.getByRole("link", { name: "Manual edit", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "AI-assisted edit", exact: true }),
  ).toBeVisible();
});
for (const theme of ["light", "dark"])
  for (const width of [375, 1280])
    test(`saved edits mark document cards in ${theme} mode at ${width}px`, async ({
      page,
    }) => {
      const state = await setup(page);
      state.hasSavedEdits = true;
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((value) => {
        localStorage.setItem(
          "nucb.local-state",
          JSON.stringify({
            version: 1,
            appearance: { darkMode: value === "dark" },
          }),
        );
      }, theme);
      await page.route("**/api/v1/home/work?*", (route) =>
        route.fulfill({
          json: {
            items: [
              { ...draft, label: "New document draft" },
              {
                id: "saved-one",
                kind: "saved-edits",
                title: publication.title,
                label: "Saved edits",
                documentType: "component",
                updatedAt: timestamp,
                reviewStatus: null,
                reviewable: false,
                href: `/documents/${publication.id}/edit`,
                targets: [],
              },
            ],
            nextCursor: null,
          },
        }),
      );
      await page.goto("/");
      const work = page.getByRole("region", { name: "Continue your work" });
      const draftBadge = work.getByText("New document draft", { exact: true });
      const colors = await draftBadge.evaluate((element) => {
        const style = getComputedStyle(element);
        return { color: style.color, background: style.backgroundColor };
      });
      const assertBadge = async (badge: ReturnType<Page["getByText"]>) => {
        await expect(badge).toBeVisible();
        await expect(badge).toHaveCSS("color", colors.color);
        await expect(badge).toHaveCSS("background-color", colors.background);
      };
      await assertBadge(work.getByText("Saved edits", { exact: true }));
      await assertBadge(
        page
          .getByRole("region", { name: "Recently changed", exact: true })
          .getByText("Saved edits", { exact: true }),
      );
      await page.screenshot({
        path: `/tmp/biotic-saved-edits-${theme}-${width}.png`,
        fullPage: true,
      });
      for (const view of [
        "all-documents",
        "my-documents",
        "component",
        "recent",
      ]) {
        await page.goto(`/documents?view=${view}`);
        await assertBadge(page.getByText("Saved edits", { exact: true }));
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
      }
      state.hasSavedEdits = false;
      await page.reload();
      await expect(page.getByText("Saved edits", { exact: true })).toHaveCount(
        0,
      );
      await expect(
        page.getByRole("link", { name: publication.title, exact: true }),
      ).toBeVisible();
    });

for (const width of [375, 1280])
  test(`document cards open from their background and preserve action priority at ${width}px`, async ({
    page,
  }) => {
    await setup(page);
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/");
    const card = page
      .locator(".document-row")
      .filter({ hasText: publication.title });
    await card.hover({ position: { x: 5, y: 5 } });
    await expect(card).toHaveCSS("background-color", "rgb(237, 241, 255)");
    await card.click({ position: { x: 5, y: 5 } });
    await expect(page).toHaveURL(`/documents/${publication.id}`);

    await page.goto("/");
    await card.getByRole("link", { name: "History", exact: true }).click();
    await expect(page).toHaveURL(`/documents/${publication.id}/history`);

    await page.goto("/");
    await page
      .locator(".document-row")
      .filter({ hasText: draft.title })
      .getByRole("link", { name: "Resume editing", exact: true })
      .click();
    await expect(page).toHaveURL(draft.href);

    await page.goto("/work?view=in-progress");
    const workCard = page
      .locator(".document-row")
      .filter({ hasText: draft.title });
    page.once("dialog", (dialog) => dialog.dismiss());
    await workCard
      .getByRole("button", { name: "Delete draft", exact: true })
      .click();
    await expect(page).toHaveURL("/work?view=in-progress");
    await expect(workCard).toBeVisible();
  });

for (const width of [375, 1280])
  test(`comment cards open the comment and preserve their controls at ${width}px`, async ({
    page,
  }) => {
    await setup(page);
    await page.setViewportSize({ width, height: 1000 });
    const href = `/documents/${publication.id}#comment-comment-id`;
    await page.goto("/");
    const card = page.locator(".comment-card");
    await card.hover({ position: { x: 5, y: 5 } });
    await expect(card).toHaveCSS("background-color", "rgb(255, 244, 214)");
    const bounds = await card.boundingBox();
    await card.click({ position: { x: 20, y: bounds!.height - 12 } });
    await expect(page).toHaveURL(href);

    await page.goto("/");
    await expect(
      card.getByRole("link", { name: /Read discussion/ }),
    ).toHaveCount(0);
    await card.locator(".record-title").focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(href);

    let closed = false;
    await page.route("**/api/v1/comments/pending?*", (route) =>
      route.fulfill({
        json: {
          items: closed
            ? []
            : [
                {
                  id: "comment-id",
                  documentId: publication.id,
                  document: {
                    id: publication.id,
                    title: publication.title,
                    documentType: "component",
                  },
                  author: "Reader",
                  body: "Please clarify the convention.",
                  safeExcerpt: "Quoted passage",
                  disposition: "open",
                  anchorHealth: "attached",
                  rowVersion: 1,
                  canClose: true,
                  createdAt: timestamp,
                },
              ],
          nextCursor: null,
        },
      }),
    );
    await page.route(
      `**/api/v1/documents/${publication.id}/comments/comment-id/close`,
      (route) => {
        closed = true;
        return route.fulfill({ json: {} });
      },
    );
    await page.goto("/work?view=discussions");
    await card.getByRole("button", { name: "Comment status: Open" }).click();
    await expect(card.getByRole("tooltip")).toBeVisible();
    await expect(page).toHaveURL("/work?view=discussions");
    await card.getByRole("button", { name: "Close", exact: true }).click();
    await expect(card).toHaveCount(0);
    await expect(page).toHaveURL("/work?view=discussions");
  });

test("nested document cards open their own document instead of the containing draft", async ({
  page,
}) => {
  const state = await setup(page);
  state.work = [
    {
      ...draft,
      targets: [
        ...draft.targets,
        {
          id: "doc_T8VQN2S4WY",
          title: "Another document",
          operation: "create",
        },
      ],
    },
  ];
  await page.goto("/work?view=in-progress");
  const target = page
    .locator(".document-row .document-row")
    .filter({ hasText: "Shared document" });
  await target.click({ position: { x: 5, y: 5 } });
  await expect(page).toHaveURL(`/documents/${publication.id}`);
});

test("search hands off all published titles with URL state, scope, refresh and Back", async ({
  page,
}) => {
  const state = await setup(page);
  await page.goto("/");
  await page
    .getByRole("searchbox", { name: "Search documents" })
    .fill("Outside the first page");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(
    "/documents?view=all-documents&q=Outside%20the%20first%20page",
  );
  await expect(page.getByRole("searchbox")).toHaveValue(
    "Outside the first page",
  );
  await expect(
    page.getByRole("link", { name: "Outside the first page", exact: true }),
  ).toBeVisible();
  expect(
    state.requests.some((r) =>
      r.includes("scope=all&q=Outside%20the%20first%20page"),
    ),
  ).toBe(true);
  await page.reload();
  await expect(page.getByRole("searchbox")).toHaveValue(
    "Outside the first page",
  );
  await page.getByRole("link", { name: "My documents", exact: true }).click();
  await expect(page).toHaveURL("/documents?view=my-documents");
  await page.goBack();
  await expect(page.getByRole("searchbox")).toHaveValue(
    "Outside the first page",
  );
});
for (const [stored, target] of [
  ["my-drafts", "/work?view=in-progress&filter=drafts"],
  ["saved-edits", "/work?view=in-progress&filter=saved-edits"],
  ["pending-comments", "/work?view=discussions"],
  ["watching", "/documents?view=all-documents"],
]) {
  test(`migrates ${stored} only on library entry and leaves Home and explicit URLs intact`, async ({
    page,
  }) => {
    await setup(page);
    await page.addInitScript(
      (section) =>
        localStorage.setItem(
          "nucb.local-state",
          JSON.stringify({
            version: 1,
            documentLibrary: { activeSection: section },
            draftPreview: { manualFileSyncExpanded: true },
          }),
        ),
      stored,
    );
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Home", exact: true }),
    ).toBeVisible();
    await page.goto("/documents?view=recent");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Recently changed",
    );
    // Restore the legacy value after checking the explicit view.
    await page.evaluate(
      (section) =>
        localStorage.setItem(
          "nucb.local-state",
          JSON.stringify({
            version: 1,
            documentLibrary: { activeSection: section },
            draftPreview: { manualFileSyncExpanded: true },
          }),
        ),
      stored,
    );
    await page.goto("/documents");
    await expect(page).toHaveURL(target);
    expect(
      await page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("nucb.local-state")!).draftPreview
            .manualFileSyncExpanded,
      ),
    ).toBe(true);
  });
}
test("sections fail independently and retry without hiding publications", async ({
  page,
}) => {
  const state = await setup(page, true);
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText(
    "Couldn’t load this section",
  );
  await expect(page.getByText("No unfinished work.")).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "Recently changed", exact: true })
      .getByRole("link", { name: publication.title, exact: true }),
  ).toBeVisible();
  state.failWork = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText(draft.title, { exact: true })).toBeVisible();
});
test("refreshes agent progress every five seconds", async ({ page }) => {
  const state = await setup(page);
  await page.clock.install();
  await page.goto("/");
  await expect(page.getByText("Still waiting", { exact: true })).toBeVisible();
  state.work = [{ ...draft, title: "Agent finished" }];
  await page.clock.runFor(5100);
  await expect(page.getByText("Agent finished", { exact: true })).toBeVisible();
  await expect(page.getByText("Still waiting", { exact: true })).toHaveCount(0);
});
test("sign-in defaults to Home and brand returns there", async ({ page }) => {
  const state = await setup(page);
  state.signedIn = false;
  await page.goto("/login");
  await page.getByLabel("Email address or username").fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill("password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("/");
  await page.getByRole("link", { name: "All your work" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your work");
  await page.getByRole("link", { name: "NucleusB home" }).click();
  await expect(page).toHaveURL("/");
});
for (const width of [320, 1280])
  test(`Home layout and keyboard actions remain usable at ${width}px`, async ({
    page,
  }) => {
    await setup(page);
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/");
    await expect(page.getByText(draft.title, { exact: true })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    const work = await page
      .getByRole("heading", { name: "Continue your work" })
      .boundingBox();
    const recent = await page
      .getByRole("heading", { name: "Recently changed" })
      .boundingBox();
    const discussions = await page
      .getByRole("heading", { name: "Your discussions" })
      .boundingBox();
    expect(work!.y).toBeLessThan(recent!.y);
    if (width === 320) expect(recent!.y).toBeLessThan(discussions!.y);
    else {
      expect(Math.abs(recent!.y - discussions!.y)).toBeLessThan(4);
      expect(recent!.x).toBeLessThan(discussions!.x);
    }
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("link", { name: "Skip to content" }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#main-content")).toBeFocused();
    await expect(page.locator("time").first()).toHaveAttribute("title", /2026/);
    await page.screenshot({
      path: `/tmp/biotic-home-${width}.png`,
      fullPage: true,
    });
  });

test("Home clears personal summaries across sign-out and sign-in to another account", async ({
  page,
}) => {
  await setup(page);
  await page.goto("/");
  await expect(page.getByText(draft.title, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Sign in to NucleusB" }),
  ).toBeVisible();
  await page.route("**/api/v1/auth/login", (route) =>
    route.fulfill({
      json: {
        ...user,
        id: "different-account",
        displayName: "Another account",
      },
    }),
  );
  await page.route("**/api/v1/home/work?*", (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route("**/api/v1/home/discussions?*", (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page
    .getByLabel("Email address or username")
    .fill("different@example.com");
  await page.getByLabel("Password", { exact: true }).fill("password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByText("No unfinished work.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("No open discussions on your documents or comments.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText(draft.title, { exact: true })).toHaveCount(0);
  await expect(
    page.getByText("Please clarify the convention.", { exact: true }),
  ).toHaveCount(0);
});

test("keeps a valid explicit return destination for an already authenticated account", async ({
  page,
}) => {
  await setup(page);
  await page.goto("/login?returnTo=%2Fwork%3Fview%3Ddiscussions");
  await expect(page).toHaveURL("/work?view=discussions");
});

test("long content wraps without horizontal overflow and empty sections remain compact", async ({
  page,
}) => {
  const state = await setup(page);
  state.work = [{ ...draft, title: "LongTitle".repeat(60) }];
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/");
  await expect(
    page.getByText(state.work[0].title, { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  state.work = [];
  await page.route("**/api/v1/home/publications?*", (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route("**/api/v1/home/discussions?*", (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.reload();
  for (const text of [
    "No unfinished work.",
    "No published documents yet.",
    "No open discussions on your documents or comments.",
  ])
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "New document" }),
  ).toBeVisible();
});

test("keeps document comment anchors in sign-in return URLs", async ({
  page,
}) => {
  const state = await setup(page);
  state.signedIn = false;
  await page.goto(`/documents/${publication.id}#comment-comment-id`);
  await expect(page).toHaveURL(
    new RegExp(
      "returnTo=" +
        encodeURIComponent(`/documents/${publication.id}#comment-comment-id`),
    ),
  );
});

test("the Recent filter changes only published changes and carries its scope to the library", async ({
  page,
}) => {
  const state = await setup(page);
  await page.goto("/");
  await expect(page.getByText(draft.title, { exact: true })).toBeVisible();
  await expect(page.locator(".comment-card .record-title")).toBeVisible();
  await page
    .getByRole("group", { name: "Published changes" })
    .getByRole("button", { name: "My documents", exact: true })
    .click();
  await expect(page).toHaveURL("/?recentScope=mine");
  await expect(
    page.getByRole("link", { name: "View all changes" }),
  ).toHaveAttribute("href", "/documents?view=recent&scope=mine");
  expect(
    state.requests.some((r) =>
      r.includes("/home/publications?limit=5&scope=mine"),
    ),
  ).toBe(true);
  expect(
    state.requests
      .filter((r) => r.includes("/home/work?"))
      .every((r) => r.includes("limit=3&filter=all")),
  ).toBe(true);
  await page.getByRole("link", { name: "View all changes" }).click();
  await expect(page).toHaveURL("/documents?view=recent&scope=mine");
  await expect(
    page.getByRole("combobox", { name: "Published changes" }),
  ).toHaveValue("mine");
});
