import { expect, test, type Page } from "@playwright/test";
import type { WorkSummary } from "@nucb/contracts";
const timestamp = "2026-10-23T12:00:00.000Z";
const user = {
  id: "home-user",
  displayName: "Contributor",
  email: "contributor@example.com",
  emailVerified: true,
};
const draft: WorkSummary = {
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
    {
      id: "doc_XRM845WSDE",
      title: "Shared document",
      operation: "update",
      publication: {
        isPublic: true,
        ownerNames: ["Owner"],
        publishedAt: timestamp,
        pendingRevisionCount: 2,
      },
    },
  ],
};
const publication = {
  id: "doc_XRM845WSDE",
  title: "Community publication",
  isPublic: true,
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
        targets: [],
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
          items: state.work
            .filter(
              (item) =>
                url.searchParams.get("filter") !== "drafts" ||
                item.kind === "draft",
            )
            .slice(0, Number(url.searchParams.get("limit"))),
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
    if (path === "/home/discussions" && !url.searchParams.has("source"))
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
  await expect(
    page.getByText("Remember: Nucleus B files are public."),
  ).toHaveCount(0);
  await expect(
    page.getByText("Your work and the latest from the community", {
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("navigation", { name: "Collections" }),
  ).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([
    "Search results",
    "Continue your work",
    "Your discussions",
  ]);
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: draft.targets[0].title })
      .getByRole("link", { name: "Resume editing" }),
  ).toHaveAttribute("href", draft.href);
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Still waiting" })
      .getByRole("link", { name: "Resume editing" }),
  ).toBeVisible();
  await expect(page.getByText("Draft started", { exact: true })).toBeVisible();
  const recent = page.getByRole("region", {
    name: "Search results",
    exact: true,
  });
  const publicationRow = recent
    .getByRole("row")
    .filter({ hasText: publication.title });
  await expect(
    publicationRow.getByRole("cell", { name: "Owner", exact: true }),
  ).toBeVisible();
  await expect(publicationRow.locator("time")).toHaveAttribute(
    "title",
    /Publisher[\s\S]*Contribution by Writer[\s\S]*A real recorded change/,
  );
  await expect(publicationRow.locator("time")).toHaveText(/ago$/);
  await expect(recent.getByRole("columnheader")).toHaveText([
    "Name",
    "Type",
    "Owners",
    "Last publish",
    "Proposals",
    "Public?",
  ]);
  await expect(
    page.getByRole("table", { name: "Work items" }).getByRole("columnheader"),
  ).toHaveText([
    "Name",
    "Type",
    "Owners",
    "Last publish",
    "Proposals",
    "Public?",
    "Activity",
  ]);
  await expect(publicationRow).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );
  const workTable = page.getByRole("table", { name: "Work items" });
  const workRow = workTable
    .getByRole("row")
    .filter({ hasText: draft.targets[0].title });
  await expect(
    workRow.getByRole("cell", { name: "Owner", exact: true }),
  ).toBeVisible();
  await expect(
    workRow.getByRole("cell", { name: "2", exact: true }),
  ).toBeVisible();
  await expect(
    publicationRow.getByRole("cell", { name: "Y", exact: true }),
  ).toBeVisible();
  await expect(
    workRow.getByRole("cell", { name: "Y", exact: true }),
  ).toBeVisible();
  await expect(
    workTable
      .getByRole("row")
      .filter({ hasText: "Still waiting" })
      .getByRole("cell", { name: "N", exact: true }),
  ).toBeVisible();
  const comments = page.getByRole("table", { name: "Your discussions" });
  await expect(comments.locator("tbody tr")).toHaveCSS(
    "background-color",
    "rgb(255, 251, 237)",
  );
  await expect(comments.getByRole("columnheader")).toHaveText([
    "Document",
    "Comment",
    "Who",
    "Posted",
  ]);
  await expect(comments.locator("tbody td").nth(1)).toHaveText("Reader");
  await expect(
    comments.getByRole("cell", { name: "Please clarify the convention." }),
  ).toBeVisible();
  await expect(
    comments.getByRole("link", { name: publication.title }),
  ).toHaveAttribute("href", `/documents/${publication.id}#comment-comment-id`);
  await expect(
    page.getByRole("link", { name: "View all changes" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Your work", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("link", { name: "All your work" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("link", { name: "View all discussions" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Publish", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "New document" }).click();
  await expect(
    page.getByRole("link", { name: "Manual edit", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "AI-assisted edit", exact: true }),
  ).toBeVisible();
});
test("document headers retain their sort as you page through the list", async ({
  page,
}) => {
  await setup(page);
  await page.route("**/api/v1/home/publications?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const nextPage = params.has("cursor");
    if (params.get("q"))
      return route.fulfill({
        json: { items: [publication], nextCursor: null },
      });
    return route.fulfill({
      json: {
        items: nextPage
          ? [
              {
                ...publication,
                id: "middle",
                title: "Middle",
                pendingRevisionCount: 4,
              },
            ]
          : [
              { ...publication, title: "Zebra", pendingRevisionCount: 10 },
              {
                ...publication,
                id: "alpha",
                title: "Alpha",
                isPublic: false,
                pendingRevisionCount: 2,
              },
            ],
        nextCursor: nextPage ? null : "next",
      },
    });
  });
  await page.goto("/documents");
  const table = page.getByRole("table", { name: "Documents", exact: true });
  const titles = table.getByRole("rowheader");
  await expect(titles).toHaveText(["Zebra", "Alpha"]);
  await expect(
    table
      .getByRole("row")
      .filter({ hasText: "Alpha" })
      .getByRole("cell", { name: "N", exact: true }),
  ).toBeVisible();

  const name = table.getByRole("columnheader", { name: "Name" });
  await name.getByRole("button").press("Enter");
  await expect(name).toHaveAttribute("aria-sort", "ascending");
  await expect(titles).toHaveText(["Alpha", "Zebra"]);

  const proposals = table.getByRole("columnheader", {
    name: "Proposals",
  });
  await proposals.getByRole("button").click();
  await expect(name).not.toHaveAttribute("aria-sort");
  await expect(proposals).toHaveAttribute("aria-sort", "ascending");
  await expect(titles).toHaveText(["Alpha", "Zebra"]);

  await proposals.getByRole("button").click();
  await expect(proposals).toHaveAttribute("aria-sort", "descending");
  await expect(titles).toHaveText(["Zebra", "Alpha"]);
  const pagination = page.getByRole("navigation", {
    name: "Documents pagination",
  });
  const results = page.getByRole("region", { name: "Documents results" });
  const pagerBounds = (await pagination.boundingBox())!;
  const resultsBounds = (await results.boundingBox())!;
  expect(pagerBounds.y + pagerBounds.height).toBeLessThan(resultsBounds.y);
  expect(pagerBounds.x + pagerBounds.width).toBeCloseTo(
    resultsBounds.x + resultsBounds.width,
  );
  await expect(
    pagination.getByRole("button", { name: "Previous" }),
  ).toBeDisabled();
  await pagination.getByRole("button", { name: "Next" }).click();
  await expect(titles).toHaveText(["Middle"]);
  await expect(pagination.getByRole("status")).toHaveText("Page 2");
  expect((await pagination.boundingBox())?.y).toBe(pagerBounds.y);
  await expect(pagination.getByRole("button", { name: "Next" })).toBeDisabled();
  await expect(proposals).toHaveAttribute("aria-sort", "descending");
  await pagination.getByRole("button", { name: "Previous" }).click();
  await expect(titles).toHaveText(["Zebra", "Alpha"]);
  await pagination.getByRole("button", { name: "Next" }).click();
  await expect(pagination.getByRole("status")).toHaveText("Page 2");
  const search = page.getByRole("searchbox", { name: "Search documents" });
  await search.fill("Community");
  await expect(titles).toHaveText([publication.title]);
  await expect(pagination).toHaveCount(0);
  await search.clear();
  await expect(titles).toHaveCount(2);
  await expect(pagination.getByRole("status")).toHaveText("Page 1");
});

