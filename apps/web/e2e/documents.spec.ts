import { mockWorkingDraft, workingDraftId } from "./fixtures/working-draft.js";
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page, context }) => {
  await context.route("**/api/v1/documents/*/working-draft", (route) =>
    route.fulfill({
      json: {
        hasWork: false,
        selectedDraftGuid: null,
        items: [],
        savedEdits: null,
      },
    }),
  );
  await context.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id: "00000000-0000-4000-8000-000000000001",
        displayName: "demoauthor",
        email: "demoauthor@example.com",
        emailVerified: true,
      }),
    }),
  );
  await page.route(
    /\/api\/v1\/(?:home\/publications|documents)\?/,
    async (route) => {
      expect(
        ["mine", "all"].includes(
          new URL(route.request().url()).searchParams.get("scope") ?? "all",
        ),
      ).toBe(true);
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          items: [
            {
              id: "00000000-0000-4000-8000-000000000010",
              slug: "seed-germination-protocol",
              title: "Seed germination protocol",
              isPublic: true,
              owner: "demoauthor, Ramos, Alex, Curators",
              ownerNames: ["demoauthor", "Ramos, Alex", "Curators"],
              documentType: "component",
              currentVersion: 3,
              publishedAt: "2026-08-14T20:00:00.000Z",
              pendingRevisionCount: 2,
              openCommentCount: 4,
            },
          ],
          nextCursor: null,
        }),
      });
    },
  );
});

test("lists documents and opens the streamlined new-document form", async ({
  page,
}) => {
  await page.goto("/documents");
  await expect(page).toHaveURL("/");
  await expect(
    page.getByRole("navigation", { name: "Collections" }),
  ).toHaveCount(0);
  const filters = page.getByRole("button", { name: "Search filters" });
  await expect(filters).toHaveAttribute("aria-expanded", "false");
  await filters.click();
  await expect(
    page.getByRole("combobox", { name: "By type" }).locator("option"),
  ).toHaveText([
    "By type",
    "Component",
    "Component Summary",
    "Protocol",
    "Definition",
    "Guide",
    "Style guide",
  ]);
  await filters.click();
  await expect(filters).toHaveAttribute("aria-expanded", "false");
  const table = page.getByRole("table", { name: "Documents" });
  await expect(table.getByRole("columnheader")).toHaveText([
    "Name",
    "Type",
    "Owners",
    "Last publish",
    "Proposals",
    "Public?",
  ]);
  const row = table
    .getByRole("row")
    .filter({ hasText: "Seed germination protocol" });
  await expect(row.getByRole("rowheader")).toHaveText(
    "Seed germination protocol",
  );
  await expect(
    row.getByRole("cell", { name: "Component", exact: true }),
  ).toBeVisible();
  await expect(
    row.getByRole("cell", { name: "demoauthor, Ramos, Alex, ..." }),
  ).toHaveAttribute("title", "demoauthor, Ramos, Alex, Curators");
  await expect(row.locator("time")).toHaveAttribute(
    "datetime",
    "2026-08-14T20:00:00.000Z",
  );
  await expect(row.locator("time")).toHaveText(/ago$/);
  await expect(row.getByRole("cell", { name: "2", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "New document" }).click();
  await page.getByRole("link", { name: "Manual edit" }).click();
  await expect(
    page.getByText("New documents start private.", { exact: false }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("switch", { name: "Public", exact: true }),
  ).toHaveAttribute("aria-checked", "false");
  await expect(page.getByLabel("Title")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "New document" }),
  ).toBeVisible();
  await expect(page.getByLabel("Document type")).toHaveValue("");
  await expect(page.getByLabel("Document type").locator("option")).toHaveText([
    "Choose a type…",
    "Component",
    "Definition",
    "Style guide",
  ]);
  await page.getByLabel("Document type").selectOption("definition");
  await expect(page.getByLabel("Document type")).toHaveValue("definition");
  await page.getByLabel("Document type").selectOption("component");
  await expect(page.getByLabel("Slug")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Create a document" }),
  ).toHaveCount(0);
});

test("opens the document from its table row or its keyboard-focused name", async ({
  page,
}) => {
  await page.route(`**/api/v1/documents/${documentId}`, (route) =>
    route.fulfill({ json: document }),
  );
  await page.goto("/documents?view=recent");
  const table = page.getByRole("table", { name: "Documents" });
  await table.getByRole("cell", { name: "Component", exact: true }).click();
  await expect(page).toHaveURL(`/documents/${documentId}`);
  await page.goBack();
  const name = table.getByRole("link", { name: "Seed germination protocol" });
  await name.focus();
  await name.press("Enter");
  await expect(page).toHaveURL(`/documents/${documentId}`);
});

test("restores the document type on reload and from older links", async ({
  page,
}) => {
  await page.route("**/api/v1/home/publications?*", (route) => {
    if (
      new URL(route.request().url()).searchParams.get("type") !== "definition"
    )
      return route.fallback();
    return route.fulfill({
      json: {
        items: [
          {
            id: "doc_N6FTR3K8WA",
            slug: "operating-envelope",
            title: "Operating envelope",
            owner: "demoauthor",
            documentType: "definition",
            currentVersion: 1,
            updatedAt: "2026-10-08T14:00:00.000Z",
          },
        ],
        nextCursor: null,
      },
    });
  });
  await page.goto("/documents");
  await page.getByRole("button", { name: "Search filters" }).click();
  const type = page.getByRole("combobox", { name: "By type" });
  await type.selectOption("definition");
  await expect(page).toHaveURL("/?type=definition");
  await expect(page.getByText("Operating envelope")).toBeVisible();
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Operating envelope" })
      .getByRole("cell", { name: "Definition", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Seed germination protocol")).toHaveCount(0);

  await page.reload();
  await expect(type).toHaveValue("definition");
  await expect(page.getByText("Operating envelope")).toBeVisible();
  await page.goto("/documents?view=definition");
  await expect(type).toHaveValue("definition");
  await expect(page.getByText("Operating envelope")).toBeVisible();
  await type.selectOption("");
  await expect(page).toHaveURL("/?view=all-documents");
  await expect(page.getByText("Seed germination protocol")).toBeVisible();
  await page.goto("/documents/new/ai");
  await expect(page.getByLabel("Document type").locator("option")).toHaveText([
    "Choose a type…",
    "Allow the agent to decide (use if you expect the agent to make more than one document)",
    "Component",
    "Definition",
    "Style guide",
  ]);
  await expect(
    page.getByLabel("Document type").getByRole("option", {
      name: "Definition",
      exact: true,
    }),
  ).toHaveCount(1);
});

test("combines search, Mine, type, and Recently changed on a narrow screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/documents?view=my-documents");
  const mine = page.getByRole("button", { name: "Mine", exact: true });
  const recent = page.getByRole("button", { name: "Recently changed" });
  const type = page.getByRole("combobox", { name: "By type" });
  const search = page.getByRole("searchbox", { name: "Search documents" });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Home");
  await expect(mine).toHaveAttribute("aria-pressed", "true");
  await search.fill("seed test");
  await type.selectOption("component");
  const combinedRequest = page.waitForRequest((request) => {
    const { pathname, searchParams } = new URL(request.url());
    return (
      pathname === "/api/v1/home/publications" &&
      searchParams.get("scope") === "mine" &&
      searchParams.get("type") === "component" &&
      searchParams.get("order") === "recent" &&
      searchParams.get("q") === "seed test"
    );
  });
  await recent.click();
  await combinedRequest;
  await expect(recent).toHaveAttribute("aria-pressed", "true");
  await expect(search).toHaveValue("seed test");
  expect(
    await page.evaluate(() => window.document.documentElement.scrollWidth),
  ).toBe(320);

  await page.reload();
  await expect(mine).toHaveAttribute("aria-pressed", "true");
  await expect(recent).toHaveAttribute("aria-pressed", "true");
  await expect(type).toHaveValue("component");
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await page.goBack();
  await expect(recent).toHaveAttribute("aria-pressed", "false");
  await expect(search).toHaveValue("seed test");

  await mine.click();
  await expect(type).toHaveValue("component");
  await expect(search).toHaveValue("seed test");
  await expect(mine).toHaveAttribute("aria-pressed", "false");
  await search.clear();
  await type.selectOption("");
  await expect(page).toHaveURL("/?view=all-documents");
  await expect(search).toHaveValue("");
  await expect(type).toHaveValue("");
  await expect(mine).toHaveAttribute("aria-pressed", "false");
  await expect(recent).toHaveAttribute("aria-pressed", "false");
});

