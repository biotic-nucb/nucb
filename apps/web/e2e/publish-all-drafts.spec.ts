import { expect, test } from "@playwright/test";
const summary = (id: string) => ({
  id,
  kind: "draft",
  title: `Document ${id}`,
  label: "New document draft",
  reviewStatus: "awaiting_review",
  reviewable: true,
  updatedAt: "2026-10-23T12:00:00Z",
  href: `/editorial-drafts/${id}/preview`,
  targets: [],
});
const preview = {
  workspaceRevision: 3,
  readOnly: false,
  agentRevising: false,
  acceptAction: "publish",
  documents: [{ comments: [], commentConflicts: [] }],
};
test.beforeEach(async ({ page }) => {
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      json: {
        id: "00000000-0000-4000-8000-000000000001",
        displayName: "demoauthor",
        email: "demoauthor@example.com",
        emailVerified: true,
      },
    }),
  );
});
test("publishes all discovered drafts across pages and refreshes Your work", async ({
  page,
}) => {
  const published = new Set<string>();
  const accepted: string[] = [];
  let releasePublication!: () => void;
  const publicationReady = new Promise<void>((resolve) => {
    releasePublication = resolve;
  });
  await page.route("**/api/v1/home/work?*", (route) => {
    const url = new URL(route.request().url());
    const all = ["draft_one", "draft_two", "draft_edit"].filter(
      (id) => !published.has(id),
    );
    // Discovery must follow continuation, even when a full view has loaded fewer items.
    const items =
      url.searchParams.get("limit") === "100"
        ? url.searchParams.has("cursor")
          ? all.slice(2)
          : all.slice(0, 2)
        : all;
    return route.fulfill({
      json: {
        items: items.map(summary),
        nextCursor:
          url.searchParams.get("limit") === "100" &&
          !url.searchParams.has("cursor") &&
          all.length > 2
            ? "more"
            : null,
      },
    });
  });
  await page.route("**/api/v1/editorial-drafts/*/preview", (route) =>
    route.fulfill({ json: preview }),
  );
  await page.route(
    "**/api/v1/editorial-drafts/*/preview/accept",
    async (route) => {
      expect(route.request().postDataJSON()).toEqual({ workspaceRevision: 3 });
      await publicationReady;
      const id = new URL(route.request().url()).pathname.split("/")[4];
      accepted.push(id);
      published.add(id);
      await route.fulfill({ json: { proposals: [{ autoAccepted: true }] } });
    },
  );
  await page.goto("/work?view=in-progress&filter=drafts");
  const bulk = page.getByRole("region", { name: "Publish drafts" });
  await bulk
    .getByRole("button", { name: "Publish all drafts", exact: true })
    .click();
  await expect(bulk.getByRole("button", { name: /Publishing/ })).toBeDisabled();
  releasePublication();
  await expect(bulk.getByRole("status")).toHaveText("Published 3 documents.");
  expect(accepted).toEqual(["draft_one", "draft_two", "draft_edit"]);
  await expect(
    page.getByText("No unfinished work.", { exact: true }),
  ).toBeVisible();
  await expect(
    bulk.getByRole("button", { name: "Publish all drafts", exact: true }),
  ).toBeDisabled();
  expect(accepted).toHaveLength(3);
});
test("reports unfinished drafts and publication failures while publishing remaining drafts", async ({
  page,
}) => {
  let published = false;
  await page.route("**/api/v1/home/work?*", (route) =>
    route.fulfill({
      json: {
        items: [
          "draft_unready",
          "draft_stale",
          ...(published ? [] : ["draft_ok"]),
        ].map(summary),
        nextCursor: null,
      },
    }),
  );
  await page.route("**/api/v1/editorial-drafts/*/preview", (route) =>
    route.request().url().includes("draft_unready")
      ? route.fulfill({
          status: 409,
          json: { detail: "Your AI-agent has not submitted a draft yet" },
        })
      : route.fulfill({ json: preview }),
  );
  await page.route("**/api/v1/editorial-drafts/*/preview/accept", (route) => {
    if (route.request().url().includes("draft_stale"))
      return route.fulfill({
        status: 409,
        json: { detail: "The draft changed since you loaded it." },
      });
    published = true;
    return route.fulfill({ json: { proposals: [{ autoAccepted: true }] } });
  });
  await page.goto("/work?view=in-progress&filter=drafts");
  const bulk = page.getByRole("region", { name: "Publish drafts" });
  await bulk
    .getByRole("button", { name: "Publish all drafts", exact: true })
    .click();
  await expect(bulk.getByRole("status")).toContainText(
    "Published 1 document. 2 drafts need attention.",
  );
  await expect(bulk).toContainText(
    "Your AI-agent has not submitted a draft yet",
  );
  await expect(bulk).toContainText("The draft changed since you loaded it.");
  await expect(
    bulk
      .getByRole("status")
      .getByRole("link", { name: "Document draft_stale" }),
  ).toHaveAttribute("href", "/editorial-drafts/draft_stale/preview");
  await expect(
    bulk.getByRole("button", { name: "Publish all drafts", exact: true }),
  ).toBeEnabled();
});
