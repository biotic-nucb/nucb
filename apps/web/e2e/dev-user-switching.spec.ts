import { expect, test, type Page } from "@playwright/test";

const users = {
  demoauthor: {
    id: "registered-demoauthor",
    displayName: "demoauthor",
    email: "demoauthor@example.com",
    emailVerified: true,
  },
  demoreviewer: {
    id: "registered-demoreviewer",
    displayName: "demoreviewer",
    email: "demoreviewer@example.com",
    emailVerified: true,
  },
};

async function setup(
  page: Page,
  initial: keyof typeof users | null = "demoauthor",
) {
  const state = { current: initial, switches: 0, failSwitch: false };
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1", "");
    if (path === "/auth/dev/users")
      return route.fulfill({
        json: {
          users: Object.entries(users).map(([name, user]) => ({
            name,
            id: user.id,
          })),
        },
      });
    if (path === "/auth/dev/switch") {
      state.switches++;
      if (state.failSwitch)
        return route.fulfill({
          status: 409,
          json: { detail: "Development account unavailable" },
        });
      state.current = route.request().postDataJSON().user;
      return route.fulfill({ json: users[state.current!] });
    }
    if (path === "/auth/me")
      return state.current
        ? route.fulfill({ json: users[state.current] })
        : route.fulfill({
            status: 401,
            json: { title: "Sign in to continue" },
          });
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  return state;
}

test("switches from signed out and back between Demoauthor and Demoreviewer", async ({
  page,
}) => {
  const state = await setup(page, null);
  await page.goto("/login");
  const select = page.getByRole("combobox", { name: "Dev user" });
  await select.selectOption("demoauthor");
  await expect(page).toHaveURL("/");
  await expect(page.locator(".account-summary")).toContainText("demoauthor");
  await select.selectOption("demoreviewer");
  await expect(page.locator(".account-summary")).toContainText("demoreviewer");
  await select.selectOption("demoauthor");
  await expect(page.locator(".account-summary")).toContainText("demoauthor");
  expect(state.switches).toBe(3);
});

test("protects unsaved work and resets editor state after switching", async ({
  page,
}) => {
  const state = await setup(page);
  await page.goto("/documents/new");
  const editor = page.locator(".cm-content");
  await editor.fill("# Demoauthor's unsaved work\n");
  const select = page.getByRole("combobox", { name: "Dev user" });
  page.once("dialog", (dialog) => dialog.dismiss());
  await select.selectOption("demoreviewer");
  await expect(select).toHaveValue("demoauthor");
  await expect(editor).toContainText("Demoauthor's unsaved work");
  expect(state.switches).toBe(0);

  page.once("dialog", (dialog) => dialog.accept());
  await select.selectOption("demoreviewer");
  await expect(page.locator(".account-summary")).toContainText("demoreviewer");
  await expect(editor).toContainText("Begin writing here.");
  await expect(editor).not.toContainText("Demoauthor's unsaved work");
  await expect(page).toHaveURL("/documents/new");
});

test("keeps the current identity on failure and hides when the API disables it", async ({
  page,
}) => {
  const state = await setup(page);
  state.failSwitch = true;
  await page.goto("/documents");
  const select = page.getByRole("combobox", { name: "Dev user" });
  await select.selectOption("demoreviewer");
  await expect(page.getByRole("alert")).toContainText(
    "Development account unavailable",
  );
  await expect(select).toHaveValue("demoauthor");
  await expect(page.locator(".account-summary")).toContainText("demoauthor");

  await page.route("**/api/v1/auth/dev/users", (route) =>
    route.fulfill({ status: 404, json: { title: "Not found" } }),
  );
  await page.reload();
  await expect(page.locator(".account-summary")).toContainText("demoauthor");
  await expect(select).toHaveCount(0);
});