test("lets the agent choose document types without creating a draft", async ({
  page,
  context,
}) => {
  await page.route("**/api/v1/users", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: "00000000-0000-4000-8000-000000000001",
            displayName: "demoauthor",
          },
        ],
      },
    }),
  );
  await page.route("**/api/v1/editorial-guides", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: "10000000-0000-4000-8000-000000000001",
            title: "NucleusB editorial style",
            currentVersion: 1,
          },
        ],
      },
    }),
  );
  const draftRequests: string[] = [];
  await page.route("**/api/v1/ai-document-drafts", (route) => {
    draftRequests.push(route.request().method());
    return route.fulfill({ status: 500, json: {} });
  });

  await page.goto("/documents/new/ai");
  await expect(page.getByLabel("Document type")).toBeEnabled();
  await expect(
    page.getByText(
      "Selecting a type immediately creates a temporary Draft workspace.",
    ),
  ).toHaveCount(0);
  await page.getByLabel("Document type").selectOption({
    label:
      "Allow the agent to decide (use if you expect the agent to make more than one document)",
  });

  const prompt = page.locator(".agent-workflow-prompt code");
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText("Use MCP service nucb_dev");
  await expect(prompt).toContainText(
    "Choose an appropriate document type for each document you create",
  );
  await expect(prompt).toContainText(
    "create a separate draft for each document",
  );
  await expect(prompt).toContainText("Read the shared authoring guidelines");
  await expect(prompt).toContainText("[YOUR INSTRUCTIONS HERE]");
  await expect(prompt).not.toContainText("draft_");
  await expect(
    page.getByRole("button", { name: "Download AI Context" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Open draft preview" }),
  ).toHaveCount(0);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy MCP prompt" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    await prompt.textContent(),
  );

  await page.getByLabel("Document type").selectOption("");
  await expect(prompt).toHaveCount(0);
  expect(draftRequests).toEqual([]);
});

