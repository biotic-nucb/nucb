import { expect, test } from "@playwright/test";

const user = {
  id: "00000000-0000-4000-8000-000000000099",
  displayName: "Ada Lovelace",
  email: "ada@example.com",
  emailVerified: true,
};

test("redirects a signed-out user to login and returns after authentication", async ({
  page,
}) => {
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/problem+json",
      body: JSON.stringify({ title: "Sign in to continue", status: 401 }),
    }),
  );
  await page.route("**/api/v1/auth/login", async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      email: "Ada Lovelace",
      password: "correct horse battery staple",
    });
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(user),
    });
  });
  await page.route("**/api/v1/home/publications?*", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ items: [], nextCursor: null }),
    }),
  );

  await page.goto("/documents");
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  await page.getByLabel("Email address or username").fill("Ada Lovelace");
  await page.getByLabel("Password").fill("correct horse battery staple");
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL("/documents");
  await expect(page.getByText("Ada Lovelace")).toBeVisible();
});

test("creates an account without requiring email verification", async ({
  page,
}) => {
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/problem+json",
      body: JSON.stringify({ title: "Sign in to continue", status: 401 }),
    }),
  );
  await page.route("**/api/v1/auth/signup", async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      displayName: "Ada Lovelace",
      email: "ada@example.com",
      password: "correct horse battery staple",
    });
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(user),
    });
  });
  await page.route("**/api/v1/home/publications?*", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ items: [], nextCursor: null }),
    }),
  );

  await page.goto("/signup");
  await page.getByLabel("Username").fill("Ada Lovelace");
  await page.getByLabel("Email address").fill("ada@example.com");
  await page.getByLabel(/^Password/).fill("correct horse battery staple");
  await page
    .getByLabel("Confirm password")
    .fill("correct horse battery staple");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL("/");
  await expect(page.getByText("Ada Lovelace")).toBeVisible();
});

test("creates an invited account and opens the shared document", async ({
  page,
}) => {
  const id = "doc_XRM845WSDE";
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({ status: 401 }),
  );
  await page.route("**/api/v1/auth/accept-invitation", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      token: "document-signup-token",
      displayName: user.displayName,
      password: "correct horse battery staple",
    });
    return route.fulfill({ json: user });
  });
  await page.route(`**/api/v1/documents/${id}`, (route) =>
    route.fulfill({
      json: {
        id,
        slug: "apples",
        title: "Apples",
        documentType: "component",
        owner: user.displayName,
        owners: [{ userId: user.id, displayName: user.displayName }],
        contentMyst: "# Apples",
        currentVersion: 1,
        canEditDirectly: true,
        updatedAt: "2026-10-24T12:00:00Z",
      },
    }),
  );
  await page.goto(
    `/accept-invitation?token=document-signup-token&document=${id}`,
  );
  await expect(page.getByText("Document invitation")).toBeVisible();
  await page.getByLabel("Username").fill(user.displayName);
  await page.getByLabel(/^Password/).fill("correct horse battery staple");
  await page
    .getByLabel("Confirm password")
    .fill("correct horse battery staple");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(`/documents/${id}`);
});
