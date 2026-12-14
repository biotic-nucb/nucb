import { expect, test, type Page } from "@playwright/test";

const owner = {
  userId: "00000000-0000-4000-8000-000000000001",
  displayName: "Original owner",
};
const coowner = {
  userId: "00000000-0000-4000-8000-000000000002",
  displayName: "Co-owner",
};
const documentId = "doc_XRM845WSDE";
const invitation = {
  id: "00000000-0000-4000-8000-000000000003",
  documentId,
  documentTitle: "Shared component",
  inviter: owner,
  invitee: coowner,
  createdAt: "2026-10-27T12:00:00.000Z",
  acceptedAt: null,
};
async function setup(page: Page, asOwner: boolean) {
  const state = {
    invited: !asOwner,
    accepted: false,
    inviteUserId: "",
    searches: [] as string[],
    failSearch: false,
    acceptanceCount: 0,
    failInvite: false,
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
    if (path === "/ownership-invitations")
      return route.fulfill({
        json: { items: !asOwner && !state.accepted ? [invitation] : [] },
      });
    if (path === `/ownership-invitations/${invitation.id}/accept`) {
      state.accepted = true;
      state.acceptanceCount++;
      return route.fulfill({
        json: { ...invitation, acceptedAt: new Date().toISOString() },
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
      const found = /co|example/i.test(q) && !state.invited;
      return route.fulfill({ json: { items: found ? [coowner] : [] } });
    }
    if (path === `/documents/${documentId}/owners/invitations`) {
      state.inviteUserId = request.postDataJSON().userId;
      if (state.failInvite)
        return route.fulfill({
          status: 404,
          json: { detail: "This registered account is unavailable" },
        });
      state.invited = true;
      return route.fulfill({ status: 201, json: invitation });
    }
    if (path === `/documents/${documentId}/owners`)
      return route.fulfill({
        json: {
          owners: state.accepted ? [owner, coowner] : [owner],
          invitations: state.invited && !state.accepted ? [invitation] : [],
        },
      });
    if (path === `/documents/${documentId}`)
      return route.fulfill({
        json: {
          id: documentId,
          slug: "shared-component",
          title: "Shared component",
          owner: state.accepted ? "Original owner, Co-owner" : "Original owner",
          owners: state.accepted ? [owner, coowner] : [owner],
          documentType: "component",
          contentMyst: "# Shared component\n\nPublished text.\n",
          currentVersion: 1,
          updatedAt: "2026-10-27T12:00:00.000Z",
          createdAt: "2026-10-27T12:00:00.000Z",
          canEditDirectly: asOwner || state.accepted,
        },
      });
    if (path.endsWith("/saved-edits"))
      return route.fulfill({ json: { savedEdits: null } });
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  return state;
}

test("owners invite registered users and see pending invitations and useful errors", async ({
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
    .getByRole("combobox", { name: "Invite a collaborator" })
    .fill("co");
  await ownership
    .getByRole("option", { name: "Co-owner", exact: true })
    .click();
  await ownership.getByRole("button", { name: "Invite" }).click();
  await expect(ownership.getByRole("status")).toContainText(
    "Ownership begins when they accept",
  );
  expect(state.inviteUserId).toBe(coowner.userId);
  await expect(
    ownership.getByRole("heading", { name: "Pending invitations" }),
  ).toBeVisible();
  await expect(
    ownership.getByText("Co-owner — invited by Original owner"),
  ).toBeVisible();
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
  state.failInvite = true;
  state.invited = false;
  await ownership
    .getByRole("combobox", { name: "Invite a collaborator" })
    .fill("coowner@example.com");
  await ownership
    .getByRole("option", { name: "Co-owner", exact: true })
    .click();
  await ownership.getByRole("button", { name: "Invite" }).click();
  await expect(ownership.getByRole("alert")).toContainText(
    "This registered account is unavailable",
  );
});

test("an invited reader accepts on the document and immediately gains equal owner controls", async ({
  page,
}) => {
  const state = await setup(page, false);
  await page.goto(`/documents/${documentId}`);
  await expect(
    page.getByRole("button", { name: "Delete", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Invite", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Accept ownership" }).click();
  await expect(
    page.getByRole("button", { name: "Delete", exact: true }),
  ).toBeVisible();
  const ownership = page.getByRole("complementary", {
    name: "Document ownership",
  });
  await ownership.getByText("Owners", { exact: true }).click();
  await expect(ownership.getByRole("button", { name: "Invite" })).toBeVisible();
  await expect(ownership.getByText("Co-owner", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Accept ownership" }),
  ).toHaveCount(0);
  expect(state.acceptanceCount).toBe(1);
});

test("Home makes invitations discoverable and supports accepting on a narrow screen", async ({
  page,
}) => {
  await setup(page, false);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const invitations = page.getByRole("region", {
    name: "Ownership invitations",
  });
  await expect(
    invitations.getByRole("link", { name: "Shared component" }),
  ).toHaveAttribute("href", `/documents/${documentId}`);
  await page.screenshot({
    path: test.info().outputPath("invitation-mobile.png"),
    fullPage: true,
  });
  await invitations.getByRole("button", { name: "Accept ownership" }).click();
  await expect(invitations).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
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
    name: "Invite a collaborator",
  });
  const invite = ownership.getByRole("button", { name: "Invite" });
  await input.fill("co");
  await expect(
    ownership.getByRole("option", { name: "Co-owner", exact: true }),
  ).toBeVisible();
  await expect(invite).toBeDisabled();
  await input.press("ArrowDown");
  await expect(ownership.getByRole("option", { selected: true })).toHaveText(
    "Co-owner",
  );
  await input.press("Enter");
  await expect(input).toHaveValue("Co-owner");
  await expect(invite).toBeEnabled();
  await input.fill("missing");
  await expect(invite).toBeDisabled();
  await expect(ownership.getByRole("option")).toHaveCount(0);
  await expect(ownership.getByRole("status")).toContainText(
    "No matching users",
  );
  state.failSearch = true;
  await input.fill("failed");
  await expect(ownership.getByRole("status")).toContainText(
    "Couldn’t look up users",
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
  await input.press("Enter");
  await invite.click();
  expect(state.inviteUserId).toBe(coowner.userId);
  await expect(ownership.getByRole("status")).toContainText(
    "Ownership begins when they accept",
  );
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
    name: "Invite a collaborator",
  });
  const oldRequest = page.waitForRequest((request) =>
    request.url().endsWith("/owners/candidates?q=co"),
  );
  await input.fill("co");
  await oldRequest;
  await input.fill("missing");
  finishOld?.();
  await expect(ownership.getByRole("status")).toContainText(
    "No matching users",
  );
  await expect(ownership.getByRole("option")).toHaveCount(0);
  await expect(
    ownership.getByRole("button", { name: "Invite" }),
  ).toBeDisabled();
});