test("creates, reviews, and publishes an AI-assisted document without an agent host", async ({
  page,
}) => {
  const documentId = "doc_C8VQN2S4WY";
  const draftId = "draft_T8VQN2S4WY";
  const proposalId = "proposal_P8VQN2S4WY";
  const initialContent = "# Untitled Component\n\n";
  const completedContent =
    "# Seed germination protocol\n\n1. Sterilize the seeds.\n2. Keep them warm and moist.\n";
  let agentSubmittedProposal = false;
  let reviewSaved = false;
  let proposalPublished = false;

  await page.route(`**/api/v1/editorial-drafts/${draftId}/preview`, (route) =>
    route.fulfill({
      json: { readOnly: false, documents: [{ operation: "create" }] },
    }),
  );

  await page.route("**/api/v1/editorial-guides", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        items: [
          {
            id: "10000000-0000-4000-8000-000000000001",
            title: "NucleusB editorial style",
            currentVersion: 1,
          },
        ],
      }),
    }),
  );
  await page.route("**/api/v1/users", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        items: [
          {
            id: "00000000-0000-4000-8000-000000000001",
            displayName: "demoauthor",
          },
        ],
      }),
    }),
  );
  await page.route("**/api/v1/ai-document-drafts", async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      assignedTo: "00000000-0000-4000-8000-000000000001",
      documentType: "component",
      guideId: "10000000-0000-4000-8000-000000000001",
    });
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        document: {
          id: documentId,
          slug: "untitled-protocol",
          title: "Untitled Component",
          owner: "demoauthor",
          documentType: "component",
          contentMyst: initialContent,
          currentVersion: 1,
          createdAt: "2026-09-10T18:00:00.000Z",
          updatedAt: "2026-09-10T18:00:00.000Z",
          canEditDirectly: true,
        },
        draft: {
          draftId,
          to: "demoauthor",
          subject: "Create a new Component",
          instructions:
            "Create the first complete version of this new document.",
          document: {
            id: documentId,
            title: "Untitled Component",
            documentType: "component",
          },
          guide: {
            id: "10000000-0000-4000-8000-000000000001",
            title: "NucleusB editorial style",
            version: 1,
          },
          expiresAt: "2026-09-11T18:00:00.000Z",
          draftUrl:
            "http://localhost:5183/editorial-drafts/open/opaque-example-token",
        },
      }),
    });
  });

  await page.route(`**/api/v1/documents/${documentId}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id: documentId,
        slug: "untitled-protocol",
        title: proposalPublished
          ? "Seed germination protocol"
          : "Untitled Component",
        owner: "demoauthor",
        documentType: "component",
        contentMyst: proposalPublished ? completedContent : initialContent,
        currentVersion: proposalPublished ? 2 : 1,
        createdAt: "2026-09-10T18:00:00.000Z",
        updatedAt: "2026-09-10T18:00:00.000Z",
        canEditDirectly: true,
      }),
    }),
  );
  await page.route(`**/api/v1/documents/${documentId}/comments**`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ items: [] }),
    }),
  );
  await page.route(
    `**/api/v1/documents/${documentId}/proposals?status=open&limit=100`,
    (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          items:
            agentSubmittedProposal && !proposalPublished
              ? [
                  {
                    id: proposalId,
                    documentId,
                    baseRevision: 1,
                    summary: "Write the seed germination protocol",
                    status: "open",
                    proposer: "editor-agent",
                    createdAt: "2026-09-10T18:01:00.000Z",
                    linesAdded: 2,
                    linesDeleted: 1,
                    hunkCount: 1,
                    remainingCount: 1,
                    currentRevision: 1,
                    hasCollisions: false,
                    hasReviewDraft: false,
                    rowVersion: 1,
                  },
                ]
              : [],
          nextCursor: null,
        }),
      }),
  );
  await page.route(
    `**/api/v1/documents/${documentId}/proposals/${proposalId}/review`,
    async (route) => {
      if (route.request().method() === "PATCH") {
        expect(route.request().postDataJSON()).toMatchObject({
          reviewBaseRevision: 1,
          dispositions: { "title-1": "accepted" },
          rowVersion: 1,
        });
        reviewSaved = true;
        await route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            rowVersion: 2,
            updatedAt: "2026-09-10T18:02:00.000Z",
          }),
        });
        return;
      }
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          proposal: {
            id: proposalId,
            documentId,
            baseRevision: 1,
            summary: "Write the seed germination protocol",
            status: "open",
            proposer: "editor-agent",
            createdAt: "2026-09-10T18:01:00.000Z",
            linesAdded: 2,
            linesDeleted: 1,
            hunkCount: 1,
            remainingCount: 1,
            currentRevision: 1,
            hasCollisions: false,
            hasReviewDraft: false,
            rowVersion: 1,
          },
          proposedTitle: "Seed germination protocol",
          reviewBaseRevision: 1,
          reviewBaseTitle: "Untitled Component",
          workingTitle: "Seed germination protocol",
          workingContentMyst: completedContent,
          hunks: [
            {
              id: "title-1",
              start: 1,
              kind: "title",
              summary: "Rename the document",
              base: "Untitled Component",
              proposed: "Seed germination protocol",
              current: "Untitled Component",
              disposition: "pending",
              collisionId: null,
            },
          ],
          lines: [],
          collisions: [],
          dispositions: { "title-1": "pending" },
          collisionResolutions: {},
          draftRowVersion: 1,
          proposalRowVersion: 1,
          publishable: true,
          diagnostics: [],
          supportProfile: "biotic-myst-v1",
          saved: true,
        }),
      });
    },
  );
  await page.route(
    `**/api/v1/documents/${documentId}/proposals/${proposalId}/publish`,
    async (route) => {
      expect(route.request().postDataJSON()).toEqual({
        proposalRowVersion: 1,
        draftRowVersion: 2,
      });
      expect(reviewSaved).toBe(true);
      proposalPublished = true;
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ status: "accepted", appliedRevision: 2 }),
      });
    },
  );

  await page.goto("/documents");
  await page.getByRole("button", { name: "New document" }).click();
  await page.getByRole("link", { name: "AI-assisted edit" }).click();
  const notice = page.getByText("New documents start private.", {
    exact: false,
  });
  await expect(notice).toHaveCount(0);
  await expect(page.getByLabel("Document title")).toHaveCount(0);
  await expect(page.getByLabel("Brief for the agent")).toHaveCount(0);
  await page.getByLabel("Document type").selectOption("component");

  await expect(
    page.locator(".page-heading").getByText(draftId, { exact: true }),
  ).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(
    page.getByRole("link", {
      name: "Help setting up your AI agent connection",
    }),
  ).toBeVisible();
  const mcpSection = page.locator("details.agent-workflow").filter({
    has: page.getByRole("heading", {
      name: "Use automated AI agent communication (MCP)",
      exact: true,
    }),
  });
  await expect(mcpSection).toHaveAttribute("open", "");
  await expect(
    mcpSection.getByText("Suggested prompt", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", {
      name: "Help setting up your AI agent connection",
    }),
  ).toHaveAttribute("href", "/agent-setup");
  await expect(
    page.getByText(
      "Start NucleusB Draft using MCP service nucb_dev for draft_T8VQN2S4WY. Please read the shared authoring guidelines and associated style guide, then [YOUR INSTRUCTIONS HERE]",
      { exact: true },
    ),
  ).toBeVisible();

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await mcpSection.getByRole("button", { name: "Copy MCP prompt" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    await mcpSection.locator("code").textContent(),
  );

  await page
    .getByRole("link", { name: "Manual agent sync", exact: true })
    .click();
  await expect(page).toHaveURL(
    `/editorial-drafts/${draftId}/manual-agent-sync`,
  );
  const manualSection = page.getByRole("region", { name: "Manual agent sync" });
  await expect(
    manualSection.getByRole("heading", { name: "Suggested prompt" }),
  ).toBeVisible();
  await expect(
    manualSection.locator(".agent-workflow-prompt code"),
  ).toContainText("using the attached AI context files");
  await expect(
    manualSection.locator(".agent-workflow-prompt code"),
  ).toContainText("Keep the main document's filename");
  await manualSection
    .getByRole("button", { name: "Copy manual file sync prompt" })
    .click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    await manualSection.locator(".agent-workflow-prompt code").textContent(),
  );

  await expect(
    page.getByRole("button", { name: "Download AI Context" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Upload AI Context", exact: true }),
  ).toBeVisible();

  // This is the external-agent boundary. A fixed proposal exercises the same
  // review journey without a model invocation, MCP connection, or OAuth grant.
  agentSubmittedProposal = true;
  await page.goto(`/documents/${documentId}`);
  await expect(page.getByLabel("Proposed changes")).toContainText(
    "editor-agent made a proposal",
  );
  await page.getByRole("link", { name: "Review" }).click();
  await page.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(page.getByText("Review saved")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Publish", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page).toHaveURL(`/documents/${documentId}`);
  await expect(
    page.getByRole("heading", {
      name: "Seed germination protocol",
      exact: true,
    }),
  ).toBeVisible();
});

test("creates and displays a fake editorial email", async ({ page }) => {
  await page.route("**/api/v1/editorial-guides", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        items: [
          {
            id: "10000000-0000-4000-8000-000000000001",
            title: "NucleusB editorial style",
            currentVersion: 1,
          },
        ],
      }),
    }),
  );
  await page.route("**/api/v1/users", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        items: [
          {
            id: "00000000-0000-4000-8000-000000000001",
            displayName: "demoauthor",
          },
        ],
      }),
    }),
  );
  await page.route("**/api/v1/fake-emails", async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      instructions: "Clarify the germination steps.\nPreserve citations.",
      subject: "Editorial request: Seed germination protocol",
    });
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        draftId: "draft_T8VQN2S4WY",
        to: "demoauthor",
        subject: "Editorial request: Seed germination protocol",
        instructions: "Clarify the germination steps.\nPreserve citations.",
        document: {
          id: "00000000-0000-4000-8000-000000000010",
          title: "Seed germination protocol",
        },
        guide: {
          id: "10000000-0000-4000-8000-000000000001",
          title: "NucleusB editorial style",
          version: 1,
        },
        expiresAt: "2026-09-03T16:00:00.000Z",
        draftUrl:
          "http://localhost:5183/editorial-drafts/open/opaque-example-token",
      }),
    });
  });

  await page.goto("/documents");
  await page.goto("/fake-email");
  await page
    .getByLabel("Draft for the editor")
    .fill("Clarify the germination steps.\nPreserve citations.");
  await page.getByRole("button", { name: "Create request" }).click();

  await expect(page.getByText("Editorial request created")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Home", exact: true }),
  ).toHaveAttribute("href", "/");
  await expect(
    page.getByText("Clarify the germination steps.\nPreserve citations."),
  ).toBeVisible();
  await expect(
    page.getByText(
      "http://localhost:5183/editorial-drafts/open/opaque-example-token",
    ),
  ).toBeVisible();
});

const documentId = "00000000-0000-4000-8000-000000000010";
const proposalId = "proposal_P8VQN2S4WY";
const document = {
  id: documentId,
  slug: "seed-germination-protocol",
  title: "Seed germination protocol",
  owner: "demoreviewer",
  documentType: "component",
  contentMyst: "# Protocol\n\none\ntwo\n",
  currentVersion: 3,
  createdAt: "2026-08-14T19:00:00.000Z",
  updatedAt: "2026-08-14T20:00:00.000Z",
  canEditDirectly: false,
  isPublic: true,
};

test("handles a stale document URL after a database reset", async ({
  page,
}) => {
  const missingDocumentId = "doc_Z8VQN2S4WY";
  await page.route(
    `**/api/v1/documents/${missingDocumentId}`,
    async (route) => {
      await route.fulfill({
        status: 404,
        contentType: "application/problem+json",
        body: JSON.stringify({
          title: "Document not found",
          detail: "Document not found",
          status: 404,
          code: "NOT_FOUND",
          retryable: false,
          requestId: "request-missing-document",
        }),
      });
    },
  );
  await page.route(
    `**/api/v1/documents/${missingDocumentId}/comments**`,
    async (route) => {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ items: [] }),
      });
    },
  );

  await page.route(
    `**/api/v1/documents/${missingDocumentId}/working-draft`,
    (route) =>
      route.fulfill({
        status: 404,
        json: { code: "DOCUMENT_NOT_FOUND", detail: "Document not found" },
      }),
  );

  for (const path of [
    `/documents/${missingDocumentId}`,
    `/documents/${missingDocumentId}/edit`,
  ]) {
    await page.goto(path);
    await expect(page.getByRole("alert")).toContainText("Document not found");
    await expect(
      page.getByRole("link", { name: "← Home", exact: true }),
    ).toHaveAttribute("href", "/");
    await expect(page.getByText(/prisma/i)).toHaveCount(0);
  }
});

test("creates an AI edit draft from a document", async ({ page }) => {
  let draftCreated = false;
  let draftCreationCount = 0;
  let draftResumeCount = 0;
  await page.route(
    "**/api/v1/editorial-drafts/draft_T8VQN2S4WY/preview",
    (route) =>
      route.fulfill({
        json: { readOnly: false, documents: [{ operation: "update" }] },
      }),
  );
  await page.route("**/api/v1/editorial-drafts/draft_T8VQN2S4WY", (route) => {
    draftResumeCount++;
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id: "draft_T8VQN2S4WY",
        document: { id: documentId },
      }),
    });
  });
  await page.route("**/api/v1/home/publications?*", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        items: [{ ...document, draftCount: draftCreated ? 1 : 0 }],
        nextCursor: null,
      }),
    }),
  );
  await page.route(`**/api/v1/documents/${documentId}/drafts`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        items: draftCreated
          ? [
              {
                draftGuid: "draft_T8VQN2S4WY",
                subject: "Edit Seed germination protocol with AI",
                reviewStatus: null,
                updatedAt: "2026-10-12T19:00:00.000Z",
              },
            ]
          : [],
      }),
    }),
  );
  await page.route("**/api/v1/home/work?*", (route) =>
    route.fulfill({
      json: {
        items: draftCreated
          ? [
              {
                id: "draft_T8VQN2S4WY",
                kind: "draft",
                title: "Edit Seed germination protocol with AI",
                label: "Draft revision",
                reviewStatus: null,
                reviewable: false,
                href: "/editorial-drafts/draft_T8VQN2S4WY/preview",
                updatedAt: "2026-10-12T19:00:00.000Z",
                targets: [
                  {
                    id: documentId,
                    title: "Seed germination protocol",
                    operation: "update",
                  },
                ],
              },
            ]
          : [],
        nextCursor: null,
      },
    }),
  );
  await page.route("**/api/v1/drafts/new-documents", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ items: [] }),
    }),
  );
  await page.route(`**/api/v1/documents/${documentId}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(document),
    }),
  );
  await page.route("**/api/v1/users", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        items: [
          {
            id: "00000000-0000-4000-8000-000000000001",
            displayName: "demoauthor",
          },
        ],
      }),
    }),
  );
  await page.route("**/api/v1/editorial-guides", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        items: [
          {
            id: "10000000-0000-4000-8000-000000000001",
            title: "NucleusB editorial style",
            currentVersion: 1,
          },
        ],
      }),
    }),
  );
  await page.route(
    `**/api/v1/documents/${documentId}/ai-drafts`,
    async (route) => {
      draftCreationCount++;
      draftCreated = true;
      expect(route.request().postDataJSON()).toEqual({
        assignedTo: "00000000-0000-4000-8000-000000000001",
        guideId: "10000000-0000-4000-8000-000000000001",
      });
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          document,
          draft: {
            draftId: "draft_T8VQN2S4WY",
            to: "demoauthor",
            subject: "Edit Seed germination protocol with AI",
            instructions: "Review and improve this existing document.",
            document: {
              id: documentId,
              title: document.title,
              documentType: document.documentType,
            },
            guide: {
              id: "10000000-0000-4000-8000-000000000001",
              title: "NucleusB editorial style",
              version: 1,
            },
            expiresAt: "2026-09-11T18:00:00.000Z",
            draftUrl:
              "http://localhost:5183/editorial-drafts/open/opaque-example-token",
          },
        }),
      });
    },
  );

  // Cache the library before creating a draft, then return without uploading.
  await page.goto("/documents");
  await expect(
    page.getByRole("link", { name: "Seed germination protocol", exact: true }),
  ).toBeVisible();
  await page.goto(`/documents/${documentId}`);
  await expect(page.getByText(/Owner demoreviewer/)).toBeVisible();
  await page.getByRole("button", { name: "Edit document" }).click();
  await page.getByRole("link", { name: "AI-assisted edit" }).click();
  await expect(page).toHaveURL(
    `/documents/${documentId}/ai?draft=draft_T8VQN2S4WY`,
  );
  const mcpSection = page.getByRole("region", {
    name: "Use automated AI agent communication (MCP)",
  });
  await expect(mcpSection).toBeVisible();
  await expect(page.getByText("Draft ID:", { exact: true })).toHaveCount(0);
  await expect(mcpSection.locator("code")).toContainText("draft_T8VQN2S4WY");
  await expect(
    page.getByRole("button", { name: "Create AI edit draft" }),
  ).toHaveCount(0);
  expect(draftCreationCount).toBe(1);
  await page.getByRole("link", { name: /Back to document/ }).click();
  await page.goto(`/documents/${documentId}/ai?draft=draft_T8VQN2S4WY`);
  await expect(
    page.getByRole("link", { name: "Open draft preview" }),
  ).toHaveAttribute("href", "/editorial-drafts/draft_T8VQN2S4WY/preview");
  expect(draftCreationCount).toBe(1);
  await page.getByRole("link", { name: /Back to document/ }).click();
  await page.getByRole("link", { name: "← Home", exact: true }).click();
  await expect(page).toHaveURL("/");
  await expect(
    page.getByRole("heading", { name: "Home", exact: true }),
  ).toBeVisible();
  const work = page.getByRole("region", { name: "Continue your work" });
  const documentLink = work.getByRole("link", {
    name: "Seed germination protocol",
    exact: true,
  });
  await expect(documentLink).toBeVisible();
  await expect(
    page.getByText("No pending drafts", { exact: true }),
  ).toHaveCount(0);
  await documentLink.click();
  await page.getByRole("button", { name: "Edit document" }).click();
  await page.getByRole("link", { name: "AI-assisted edit" }).click();
  await expect(
    page.getByRole("link", {
      name: "Help setting up your AI agent connection",
    }),
  ).toBeVisible();
  await expect(page.locator("details.agent-workflow")).toHaveCount(0);
  await page.evaluate(() => {
    const key = "nucb.local-state";
    const state = JSON.parse(localStorage.getItem(key) ?? '{"version":1}');
    localStorage.setItem(
      key,
      JSON.stringify({ ...state, aiAgentWorkflow: { mcpExpanded: false } }),
    );
  });
  await page.reload();
  await expect(
    mcpSection.getByRole("button", { name: "Copy MCP prompt" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Open draft preview" }),
  ).toHaveAttribute("href", "/editorial-drafts/draft_T8VQN2S4WY/preview");
  await page
    .getByRole("link", { name: "Manual agent sync", exact: true })
    .click();
  await expect(page).toHaveURL(
    "/editorial-drafts/draft_T8VQN2S4WY/manual-agent-sync",
  );
  const contextEndpoint =
    "**/api/v1/editorial-drafts/draft_T8VQN2S4WY/ai-context";
  let uploadAttempts = 0;
  await page.route(contextEndpoint, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        contentType: "application/zip",
        body: Buffer.from("test archive"),
      });
      return;
    }
    uploadAttempts++;
    expect(route.request().headers()["content-type"]).toContain(
      "multipart/form-data; boundary=",
    );
    expect(route.request().postDataBuffer()!.toString()).toContain(
      'filename="document.md"',
    );
    expect(route.request().postDataBuffer()!.toString()).toContain(
      "Edited offline.",
    );
    await route.fulfill(
      uploadAttempts === 1
        ? {
            status: 400,
            contentType: "application/problem+json",
            body: JSON.stringify({
              detail: "Attach the referenced asset",
              code: "ASSET_REFERENCE_MISSING",
            }),
          }
        : {
            contentType: "application/json",
            body: JSON.stringify({ status: "submitted", warnings: [] }),
          },
    );
  });
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download AI Context" }).click();
  expect((await downloadPromise).suggestedFilename()).toBe(
    "draft_T8VQN2S4WY-ai-context.zip",
  );
  await page
    .getByRole("button", { name: "Upload AI Context", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Upload AI context" });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Submit", exact: true }),
  ).toBeDisabled();
  await dialog.getByLabel("AI context files").setInputFiles([
    {
      name: "document.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# Seed germination protocol\n\nEdited offline."),
    },
    {
      name: "plot.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from("<svg/>"),
    },
  ]);
  await expect(dialog.getByText("2 files selected")).toBeVisible();
  await dialog.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Attach the referenced asset",
  );
  await dialog.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByText(
      "AI context uploaded. Open the draft preview to review your changes.",
      { exact: true },
    ),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Upload AI Context", exact: true })
    .click();
  await expect(
    dialog.getByRole("button", { name: "Submit", exact: true }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

  await page.reload();
  await expect(
    page.getByRole("button", { name: "Download AI Context" }),
  ).toBeVisible();
  await page.goBack();
  await expect(
    mcpSection.getByRole("button", { name: "Copy MCP prompt" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Manual agent sync", exact: true }),
  ).toBeVisible();
  expect(draftCreationCount).toBe(2);
  expect(draftResumeCount).toBeGreaterThanOrEqual(2);

  // An unavailable draft stays an error rather than creating a replacement.
  await page.route("**/api/v1/editorial-drafts/draft_T8VQN2S4WY", (route) =>
    route.fulfill({
      status: 404,
      contentType: "application/problem+json",
      body: JSON.stringify({ detail: "Draft not found", code: "NOT_FOUND" }),
    }),
  );
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Draft not found");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("alert")).toContainText("Draft not found");
  expect(draftCreationCount).toBe(2);
});

test("creates a contributor proposal from the shared draft without publishing", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page, {
    documentId,
    owner: false,
    content: document.contentMyst,
  });
  await page.goto(`/documents/${documentId}/edit`);
  await expect(
    page.getByRole("button", { name: "Change document type", exact: true }),
  ).toHaveCount(0);
  await page
    .getByLabel("MyST source")
    .fill("# Protocol\n\nA contributor's changes.\n");
  await page
    .getByRole("button", { name: "Propose to owner", exact: true })
    .click();
  await expect(
    page.getByText("Sent to the owner as a change proposal."),
  ).toBeVisible();
  expect(state.published).toBe(document.contentMyst);
});

