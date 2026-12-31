import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@nucb/database";
import { buildApp } from "../src/app.js";
import {
  MemoryAssetStore,
  setAssetStoreForTests,
} from "../src/modules/assets/store.js";
import {
  createDraft,
  stageDocumentAsset,
} from "../src/modules/protocol/service.js";
import { createTrustedChangeProposal } from "../src/modules/documents/proposals.js";
import {
  contentHash,
  documentPatchCodec,
} from "../src/modules/documents/history.js";

describe.runIf(process.env.RUN_INTEGRATION === "1")(
  "historical revisions and exact reverts",
  () => {
    const app = buildApp();
    const owner = randomUUID(),
      reader = randomUUID();
    const tokens = [randomUUID(), randomUUID()];
    const headers = { cookie: `nucb_session=${tokens[0]}` };
    const readerHeaders = { cookie: `nucb_session=${tokens[1]}` };
    const documents: string[] = [],
      assets: string[] = [];
    const drafts: string[] = [];
    const store = new MemoryAssetStore();
    const original = "# Original\n\nFirst paragraph.\n\nLast paragraph.\n";
    const changed = "# Changed\n\nChanged paragraph.\n\nLast paragraph.\n";
    beforeAll(async () => {
      setAssetStoreForTests(store);
      for (const [index, id] of [owner, reader].entries()) {
        await prisma.user.create({
          data: {
            id,
            displayName: index ? "Revision reader" : "Revision owner",
            email: `${id}@revision.test`,
            passwordHash: "test",
            emailVerifiedAt: new Date(),
          },
        });
        await prisma.webSession.create({
          data: {
            userId: id,
            tokenHash: contentHash(tokens[index]!),
            expiresAt: new Date(Date.now() + 3600000),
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
      await prisma.document.deleteMany({ where: { id: { in: documents } } });
      await prisma.asset.deleteMany({ where: { id: { in: assets } } });
      await prisma.user.deleteMany({ where: { id: { in: [owner, reader] } } });
      setAssetStoreForTests(undefined);
    });
    const request = (
      id: string,
      path = "",
      method = "GET",
      payload?: object,
      auth: Record<string, string> = headers,
    ) =>
      app.inject({
        method: method as "GET" | "POST" | "PATCH",
        url: `/api/v1/documents/${id}${path}`,
        headers: auth,
        payload,
      });
    async function create() {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/documents",
        headers,
        payload: {
          slug: `revision-${randomUUID()}`,
          documentType: "component",
          contentMyst: original,
        },
      });
      expect(response.statusCode, response.body).toBe(201);
      const id = response.json().id as string;
      documents.push(id);
      await prisma.document.update({ where: { id }, data: { isPublic: true } });
      return id;
    }
    async function update(
      id: string,
      contentMyst = changed,
      baseRevision = 1,
      extra = {},
    ) {
      const result = await request(id, "", "PATCH", {
        contentMyst,
        baseRevision,
        ...extra,
      });
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }
    const revert = (
      id: string,
      revision = 1,
      baseRevision = 2,
      extra = {},
      auth = headers,
    ) =>
      request(
        id,
        "/restore",
        "POST",
        { revision, baseRevision, ...extra },
        auth,
      );

    it("preserves active drafts and proposals while allowing an equal coowner to revert", async () => {
      const id = await create();
      const principal = {
        userId: reader,
        displayName: "Revision reader",
        channel: "web" as const,
        scopes: new Set<string>(),
      };
      const draft = await createDraft(principal, {
        instructions: "Unfinished work",
        targets: [{ operation: "update", docGuid: id }],
      });
      drafts.push(draft.draftGuid);
      const proposal = await createTrustedChangeProposal({
        principal,
        documentId: id,
        baseRevision: 1,
        contentMyst: original + "\nProposed paragraph.",
      });
      await update(id);
      const draftBefore = await prisma.draft.findUniqueOrThrow({
        where: { id: draft.draftGuid },
        include: { targets: true },
      });
      const proposalBefore =
        await prisma.documentChangeProposal.findUniqueOrThrow({
          where: { id: proposal.id },
        });
      await prisma.documentOwner.create({
        data: { documentId: id, userId: reader, addedBy: owner },
      });
      const result = await revert(id, 1, 2, {}, readerHeaders);
      expect(result.statusCode, result.body).toBe(200);
      expect((await request(id, "/revisions/3")).json()).toMatchObject({
        createdBy: "Revision reader",
        changeSummary: "Reverted to revision 1",
        revertedToRevision: 1,
      });
      expect(
        await prisma.draft.findUniqueOrThrow({
          where: { id: draft.draftGuid },
          include: { targets: true },
        }),
      ).toEqual(draftBefore);
      expect(
        await prisma.documentChangeProposal.findUniqueOrThrow({
          where: { id: proposal.id },
        }),
      ).toEqual(proposalBefore);
    });

    it("fails atomically when a historical patch fails its integrity check", async () => {
      const id = await create();
      await update(id);
      await prisma.documentRevision.update({
        where: {
          documentId_revisionNumber: { documentId: id, revisionNumber: 1 },
        },
        data: { contentSha256: "0".repeat(64) },
      });
      const before = await prisma.document.findUniqueOrThrow({ where: { id } });
      expect((await revert(id)).statusCode).toBe(500);
      expect(
        await prisma.document.findUniqueOrThrow({ where: { id } }),
      ).toEqual(before);
      expect(
        await prisma.documentRevision.count({ where: { documentId: id } }),
      ).toBe(2);
    });

    it("restores pinned viewer settings and retained inputs even after current content removes them", async () => {
      const id = await create();
      const uploaded = await stageDocumentAsset({
        docGuid: id,
        principal: {
          userId: owner,
          displayName: "Revision owner",
          channel: "web",
          scopes: new Set(),
        },
        filename: "construct.fasta",
        bytes: Buffer.from(">one\nACTGACTG"),
      });
      const asset = await prisma.asset.findFirstOrThrow({
        where: { canonicalName: uploaded.name },
      });
      assets.push(asset.id);
      const source =
        original +
        `\n:::{viewer} seqviz@1\n:alt: Original sequence.\n\n${JSON.stringify({ inputs: { sequence: uploaded.sourcePath }, options: { layout: "circular" } })}\n:::\n`;
      await update(id, source);
      await update(id, changed, 2);
      const result = await revert(id, 2, 3);
      expect(result.statusCode, result.body).toBe(200);
      expect(result.json().contentMyst).toBe(source);
      expect((await request(id, "/revisions/2")).json().contentMyst).toBe(
        source,
      );
      expect(
        await prisma.assetReference.count({
          where: { documentId: id, revisionNumber: 4, assetId: asset.id },
        }),
      ).toBe(1);
      await update(id, changed, 4);
      await store.delete(asset.objectKey!);
      const missing = await revert(id, 2, 5);
      expect(missing.statusCode, missing.body).toBe(404);
      expect(missing.json().code).toBe("ASSET_NOT_FOUND");
      expect((await request(id)).json().currentVersion).toBe(5);
    });

    it("returns pinned content, historical metadata, and separate current permission context", async () => {
      const id = await create();
      await update(id);
      const detail = await request(
        id,
        "/revisions/1",
        "GET",
        undefined,
        readerHeaders,
      );
      expect(detail.statusCode, detail.body).toBe(200);
      expect(detail.json()).toMatchObject({
        revision: 1,
        parentRevision: null,
        title: "Original",
        contentMyst: original,
        createdBy: "Revision owner",
        currentRevision: 2,
        canRevert: false,
        matchesCurrent: false,
        revertedToRevision: null,
        revertReason: null,
      });
      expect(detail.json().createdAt).toBeTruthy();
      expect((await request(id, "/revisions/2")).json()).toMatchObject({
        title: "Changed",
        matchesCurrent: true,
        canRevert: true,
      });
      expect((await request(id, "/revisions/99")).statusCode).toBe(404);
      expect(
        (
          await app.inject({
            method: "GET",
            url: `/api/v1/documents/${id}/revisions/1`,
          })
        ).statusCode,
      ).toBe(401);
      expect(
        (
          await request(id, "/revisions/1", "GET", undefined, {
            authorization: "Bearer invalid-draft-link",
          })
        ).statusCode,
      ).toBe(401);
    });

    it("creates an exact new revision with provenance and bounded summary, preserving old rows and settings", async () => {
      const id = await create();
      await update(id, changed, 1, { documentType: "definition" });
      const before = await prisma.documentRevision.findMany({
        where: { documentId: id },
        orderBy: { revisionNumber: "asc" },
      });
      const reason = "x".repeat(500);
      const result = await revert(id, 1, 2, { reason });
      expect(result.statusCode, result.body).toBe(200);
      expect(result.json()).toMatchObject({
        currentVersion: 3,
        title: "Original",
        contentMyst: original,
        documentType: "definition",
        owners: [{ userId: owner }],
      });
      const history = (await request(id, "/revisions")).json();
      expect(history).toMatchObject({ currentRevision: 3, canRevert: true });
      expect(history.items[0]).toMatchObject({
        revision: 3,
        parentRevision: 2,
        createdBy: "Revision owner",
        revertedToRevision: 1,
        revertReason: reason,
      });
      expect(history.items[0].changeSummary).toMatch(
        /^Reverted to revision 1: /,
      );
      expect([...history.items[0].changeSummary]).toHaveLength(500);
      expect(
        await prisma.documentRevision.findMany({
          where: { documentId: id, revisionNumber: { lte: 2 } },
          orderBy: { revisionNumber: "asc" },
        }),
      ).toEqual(before);
      expect((await request(id, "/revisions/1")).json().contentMyst).toBe(
        original,
      );
      expect((await request(id, "/revisions/2")).json().contentMyst).toBe(
        changed,
      );
      const undoRevert = await revert(id, 2, 3);
      expect(undoRevert.statusCode, undoRevert.body).toBe(200);
      expect(undoRevert.json()).toMatchObject({
        currentVersion: 4,
        contentMyst: changed,
      });
    });

    it("always generates an audit note with legacy explanations and rejects oversized reasons", async () => {
      const id = await create();
      await update(id);
      expect(
        (await revert(id, 1, 2, { reason: "x".repeat(501) })).statusCode,
      ).toBe(400);
      expect(
        (await revert(id, 1, 2, { changeSummary: "Recover source" }))
          .statusCode,
      ).toBe(200);
      expect((await request(id, "/revisions/3")).json()).toMatchObject({
        changeSummary: "Reverted to revision 1: Recover source",
        revertReason: "Recover source",
      });
    });

    it("rejects stale reviews even when ordinary edits could merge, and rejects duplicate publication", async () => {
      const id = await create();
      await update(id);
      await update(
        id,
        changed.replace("Last paragraph.", "Concurrent paragraph."),
        2,
      );
      const stale = await revert(id, 1, 2);
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toMatchObject({
        code: "DOCUMENT_ADVANCED",
        currentRevision: 3,
      });
      const results = await Promise.all([revert(id, 1, 3), revert(id, 1, 3)]);
      expect(results.map((result) => result.statusCode).sort()).toEqual([
        200, 409,
      ]);
      expect((await request(id)).json()).toMatchObject({
        currentVersion: 4,
        contentMyst: original,
      });
      expect(
        await prisma.documentRevision.count({ where: { documentId: id } }),
      ).toBe(4);
    });

    it("checks current ownership and deletion, and creates no no-op revision", async () => {
      const id = await create();
      await update(id);
      expect((await revert(id, 1, 2, {}, readerHeaders)).statusCode).toBe(403);
      expect((await revert(id, 2, 2)).json().code).toBe("NO_CHANGES");
      await revert(id);
      expect((await revert(id, 1, 3)).json().code).toBe("NO_CHANGES");
      await prisma.documentOwner.delete({
        where: { documentId_userId: { documentId: id, userId: owner } },
      });
      expect((await revert(id, 2, 3)).statusCode).toBe(403);
      await prisma.document.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      expect((await request(id, "/revisions/1")).statusCode).toBe(404);
      expect((await revert(id, 2, 3)).statusCode).toBe(404);
    });

    it("preserves saved edits and closed comments and reconciles current comment anchors", async () => {
      const id = await create();
      const comment = await request(id, "/comments", "POST", {
        body: "Keep this feedback",
        baseRevision: 1,
      });
      expect(comment.statusCode, comment.body).toBe(201);
      expect(
        (
          await request(id, `/comments/${comment.json().id}/close`, "POST", {
            rowVersion: comment.json().rowVersion,
          })
        ).statusCode,
      ).toBe(200);
      const saved = await app.inject({
        method: "PUT",
        url: `/api/v1/documents/${id}/saved-edits`,
        headers,
        payload: {
          baseRevision: 1,
          rowVersion: 0,
          contentMyst: original + "Private unfinished work.",
        },
      });
      expect(saved.statusCode, saved.body).toBe(200);
      await update(id);
      const savedBefore = await prisma.documentSavedEdit.findFirst({
        where: { documentId: id },
      });
      const closedBefore = await prisma.documentComment.findUniqueOrThrow({
        where: { id: comment.json().id },
      });
      expect((await revert(id)).statusCode).toBe(200);
      expect(
        await prisma.documentSavedEdit.findFirst({ where: { documentId: id } }),
      ).toEqual(savedBefore);
      const closed = await prisma.documentComment.findUniqueOrThrow({
        where: { id: comment.json().id },
      });
      expect(closed.disposition).toBe(closedBefore.disposition);
      expect(closed.dispositionChangedAt).toEqual(
        closedBefore.dispositionChangedAt,
      );
      expect(closed.lastReconciledRevision).toBe(3);
    });

    it("restores retained files, and rolls back all publication effects when original bytes are missing", async () => {
      const id = await create();
      const uploaded = await stageDocumentAsset({
        docGuid: id,
        principal: {
          userId: owner,
          displayName: "Revision owner",
          channel: "web",
          scopes: new Set(),
        },
        filename: "retained.txt",
        bytes: Buffer.from("Original file bytes"),
      });
      const asset = await prisma.asset.findFirstOrThrow({
        where: { canonicalName: uploaded.name },
      });
      assets.push(asset.id);
      const withFile = original + `\n[Retained file](${uploaded.sourcePath})\n`;
      await update(id, withFile);
      await update(id, changed, 2);
      expect((await revert(id, 2, 3)).statusCode).toBe(200);
      expect(
        await prisma.assetReference.count({
          where: { documentId: id, revisionNumber: 4, assetId: asset.id },
        }),
      ).toBe(1);
      await update(id, changed, 4);
      await store.delete(asset.objectKey!);
      const before = await prisma.document.findUniqueOrThrow({ where: { id } });
      const result = await revert(id, 2, 5);
      expect(result.statusCode, result.body).toBe(404);
      expect(result.json().code).toBe("ASSET_NOT_FOUND");
      expect(
        await prisma.document.findUniqueOrThrow({ where: { id } }),
      ).toEqual(before);
      expect(
        await prisma.documentRevision.count({ where: { documentId: id } }),
      ).toBe(5);
      expect(
        await prisma.assetReference.count({
          where: { documentId: id, revisionNumber: 6 },
        }),
      ).toBe(0);
    });

    it("keeps legacy historical text viewable without silently repairing an invalid revert", async () => {
      const id = await create();
      const legacy = "Legacy text with no heading.";
      await prisma.documentRevision.update({
        where: {
          documentId_revisionNumber: { documentId: id, revisionNumber: 1 },
        },
        data: {
          patch: documentPatchCodec.createPatch("", legacy),
          contentSha256: contentHash(legacy),
        },
      });
      await prisma.document.update({
        where: { id },
        data: { contentMyst: legacy, contentSha256: contentHash(legacy) },
      });
      await update(id);
      expect((await request(id, "/revisions/1")).json()).toMatchObject({
        title: "Original",
        contentMyst: legacy,
      });
      const result = await revert(id);
      expect(result.statusCode).toBe(400);
      expect((await request(id)).json().currentVersion).toBe(2);
    });

    it("paginates beyond 100 revisions while keeping authoritative current metadata", async () => {
      const id = await create();
      // Populate an ordinary linear chain without 100 HTTP publications.
      for (let revision = 2; revision <= 102; revision++) {
        const parent =
          revision === 2 ? original : `# Revision ${revision - 1}\n`;
        const content = `# Revision ${revision}\n`;
        await prisma.documentRevision.create({
          data: {
            documentId: id,
            revisionNumber: revision,
            parentRevisionNumber: revision - 1,
            patch: documentPatchCodec.createPatch(parent, content),
            parentContentSha256: contentHash(parent),
            contentSha256: contentHash(content),
            previousTitle:
              revision === 2 ? "Original" : `Revision ${revision - 1}`,
            newTitle: `Revision ${revision}`,
            titleChanged: true,
            editBaseRevisionNumber: revision - 1,
            createdBy: owner,
          },
        });
      }
      await prisma.document.update({
        where: { id },
        data: {
          currentRevisionNumber: 102,
          title: "Revision 102",
          contentMyst: "# Revision 102\n",
          contentSha256: createHash("sha256")
            .update("# Revision 102\n")
            .digest("hex"),
        },
      });
      const first = (await request(id, "/revisions?limit=100")).json();
      expect(first.items).toHaveLength(100);
      expect(first.nextCursor).toBe(3);
      const last = (
        await request(id, `/revisions?limit=100&cursor=${first.nextCursor}`)
      ).json();
      expect(last).toMatchObject({
        currentRevision: 102,
        nextCursor: null,
        items: [{ revision: 2 }, { revision: 1 }],
      });
      expect((await request(id, "/revisions/1")).json().contentMyst).toBe(
        original,
      );
    });
  },
);
