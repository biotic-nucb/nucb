import { expect, test, type Page } from "@playwright/test";

const owner = {
  userId: "00000000-0000-4000-8000-000000000001",
  displayName: "Original owner",
};
const coowner = {
  userId: "00000000-0000-4000-8000-000000000002",
  displayName: "Co-owner",
};
const groupOwner = {
  groupId: "00000000-0000-4000-8000-000000000004",
  displayName: "Publishing group",
};
const invitedEmail = "guest@unregistered.test";
const guest = {
  userId: "00000000-0000-4000-8000-000000000005",
  displayName: "guest",
};
const documentId = "doc_XRM845WSDE";
async function setup(page: Page, asOwner: boolean) {
  const state = {
    userAdded: false,
    addedUserId: "",
    submittedIdentifier: "",
    groupAdded: false,
    searches: [] as string[],
    failSearch: false,
    failAdd: false,
    invitations: [] as string[],
    guestStatus: "absent" as "absent" | "pending" | "registered",
  };
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    if (path === "/auth/me") {
      const user = asOwner ? owner : coowner;
      return route.fulfill({
        json: {
          id: user.userId,
          displayName: user.displayName,
          email: "current@example.com",
          emailVerified: true,
        },
      });
    }
    if (path === `/documents/${documentId}/owners/candidates`) {
      const q = new URL(request.url()).searchParams.get("q") ?? "";
      state.searches.push(q);
      if (state.failSearch)
        return route.fulfill({
          status: 500,
          json: { detail: "Lookup unavailable" },
        });
      const found = /co|example/i.test(q) && !state.userAdded;
      return route.fulfill({ json: { items: found ? [coowner] : [] } });
    }
    if (
      path === `/documents/${documentId}/owners` &&
      request.method() === "POST"
    ) {
      const target = request.postDataJSON();
      state.addedUserId = target.userId ?? "";
      state.submittedIdentifier = target.identifier ?? "";
      if (
        target.identifier === groupOwner.displayName ||
        target.groupId === groupOwner.groupId
      ) {
        state.groupAdded = true;
        return route.fulfill({
          status: 201,
          json: { kind: "group", owner: groupOwner },
        });
      }
      if (target.identifier === invitedEmail) {
        return route.fulfill({
          status: 409,
          json: {
            detail: "Confirm to invite this email address",
            code: "DOCUMENT_INVITE_REQUIRED",
          },
        });
      }
      if (state.failAdd)
        return route.fulfill({
          status: 404,
          json: { detail: "This registered account is unavailable" },
        });
      state.userAdded = true;
      return route.fulfill({
        status: 201,
        json: { kind: "user", owner: coowner },
      });
    }
    if (path === `/documents/${documentId}/owners/invitations`) {
      state.invitations.push(request.postDataJSON().email);
      state.guestStatus = "pending";
      return route.fulfill({
        json: { kind: "user", owner: { ...guest, pending: true } },
      });
    }
    if (request.method() === "DELETE") {
      if (path === `/documents/${documentId}/owners/users/${coowner.userId}`) {
        state.userAdded = false;
        return route.fulfill({ status: 204 });
      }
      if (
        path === `/documents/${documentId}/owners/groups/${groupOwner.groupId}`
      ) {
        state.groupAdded = false;
        return route.fulfill({ status: 204 });
      }
    }
    const owners = [
      owner,
      ...(state.userAdded ? [coowner] : []),
      ...(state.groupAdded ? [groupOwner] : []),
      ...(state.guestStatus === "absent"
        ? []
        : [
            {
              ...guest,
              ...(state.guestStatus === "pending" ? { pending: true } : {}),
            },
          ]),
    ];
    if (path === `/documents/${documentId}/owners/everyone`)
      return route.fulfill({
        json: {
          items:
            state.groupAdded || state.userAdded ? [coowner, owner] : [owner],
        },
      });
    if (path === `/documents/${documentId}/owners`)
      return route.fulfill({
        json: { owners },
      });
    if (path === `/documents/${documentId}`)
      return route.fulfill({
        json: {
          id: documentId,
          slug: "shared-component",
          title: "Shared component",
          owner: owners.map((entry) => entry.displayName).join(", "),
          owners,
          documentType: "component",
          contentMyst: "# Shared component\n\nPublished text.\n",
          currentVersion: 1,
          updatedAt: "2026-10-27T12:00:00.000Z",
          createdAt: "2026-10-27T12:00:00.000Z",
          canEditDirectly: asOwner || state.userAdded,
        },
      });
    if (path.endsWith("/saved-edits"))
      return route.fulfill({ json: { savedEdits: null } });
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  return state;
}