test("shows proposed changes and Review only to the document author", async ({
  page,
}) => {
  await page.route(`**/api/v1/documents/${documentId}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ ...document, canEditDirectly: true }),
    }),
  );
  await page.route(`**/api/v1/documents/${documentId}/comments**`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ items: [] }),
    }),
  );
  await page.route(`**/api/v1/documents/${documentId}/proposals**`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        items: [
          {
            id: proposalId,
            documentId,
            baseRevision: 3,
            summary: "Clarify the protocol",
            status: "open",
            proposer: "demoreviewer",
            createdAt: "2026-09-14T12:00:00.000Z",
            linesAdded: 1,
            linesDeleted: 0,
            hunkCount: 1,
            remainingCount: 1,
            currentRevision: 3,
            hasCollisions: false,
            hasReviewDraft: false,
            rowVersion: 1,
          },
        ],
        nextCursor: null,
      }),
    }),
  );

  await page.goto(`/documents/${documentId}`);

  await expect(page.getByLabel("Proposed changes")).toContainText(
    "demoreviewer made a proposal",
  );
  await expect(page.getByRole("link", { name: "Review" })).toHaveAttribute(
    "href",
    `/documents/${documentId}/proposals/${proposalId}/review`,
  );
});

test("shows proposed changes for a style guide to any signed-in user", async ({
  page,
}) => {
  await page.route(`**/api/v1/documents/${documentId}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ...document,
        documentType: "document_spec",
        canEditDirectly: false,
      }),
    }),
  );
  await page.route(`**/api/v1/documents/${documentId}/comments**`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ items: [] }),
    }),
  );
  await page.route(`**/api/v1/documents/${documentId}/proposals**`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        items: [
          {
            id: proposalId,
            documentId,
            baseRevision: 3,
            summary: "Clarify the style guide",
            status: "open",
            proposer: "demoreviewer",
            createdAt: "2026-09-14T12:00:00.000Z",
            linesAdded: 1,
            linesDeleted: 0,
            hunkCount: 1,
            remainingCount: 1,
            currentRevision: 3,
            hasCollisions: false,
            hasReviewDraft: false,
            rowVersion: 1,
          },
        ],
        nextCursor: null,
      }),
    }),
  );

  await page.goto(`/documents/${documentId}`);

  await expect(page.getByLabel("Proposed changes")).toContainText(
    "demoreviewer made a proposal",
  );
  await expect(page.getByRole("link", { name: "Review" })).toHaveAttribute(
    "href",
    `/documents/${documentId}/proposals/${proposalId}/review`,
  );
});

