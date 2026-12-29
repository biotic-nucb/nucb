import { expect, test } from "@playwright/test";

test.beforeEach(async ({ context }) => {
  await context.route("**/api/v1/**", (route) => {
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
    if (path.endsWith("/auth/email-preferences"))
      return route.fulfill({
        json: { email: "user@example.com", enabled: true },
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
    if (path.endsWith("/home/discussions"))
      return route.fulfill({
        json: {
          items: [
            {
              id: "comment-one",
              documentId: "doc_XRM845WSDE",
              author: "demoauthor",
              excerpt: "Oranges are orange!",
              close: { rowVersion: 1 },
              createdAt: "2026-10-24T13:00:00Z",
              documentTitle: "Oranges",
              href: "/documents/doc_XRM845WSDE#comment-comment-one",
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
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const gear = page.getByRole("link", { name: "Settings", exact: true });
    await gear.click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeVisible();
    const toggle = page.getByRole("switch", { name: "Dark mode" });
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
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(toggle).toBeChecked();

    await page.goto("/");
    await expect(page.locator(".comment-table-row")).toHaveCSS(
      "background-color",
      "rgb(45, 32, 54)",
    );
    await expect(page.locator(".document-table-row")).toHaveCSS(
      "background-color",
      "rgb(27, 36, 50)",
    );
    await expect(
      page.getByRole("button", { name: "Delete draft", exact: true }),
    ).toHaveCSS("color", "rgb(255, 158, 149)");

    await gear.click();
    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

test("changing theme in Settings updates an open editor in another tab", async ({
  page,
  context,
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
  const settings = await context.newPage();
  await settings.goto("/settings");
  await settings.getByRole("switch", { name: "Dark mode" }).click();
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
  await page.goto("/");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const toggle = page.getByRole("switch", { name: "Dark mode" });
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("manages email delivery on the Settings page", async ({ page }) => {
  let enabled = false;
  await page.route("**/api/v1/auth/email-preferences", (route) => {
    if (route.request().method() === "PUT")
      enabled = route.request().postDataJSON().enabled;
    return route.fulfill({ json: { email: "user@example.com", enabled } });
  });
  await page.goto("/");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Manage emails" }),
  ).toBeVisible();
  await expect(page.getByText("user@example.com")).toBeVisible();
  const toggle = page.getByRole("switch", { name: "NucleusB emails" });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  const status = page
    .getByRole("region", { name: "Manage emails" })
    .getByRole("status");
  await expect(status).toHaveText("Emails are on");
  await page.reload();
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(status).toHaveText("Emails are off");
  await page.goto("/manage-emails");
  await expect(page).toHaveURL(/\/settings#emails$/);
  await expect(toggle).not.toBeChecked();
});

test("an email link can unsubscribe without signing in after confirmation", async ({
  page,
}) => {
  const token = "a57da4c5-b11f-4799-ad74-bca54a5fe4f1";
  const requests: unknown[] = [];
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({ status: 401 }),
  );
  await page.route("**/api/v1/auth/unsubscribe", (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await page.goto(`/unsubscribe#token=${token}`);
  const unsubscribe = page.getByRole("button", {
    name: "Unsubscribe",
    exact: true,
  });
  await expect(unsubscribe).toBeVisible();
  expect(requests).toEqual([]);
  await unsubscribe.click();
  await expect(page.getByRole("status")).toContainText("You’re unsubscribed");
  expect(requests).toEqual([{ token }]);
  await page.getByRole("link", { name: "Manage emails" }).click();
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fsettings%23emails$/);
});

test("lists and creates groups from Settings", async ({ page }) => {
  const groups = [{ id: "existing", name: "Existing group" }];
  await page.route("**/api/v1/groups", async (route) => {
    if (route.request().method() === "POST") {
      const group = { id: "new", name: route.request().postDataJSON().name };
      groups.push(group);
      return route.fulfill({ status: 201, json: group });
    }
    return route.fulfill({ json: { items: groups } });
  });
  await page.route("**/api/v1/groups/new", (route) =>
    route.fulfill({
      json: { ...groups[1], canManage: true, users: [], children: [] },
    }),
  );
  await page.goto("/groups");
  await expect(page).toHaveURL(/\/settings#groups$/);
  const section = page.getByRole("region", { name: "Groups", exact: true });
  await expect(
    section.getByRole("link", { name: "Existing group" }),
  ).toHaveAttribute("href", "/groups/existing");
  await section.getByLabel("Group name").fill("New group");
  await section.getByRole("button", { name: "Create group" }).click();
  await expect(page).toHaveURL(/\/groups\/new$/);
  await expect(page.getByRole("heading", { name: "New group" })).toBeVisible();

  await page.getByRole("link", { name: "All groups" }).click();
  await expect(page).toHaveURL(/\/settings#groups$/);
  await expect(section.getByRole("link", { name: "New group" })).toBeVisible();
});

test("unverified accounts can manage email while group controls require verification", async ({
  page,
}) => {
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      json: {
        id: "user",
        displayName: "Contributor",
        email: "user@example.com",
        emailVerified: false,
      },
    }),
  );
  await page.route("**/api/v1/auth/email-preferences", (route) =>
    route.fulfill({ json: { email: "user@example.com", enabled: true } }),
  );
  await page.goto("/settings");
  await expect(
    page.getByRole("switch", { name: "NucleusB emails" }),
  ).toBeChecked();
  await expect(
    page.getByRole("link", { name: "Verify your email" }),
  ).toHaveAttribute("href", "/verify-email");
  await expect(page.getByRole("button", { name: "Create group" })).toHaveCount(
    0,
  );
});