test("owners grant and revoke direct access and see useful errors", async ({
  page,
}) => {
  const state = await setup(page, true);
  await page.goto(`/documents/${documentId}`);
  const ownership = page.getByRole("complementary", {
    name: "Document ownership",
  });
  await ownership.getByText("Owners", { exact: true }).click();
  await expect(
    ownership.getByText("Original owner", { exact: true }),
  ).toBeVisible();
  await ownership
    .getByRole("combobox", { name: "Add user or group" })
    .fill("co");
  await ownership
    .getByRole("option", { name: "Co-owner", exact: true })
    .click();
  await ownership.getByRole("button", { name: "Add", exact: true }).click();
  await expect(ownership.getByText("Co-owner", { exact: true })).toBeVisible();
  expect(state.addedUserId).toBe(coowner.userId);
  await expect(ownership.getByText("Pending invitations")).toHaveCount(0);
  await expect(ownership.getByText("Invitation sent.")).toHaveCount(0);
  await ownership.getByRole("button", { name: "Remove Co-owner" }).click();
  await expect(ownership.getByText("Co-owner", { exact: true })).toHaveCount(0);
  await expect(page.locator(".document-body")).toContainText("Published text.");
  await page.screenshot({
    path: test.info().outputPath("owners-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: test.info().outputPath("owners-mobile.png"),
    fullPage: true,
  });
  state.failAdd = true;
  await ownership
    .getByRole("combobox", { name: "Add user or group" })
    .fill("coowner@example.com");
  await ownership.getByRole("button", { name: "Add", exact: true }).click();
  await expect(ownership.getByRole("alert")).toContainText(
    "This registered account is unavailable",
  );
  expect(state.submittedIdentifier).toBe("coowner@example.com");
});

test("confirms an unknown email and labels the new owner pending until they register", async ({
  page,
}) => {
  const state = await setup(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/documents/${documentId}`);
  const ownership = page.getByRole("complementary", {
    name: "Document ownership",
  });
  const dialog = page.getByRole("dialog", { name: "Invite a new user?" });
  const add = ownership.getByRole("button", { name: "Add", exact: true });
  await ownership.getByText("Owners", { exact: true }).click();
  await ownership
    .getByRole("combobox", { name: "Add user or group" })
    .fill(invitedEmail);
  await add.click();
  await expect(dialog.getByText(invitedEmail)).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).not.toBeVisible();
  expect(state.invitations).toEqual([]);

  await add.click();
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await expect(dialog).not.toBeVisible();
  const guestRow = ownership.getByRole("listitem").filter({ hasText: "guest" });
  await expect(guestRow).toHaveText(/guest.*Pending/);
  expect(state.invitations).toEqual([invitedEmail]);
  await expect(ownership.getByText("Invitation sent.")).toHaveCount(0);

  state.guestStatus = "registered";
  await page.reload();
  await ownership.getByText("Owners", { exact: true }).click();
  await expect(guestRow).toBeVisible();
  await expect(guestRow.getByText("(Pending)")).toHaveCount(0);
});

test("a newly granted owner gets owner controls when opening the document", async ({
  page,
}) => {
  const state = await setup(page, false);
  await page.goto(`/documents/${documentId}`);
  await expect(
    page.getByRole("button", { name: "Delete", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Add", exact: true }),
  ).toHaveCount(0);
  state.userAdded = true;
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Delete", exact: true }),
  ).toBeVisible();
  const ownership = page.getByRole("complementary", {
    name: "Document ownership",
  });
  await ownership.getByText("Owners", { exact: true }).click();
  await expect(
    ownership.getByRole("button", { name: "Add", exact: true }),
  ).toBeVisible();
  await expect(ownership.getByText("Co-owner", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Accept ownership" }),
  ).toHaveCount(0);
});

test("autocomplete supports keyboard selection, resets a changed selection, and handles no matches and errors", async ({
  page,
}) => {
  const state = await setup(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/documents/${documentId}`);
  const ownership = page.getByRole("complementary", {
    name: "Document ownership",
  });
  await ownership.getByText("Owners", { exact: true }).click();
  const input = ownership.getByRole("combobox", {
    name: "Add user or group",
  });
  const add = ownership.getByRole("button", { name: "Add", exact: true });
  await input.fill("co");
  await expect(
    ownership.getByRole("option", { name: "Co-owner", exact: true }),
  ).toBeVisible();
  await expect(add).toBeEnabled();
  await input.press("ArrowDown");
  await expect(ownership.getByRole("option", { selected: true })).toHaveText(
    "Co-owner",
  );
  await input.press("Enter");
  await expect(input).toHaveValue("Co-owner");
  await expect(add).toBeEnabled();
  await input.fill("missing");
  await expect(add).toBeEnabled();
  await expect(ownership.getByRole("option")).toHaveCount(0);
  await expect(ownership.getByRole("status")).toContainText("No suggestions");
  state.failSearch = true;
  await input.fill("failed");
  await expect(ownership.getByRole("status")).toContainText(
    "Search unavailable",
  );
  state.failSearch = false;
  await input.fill("coowner@example.com");
  await expect(
    ownership.getByRole("option", { name: "Co-owner", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".document-body")).toContainText("Published text.");
  await page.screenshot({
    path: test.info().outputPath("autocomplete-mobile.png"),
    fullPage: true,
  });
  await input.press("Escape");
  await expect(ownership.getByRole("listbox")).toHaveCount(0);
  await input.press("ArrowDown");
  await expect(ownership.getByRole("option", { selected: true })).toHaveText(
    "Co-owner",
  );
  await input.press("Enter");
  await expect(input).toHaveValue("Co-owner");
  await add.click();
  await expect(ownership.getByText("Co-owner", { exact: true })).toBeVisible();
  expect(state.addedUserId).toBe(coowner.userId);
  expect(state.searches).toContain("coowner@example.com");
});

test("autocomplete ignores a delayed result after the search text changes", async ({
  page,
}) => {
  await setup(page, true);
  let finishOld: (() => void) | undefined;
  await page.route(
    `**/api/v1/documents/${documentId}/owners/candidates?q=co`,
    async (route) => {
      await new Promise<void>((resolve) => {
        finishOld = resolve;
      });
      await route.fulfill({ json: { items: [coowner] } }).catch(() => {});
    },
  );
  await page.goto(`/documents/${documentId}`);
  const ownership = page.getByRole("complementary", {
    name: "Document ownership",
  });
  await ownership.getByText("Owners", { exact: true }).click();
  const input = ownership.getByRole("combobox", {
    name: "Add user or group",
  });
  const oldRequest = page.waitForRequest((request) =>
    request.url().endsWith("/owners/candidates?q=co"),
  );
  await input.fill("co");
  await oldRequest;
  await input.fill("missing");
  finishOld?.();
  await expect(ownership.getByRole("status")).toContainText("No suggestions");
  await expect(ownership.getByRole("option")).toHaveCount(0);
  await expect(
    ownership.getByRole("button", { name: "Add", exact: true }),
  ).toBeEnabled();
});

test("adds a typed group and opens the effective owner list", async ({
  page,
}) => {
  const state = await setup(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/documents/${documentId}`);
  const ownership = page.getByRole("complementary", {
    name: "Document ownership",
  });
  await ownership.getByText("Owners", { exact: true }).click();
  await ownership
    .getByRole("combobox", { name: "Add user or group" })
    .fill(groupOwner.displayName);
  await ownership.getByRole("button", { name: "Add", exact: true }).click();
  await expect(
    ownership
      .getByRole("listitem")
      .filter({ hasText: "Publishing group (group)" }),
  ).toBeVisible();
  expect(state.groupAdded).toBe(true);
  await ownership
    .getByRole("list")
    .getByRole("listitem")
    .last()
    .getByRole("link", { name: "See everyone" })
    .click();
  const people = page.getByRole("dialog", {
    name: "Everyone with owner access",
  });
  await expect(people.getByRole("listitem")).toHaveText([
    "Co-owner",
    "Original owner",
  ]);
  await people.getByRole("button", { name: "Close" }).click();
  await expect(people).not.toBeVisible();
  await ownership
    .getByRole("button", { name: "Remove group Publishing group" })
    .click();
  await expect(ownership.getByText("Publishing group")).toHaveCount(0);
});