test("restores Recently changed from a legacy URL and keeps it off after reload", async ({
  page,
}) => {
  await page.goto("/documents?view=recent");
  await expect(page).toHaveURL("/?view=recent");
  const recent = page.getByRole("button", { name: "Recently changed" });
  await expect(recent).toHaveAttribute("aria-pressed", "true");
  await recent.click();
  await expect(page).toHaveURL("/?view=all-documents");
  await page.reload();
  await page.getByRole("button", { name: "Search filters" }).click();
  await expect(recent).toHaveAttribute("aria-pressed", "false");
});

test("synchronizes independently scrolling panes using source locations", async ({
  page,
}) => {
  const contentMyst = Array.from({ length: 35 }, (_, index) => {
    const number = index + 1;
    return `## Section ${number}\n\nParagraph ${number}: ${"A long paragraph with **formatted text** and wrapped source lines. ".repeat(10)}\n\n<!-- Hidden source content\nthat takes up space\nonly in the editor.\n-->\n\n\`\`\`js\nconst section = ${number};\nconsole.log(section);\n\`\`\`\n`;
  }).join("\n");
  await page.route(`**/api/v1/documents/${documentId}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ ...document, contentMyst, canEditDirectly: true }),
    }),
  );
  await mockWorkingDraft(page, { documentId, content: contentMyst });
  await page.goto(`/documents/${documentId}/edit`);
  const source = page.getByLabel("MyST source");
  const sourceScroller = page.locator(".editor-pane .cm-scroller");
  const preview = page.getByLabel("Scrollable MyST preview", { exact: true });
  await expect(preview.locator("h2#section-1")).toBeVisible();
  for (const pane of [sourceScroller, preview]) {
    expect(
      await pane.evaluate(
        (element) => element.scrollHeight > element.clientHeight,
      ),
    ).toBe(true);
  }
  await source.focus();
  await sourceScroller.hover();
  await page.mouse.wheel(0, 1500);
  await expect
    .poll(() => preview.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);

  // Put a visible source heading at the top; its rendered heading should align,
  // despite hidden comments and different paragraph/code block heights.
  const section = await sourceScroller.evaluate((element) => {
    const top = element.getBoundingClientRect().top;
    const heading = Array.from(
      element.querySelectorAll<HTMLElement>(".cm-line"),
    ).find(
      (line) =>
        line.textContent?.startsWith("## Section ") &&
        line.getBoundingClientRect().top >= top,
    );
    if (!heading) throw new Error("No visible source heading");
    element.scrollTop += heading.getBoundingClientRect().top - top;
    return heading.textContent!.slice(3);
  });
  const previewHeading = preview.locator(
    `h2#${section.toLowerCase().replaceAll(" ", "-")}`,
  );
  await expect
    .poll(() =>
      previewHeading.evaluate((heading) =>
        Math.abs(
          heading.getBoundingClientRect().top -
            heading.closest(".preview-content")!.getBoundingClientRect().top,
        ),
      ),
    )
    .toBeLessThan(25);

  // Scrolling the preview takes precedence even while the editor retains focus.
  await preview.hover();
  const previousPreviewTop = await preview.evaluate(
    (element) => element.scrollTop,
  );
  await page.mouse.wheel(0, 1000);
  await expect
    .poll(() => preview.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(previousPreviewTop + 900);
  const reverseSection = await preview.evaluate((element) => {
    const top = element.getBoundingClientRect().top;
    const heading = Array.from(element.querySelectorAll("h2")).find(
      (node) =>
        node.getBoundingClientRect().top >= top &&
        node.getBoundingClientRect().top < top + element.clientHeight,
    );
    if (!heading) throw new Error("No visible preview heading");
    element.scrollTop += heading.getBoundingClientRect().top - top;
    return `## Section ${heading.id.slice("section-".length)}`;
  });
  await expect(source).toBeFocused();
  await expect
    .poll(() =>
      sourceScroller.evaluate((element, text) => {
        const heading = Array.from(element.querySelectorAll(".cm-line")).find(
          (line) => line.textContent === text,
        );
        return heading
          ? Math.abs(
              heading.getBoundingClientRect().top -
                element.getBoundingClientRect().top,
            )
          : Infinity;
      }, reverseSection),
    )
    .toBeLessThan(25);

  const pageScroll = await page.evaluate(() => window.scrollY);
  await preview.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect
    .poll(() =>
      sourceScroller.evaluate(
        (element) =>
          element.scrollHeight - element.clientHeight - element.scrollTop,
      ),
    )
    .toBeLessThan(2);
  expect(await page.evaluate(() => window.scrollY)).toBe(pageScroll);
  await preview.evaluate((element) => {
    element.scrollTop = 0;
  });
  await expect
    .poll(() => sourceScroller.evaluate((element) => element.scrollTop))
    .toBeLessThan(2);
});

test("resizes the source and preview panes without losing content", async ({
  page,
}) => {
  await page.route(`**/api/v1/documents/${documentId}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ ...document, canEditDirectly: true }),
    }),
  );
  await mockWorkingDraft(page, { documentId, content: document.contentMyst });
  await page.goto(`/documents/${documentId}/edit`);
  const divider = page.getByRole("separator", {
    name: "Resize source and preview panes",
  });
  await expect(divider).toHaveAttribute("aria-valuenow", "50");
  await divider.scrollIntoViewIfNeeded();
  const sourcePane = page.locator(".editor-pane");
  const preview = page.getByRole("region", { name: "Rendered MyST preview" });
  const initialSource = await sourcePane.boundingBox();
  const initialPreview = await preview.boundingBox();
  const grip = await divider.boundingBox();
  const x = grip!.x + grip!.width / 2;
  const y = grip!.y + grip!.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 150, y, { steps: 5 });
  await page.mouse.up();

  expect((await sourcePane.boundingBox())!.width).toBeGreaterThan(
    initialSource!.width + 140,
  );
  expect((await preview.boundingBox())!.width).toBeLessThan(
    initialPreview!.width - 140,
  );
  await expect(page.getByLabel("MyST source")).toContainText("two");
  await expect(preview.locator("p")).toHaveText("one\ntwo");

  await divider.press("Home");
  await expect(divider).toHaveAttribute("aria-valuenow", "20");
  await divider.press("ArrowLeft");
  await expect(divider).toHaveAttribute("aria-valuenow", "20");
  await divider.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", "25");
  await divider.press("End");
  await expect(divider).toHaveAttribute("aria-valuenow", "80");
  await divider.dblclick();
  await expect(divider).toHaveAttribute("aria-valuenow", "50");

  await page.setViewportSize({ width: 600, height: 900 });
  await expect(divider).toBeHidden();
  const compactSource = await sourcePane.boundingBox();
  const layout = page.getByRole("group", { name: "Editor layout" });
  await expect(layout).toBeVisible();
  await expect(preview).toBeHidden();
  await layout.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(sourcePane).toBeHidden();
  await expect(preview.locator("p")).toHaveText("one\ntwo");
  expect((await preview.boundingBox())!.width).toBeCloseTo(
    compactSource!.width,
    0,
  );
  await layout.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.getByLabel("MyST source")).toContainText("two");
});

test("keeps the preview stable while typing and renders after a pause", async ({
  page,
}) => {
  await page.route(`**/api/v1/documents/${documentId}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ ...document, canEditDirectly: true }),
    }),
  );
  await mockWorkingDraft(page, { documentId, content: document.contentMyst });
  await page.goto(`/documents/${documentId}/edit`);
  const preview = page.getByRole("region", { name: "Rendered MyST preview" });
  const paragraph = preview.locator(".prose p");
  await expect(paragraph).toHaveText("one\ntwo");

  await page.clock.install({ time: new Date("2026-10-08T12:00:00Z") });
  await page.clock.pauseAt(new Date("2026-10-08T12:00:01Z"));
  const initialParagraph = await paragraph.elementHandle();
  const source = page.getByLabel("MyST source");
  await source.fill("# Protocol\n\nFirst edit");
  await page.clock.runFor(150);
  await source.fill("# Protocol\n\nLatest edit");
  await page.clock.runFor(249);

  await expect(source).toContainText("Latest edit");
  await expect(paragraph).toHaveText("one\ntwo");
  expect(await initialParagraph!.evaluate((node) => node.isConnected)).toBe(
    true,
  );

  await page.clock.runFor(1);
  await expect(paragraph).toHaveText("Latest edit");
});

