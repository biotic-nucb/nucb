import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { prisma } from "../../../packages/database/src/index.js";
import { createSession } from "../../api/src/auth/session.js";

if (process.env.WORKSPACE_LIVE === "1") process.loadEnvFile("../../.env");

test.skip(
  process.env.WORKSPACE_LIVE !== "1",
  "Run with playwright.workspace.config.ts and WORKSPACE_LIVE=1",
);

test("clean-browser collaboration, private viewer assets, stale edits, and authenticated review", async ({
  page,
  browser,
  playwright,
}) => {
  const userId = randomUUID();
  await prisma.user.create({
    data: {
      id: userId,
      displayName: "Workspace browser tester",
      email: `${userId}@test.example`,
      passwordHash: "test",
      emailVerifiedAt: new Date(),
    },
  });
  const session = await createSession(userId);
  const account = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:3000",
    extraHTTPHeaders: { cookie: `nucb_session=${session.rawToken}` },
  });
  await expect
    .poll(
      async () =>
        account
          .get("/health/live")
          .then((response) => response.status())
          .catch(() => 0),
      { timeout: 15_000 },
    )
    .toBe(200);
  let draftId = "";
  try {
    const created = await account.post("/drafts", {
      data: {
        instructions: "Browser collaboration test",
        targets: [{ operation: "create", documentType: "definition" }],
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    draftId = (await created.json()).draftGuid;
    const linkResponse = await account.post(
      `/api/v1/editorial-drafts/${draftId}/workspace-links`,
    );
    expect(linkResponse.ok(), await linkResponse.text()).toBeTruthy();
    const link = await linkResponse.json();
    const requests: string[] = [],
      failures: string[] = [];
    page.on("request", (request) =>
      requests.push(new URL(request.url()).pathname),
    );
    page.on("pageerror", (error) => failures.push(error.message));
    await page.goto(link.workspaceUrl);
    await expect(
      page.getByRole("heading", { name: /Edit draft/ }),
    ).toBeVisible();
    expect(new URL(page.url()).hash).toBe("");
    expect(requests.some((path) => path.includes("/api/v1/auth/"))).toBe(false);
    for (const name of [
      "Publish",
      "Accept revision",
      "Propose to owner",
      "Discard draft",
      "Sign in",
    ])
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(
        0,
      );
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page
      .locator(".cm-content")
      .fill("# Browser draft\n\nThe human edited this document.\n");
    const uploaded = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith(
          `/workspace/${draftId}/assets`,
        ) && response.request().method() === "POST",
    );
    await page.locator('input[type="file"]').setInputFiles({
      name: "construct.fasta",
      mimeType: "text/plain",
      buffer: Buffer.from(
        ">construct\nATGCGTACGTAGCTAGCTAGCTAGCTAGCATCGATCGATCGATCGATCG\n",
      ),
    });
    const assetResponse = await uploaded;
    expect(assetResponse.ok(), await assetResponse.text()).toBeTruthy();
    const asset = await assetResponse.json();
    await page.getByText("Insert viewer", { exact: true }).click();
    await page.getByLabel(/^sequence asset path/).fill(asset.sourcePath);
    await page
      .getByLabel("Accessible description")
      .fill("Draft construct sequence");
    await page
      .getByRole("button", { name: "Insert seqviz@1", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Save my edits", exact: true })
      .click();
    await expect(page.locator(".installed-viewer svg").first()).toBeVisible();
    await expect(
      page.getByText("The human edited this document.", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Comment on page", exact: true })
      .click();
    await page.getByLabel("Your comment").fill("Please keep this feedback.");
    await page
      .getByRole("button", { name: "Add comment", exact: true })
      .click();
    await expect(
      page.getByText("Please keep this feedback.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Workspace browser tester via draft link", {
        exact: true,
      }),
    ).toBeVisible();

    const target = await prisma.draftDocumentCandidate.findFirstOrThrow({
      where: { draftId },
    });
    await page
      .getByRole("button", { name: "Edit", exact: true })
      .first()
      .click();
    await page
      .locator(".cm-content")
      .fill("# Browser draft\n\nUnsaved human text survives.\n");
    const remote = await account.put(
      `/api/v1/editorial-drafts/${draftId}/preview/documents/${(await prisma.draftDocumentTarget.findFirstOrThrow({ where: { draftId } })).docGuid}`,
      {
        data: {
          revision: target.revision,
          contentMyst: target.contentMyst + "\nA concurrent update.\n",
        },
      },
    );
    expect(remote.ok(), await remote.text()).toBeTruthy();
    await expect(
      page.getByText("A newer version arrived while you were editing.", {
        exact: true,
      }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".cm-content")).toContainText(
      "Unsaved human text survives.",
    );
    await expect(
      page.getByRole("button", { name: "Save my edits", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("button", { name: "Load latest version", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Prepare for review", exact: true }),
    ).toHaveCount(0);
    // Stand in for the agent's submission; preparation stays an API operation.
    const workspaceUrl = new URL(page.url());
    const prepared = await page.request.post(
      `${workspaceUrl.origin}/api/v1/workspace/${draftId}/prepare${workspaceUrl.search}`,
      { headers: { origin: workspaceUrl.origin } },
    );
    expect(prepared.ok(), await prepared.text()).toBeTruthy();
    expect(
      await prisma.documentChangeProposal.count({ where: { draftId } }),
    ).toBe(0);
    await page.screenshot({
      path: "/tmp/biotic-workspace.png",
      fullPage: true,
    });

    const notice = page.getByRole("region", { name: "About this workspace" });
    await expect(notice).toContainText("These changes aren’t live yet");
    const reviewUrl = await notice.locator("code").innerText();
    await expect(notice.getByRole("link")).toHaveCount(1);
    await expect(page.locator(`a[href="${reviewUrl}"]`)).toHaveCount(0);
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await notice
      .getByRole("button", { name: "Copy publication review URL" })
      .click();
    await expect(notice.getByRole("status")).toHaveText("URL copied.");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      reviewUrl,
    );
    const policyOpened = page.waitForEvent("popup");
    await notice.getByRole("link", { name: "Why a separate browser?" }).click();
    const policy = await policyOpened;
    await expect(
      policy.getByRole("heading", { name: "Agentic policy" }),
    ).toBeVisible();
    await expect(policy.getByRole("link", { name: "Sign in" })).toHaveCount(0);
    await expect(policy.locator("main")).toContainText(
      "Only humans can publish",
    );
    await policy.close();
    expect(reviewUrl).not.toContain("#key=");
    const human = await browser.newContext();
    await human.addCookies([
      {
        name: "nucb_session",
        value: session.rawToken,
        domain: "localhost",
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    const review = await human.newPage();
    await review.goto(reviewUrl!);
    await expect(
      review.getByRole("region", { name: "Editing links" }),
    ).toHaveCount(0);
    await expect(
      review.getByRole("button", { name: "Save draft", exact: true }),
    ).toBeDisabled();
    await expect(
      review.getByRole("button", { name: "Publish", exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "Publish", exact: true }),
    ).toHaveCount(0);

    // Revocation takes effect even if this browser happens to have account cookies.
    await page.context().addCookies([
      {
        name: "nucb_session",
        value: session.rawToken,
        domain: "localhost",
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    await page
      .locator(".cm-content")
      .fill("# Browser draft\n\nRecovery copy after revocation.\n");
    await page
      .getByRole("button", { name: "Comment on page", exact: true })
      .click();
    await page
      .getByLabel("Your comment")
      .fill("Unsent comment survives revocation.");
    const revoked = await account.post(
      `/api/v1/editorial-drafts/${draftId}/workspace-links/all/revoke`,
    );
    expect(revoked.ok()).toBeTruthy();
    await expect(
      page.getByRole("textbox", { name: "Unsaved draft source", exact: true }),
    ).toContainText("Recovery copy after revocation.", { timeout: 15_000 });
    await expect(
      page.getByRole("button", { name: "Publish", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("textbox", { name: "Unsent draft comment", exact: true }),
    ).toHaveValue("Unsent comment survives revocation.");
    expect(failures).toEqual([]);
    await human.close();
  } finally {
    await page
      .context()
      .clearCookies()
      .catch(() => {});
    await account.dispose();
    if (draftId) await prisma.draft.deleteMany({ where: { id: draftId } });
    await prisma.asset.deleteMany({ where: { createdBy: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  }
});