test("recent publications fill the first page and expose the remaining rows", async ({
  page,
}) => {
  await setup(page);
  const publications = Array.from({ length: 11 }, (_, index) => ({
    ...publication,
    id: `publication-${index}`,
    title: `Publication ${index + 1}`,
  }));
  await page.route("**/api/v1/home/publications?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const start = Number(params.get("cursor") ?? 0);
    const end = start + Number(params.get("limit"));
    return route.fulfill({
      json: {
        items: publications.slice(start, end),
        nextCursor: end < publications.length ? String(end) : null,
      },
    });
  });
  await page.goto("/");
  const recent = page.getByRole("region", { name: "Search results" });
  const titles = recent.getByRole("table").getByRole("rowheader");
  await expect(titles).toHaveCount(10);
  await expect(titles.last()).toHaveText("Publication 10");
  await recent.getByRole("button", { name: "Next", exact: true }).click();
  await expect(titles).toHaveText(["Publication 11"]);
  await page.getByRole("button", { name: "Search filters" }).click();
  await page.getByRole("button", { name: "Mine", exact: true }).click();
  await expect(titles).toHaveCount(10);
  await expect(recent.getByRole("status")).toHaveText("Page 1");
});

test("discussion headers sort by author and full posted timestamp", async ({
  page,
}) => {
  await setup(page);
  await page.route("**/api/v1/home/discussions?*", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: "new-comment",
            documentTitle: "New comment document",
            author: "Alice",
            excerpt: "First note.",
            createdAt: "2026-10-23T13:00:00Z",
            href: "/documents/newer#comment-new-comment",
          },
          {
            id: "old-comment",
            documentTitle: "Old comment document",
            author: "Zach",
            excerpt: "Second note.",
            createdAt: timestamp,
            href: "/documents/older#comment-old-comment",
          },
        ],
        nextCursor: null,
      },
    }),
  );
  await page.goto("/");
  const table = page.getByRole("table", { name: "Your discussions" });
  const titles = table.getByRole("rowheader");
  await expect(titles).toHaveText([
    "New comment document",
    "Old comment document",
  ]);

  const posted = table.getByRole("columnheader", { name: "Posted" });
  await posted.getByRole("button").click();
  await expect(posted).toHaveAttribute("aria-sort", "ascending");
  await expect(titles).toHaveText([
    "Old comment document",
    "New comment document",
  ]);
  await posted.getByRole("button").click();
  await expect(posted).toHaveAttribute("aria-sort", "descending");
  await expect(titles).toHaveText([
    "New comment document",
    "Old comment document",
  ]);

  const who = table.getByRole("button", { name: "Who" });
  await who.click();
  await who.click();
  await expect(titles).toHaveText([
    "Old comment document",
    "New comment document",
  ]);
});