test("changes document visibility from both pages without saving draft content", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page, {
    documentId,
    content: document.contentMyst,
    hasWork: false,
  });
  const path = `/documents/${documentId}`;
  const visibility = page.getByRole("switch", { name: "Public", exact: true });
  await page.goto(path);
  await expect(visibility).toHaveAttribute("aria-checked", "false");
  await visibility.click();
  await expect(visibility).toHaveAttribute("aria-checked", "true");
  expect(state.isPublic).toBe(true);

  await page.goto(`/editorial-drafts/${workingDraftId}/preview`);
  await expect(visibility).toHaveAttribute("aria-checked", "true");

  await page.goto(`${path}/edit`);
  await expect(visibility).toHaveAttribute("aria-checked", "true");
  const source = page.getByLabel("MyST source");
  await source.fill("# Protocol\n\nUnsaved changes");
  await visibility.click();
  await expect(visibility).toHaveAttribute("aria-checked", "false");
  await expect(source).toContainText("Unsaved changes");
  expect(state.isPublic).toBe(false);
  expect(state.saves).toHaveLength(0);
  expect(state.publications).toHaveLength(0);
});

test("keeps document type fixed while editing", async ({ page }) => {
  await mockWorkingDraft(page, { documentId, content: document.contentMyst });
  await page.goto(`/documents/${documentId}/edit`);
  await expect(page.getByLabel("MyST source")).toContainText("two");
  await expect(
    page.getByRole("button", { name: "Change document type", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "History", exact: true }),
  ).toBeVisible();
});

