import { expect, test } from "@playwright/test";

test("enables selection comments live and disables them when the selection is lost", async ({
  page,
}) => {
  const documentId = "doc_XFYR4EV86J";
  const quote = "Select this sentence to leave feedback.";
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { items: [] };
    if (path.endsWith("/auth/me")) {
      response = {
        id: "00000000-0000-4000-8000-000000000001",
        displayName: "demoauthor",
        email: "demoauthor@example.com",
        emailVerified: true,
      };
    } else if (path === `/api/v1/documents/${documentId}`) {
      response = {
        id: documentId,
        title: "Selection feedback",
        slug: "selection-feedback",
        documentType: "protocol",
        owner: "demoauthor",
        contentMyst: `# Selection feedback\n\n${quote}\n`,
        currentVersion: 3,
        createdAt: "2026-10-07T18:00:00.000Z",
        updatedAt: "2026-10-07T18:00:00.000Z",
        canEditDirectly: true,
      };
    }
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(response),
    });
  });

  await page.goto(`/documents/${documentId}`);
  const action = page.getByRole("button", {
    name: "Comment on selection",
    exact: true,
  });
  const paragraph = page.locator(".myst-content p").first();
  await expect(paragraph).toHaveText(quote);
  await expect(action).toBeDisabled();

  const selectParagraph = () =>
    paragraph.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
    });

  await selectParagraph();
  await expect(action).toBeEnabled();
  // Reproduce missing the comment button and clearing the selection.
  await page.locator(".comment-help").click();
  await expect(action).toBeDisabled();
  await expect(page.getByRole("textbox", { name: "Your comment" })).toHaveCount(
    0,
  );

  // Selecting the matching title outside the rendered document is ineligible.
  await page.locator(".document-heading h1").evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
  });
  await expect(action).toBeDisabled();

  await selectParagraph();
  await expect(action).toBeEnabled();
  await action.click();
  const composer = page.getByRole("textbox", { name: "Your comment" });
  await expect(composer).toBeVisible();
  await composer.fill("Please clarify this step.");
  await expect(action).toBeDisabled();
  await expect(composer).toHaveValue("Please clarify this step.");

  const request = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      new URL(request.url()).pathname ===
        `/api/v1/documents/${documentId}/comments`,
  );
  await page.getByRole("button", { name: "Add comment", exact: true }).click();
  expect((await request).postDataJSON()).toMatchObject({
    body: "Please clarify this step.",
    baseRevision: 3,
    anchor: { exactSource: quote, visibleQuote: quote },
  });
});
