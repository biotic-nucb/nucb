import { expect, test } from "@playwright/test";

test("shows the staging MCP prompt on an editorial draft", async ({ page }) => {
  await page.route("**/api/v1/auth/me", (route) =>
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
  const mcpUrl = "https://nucb-staging.example/private-beta/mcp";
  await page.route("**/api/v1/editorial-drafts/open/*", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id: "draft_T8VQN2S4WY",
        subject: "Clarify the germination steps",
        instructions: "Preserve the citations.",
        status: "open",
        document: { id: "document-1", title: "Seed germination protocol" },
        guide: { id: "guide-1", title: "Editorial style", version: 1 },
        proposalId: null,
        mcpUrl,
        suggestedPrompt: "Unused by the local prompt generator.",
        grants: [],
      }),
    }),
  );
  await page.goto("/editorial-drafts/open/private-draft-token");
  await expect(
    page.getByRole("link", { name: "Home", exact: true }),
  ).toHaveAttribute("href", "/");
  await expect(
    page.getByRole("heading", {
      name: "Use automated AI agent communication (MCP)",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Start NucleusB Draft using MCP service nucb_stag for draft_T8VQN2S4WY. Please read the shared authoring guidelines and associated style guide, then [YOUR INSTRUCTIONS HERE]",
      { exact: true },
    ),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Help setting up your AI agent connection" })
    .click();
  await expect(page).toHaveURL("/agent-setup");
  await expect(
    page.getByRole("heading", { name: "Set up your agent manually" }),
  ).toBeVisible();
  await expect(
    page.getByText("http://localhost:3000/mcp", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Local NucleusB development is not available in Claude Desktop",
      {
        exact: false,
      },
    ),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.getByRole("link", { name: "← Home", exact: true }).click();
  await expect(page).toHaveURL("/");
  await expect(
    page.getByRole("heading", { name: "Home", exact: true }),
  ).toBeVisible();
});