test("publishes an owner's shared draft without a separate review step", async ({
  page,
}) => {
  const state = await mockWorkingDraft(page, {
    documentId,
    content: document.contentMyst,
  });
  await page.goto(`/documents/${documentId}/edit`);
  await page.getByLabel("MyST source").fill("# Protocol\n\nOwner change.\n");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.locator(".document-body")).toContainText("Owner change.");
  expect(state.publications).toHaveLength(1);
  await expect(
    page.getByRole("button", { name: "Propose change" }),
  ).toHaveCount(0);
});

test("reviews each hunk, autosaves, and publishes", async ({ page }) => {
  let draftRowVersion = 1;
  const proposal = {
    id: proposalId,
    documentId,
    baseRevision: 3,
    summary: "Add the third step",
    status: "open",
    proposer: "demoauthor",
    createdAt: "2026-08-27T12:00:00.000Z",
    linesAdded: 1,
    linesDeleted: 0,
    hunkCount: 1,
    remainingCount: 1,
    currentRevision: 3,
    hasCollisions: false,
    hasReviewDraft: true,
    rowVersion: 1,
  };
  await page.route(
    `**/api/v1/documents/${documentId}/proposals?status=open&limit=100`,
    (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ items: [] }),
      }),
  );
  await page.route(
    `**/api/v1/documents/${documentId}/proposals/${proposalId}/review`,
    async (route) => {
      if (route.request().method() === "PATCH") {
        expect(route.request().postDataJSON()).toMatchObject({
          dispositions: { "hunk-1": "accepted" },
          rowVersion: 1,
        });
        draftRowVersion = 2;
        await route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            rowVersion: 2,
            updatedAt: new Date().toISOString(),
          }),
        });
        return;
      }
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          proposal,
          proposedTitle: document.title,
          reviewBaseRevision: 3,
          reviewBaseTitle: document.title,
          workingTitle: document.title,
          workingContentMyst: "# Protocol\n\none\ntwo\nthree\n",
          hunks: [
            {
              id: "hunk-1",
              start: 4,
              kind: "content",
              summary: "three",
              base: "",
              proposed: "three\n",
              current: "",
              disposition: "pending",
              collisionId: null,
            },
          ],
          lines: [
            {
              kind: "addition",
              value: "three",
              oldLine: null,
              newLine: 5,
              hunkId: "hunk-1",
            },
          ],
          collisions: [],
          dispositions: { "hunk-1": "pending" },
          collisionResolutions: {},
          draftRowVersion: 1,
          proposalRowVersion: 1,
          publishable: true,
          diagnostics: [],
          supportProfile: "biotic-myst-v1",
          saved: true,
        }),
      });
    },
  );
  await page.route(
    `**/api/v1/documents/${documentId}/proposals/${proposalId}/publish`,
    async (route) => {
      expect(route.request().postDataJSON()).toEqual({
        proposalRowVersion: 1,
        draftRowVersion,
      });
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ status: "accepted", appliedRevision: 4 }),
      });
    },
  );
  await page.route(`**/api/v1/documents/${documentId}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(document),
    }),
  );
  await page.route(`**/api/v1/documents/${documentId}/comments**`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ items: [] }),
    }),
  );
  await page.goto(`/documents/${documentId}/proposals/${proposalId}/review`);
  const autosave = page.waitForRequest(
    (request) =>
      request.method() === "PATCH" && request.url().endsWith("/review"),
  );
  await page.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Accept", exact: true }),
  ).toHaveCount(0);
  await autosave;
  await expect(page.getByText("Review saved")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Publish", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page).toHaveURL(`/documents/${documentId}`);
});

for (const hasCollision of [false, true])
  test(`accepts all remaining changes with undo and autosave${hasCollision ? " while preserving unresolved collisions" : " before publishing"}`, async ({
    page,
  }) => {
    const contentMyst =
      "# Revised protocol\n\nUpdated first step.\n\nKept current text.\n\nReviewer wording.\n\nAlready present.\n\nUpdated last step.\n\nCurrent overlapping text.\n";
    const hunks = [
      {
        id: "title",
        start: 0,
        kind: "title",
        current: "# Protocol\n",
        proposed: "# Revised protocol\n",
        disposition: "pending",
      },
      {
        id: "first",
        start: 2,
        current: "First step.\n",
        proposed: "Updated first step.\n",
        disposition: "pending",
      },
      {
        id: "rejected",
        start: 4,
        current: "Kept current text.\n",
        proposed: "Rejected wording.\n",
        disposition: "rejected",
      },
      {
        id: "edited",
        start: 6,
        current: "Original wording.\n",
        proposed: "Suggested wording.\n",
        disposition: "edited",
      },
      {
        id: "present",
        start: 8,
        current: "Already present.\n",
        proposed: "Already present.\n",
        disposition: "already_present",
      },
      {
        id: "last",
        start: 10,
        current: "Last step.\n",
        proposed: "Updated last step.\n",
        disposition: "pending",
      },
      ...(hasCollision
        ? [
            {
              id: "overlap",
              start: 12,
              current: "Current overlapping text.\n",
              proposed: "Proposed overlapping text.\n",
              disposition: "pending",
              collisionId: "collision",
            },
          ]
        : []),
    ].map((hunk) => ({
      kind: "content",
      collisionId: null,
      ...hunk,
      summary: hunk.id,
      base: hunk.current,
    }));
    const initialDispositions = Object.fromEntries(
      hunks.map((hunk) => [hunk.id, hunk.disposition]),
    );
    const acceptedDispositions = {
      ...initialDispositions,
      title: "accepted",
      first: "accepted",
      last: "accepted",
    };
    const collisionResolutions = hasCollision ? { collision: "" } : {};
    const saves: Record<string, unknown>[] = [];
    let publishes = 0;
    await page.route(
      `**/api/v1/documents/${documentId}/proposals/${proposalId}/review`,
      async (route) => {
        if (route.request().method() === "PATCH") {
          saves.push(route.request().postDataJSON());
          return route.fulfill({ json: { rowVersion: saves.length + 1 } });
        }
        return route.fulfill({
          json: {
            proposal: { proposer: "demoauthor", baseRevision: 3 },
            reviewBaseRevision: 3,
            workingContentMyst: contentMyst,
            hunks,
            collisions: hasCollision
              ? [
                  {
                    id: "collision",
                    kind: "content",
                    original: "Original overlapping text.\n",
                    current: "Current overlapping text.\n",
                    proposed: "Proposed overlapping text.\n",
                    hunkIds: ["overlap"],
                    resolution: null,
                  },
                ]
              : [],
            dispositions: initialDispositions,
            collisionResolutions,
            draftRowVersion: 1,
            proposalRowVersion: 1,
          },
        });
      },
    );
    await page.route(
      `**/api/v1/documents/${documentId}/proposals/${proposalId}/publish`,
      (route) => {
        publishes++;
        return route.fulfill({ json: { status: "accepted" } });
      },
    );
    await page.goto(`/documents/${documentId}/proposals/${proposalId}/review`);
    const acceptAll = page.getByRole("button", {
      name: "Accept all",
      exact: true,
    });
    const publish = page.getByRole("button", {
      name: "Publish",
      exact: true,
    });
    const progress = page.getByRole("heading", { name: /changes reviewed/ });
    await expect(page.getByLabel("Review proposed MyST changes")).toBeVisible();
    await expect(progress).toHaveText(`3 of ${hunks.length} changes reviewed`);
    await acceptAll.click();
    await expect(acceptAll).toBeDisabled();
    await expect(progress).toHaveText(`6 of ${hunks.length} changes reviewed`);
    await expect(
      page
        .locator(".markdown-merge-editor")
        .getByRole("button", { name: "Accept", exact: true }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(acceptAll).toBeEnabled();
    await expect(progress).toHaveText(`3 of ${hunks.length} changes reviewed`);
    await page.getByRole("button", { name: "Redo", exact: true }).click();
    await expect(acceptAll).toBeDisabled();
    await expect
      .poll(() => saves.at(-1)?.dispositions)
      .toEqual(acceptedDispositions);
    expect(saves.at(-1)).toMatchObject({
      contentMyst,
      collisionResolutions,
      reviewerEdits: [],
    });
    expect(publishes).toBe(0);
    if (hasCollision) {
      await expect(publish).toBeDisabled();
      await expect(
        page.getByRole("button", { name: "Use proposed", exact: true }),
      ).toBeVisible();
    } else {
      await expect(publish).toBeEnabled();
      await publish.click();
      await expect(page).toHaveURL(`/documents/${documentId}`);
      expect(publishes).toBe(1);
    }
  });

test("defaults to Recently changed when a legacy type was saved", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "nucb.local-state",
      JSON.stringify({
        version: 1,
        documentLibrary: { activeSection: "protocol" },
      }),
    );
  });
  await page.goto("/documents");
  await expect(page).toHaveURL("/");
  await expect(page.getByText("Seed germination protocol")).toBeVisible();
  await page.getByRole("button", { name: "Search filters" }).click();
  await expect(
    page.getByRole("button", { name: "Recently changed" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("combobox", { name: "By type" })).toHaveValue("");
});

test("shows the current legacy type while editing without a type-change control", async ({
  page,
}) => {
  await page.route(`**/api/v1/documents/${documentId}`, (route) =>
    route.fulfill({
      json: { ...document, documentType: "protocol", canEditDirectly: true },
    }),
  );
  await page.route(`**/api/v1/documents/${documentId}/revisions`, (route) =>
    route.fulfill({ json: { items: [] } }),
  );
  const state = await mockWorkingDraft(page, {
    documentId,
    content: document.contentMyst,
  });
  state.documentType = "protocol";
  await page.goto(`/documents/${documentId}/edit`);
  await expect(page.getByLabel("MyST source")).toContainText("two");
  await expect(page.locator(".document-header-metadata")).toContainText(
    "Protocol",
  );
  await expect(
    page.getByRole("button", { name: "Change document type", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel("MyST source")).toContainText("# Protocol");
});