for (const theme of ["light", "dark"])
  for (const width of [375, 1280])
    test(`saved edits mark document cards and table rows in ${theme} mode at ${width}px`, async ({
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
          .getByRole("region", { name: "Search results", exact: true })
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
        await assertBadge(
          page
            .getByRole("region", { name: "Search results", exact: true })
            .getByText("Saved edits", { exact: true }),
        );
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
        page
          .getByRole("region", { name: "Search results", exact: true })
          .getByRole("link", { name: publication.title, exact: true }),
      ).toBeVisible();
    });

for (const width of [375, 1280])
  test(`document rows open from their background and preserve action priority at ${width}px`, async ({
    page,
  }) => {
    await setup(page);
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/");
    const card = page
      .getByRole("table", { name: "Documents", exact: true })
      .getByRole("row")
      .filter({ hasText: publication.title });
    await card.hover({ position: { x: 5, y: 5 } });
    await expect(card).toHaveCSS("background-color", "rgb(237, 241, 255)");
    await card.click({ position: { x: 5, y: 5 } });
    await expect(page).toHaveURL(`/documents/${publication.id}`);

    await page.goto("/");
    await page
      .getByRole("row")
      .filter({ hasText: draft.targets[0].title })
      .getByRole("link", { name: "Resume editing", exact: true })
      .click();
    await expect(page).toHaveURL(draft.href);

    await page.goto("/");
    const workCard = page
      .getByRole("row")
      .filter({ hasText: draft.targets[0].title });
    page.once("dialog", (dialog) => dialog.dismiss());
    await workCard
      .getByRole("button", { name: "Delete draft", exact: true })
      .click();
    await expect(page).toHaveURL("/");
    await expect(workCard).toBeVisible();
  });

