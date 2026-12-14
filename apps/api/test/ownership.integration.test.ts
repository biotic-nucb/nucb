import { randomUUID, createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InjectOptions } from "fastify";
import { prisma } from "@nucb/database";
import { buildApp } from "../src/app.js";
import {
  createDraft,
  draftAcceptActions,
  acceptProtocolProposal,
  stageDocumentAsset,
  createProposalEdit,
  stageEditDocument,
  commitProposalEdit,
} from "../src/modules/protocol/service.js";
import { createTrustedChangeProposal } from "../src/modules/documents/proposals.js";
import {
  MemoryAssetStore,
  setAssetStoreForTests,
} from "../src/modules/assets/store.js";
import type { Principal } from "../src/auth/principal.js";

const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");
integration("equal document owners and invitations", () => {
  const app = buildApp();
  const ids = Array.from({ length: 4 }, () => randomUUID());
  const emails = ids.map((id) => `${id}@ownership.test`);
  const cookies: string[] = [];
  const documents: string[] = [];
  const drafts: string[] = [];
  const assetIds: string[] = [];
  const principal = (index: number): Principal => ({
    userId: ids[index]!,
    displayName: `Owner ${index}`,
    channel: "web",
    scopes: new Set(),
  });
  const request = (index: number, options: InjectOptions) =>
    app.inject({
      ...options,
      headers: { cookie: cookies[index], ...options.headers },
    });
  const source = "# Shared document\n\nOriginal source.\n";
  async function createDocument() {
    const result = await request(0, {
      method: "POST",
      url: "/api/v1/documents",
      payload: {
        slug: `ownership-${randomUUID()}`,
        documentType: "component",
        contentMyst: source,
      },
    });
    expect(result.statusCode, result.body).toBe(201);
    const document = result.json();
    documents.push(document.id);
    return document;
  }
  async function invite(documentId: string, from = 0, to = 1) {
    return request(from, {
      method: "POST",
      url: `/api/v1/documents/${documentId}/owners/invitations`,
      payload: { email: emails[to]!.toUpperCase() },
    });
  }
  async function coown(documentId: string) {
    const invitation = await invite(documentId);
    expect(invitation.statusCode, invitation.body).toBe(201);
    const accepted = await request(1, {
      method: "POST",
      url: `/api/v1/ownership-invitations/${invitation.json().id}/accept`,
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    return invitation.json();
  }
  beforeAll(async () => {
    setAssetStoreForTests(new MemoryAssetStore());
    for (let i = 0; i < ids.length; i++) {
      await prisma.user.create({
        data: {
          id: ids[i],
          email: emails[i],
          displayName: `Owner ${i}`,
          passwordHash: "test",
          emailVerifiedAt: new Date(),
        },
      });
      const token = randomUUID();
      cookies.push(`nucb_session=${token}`);
      await prisma.webSession.create({
        data: {
          tokenHash: createHash("sha256").update(token).digest("hex"),
          userId: ids[i]!,
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
    }
  });
  afterAll(async () => {
    await app.close();
    await prisma.draft.deleteMany({ where: { id: { in: drafts } } });
    await prisma.assetReference.deleteMany({
      where: { documentId: { in: documents } },
    });
    await prisma.asset.deleteMany({ where: { id: { in: assetIds } } });
    await prisma.document.deleteMany({ where: { id: { in: documents } } });
    await prisma.proposalEdit.deleteMany({ where: { createdBy: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    setAssetStoreForTests(undefined);
  });

  it("looks up usernames or emails for owners without exposing email addresses or inviting the wrong account", async () => {
    const document = await createDocument();
    const username = `Autocomplete-${ids[1]}`;
    await prisma.user.update({
      where: { id: ids[1] },
      data: { displayName: username },
    });
    const search = (q: string, as = 0) =>
      request(as, {
        method: "GET",
        url: `/api/v1/documents/${document.id}/owners/candidates?q=${encodeURIComponent(q)}`,
      });
    try {
      const byName = await search(username.toLowerCase().slice(0, -3));
      expect(byName.statusCode, byName.body).toBe(200);
      expect(byName.json().items).toEqual([
        { userId: ids[1], displayName: username },
      ]);
      const byEmail = await search(emails[2]!.slice(0, -5).toUpperCase());
      expect(byEmail.json().items).toEqual([
        { userId: ids[2], displayName: "Owner 2" },
      ]);
      expect((await search(emails[0]!)).json().items).toEqual([]);
      expect((await search("%")).json().items).toEqual([]);
      expect((await search("_")).json().items).toEqual([]);
      expect((await search(" ")).json().items).toEqual([]);
      expect((await search(username, 1)).statusCode).toBe(403);
      expect(
        (
          await app.inject({
            method: "GET",
            url: `/api/v1/documents/${document.id}/owners/candidates?q=owner`,
          })
        ).statusCode,
      ).toBe(401);
      const invited = await request(0, {
        method: "POST",
        url: `/api/v1/documents/${document.id}/owners/invitations`,
        payload: { userId: ids[1] },
      });
      expect(invited.statusCode, invited.body).toBe(201);
      expect(invited.json().invitee).toEqual({
        userId: ids[1],
        displayName: username,
      });
      expect((await search(username)).json().items).toEqual([]);
      await prisma.user.update({
        where: { id: ids[3] },
        data: { disabledAt: new Date() },
      });
      expect((await search(emails[3]!)).json().items).toEqual([]);
      expect(
        (
          await request(0, {
            method: "POST",
            url: `/api/v1/documents/${document.id}/owners/invitations`,
            payload: { userId: ids[3] },
          })
        ).statusCode,
      ).toBe(404);
      await prisma.user.update({
        where: { id: ids[3] },
        data: { disabledAt: null, passwordHash: null },
      });
      expect((await search(emails[3]!)).json().items).toEqual([]);
      const both = await request(0, {
        method: "POST",
        url: `/api/v1/documents/${document.id}/owners/invitations`,
        payload: { userId: ids[2], email: emails[1] },
      });
      expect(both.statusCode, both.body).toBe(400);
      const empty = await request(0, {
        method: "POST",
        url: `/api/v1/documents/${document.id}/owners/invitations`,
        payload: {},
      });
      expect(empty.statusCode).toBe(400);
      expect(
        (
          await request(0, {
            method: "DELETE",
            url: `/api/v1/documents/${document.id}`,
          })
        ).statusCode,
      ).toBe(204);
      expect((await search(username)).statusCode).toBe(404);
    } finally {
      await prisma.user.update({
        where: { id: ids[1] },
        data: { displayName: "Owner 1" },
      });
      await prisma.user.update({
        where: { id: ids[3] },
        data: { disabledAt: null, passwordHash: "test" },
      });
    }
  });

  it("starts owned and preserves creator attribution through acceptance and invitation chaining", async () => {
    const document = await createDocument();
    expect(document.owners).toEqual([
      { userId: ids[0], displayName: "Owner 0" },
    ]);
    const pending = await invite(document.id);
    expect(pending.statusCode, pending.body).toBe(201);
    const invitation = pending.json();
    expect((await invite(document.id)).json().id).toBe(invitation.id);
    expect(
      (
        await request(1, {
          method: "GET",
          url: `/api/v1/documents/${document.id}`,
        })
      ).json().canEditDirectly,
    ).toBe(false);
    expect(
      (
        await request(1, {
          method: "GET",
          url: "/api/v1/ownership-invitations",
        })
      ).json().items,
    ).toContainEqual(invitation);
    expect(
      (
        await request(2, {
          method: "GET",
          url: `/api/v1/documents/${document.id}/owners`,
        })
      ).json().invitations,
    ).toEqual([]);
    expect(
      (
        await request(2, {
          method: "POST",
          url: `/api/v1/ownership-invitations/${invitation.id}/accept`,
        })
      ).statusCode,
    ).toBe(404);
    const accept = () =>
      request(1, {
        method: "POST",
        url: `/api/v1/ownership-invitations/${invitation.id}/accept`,
      });
    const accepted = await Promise.all([accept(), accept()]);
    expect(accepted.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(accepted[0]!.json().acceptedAt).toBeTruthy();
    expect(accepted[1]!.json().acceptedAt).toBe(accepted[0]!.json().acceptedAt);
    const current = (
      await request(1, {
        method: "GET",
        url: `/api/v1/documents/${document.id}`,
      })
    ).json();
    expect(current.canEditDirectly).toBe(true);
    expect(current.owners.map((o: { userId: string }) => o.userId)).toEqual([
      ids[0],
      ids[1],
    ]);
    expect(current.owner).toBe("Owner 0, Owner 1");
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id: document.id } }))
        .createdBy,
    ).toBe(ids[0]);
    expect(
      await prisma.documentOwner.findUniqueOrThrow({
        where: {
          documentId_userId: { documentId: document.id, userId: ids[1]! },
        },
      }),
    ).toMatchObject({ addedBy: ids[0] });
    expect((await invite(document.id, 1, 2)).statusCode).toBe(201);
    expect((await invite(document.id, 1, 0)).statusCode).toBe(409);
    expect(
      (
        await request(1, {
          method: "GET",
          url: "/api/v1/ownership-invitations",
        })
      ).json().items,
    ).not.toContainEqual(invitation);
  });

  it("denies invitations, publishing, review, deletion and uploads to nonowners, including pending invitees", async () => {
    const document = await createDocument();
    await invite(document.id);
    expect((await invite(document.id, 1, 2)).statusCode).toBe(403);
    expect(
      (
        await request(1, {
          method: "PATCH",
          url: `/api/v1/documents/${document.id}`,
          payload: { baseRevision: 1, contentMyst: source + "\nChange\n" },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await request(1, {
          method: "DELETE",
          url: `/api/v1/documents/${document.id}`,
        })
      ).statusCode,
    ).toBe(403);
    await expect(
      stageDocumentAsset({
        docGuid: document.id,
        principal: principal(1),
        filename: "test.txt",
        bytes: Buffer.from("data"),
      }),
    ).rejects.toMatchObject({ code: "DOCUMENT_OWNER_REQUIRED" });
    const proposal = await createTrustedChangeProposal({
      documentId: document.id,
      baseRevision: 1,
      contentMyst: source + "\nProposal\n",
      principal: principal(2),
    });
    expect(
      (
        await request(1, {
          method: "POST",
          url: `/api/v1/documents/${document.id}/proposals/${proposal.id}/review`,
        })
      ).statusCode,
    ).toBe(403);
    await expect(
      acceptProtocolProposal(principal(1), document.id, proposal.id),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const unknown = await request(0, {
      method: "POST",
      url: `/api/v1/documents/${document.id}/owners/invitations`,
      payload: { email: "missing@ownership.test" },
    });
    expect(unknown.statusCode).toBe(404);
    await prisma.user.update({
      where: { id: ids[3] },
      data: { disabledAt: new Date() },
    });
    expect((await invite(document.id, 0, 3)).statusCode).toBe(404);
    await prisma.user.update({
      where: { id: ids[3] },
      data: { disabledAt: null },
    });
  });

  it("gives coowners publishing, saved edits, restore, type changes, proposals, comments, uploads and personal collections", async () => {
    const document = await createDocument();
    await coown(document.id);
    const myDocuments = (
      await request(1, { method: "GET", url: "/api/v1/documents?scope=mine" })
    ).json();
    expect(
      myDocuments.items.some((item: { id: string }) => item.id === document.id),
    ).toBe(true);
    const library = (
      await request(1, {
        method: "GET",
        url: "/api/v1/home/publications?scope=mine",
      })
    ).json();
    expect(library.items).toContainEqual(
      expect.objectContaining({ id: document.id, owner: "Owner 0, Owner 1" }),
    );
    const saved = await request(1, {
      method: "PUT",
      url: `/api/v1/documents/${document.id}/saved-edits`,
      payload: {
        baseRevision: 1,
        rowVersion: 0,
        contentMyst: source + "\nSaved\n",
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const published = await request(1, {
      method: "PATCH",
      url: `/api/v1/documents/${document.id}`,
      payload: {
        baseRevision: 1,
        contentMyst: source + "\nPublished\n",
        documentType: "definition",
      },
    });
    expect(published.statusCode, published.body).toBe(200);
    expect(published.json()).toMatchObject({
      canEditDirectly: true,
      currentVersion: 2,
      documentType: "definition",
    });
    const restored = await request(1, {
      method: "POST",
      url: `/api/v1/documents/${document.id}/restore`,
      payload: { baseRevision: 2, revision: 1 },
    });
    expect(restored.statusCode, restored.body).toBe(200);
    const proposal = await createTrustedChangeProposal({
      documentId: document.id,
      baseRevision: 3,
      contentMyst: source + "\nProposal\n",
      principal: principal(2),
    });
    const review = await request(1, {
      method: "POST",
      url: `/api/v1/documents/${document.id}/proposals/${proposal.id}/review`,
    });
    expect(review.statusCode, review.body).toBe(200);
    const reviewData = review.json();
    const savedReview = await request(1, {
      method: "PATCH",
      url: `/api/v1/documents/${document.id}/proposals/${proposal.id}/review`,
      payload: {
        reviewBaseRevision: reviewData.reviewBaseRevision,
        contentMyst: source + "\nProposal\n",
        dispositions: Object.fromEntries(
          reviewData.hunks.map((hunk: { id: string }) => [hunk.id, "accepted"]),
        ),
        collisionResolutions: {},
        rowVersion: reviewData.draftRowVersion,
      },
    });
    expect(savedReview.statusCode, savedReview.body).toBe(200);
    const publishedReview = await request(1, {
      method: "POST",
      url: `/api/v1/documents/${document.id}/proposals/${proposal.id}/publish`,
      payload: {
        proposalRowVersion: reviewData.proposalRowVersion,
        draftRowVersion: savedReview.json().rowVersion,
      },
    });
    expect(publishedReview.statusCode, publishedReview.body).toBe(200);
    const edit = await createProposalEdit(principal(2), {
      operation: "update",
      docGuid: document.id,
    });
    await stageEditDocument(
      edit.editGuid,
      principal(2),
      Buffer.from(source + "\nProtocol proposal\n"),
    );
    const committed = (await commitProposalEdit(
      edit.editGuid,
      principal(2),
    )) as { proposal: { proposalId: string } };
    const accepted = await acceptProtocolProposal(
      principal(1),
      document.id,
      committed.proposal.proposalId,
    );
    expect(accepted.status).toBe("accepted");
    expect(
      (
        await acceptProtocolProposal(
          principal(0),
          document.id,
          committed.proposal.proposalId,
        )
      ).status,
    ).toBe("accepted");
    const comment = await request(2, {
      method: "POST",
      url: `/api/v1/documents/${document.id}/comments`,
      payload: { body: "Feedback", baseRevision: accepted.document.version },
    });
    expect(comment.statusCode, comment.body).toBe(201);
    const discussions = (
      await request(1, { method: "GET", url: "/api/v1/home/discussions" })
    ).json();
    expect(discussions.items).toContainEqual(
      expect.objectContaining({
        documentId: document.id,
        relationship: "On your document",
      }),
    );
    const pending = (
      await request(1, { method: "GET", url: "/api/v1/comments/pending" })
    ).json();
    expect(pending.items).toContainEqual(
      expect.objectContaining({ id: comment.json().id, canClose: true }),
    );
    const closed = await request(1, {
      method: "POST",
      url: `/api/v1/documents/${document.id}/comments/${comment.json().id}/close`,
      payload: { rowVersion: comment.json().rowVersion },
    });
    expect(closed.statusCode, closed.body).toBe(200);
    const asset = await stageDocumentAsset({
      docGuid: document.id,
      principal: principal(1),
      filename: "test.txt",
      bytes: Buffer.from("data"),
    });
    const stored = await prisma.asset.findFirstOrThrow({
      where: { canonicalName: asset.name },
    });
    assetIds.push(stored.id);
    expect(stored.createdBy).toBe(ids[1]);
    const deleted = await request(1, {
      method: "DELETE",
      url: `/api/v1/documents/${document.id}`,
    });
    expect(deleted.statusCode, deleted.body).toBe(204);
  });

  it("keeps a contributor’s saved edits usable after they accept ownership", async () => {
    const document = await createDocument();
    const edit = await createProposalEdit(principal(1), {
      operation: "update",
      docGuid: document.id,
    });
    const previous = await request(1, {
      method: "PUT",
      url: `/api/v1/documents/${document.id}/saved-edits`,
      payload: {
        baseRevision: 1,
        rowVersion: 0,
        proposalEditId: edit.editGuid,
        contentMyst: source + "\nContributor copy\n",
      },
    });
    expect(previous.statusCode, previous.body).toBe(200);
    await coown(document.id);
    const saved = await request(1, {
      method: "PUT",
      url: `/api/v1/documents/${document.id}/saved-edits`,
      payload: {
        baseRevision: 1,
        savedEditId: previous.json().id,
        rowVersion: previous.json().rowVersion,
        contentMyst: source + "\nOwner copy\n",
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().proposalEditId).toBe(edit.editGuid);
    const published = await request(1, {
      method: "PATCH",
      url: `/api/v1/documents/${document.id}`,
      payload: {
        baseRevision: 1,
        contentMyst: saved.json().contentMyst,
        savedEdit: { id: saved.json().id, rowVersion: saved.json().rowVersion },
      },
    });
    expect(published.statusCode, published.body).toBe(200);
    expect(
      (
        await request(1, {
          method: "GET",
          url: `/api/v1/documents/${document.id}/saved-edits`,
        })
      ).json().savedEdits,
    ).toBeNull();
  });

  it("recognizes coowners in MCP draft authorization and publication decisions while keeping drafts private", async () => {
    const document = await createDocument();
    const beforeOwnership = await createDraft(principal(1), {
      instructions: "Existing contributor draft",
      targets: [{ operation: "update", docGuid: document.id }],
    });
    drafts.push(beforeOwnership.draftGuid);
    const contributorDraft = await prisma.draft.findUniqueOrThrow({
      where: { id: beforeOwnership.draftGuid },
      include: { targets: true },
    });
    expect((await draftAcceptActions(contributorDraft)).get(document.id)).toBe(
      "propose",
    );
    await coown(document.id);
    expect((await draftAcceptActions(contributorDraft)).get(document.id)).toBe(
      "publish",
    );
    expect(contributorDraft.targets[0]?.commentPolicy).toBe("proposal_local");
    const resumed = await createDraft(
      { ...principal(1), channel: "mcp" },
      {
        instructions: "Resume as coowner",
        targets: [{ operation: "update", docGuid: document.id }],
      },
    );
    expect(resumed.draftGuid).toBe(contributorDraft.id);
    expect(
      await prisma.draftDocumentTarget.findFirst({
        where: { draftId: resumed.draftGuid, docGuid: document.id },
        select: { commentPolicy: true },
      }),
    ).toEqual({ commentPolicy: "proposal_local" });

    const secondDocument = await createDocument();
    await coown(secondDocument.id);
    const draft = await createDraft(
      { ...principal(1), channel: "mcp" },
      {
        instructions: "Start a draft as coowner",
        targets: [{ operation: "update", docGuid: secondDocument.id }],
      },
    );
    drafts.push(draft.draftGuid);
    const stored = await prisma.draft.findUniqueOrThrow({
      where: { id: draft.draftGuid },
      include: { targets: true },
    });
    expect((await draftAcceptActions(stored)).get(secondDocument.id)).toBe(
      "publish",
    );
    expect(stored.targets[0]?.commentPolicy).toBe("owner_merge");
    await expect(
      createDraft(
        { ...principal(2), channel: "mcp" },
        {
          instructions: "Unauthorized edit",
          targets: [{ operation: "update", docGuid: document.id }],
        },
      ),
    ).rejects.toMatchObject({ code: "DOCUMENT_OWNER_REQUIRED" });
    const privateDrafts = (
      await request(0, {
        method: "GET",
        url: `/api/v1/documents/${document.id}/drafts`,
      })
    ).json();
    expect(privateDrafts.items).toEqual([]);
  });

  it("does not infer ownership from a changed creator and will not accept invitations to deleted documents", async () => {
    const document = await createDocument();
    const invitation = (await invite(document.id)).json();
    await prisma.document.update({
      where: { id: document.id },
      data: { createdBy: ids[2] },
    });
    expect(
      (
        await request(2, {
          method: "GET",
          url: `/api/v1/documents/${document.id}`,
        })
      ).json().canEditDirectly,
    ).toBe(false);
    expect(
      (
        await request(0, {
          method: "GET",
          url: `/api/v1/documents/${document.id}`,
        })
      ).json().canEditDirectly,
    ).toBe(true);
    expect(
      (
        await request(0, {
          method: "DELETE",
          url: `/api/v1/documents/${document.id}`,
        })
      ).statusCode,
    ).toBe(204);
    expect(
      (
        await request(1, {
          method: "POST",
          url: `/api/v1/ownership-invitations/${invitation.id}/accept`,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await request(1, {
          method: "GET",
          url: "/api/v1/ownership-invitations",
        })
      )
        .json()
        .items.some((i: { id: string }) => i.id === invitation.id),
    ).toBe(false);
  });
});
