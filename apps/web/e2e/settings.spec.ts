import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/auth/me"))
      return route.fulfill({
        json: {
          id: "user",
          displayName: "Contributor",
          email: "user@example.com",
          emailVerified: true,
        },
      });
    if (path.endsWith("/home/work"))
      return route.fulfill({
        json: {
          items: [
            {
              id: "draft_KD6W5K1BB5",
              kind: "draft",
              title: "Draft to finish",
              label: "New document draft",
              documentType: "component",
              reviewStatus: "saved",
              reviewable: true,
              targets: [],
              href: "/editorial-drafts/draft_KD6W5K1BB5/preview",
              updatedAt: "2026-10-24T12:00:00Z",
            },
          ],
          nextCursor: null,
        },
      });
    if (path.endsWith("/comments/pending"))
      return route.fulfill({
        json: {
          items: [
            {
              id: "comment-one",
              documentId: "doc_XRM845WSDE",
              author: "demoauthor",
              body: "Oranges are orange!",
              safeExcerpt: "",
              anchorHealth: "unanchored",
              disposition: "open",
              rowVersion: 1,
              canClose: true,
              createdAt: "2026-10-24T13:00:00Z",
              document: { title: "Oranges", documentType: "component" },
            },
          ],
          nextCursor: null,
        },
      });
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
});

for (const width of [320, 1280])
  test(`settings toggles and persists dark mode at ${width}px`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/work");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const gear = page.getByRole("button", { name: "Settings", exact: true });
    await gear.click();
    const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
    const toggle = dialog.getByRole("switch", { name: "Dark mode" });
    await expect(toggle).toBeFocused();
    await expect(toggle).not.toBeChecked();
    await toggle.press("Space");
    await expect(toggle).toBeChecked();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      "rgb(17, 24, 33)",
    );
    await expect(
      page.getByRole("button", { name: "Sign out", exact: true }),
    ).toHaveCSS("color", "rgb(231, 237, 246)");
    await expect(toggle).toHaveCSS("background-color", "rgb(52, 91, 212)");
    await expect(page.locator(".comment-card")).toHaveCSS(
      "background-color",
      "rgb(45, 32, 54)",
    );
    await expect(page.locator(".document-row")).toHaveCSS(
      "background-color",
      "rgb(27, 36, 50)",
    );
    await expect(
      page.getByRole("button", { name: "Delete draft", exact: true }),
    ).toHaveCSS("color", "rgb(255, 158, 149)");
    await page.screenshot({
      path: `/tmp/biotic-dark-settings-${width}.png`,
      fullPage: true,
      animations: "disabled",
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await toggle.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(gear).toBeFocused();

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await gear.click();
    await expect(toggle).toBeChecked();
    await page.getByRole("heading", { name: "Your work", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await gear.click();
    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

test("theme changes preserve unsaved editor content and style the rendered preview", async ({
  page,
}) => {
  await page.goto("/documents/new");
  await page.getByLabel("Document type").selectOption("component");
  const source = page.getByRole("textbox", {
    name: "MyST source",
    exact: true,
  });
  await source.fill(
    "# Night notes\n\nSome **important** work.\n\n- One item\n\n```python\nprint('hello')\n```\n",
  );
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("switch", { name: "Dark mode" }).click();
  await expect(source).toContainText("Night notes");
  await expect(page.locator(".cm-editor").first()).toHaveCSS(
    "background-color",
    "rgb(27, 36, 50)",
  );
  await expect(page.locator(".myst-content .prose").first()).toHaveCSS(
    "color",
    "rgb(231, 237, 246)",
  );
  await expect(
    page
      .locator(".myst-content")
      .getByRole("heading", { name: /^Night notes/ }),
  ).toBeVisible();
  await expect(source.getByText("python", { exact: true })).toHaveCSS(
    "color",
    "rgb(186, 182, 255)",
  );
  await expect(page.locator(".myst-code-body .hljs-string")).toHaveCSS(
    "color",
    "rgb(140, 219, 173)",
  );
  await page.getByRole("switch", { name: "Dark mode" }).press("Escape");
  await page.screenshot({
    path: "/tmp/biotic-dark-editor.png",
    fullPage: true,
  });
  await source.press("End");
  await source.press("Enter");
  await source.pressSequentially("Still editing.");
  await expect(source).toContainText("Still editing.");
});

test("dark mode works when browser storage is unavailable", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new Error("Storage unavailable");
    };
    Storage.prototype.getItem = () => {
      throw new Error("Storage unavailable");
    };
  });
  await page.goto("/work");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const toggle = page.getByRole("switch", { name: "Dark mode" });
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});