for (const width of [375, 1280])
  test(`comment table rows open the comment by mouse or keyboard at ${width}px`, async ({
    page,
  }) => {
    await setup(page);
    await page.setViewportSize({ width, height: 1000 });
    const href = `/documents/${publication.id}#comment-comment-id`;
    await page.goto("/");
    const card = page.locator(".comment-table-row");
    await card.hover({ position: { x: 5, y: 5 } });
    await expect(card).toHaveCSS("background-color", "rgb(255, 244, 214)");
    const bounds = await card.boundingBox();
    await card.click({ position: { x: 20, y: bounds!.height - 12 } });
    await expect(page).toHaveURL(href);

    await page.goto("/");
    await expect(
      card.getByRole("link", { name: /Read discussion/ }),
    ).toHaveCount(0);
    await card.getByRole("link", { name: publication.title }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(href);
  });

test("document rows within a multi-document draft open their own document", async ({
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
  await page.goto("/");
  const target = page.getByRole("row").filter({ hasText: "Shared document" });
  await target.click({ position: { x: 5, y: 5 } });
  await expect(page).toHaveURL(`/documents/${publication.id}`);
});

test("Home searches all published titles in place and restores filters from the URL", async ({
  page,
}) => {
  const state = await setup(page);
  await page.goto("/");
  const results = page.getByRole("region", { name: "Search results" });
  await expect(
    results.getByRole("link", { name: publication.title }),
  ).toBeVisible();
  const filters = page.getByRole("button", { name: "Search filters" });
  await expect(filters).toHaveAttribute("aria-expanded", "false");
  await filters.click();
  const recent = page.getByRole("button", { name: "Recently changed" });
  await expect(recent).toHaveAttribute("aria-pressed", "true");

  const search = page.getByRole("searchbox", { name: "Search documents" });
  await search.fill("Outside the first page");
  await expect(page).toHaveURL("/?q=Outside+the+first+page");
  await expect(
    results.getByRole("link", { name: "Outside the first page", exact: true }),
  ).toBeVisible();
  expect(
    state.requests.some((request) =>
      request.includes("order=recent&scope=all&q=Outside%20the%20first%20page"),
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Mine", exact: true }).click();
  await expect(page).toHaveURL("/?q=Outside+the+first+page&scope=mine");
  await page.reload();
  await expect(search).toHaveValue("Outside the first page");
  await expect(recent).toHaveAttribute("aria-pressed", "true");
  const mine = page.getByRole("button", { name: "Mine", exact: true });
  await expect(mine).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(page).toHaveURL("/?q=Outside+the+first+page");
  await expect(search).toHaveValue("Outside the first page");
  await filters.click();
  await expect(mine).toHaveAttribute("aria-pressed", "false");
});
for (const [stored, target] of [
  ["my-drafts", "/"],
  ["saved-edits", "/"],
  ["pending-comments", "/"],
  ["watching", "/?view=watching"],
]) {
  test(`opens Home with old ${stored} preferences and supports the old URL`, async ({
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
    await page.goto("/documents");
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Home");
    await expect(
      page.getByRole("button", { name: "Search filters" }),
    ).toHaveAttribute("aria-expanded", "false");
    await page.goto(`/documents?view=${stored}`);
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
      .getByRole("region", { name: "Search results", exact: true })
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
  await page
    .getByRole("searchbox", { name: "Search documents" })
    .fill("Community");
  await expect(page).toHaveURL("/?q=Community");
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
      .getByRole("heading", { name: "Search results" })
      .boundingBox();
    const discussions = await page
      .getByRole("heading", { name: "Your discussions" })
      .boundingBox();
    expect(recent!.y).toBeLessThan(work!.y);
    expect(work!.y).toBeLessThan(discussions!.y);
    const columnPositions = async (table: string) =>
      page
        .getByRole("table", { name: table, exact: true })
        .getByRole("columnheader")
        .evaluateAll((columns) =>
          columns.slice(0, 5).map((column) => {
            const { x, width } = column.getBoundingClientRect();
            return [x, width];
          }),
        );
    expect(await columnPositions("Work items")).toEqual(
      await columnPositions("Documents"),
    );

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

test("redirects a saved Your work sign-in return link to Home", async ({
  page,
}) => {
  await setup(page);
  await page.goto("/login?returnTo=%2Fwork%3Fview%3Ddiscussions");
  await expect(page).toHaveURL("/");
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

test("the Mine filter changes only search results", async ({ page }) => {
  const state = await setup(page);
  await page.goto("/");
  await expect(page.getByText(draft.title, { exact: true })).toBeVisible();
  await expect(
    page
      .getByRole("table", { name: "Your discussions" })
      .getByRole("link", { name: publication.title }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Search filters" }).click();
  await page.getByRole("button", { name: "Mine", exact: true }).click();
  await expect(page).toHaveURL("/?scope=mine");
  await expect
    .poll(() =>
      state.requests.some((r) =>
        r.includes("/home/publications?limit=10&order=recent&scope=mine"),
      ),
    )
    .toBe(true);
  expect(
    state.requests
      .filter((r) => r.includes("/home/work?"))
      .every(
        (r) =>
          r.includes("limit=10&filter=all") ||
          r.includes("limit=1&filter=drafts"),
      ),
  ).toBe(true);
});
