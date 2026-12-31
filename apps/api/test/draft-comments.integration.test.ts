import { readFileSync } from "node:fs";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma, documentGuid, draftGuid } from "@nucb/database";
import type { Principal } from "../src/auth/principal.js";
import type { CommentAnchorV1Data } from "@nucb/contracts";
import { buildApp } from "../src/app.js";
import {
  contentHash,
  documentPatchCodec,
} from "../src/modules/documents/history.js";
import {
  initializeDraftComments,
  freezeDraftComments,
  mergeDraftComments,
  wordingConflicts,
  type FrozenComments,
} from "../src/modules/comments/drafts.js";
import {
  saveDraft,
  discardDraft,
  closeProtocolProposal,
  createDraft,
  openBrowserDraft,
  stageDraftDocument,
  submitBrowserDraftChange,
  browserDraftPreview,
  acceptDraft,
  updateDraftPreviewComment,
  createDraftPreviewComment,
  acceptProtocolProposal,
  draftCommentEvents,
} from "../src/modules/protocol/service.js";
import { loadAiContextComments } from "../src/modules/editorial/context-comments.js";

import {
  documentCommentCreate,
  documentCommentsRead,
} from "../src/modules/mcp/comments.js";
import { createPublishedComment } from "../src/modules/comments/published.js";
import { reconcileComments } from "../src/modules/documents/proposals.js";

const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");
integration("PRD-015 independent draft comments", () => {
  const userIds = [randomUUID(), randomUUID(), randomUUID()];
  const docs: string[] = [],
    drafts: string[] = [];
  const user = (n: number): Principal => ({
    userId: userIds[n]!,
    displayName: `comment-test-${n}`,
    channel: "web",
    scopes: new Set(),
  });
  const source = "# Test\n\nBefore selected words after.\n";
  const changed = source + "\nAn addition.\n";
  const app = buildApp();
  const cookies: string[] = [];
  const clientId = randomUUID(),
    grantId = randomUUID();
  function anchor(content = source, revision = 1): CommentAnchorV1Data {
    const startOffset = content.indexOf("selected words");
    return {
      format: "nucb-comment-anchor",
      version: 1,
      anchorRevision: revision,
      startOffset,
      endOffset: startOffset + 14,
      startAffinity: "after",
      endAffinity: "before",
      exactSource: "selected words",
      prefixSource: content.slice(Math.max(0, startOffset - 128), startOffset),
      suffixSource: content.slice(startOffset + 14, startOffset + 142),
      visibleQuote: "selected words",
      blockType: null,
      blockPath: null,
      blockFingerprint: null,
    };
  }
  async function document(owner = 0) {
    const id = documentGuid();
    docs.push(id);
    await prisma.document.create({
      data: {
        isPublic: true,
        id,
        slug: id,
        title: "Test",
        documentType: "guide",
        contentMyst: source,
        contentSha256: contentHash(source),
        createdBy: userIds[owner]!,
        revisions: {
          create: {
            revisionNumber: 1,
            patch: documentPatchCodec.createPatch("", source) as never,
            parentContentSha256: contentHash(""),
            contentSha256: contentHash(source),
            editBaseRevisionNumber: 1,
            createdBy: userIds[owner]!,
          },
        },
      },
    });
    return id;
  }
  async function mainComment(id: string, author = 1, closed = false) {
    return prisma.documentComment.create({
      data: {
        documentId: id,
        body: "Original feedback",
        createdBy: userIds[author]!,
        disposition: closed ? "closed" : "open",
        closureReason: closed ? "addressed" : null,
        dispositionChangedBy: closed ? userIds[author] : null,
        dispositionChangedAt: closed ? new Date() : null,
        originalAnchor: anchor() as never,
        currentAnchor: anchor() as never,
        lastReconciledRevision: 1,
        events: {
          create: {
            documentId: id,
            eventType: "created",
            revisionNumber: 1,
            actorId: userIds[author],
          },
        },
      },
    });
  }
  async function fork(id: string, editor = 0) {
    const result = await createDraft(user(editor), {
      instructions: "Edit",
      targets: [{ operation: "update", docGuid: id }],
    });
    drafts.push(result.draftGuid);
    await openBrowserDraft(result.draftGuid, user(editor));
    return prisma.draftDocumentTarget.findUniqueOrThrow({
      where: { draftId_docGuid: { draftId: result.draftGuid, docGuid: id } },
    });
  }
  async function stage(
    target: { draftId: string; docGuid: string },
    editor = 0,
    content = changed,
  ) {
    await stageDraftDocument({
      principal: user(editor),
      draftGuid: target.draftId,
      docGuid: target.docGuid,
      bytes: Buffer.from(content),
      editorType: "user",
    });
  }
  async function snapshot(target: { draftId: string; docGuid: string }) {
    return prisma.$transaction((tx) =>
      freezeDraftComments(tx, target.draftId, target.docGuid),
    );
  }
  async function merge(id: string, frozen: FrozenComments, actor = 0) {
    return prisma.$transaction((tx) =>
      mergeDraftComments(tx, {
        snapshot: frozen,
        documentId: id,
        actorId: userIds[actor]!,
        finalContent: changed,
        revision: 2,
        proposalId: "test",
      }),
    );
  }
  beforeAll(async () => {
    for (let n = 0; n < userIds.length; n++) {
      await prisma.user.create({
        data: {
          id: userIds[n],
          displayName: user(n).displayName,
          email: `${userIds[n]}@test.example`,
          emailVerifiedAt: new Date(),
          passwordHash: "test",
        },
      });
      const token = randomUUID();
      cookies[n] = `nucb_session=${token}`;
      await prisma.webSession.create({
        data: {
          userId: userIds[n]!,
          tokenHash: createHash("sha256").update(token).digest("hex"),
          expiresAt: new Date(Date.now() + 600_000),
        },
      });
    }
    await prisma.mcpOAuthClient.create({
      data: { id: clientId, name: "Comment test", redirectUris: [] },
    });
    await prisma.mcpClientGrant.create({
      data: {
        id: grantId,
        clientId,
        clientName: "Comment test",
        userId: userIds[0]!,
        scopes: [],
        resource: "http://localhost/mcp",
        expiresAt: new Date(Date.now() + 600000),
      },
    });
  });
  afterAll(async () => {
    await app.close();
    await prisma.draft.deleteMany({ where: { id: { in: drafts } } });
    await prisma.document.deleteMany({ where: { id: { in: docs } } });
    await prisma.mcpClientGrant.delete({ where: { id: grantId } });
    await prisma.mcpOAuthClient.delete({ where: { id: clientId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  it("forks all history before a candidate, serves one snapshot, and never recopies", async () => {
    const id = await document();
    const open = await mainComment(id),
      closed = await mainComment(id, 1, true);
    const target = await fork(id);
    const copies = await prisma.draftPreviewComment.findMany({
      where: { targetId: target.id },
    });
    expect(copies).toHaveLength(2);
    expect(copies.find((c) => c.sourceCommentId === open.id)).toMatchObject({
      origin: "inherited",
      body: open.body,
      createdBy: open.createdBy,
      createdAt: open.createdAt,
      sourceRowVersion: 1,
      sourceDocumentRevision: 1,
    });
    expect(
      copies.find((c) => c.sourceCommentId === closed.id)?.disposition,
    ).toBe("closed");
    const token = `draftsec_${randomBytes(32).toString("base64url")}`;
    await prisma.draft.update({
      where: { id: target.draftId },
      data: {
        mcpClientGrantId: grantId,
        bearerHash: createHash("sha256").update(token).digest("hex"),
        bearerExpiresAt: new Date(Date.now() + 60000),
      },
    });
    const first = await draftCommentEvents(target.draftId, token, id);
    expect(first.items).toHaveLength(2);
    expect(first.comments).toHaveLength(1);
    expect(first.comments[0]?.sourceCommentId).toBe(open.id);
    expect(
      (await draftCommentEvents(target.draftId, token, id, 0, true)).comments,
    ).toHaveLength(2);
    expect(
      (
        await draftCommentEvents(
          target.draftId,
          token,
          id,
          first.feedbackSequence,
        )
      ).items,
    ).toHaveLength(0);
    const context = await loadAiContextComments(target.draftId, target.id, id);
    expect(context.draft[0]?.id).toBe(
      copies.find((c) => c.sourceCommentId === open.id)?.id,
    );
    expect(context.closed).toHaveLength(1);
    const copy = copies.find((c) => c.sourceCommentId === open.id)!;
    await updateDraftPreviewComment(user(0), {
      draftGuid: target.draftId,
      docGuid: id,
      commentId: copy.id,
      rowVersion: copy.rowVersion,
      disposition: "closed",
      closureReason: "dismissed",
    });
    await mainComment(id);
    await prisma.$transaction((tx) =>
      initializeDraftComments(tx, target.draftId),
    );
    expect(
      await prisma.draftPreviewComment.count({
        where: { targetId: target.id },
      }),
    ).toBe(2);
    expect(
      (
        await prisma.draftPreviewComment.findUniqueOrThrow({
          where: { id: copy.id },
        })
      ).disposition,
    ).toBe("closed");
  });

  it.each(
    [false, true].flatMap((mainClosed) =>
      [false, true].map((draftClosed) => ({ mainClosed, draftClosed })),
    ),
  )(
    "owner inherited merge: main closed=$mainClosed, draft closed=$draftClosed",
    async ({ mainClosed, draftClosed }) => {
      const id = await document(),
        comment = await mainComment(id);
      const target = await fork(id);
      await stage(target);
      const copy = await prisma.draftPreviewComment.findFirstOrThrow({
        where: { targetId: target.id },
      });
      if (mainClosed)
        await prisma.documentComment.update({
          where: { id: comment.id },
          data: {
            disposition: "closed",
            closureReason: "dismissed",
            rowVersion: { increment: 1 },
          },
        });
      if (draftClosed)
        await updateDraftPreviewComment(user(0), {
          draftGuid: target.draftId,
          docGuid: id,
          commentId: copy.id,
          rowVersion: copy.rowVersion,
          disposition: "closed",
          closureReason: "addressed",
        });
      const addedLater = await mainComment(id, 2);
      await merge(id, await snapshot(target));
      const result = await prisma.documentComment.findUniqueOrThrow({
        where: { id: comment.id },
      });
      expect(result.disposition).toBe(
        mainClosed || draftClosed ? "closed" : "open",
      );
      if (mainClosed) expect(result.closureReason).toBe("dismissed");
      if (mainClosed && draftClosed)
        expect(
          await prisma.commentEvent.count({
            where: { commentId: comment.id, eventType: "closed" },
          }),
        ).toBe(1);
      expect(
        await prisma.documentComment.findUnique({
          where: { id: addedLater.id },
        }),
      ).not.toBeNull();
    },
  );

  it.each([false, true])(
    "promotes independent draft comments once, closed=%s",
    async (closed) => {
      const id = await document(),
        target = await fork(id);
      await stage(target);
      for (let n = 0; n < 2; n++) {
        const comment = await createDraftPreviewComment(user(0), {
          draftGuid: target.draftId,
          docGuid: id,
          body: "Same text",
          baseRevision: 1,
          anchor: anchor(changed),
        });
        if (closed)
          await updateDraftPreviewComment(user(0), {
            draftGuid: target.draftId,
            docGuid: id,
            commentId: comment.id,
            rowVersion: comment.rowVersion,
            disposition: "closed",
            closureReason: "addressed",
          });
      }
      const frozen = await snapshot(target);
      await merge(id, frozen);
      await merge(id, frozen);
      const promoted = await prisma.documentComment.findMany({
        where: { documentId: id },
      });
      expect(promoted).toHaveLength(2);
      expect(
        promoted.every(
          (c) =>
            c.disposition === (closed ? "closed" : "open") &&
            c.createdBy === userIds[0] &&
            c.draftOriginId,
        ),
      ).toBe(true);
      expect(
        await prisma.commentEvent.count({ where: { documentId: id } }),
      ).toBe(closed ? 6 : 4);
    },
  );

  it.each(
    [false, true].flatMap((mainClosed) =>
      [false, true].map((draftClosed) => ({ mainClosed, draftClosed })),
    ),
  )(
    "proposal-local main closed=$mainClosed, draft closed=$draftClosed",
    async ({ mainClosed, draftClosed }) => {
      const id = await document(),
        main = await mainComment(id, 1),
        target = await fork(id, 1);
      await stage(target, 1);
      if (mainClosed)
        await prisma.documentComment.update({
          where: { id: main.id },
          data: {
            disposition: "closed",
            closureReason: "dismissed",
            rowVersion: { increment: 1 },
          },
        });
      const copy = await prisma.draftPreviewComment.findFirstOrThrow({
        where: { targetId: target.id },
      });
      await updateDraftPreviewComment(user(1), {
        draftGuid: target.draftId,
        docGuid: id,
        commentId: copy.id,
        rowVersion: copy.rowVersion,
        body: "Local wording",
      });
      if (draftClosed)
        await updateDraftPreviewComment(user(1), {
          draftGuid: target.draftId,
          docGuid: id,
          commentId: copy.id,
          rowVersion: copy.rowVersion + 1,
          disposition: "closed",
        });
      await createDraftPreviewComment(user(1), {
        draftGuid: target.draftId,
        docGuid: id,
        body: "Local new comment",
        baseRevision: 1,
        anchor: anchor(changed),
      });
      await submitBrowserDraftChange(user(1), target.draftId);
      const preview = await browserDraftPreview(user(1), target.draftId);
      const committed = await acceptDraft(user(1), {
        draftGuid: target.draftId,
        workspaceRevision: preview.workspaceRevision,
      });
      expect(committed.proposals[0]?.status).toBe("open");
      const proposalId = committed.proposals[0]!.proposalId;
      const frozen = (
        await prisma.documentChangeProposal.findUniqueOrThrow({
          where: { id: proposalId },
        })
      ).commentSnapshot;
      expect(frozen).not.toBeNull();
      // Even a later storage edit cannot change the frozen proposal.
      await prisma.draftPreviewComment.update({
        where: { id: copy.id },
        data: { body: "Later wording" },
      });
      await acceptProtocolProposal(user(0), id, proposalId);
      expect(
        (await prisma.document.findUniqueOrThrow({ where: { id } }))
          .contentMyst,
      ).toBe(changed);
      const after = await prisma.documentComment.findUniqueOrThrow({
        where: { id: main.id },
      });
      expect(after.body).toBe(main.body);
      expect(after.disposition).toBe(mainClosed ? "closed" : "open");
      expect(
        await prisma.documentComment.count({ where: { documentId: id } }),
      ).toBe(1);
      expect(
        (await browserDraftPreview(user(1), target.draftId)).documents[0]
          ?.comments,
      ).toHaveLength(2);
    },
  );

  it.each([
    ["Original feedback", "Original feedback", "Original feedback"],
    ["Main edit", "Original feedback", "Main edit"],
    ["Original feedback", "Draft edit", "Draft edit"],
    ["Shared", "Shared", "Shared"],
  ])(
    "merges wording main=%s, draft=%s",
    async (mainBody, draftBody, result) => {
      const id = await document(),
        main = await mainComment(id, 0),
        target = await fork(id);
      await stage(target);
      const copy = await prisma.draftPreviewComment.findFirstOrThrow({
        where: { targetId: target.id },
      });
      await prisma.documentComment.update({
        where: { id: main.id },
        data: { body: mainBody, rowVersion: { increment: 1 } },
      });
      await updateDraftPreviewComment(user(0), {
        draftGuid: target.draftId,
        docGuid: id,
        commentId: copy.id,
        rowVersion: copy.rowVersion,
        body: draftBody,
      });
      await merge(id, await snapshot(target));
      expect(
        (
          await prisma.documentComment.findUniqueOrThrow({
            where: { id: main.id },
          })
        ).body,
      ).toBe(result);
    },
  );

  it("lets a coowner merge their draft comments and lets another owner accept that snapshot", async () => {
    const id = await document();
    await prisma.documentOwner.create({
      data: { documentId: id, userId: userIds[1]!, addedBy: userIds[0]! },
    });
    const main = await mainComment(id, 2);
    const target = await fork(id, 1);
    expect(target.commentPolicy).toBe("owner_merge");
    await stage(target, 1);
    const copy = await prisma.draftPreviewComment.findFirstOrThrow({
      where: { targetId: target.id, sourceCommentId: main.id },
    });
    await updateDraftPreviewComment(user(1), {
      draftGuid: target.draftId,
      docGuid: id,
      commentId: copy.id,
      rowVersion: copy.rowVersion,
      disposition: "closed",
      closureReason: "addressed",
    });
    const frozen = await snapshot(target);
    await merge(id, frozen, 0);
    expect(
      await prisma.documentComment.findUniqueOrThrow({
        where: { id: main.id },
      }),
    ).toMatchObject({
      disposition: "closed",
      dispositionChangedBy: userIds[1],
    });
  });

  it("requires explicit wording choices, rejects stale choices, and rolls back content with comments", async () => {
    const id = await document(),
      main = await mainComment(id, 0),
      target = await fork(id);
    await stage(target);
    const copy = await prisma.draftPreviewComment.findFirstOrThrow({
      where: { targetId: target.id },
    });
    await updateDraftPreviewComment(user(0), {
      draftGuid: target.draftId,
      docGuid: id,
      commentId: copy.id,
      rowVersion: copy.rowVersion,
      body: "Draft wording",
    });
    await prisma.documentComment.update({
      where: { id: main.id },
      data: { body: "Main wording", rowVersion: { increment: 1 } },
    });
    const frozen = await snapshot(target),
      conflicts = await wordingConflicts(prisma, frozen);
    expect(conflicts).toHaveLength(1);
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.document.update({
          where: { id },
          data: { contentMyst: changed },
        });
        await mergeDraftComments(tx, {
          snapshot: frozen,
          documentId: id,
          actorId: userIds[0]!,
          finalContent: changed,
          revision: 2,
          proposalId: "test",
        });
      }),
    ).rejects.toMatchObject({ code: "COMMENT_WORDING_CONFLICT" });
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id } })).contentMyst,
    ).toBe(source);
    frozen.choices[copy.id] = {
      mainRowVersion: conflicts[0]!.mainRowVersion,
      draftRowVersion: conflicts[0]!.draftRowVersion,
      selection: "draft",
    };
    await prisma.documentComment.update({
      where: { id: main.id },
      data: {
        body: "Later main wording",
        rowVersion: { increment: 1 },
      },
    });
    await expect(merge(id, frozen)).rejects.toMatchObject({
      code: "COMMENT_WORDING_CONFLICT",
    });
    frozen.choices[copy.id]!.mainRowVersion++;
    await merge(id, frozen);
    expect(
      await prisma.documentComment.findUniqueOrThrow({
        where: { id: main.id },
      }),
    ).toMatchObject({ body: "Draft wording", disposition: "open" });
  });

  it("publishes owner comment-only changes without creating a content revision, with idempotent acceptance", async () => {
    const id = await document(),
      main = await mainComment(id),
      target = await fork(id);
    await stage(target, 0, source);
    const copy = await prisma.draftPreviewComment.findFirstOrThrow({
      where: { targetId: target.id },
    });
    await updateDraftPreviewComment(user(0), {
      draftGuid: target.draftId,
      docGuid: id,
      commentId: copy.id,
      rowVersion: copy.rowVersion,
      disposition: "closed",
      closureReason: "addressed",
    });
    await submitBrowserDraftChange(user(0), target.draftId);
    const preview = await browserDraftPreview(user(0), target.draftId);
    const result = await acceptDraft(user(0), {
      draftGuid: target.draftId,
      workspaceRevision: preview.workspaceRevision,
    });
    expect(result.proposals[0]?.autoAccepted).toBe(true);
    expect(
      (
        await prisma.documentComment.findUniqueOrThrow({
          where: { id: main.id },
        })
      ).disposition,
    ).toBe("closed");
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id } }))
        .currentRevisionNumber,
    ).toBe(1);
    expect(
      await prisma.documentRevision.count({ where: { documentId: id } }),
    ).toBe(1);
    await acceptDraft(user(0), {
      draftGuid: target.draftId,
      workspaceRevision: preview.workspaceRevision,
    });
    await acceptProtocolProposal(user(0), id, result.proposals[0]!.proposalId);
    expect(
      await prisma.commentEvent.count({
        where: { commentId: main.id, eventType: "closed" },
      }),
    ).toBe(1);
  });

  it("enforces main author/owner permissions, permanent closure, and idempotent HTTP closure", async () => {
    const id = await document(),
      comment = await mainComment(id);
    const request = (
      n: number,
      path: string,
      payload: unknown = { rowVersion: 1 },
    ) =>
      app.inject({
        method: "POST",
        url: `/api/v1/documents/${id}/comments/${comment.id}/${path}`,
        headers: { cookie: cookies[n]! },
        payload: payload as object,
      });
    expect((await request(2, "close")).statusCode).toBe(403);
    expect((await request(0, "close")).statusCode).toBe(200);
    const repeat = await request(1, "ignore");
    expect(repeat.statusCode, repeat.body).toBe(200);
    expect(repeat.json().closureReason).toBeNull();
    expect((await request(0, "reopen", { rowVersion: 2 })).statusCode).toBe(
      404,
    );
    expect(
      await prisma.commentEvent.count({
        where: { commentId: comment.id, eventType: "closed" },
      }),
    ).toBe(1);
    await expect(
      prisma.documentComment.update({
        where: { id: comment.id },
        data: { disposition: "open" },
      }),
    ).rejects.toThrow("permanent");
    const edit = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}/comments/${comment.id}`,
      headers: { cookie: cookies[0]! },
      payload: { body: "Forged edit", rowVersion: 2 },
    });
    expect(edit.statusCode).toBe(403);
    const authorEdit = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}/comments/${comment.id}`,
      headers: { cookie: cookies[1]! },
      payload: {
        body: "Cannot edit a closed comment",
        rowVersion: repeat.json().rowVersion,
      },
    });
    expect(authorEdit.statusCode, authorEdit.body).toBe(409);
    expect(authorEdit.json().code).toBe("COMMENT_CLOSED");
    expect(
      (
        await prisma.documentComment.findUniqueOrThrow({
          where: { id: comment.id },
        })
      ).body,
    ).toBe(comment.body);
  });

  it("initializes a legacy active draft once while preserving existing draft-origin comments", async () => {
    const id = await document();
    await mainComment(id);
    const legacy = draftGuid();
    drafts.push(legacy);
    await prisma.draft.create({
      data: {
        id: legacy,
        assignedTo: userIds[0]!,
        createdBy: userIds[0]!,
        instructions: "Legacy",
        status: "in_progress",
        targets: {
          create: {
            docGuid: id,
            operation: "update",
            baseVersion: 1,
            baseSha256: contentHash(source),
          },
        },
      },
    });
    const target = await prisma.draftDocumentTarget.findUniqueOrThrow({
      where: { draftId_docGuid: { draftId: legacy, docGuid: id } },
    });
    const existing = await prisma.draftPreviewComment.create({
      data: {
        draftId: legacy,
        targetId: target.id,
        body: "Original feedback",
        createdBy: userIds[0]!,
        originalAnchor: anchor() as never,
        currentAnchor: anchor() as never,
        lastReconciledRevision: 1,
        feedbackSequence: 1,
      },
    });
    await prisma.draft.update({
      where: { id: legacy },
      data: { feedbackSequence: 1 },
    });
    await openBrowserDraft(legacy, user(0));
    await openBrowserDraft(legacy, user(0));
    const comments = await prisma.draftPreviewComment.findMany({
      where: { targetId: target.id },
    });
    expect(comments).toHaveLength(2);
    expect(comments.find((c) => c.id === existing.id)).toMatchObject({
      origin: "draft",
      sourceCommentId: null,
    });
    expect(
      comments.find((c) => c.origin === "inherited")?.forkedAt?.getTime(),
    ).toBeGreaterThanOrEqual(existing.createdAt.getTime());
    await prisma.draft.update({
      where: { id: legacy },
      data: { status: "committed" },
    });
    await prisma.draftDocumentTarget.update({
      where: { id: target.id },
      data: { commentsInitializedAt: null },
    });
    await prisma.$transaction((tx) => initializeDraftComments(tx, legacy));
    expect(
      (
        await prisma.draftDocumentTarget.findUniqueOrThrow({
          where: { id: target.id },
        })
      ).commentsInitializedAt,
    ).toBeNull();
  });
  it("uses separate policies for mixed targets and promotes comments on a new document", async () => {
    const own = await document(),
      other = await document(1);
    await mainComment(own);
    await mainComment(other);
    const created = await createDraft(user(0), {
      instructions: "Mixed",
      targets: [
        { operation: "update", docGuid: own },
        { operation: "update", docGuid: other },
        { operation: "create", documentType: "component" },
      ],
    });
    drafts.push(created.draftGuid);
    const newId = created.targets.find(
      (t) => t.operation === "create",
    )!.docGuid;
    docs.push(newId);
    await openBrowserDraft(created.draftGuid, user(0));
    for (const target of created.targets) {
      await stage({ draftId: created.draftGuid, docGuid: target.docGuid });
      await createDraftPreviewComment(user(0), {
        draftGuid: created.draftGuid,
        docGuid: target.docGuid,
        body: "Draft feedback",
        baseRevision: 1,
        anchor: anchor(changed),
      });
    }
    await submitBrowserDraftChange(user(0), created.draftGuid);
    const preview = await browserDraftPreview(user(0), created.draftGuid);
    const committed = await acceptDraft(user(0), {
      draftGuid: created.draftGuid,
      workspaceRevision: preview.workspaceRevision,
    });
    expect(committed.proposals.filter((p) => p.autoAccepted)).toHaveLength(2);
    expect(committed.proposals.find((p) => p.docGuid === other)?.status).toBe(
      "open",
    );
    expect(
      await prisma.documentComment.count({ where: { documentId: own } }),
    ).toBe(2);
    expect(
      await prisma.documentComment.count({ where: { documentId: newId } }),
    ).toBe(1);
    expect(
      await prisma.documentComment.count({ where: { documentId: other } }),
    ).toBe(1);
    const proposal = committed.proposals.find((p) => p.docGuid === other)!;
    await acceptProtocolProposal(user(1), other, proposal.proposalId);
    expect(
      await prisma.documentComment.count({ where: { documentId: other } }),
    ).toBe(1);
  });

  it("rejects forged provenance and an agent's author edit of an inherited comment", async () => {
    const id = await document();
    await mainComment(id, 1);
    const target = await fork(id);
    await stage(target);
    const copy = await prisma.draftPreviewComment.findFirstOrThrow({
      where: { targetId: target.id },
    });
    const token = `draftsec_${randomBytes(32).toString("base64url")}`;
    await prisma.draft.update({
      where: { id: target.draftId },
      data: {
        mcpClientGrantId: grantId,
        bearerHash: createHash("sha256").update(token).digest("hex"),
        bearerExpiresAt: new Date(Date.now() + 60000),
      },
    });
    const endpoint = `/drafts/${target.draftId}/documents/${id}/comments`;
    const headers = { authorization: `Bearer ${token}` };
    const forged = await app.inject({
      method: "POST",
      url: endpoint,
      headers,
      payload: {
        body: "Forged",
        baseRevision: 1,
        anchor: anchor(changed),
        origin: "inherited",
        sourceCommentId: randomUUID(),
      },
    });
    expect(forged.statusCode, forged.body).toBe(400);
    const edit = await app.inject({
      method: "PATCH",
      url: `${endpoint}/${copy.id}`,
      headers,
      payload: {
        body: "Cannot edit someone else's wording",
        rowVersion: copy.rowVersion,
      },
    });
    expect(edit.statusCode, edit.body).toBe(403);
    const close = await app.inject({
      method: "POST",
      url: `${endpoint}/${copy.id}/close`,
      headers,
      payload: { rowVersion: copy.rowVersion },
    });
    expect(close.statusCode, close.body).toBe(200);
    expect(close.json()).toMatchObject({
      disposition: "closed",
      closureReason: null,
      author: { id: userIds[1] },
    });
    const repeatInBrowser = await app.inject({
      method: "POST",
      url: `/api/v1/editorial-drafts/${target.draftId}/preview/documents/${id}/comments/${copy.id}/close`,
      headers: { cookie: cookies[0]! },
      payload: { rowVersion: close.json().rowVersion },
    });
    expect(repeatInBrowser.statusCode, repeatInBrowser.body).toBe(200);
    expect(repeatInBrowser.json().closureReason).toBeNull();
    const reopen = await app.inject({
      method: "PATCH",
      url: `${endpoint}/${copy.id}`,
      headers,
      payload: {
        disposition: "open",
        rowVersion: close.json().rowVersion,
        body: "Cannot reopen",
      },
    });
    expect(reopen.statusCode).toBe(400);
  });

  it("rejects policy changes and missing inherited sources without recreating comments", async () => {
    const id = await document(),
      main = await mainComment(id),
      target = await fork(id);
    await stage(target);
    const frozen = await snapshot(target);
    await prisma.draft.update({
      where: { id: target.draftId },
      data: { assignedTo: userIds[1]! },
    });
    await expect(merge(id, frozen)).rejects.toMatchObject({
      code: "COMMENT_POLICY_CHANGED",
    });
    await prisma.draft.update({
      where: { id: target.draftId },
      data: { assignedTo: userIds[0]! },
    });
    await prisma.documentComment.delete({ where: { id: main.id } });
    await expect(merge(id, frozen)).rejects.toMatchObject({
      code: "COMMENT_SOURCE_DELETED",
    });
    expect(
      await prisma.documentComment.count({ where: { documentId: id } }),
    ).toBe(0);
  });

  it("reconciles inherited anchors through the first upload and never closes missing passages", async () => {
    const id = await document(),
      main = await mainComment(id),
      target = await fork(id);
    const first = source.replace("selected words", "selected extra words");
    await stage(target, 0, first);
    const copy = await prisma.draftPreviewComment.findFirstOrThrow({
      where: { targetId: target.id },
    });
    expect(copy).toMatchObject({
      disposition: "open",
      anchorHealth: "attached",
    });
    expect(
      (copy.currentAnchor as unknown as CommentAnchorV1Data).exactSource,
    ).toBe("selected extra words");
    const candidate = await prisma.draftDocumentCandidate.findUniqueOrThrow({
      where: { targetId: target.id },
    });
    await stageDraftDocument({
      principal: user(0),
      draftGuid: target.draftId,
      docGuid: id,
      bytes: Buffer.from("# Test\n\nEntirely replaced.\n"),
      editorType: "user",
      ifMatch: `"draft-document-${candidate.revision}-sha256-${candidate.contentSha256}"`,
    });
    const missing = await prisma.draftPreviewComment.findUniqueOrThrow({
      where: { id: copy.id },
    });
    expect(missing).toMatchObject({
      disposition: "open",
      anchorHealth: "orphaned",
    });
    expect(missing.originalAnchor).toEqual(main.originalAnchor);
  });

  it("does not turn local-only feedback into a proposal or propagate on save, discard or rejection", async () => {
    const id = await document(),
      main = await mainComment(id),
      target = await fork(id, 1);
    await stage(target, 1, source);
    const copy = await prisma.draftPreviewComment.findFirstOrThrow({
      where: { targetId: target.id },
    });
    await updateDraftPreviewComment(user(1), {
      draftGuid: target.draftId,
      docGuid: id,
      commentId: copy.id,
      rowVersion: copy.rowVersion,
      disposition: "closed",
    });
    await expect(
      submitBrowserDraftChange(user(1), target.draftId),
    ).rejects.toMatchObject({ code: "PROPOSAL_NO_CHANGES" });
    await saveDraft(user(1), target.draftId);
    expect(
      (
        await prisma.documentComment.findUniqueOrThrow({
          where: { id: main.id },
        })
      ).disposition,
    ).toBe("open");
    await discardDraft(user(1), target.draftId);
    expect(
      (
        await prisma.documentComment.findUniqueOrThrow({
          where: { id: main.id },
        })
      ).disposition,
    ).toBe("open");
    const proposalTarget = await fork(id, 1);
    await stage(proposalTarget, 1);
    await submitBrowserDraftChange(user(1), proposalTarget.draftId);
    const preview = await browserDraftPreview(user(1), proposalTarget.draftId);
    const proposal = await acceptDraft(user(1), {
      draftGuid: proposalTarget.draftId,
      workspaceRevision: preview.workspaceRevision,
    });
    await closeProtocolProposal(
      user(0),
      id,
      proposal.proposals[0]!.proposalId,
      "rejected",
    );
    expect(
      (
        await prisma.documentComment.findUniqueOrThrow({
          where: { id: main.id },
        })
      ).disposition,
    ).toBe("open");
  });

  it("preserves both independent closure reasons and handles concurrent closure retries", async () => {
    const id = await document(),
      main = await mainComment(id),
      target = await fork(id);
    await stage(target);
    const copy = await prisma.draftPreviewComment.findFirstOrThrow({
      where: { targetId: target.id },
    });
    const local = await Promise.all(
      [0, 1].map(() =>
        updateDraftPreviewComment(user(0), {
          draftGuid: target.draftId,
          docGuid: id,
          commentId: copy.id,
          rowVersion: copy.rowVersion,
          disposition: "closed",
          closureReason: "addressed",
        }),
      ),
    );
    expect(local.every((c) => c.disposition === "closed")).toBe(true);
    const endpoint = `/api/v1/documents/${id}/comments/${main.id}/ignore`;
    const requests = await Promise.all(
      [0, 1].map(() =>
        app.inject({
          method: "POST",
          url: endpoint,
          headers: { cookie: cookies[0]! },
          payload: { rowVersion: 1 },
        }),
      ),
    );
    expect(requests.map((r) => r.statusCode)).toEqual([200, 200]);
    await merge(id, await snapshot(target));
    const result = await prisma.documentComment.findUniqueOrThrow({
      where: { id: main.id },
    });
    expect(result).toMatchObject({
      disposition: "closed",
      closureReason: "dismissed",
    });
    const events = await prisma.commentEvent.findMany({
      where: { commentId: main.id, eventType: "closed" },
    });
    expect(events).toHaveLength(2);
    expect(
      events.map((e) => (e.metadata as { reason: string }).reason).sort(),
    ).toEqual(["addressed", "dismissed"]);
  });

  it("reconciles promoted and main anchors against content merged from both sides", async () => {
    const id = await document(),
      main = await mainComment(id),
      target = await fork(id);
    await stage(target);
    const draftComment = await createDraftPreviewComment(user(0), {
      draftGuid: target.draftId,
      docGuid: id,
      body: "Draft anchor",
      baseRevision: 1,
      anchor: anchor(changed),
    });
    const mainContent = source.replace("Before", "Main addition.\n\nBefore");
    const edit = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}`,
      headers: { cookie: cookies[0]! },
      payload: { baseRevision: 1, contentMyst: mainContent },
    });
    expect(edit.statusCode, edit.body).toBe(200);
    const late = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${id}/comments`,
      headers: { cookie: cookies[1]! },
      payload: {
        body: "Late main feedback",
        baseRevision: 2,
        anchor: anchor(mainContent, 2),
      },
    });
    expect(late.statusCode, late.body).toBe(201);
    await submitBrowserDraftChange(user(0), target.draftId);
    const preview = await browserDraftPreview(user(0), target.draftId);
    const accepted = await acceptDraft(user(0), {
      draftGuid: target.draftId,
      workspaceRevision: preview.workspaceRevision,
    });
    expect(accepted.proposals[0]?.autoAccepted).toBe(true);
    const final = await prisma.document.findUniqueOrThrow({ where: { id } });
    expect(final.contentMyst).toContain("Main addition.");
    expect(final.contentMyst).toContain("An addition.");
    expect(final.contentMyst).not.toBe(mainContent);
    expect(final.contentMyst).not.toBe(changed);
    const comments = await prisma.documentComment.findMany({
      where: { documentId: id },
    });
    expect(comments).toHaveLength(3);
    expect(
      comments.find((c) => c.draftOriginId === draftComment.id),
    ).toBeDefined();
    expect(comments.find((c) => c.id === main.id)).toBeDefined();
    for (const comment of comments) {
      const current = comment.currentAnchor as unknown as CommentAnchorV1Data;
      expect(comment.disposition).toBe("open");
      expect(comment.anchorHealth).toBe("attached");
      expect(current.anchorRevision).toBe(3);
      expect(
        final.contentMyst.slice(current.startOffset, current.endOffset),
      ).toBe(current.exactSource);
    }
  });

  it("migrates current dispositions without rewriting historical closures and reopenings", async () => {
    const sql = readFileSync(
      new URL(
        "../../../packages/database/prisma/migrations/20261019000000_draft_comment_snapshots/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const stateMigration = sql.slice(
      sql.indexOf("UPDATE document_comments SET"),
      sql.indexOf("CREATE FUNCTION prevent_comment_reopening"),
    );
    await prisma.$transaction(async (tx) => {
      for (const table of ["document_comments", "draft_preview_comments"])
        await tx.$executeRawUnsafe(
          `CREATE TEMP TABLE ${table} (id text, disposition text, closure_reason text) ON COMMIT DROP`,
        );
      await tx.$executeRawUnsafe(
        "CREATE TEMP TABLE old_comment_events (event_type text) ON COMMIT DROP",
      );
      await tx.$executeRawUnsafe(
        "INSERT INTO old_comment_events VALUES ('resolved'), ('reopened')",
      );
      for (const table of ["document_comments", "draft_preview_comments"])
        await tx.$executeRawUnsafe(
          `INSERT INTO ${table} (id, disposition) VALUES ('a', 'open'), ('b', 'resolved'), ('c', 'ignored')`,
        );
      for (const statement of stateMigration.split(";").filter((s) => s.trim()))
        await tx.$executeRawUnsafe(statement);
      for (const table of ["document_comments", "draft_preview_comments"])
        expect(
          await tx.$queryRawUnsafe(
            `SELECT disposition, closure_reason FROM ${table} ORDER BY id`,
          ),
        ).toEqual([
          { disposition: "open", closure_reason: null },
          { disposition: "closed", closure_reason: "addressed" },
          { disposition: "closed", closure_reason: "dismissed" },
        ]);
      expect(
        await tx.$queryRawUnsafe("SELECT event_type FROM old_comment_events"),
      ).toEqual([{ event_type: "resolved" }, { event_type: "reopened" }]);
    });
  });
  it("requires a current comment wording selection before committing an owner draft", async () => {
    const id = await document(),
      main = await mainComment(id, 0),
      target = await fork(id);
    await stage(target);
    const copy = await prisma.draftPreviewComment.findFirstOrThrow({
      where: { targetId: target.id },
    });
    await updateDraftPreviewComment(user(0), {
      draftGuid: target.draftId,
      docGuid: id,
      commentId: copy.id,
      rowVersion: copy.rowVersion,
      body: "Draft wording",
    });
    await prisma.documentComment.update({
      where: { id: main.id },
      data: { body: "Main wording", rowVersion: { increment: 1 } },
    });
    await submitBrowserDraftChange(user(0), target.draftId);
    const preview = await browserDraftPreview(user(0), target.draftId);
    expect(preview.documents[0]?.commentConflicts).toHaveLength(1);
    const endpoint = `/api/v1/editorial-drafts/${target.draftId}/preview/accept`;
    const missing = await app.inject({
      method: "POST",
      url: endpoint,
      headers: { cookie: cookies[0]! },
      payload: { workspaceRevision: preview.workspaceRevision },
    });
    expect(missing.statusCode, missing.body).toBe(409);
    expect(missing.json().code).toBe("COMMENT_WORDING_CONFLICT");
    expect(
      await prisma.documentChangeProposal.count({
        where: { draftId: target.draftId },
      }),
    ).toBe(0);
    expect(
      (await prisma.draft.findUniqueOrThrow({ where: { id: target.draftId } }))
        .status,
    ).toBe("in_progress");
    const conflict = preview.documents[0]!.commentConflicts[0]!;
    const accepted = await app.inject({
      method: "POST",
      url: endpoint,
      headers: { cookie: cookies[0]! },
      payload: {
        workspaceRevision: preview.workspaceRevision,
        commentChoices: {
          [copy.id]: {
            mainRowVersion: conflict.mainRowVersion,
            draftRowVersion: conflict.draftRowVersion,
            selection: "draft",
          },
        },
      },
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(accepted.json().proposals[0].autoAccepted).toBe(true);
    expect(
      (
        await prisma.documentComment.findUniqueOrThrow({
          where: { id: main.id },
        })
      ).body,
    ).toBe("Draft wording");
  });
  it("keeps unanchored promoted evidence in its draft revision domain on subsequent forks", async () => {
    const id = await document(),
      target = await fork(id);
    await stage(target);
    for (let n = 0; n < 4; n++) {
      const candidate = await prisma.draftDocumentCandidate.findUniqueOrThrow({
        where: { targetId: target.id },
      });
      await stageDraftDocument({
        principal: user(0),
        draftGuid: target.draftId,
        docGuid: id,
        bytes: Buffer.from(changed + `\nRevision ${n}.\n`),
        editorType: "user",
        ifMatch: `"draft-document-${candidate.revision}-sha256-${candidate.contentSha256}"`,
      });
    }
    const fifth = await prisma.draftDocumentCandidate.findUniqueOrThrow({
      where: { targetId: target.id },
    });
    expect(fifth.revision).toBe(5);
    const comment = await createDraftPreviewComment(user(0), {
      draftGuid: target.draftId,
      docGuid: id,
      body: "Keep the original evidence",
      baseRevision: fifth.revision,
      anchor: anchor(fifth.contentMyst, fifth.revision),
    });
    await stageDraftDocument({
      principal: user(0),
      draftGuid: target.draftId,
      docGuid: id,
      bytes: Buffer.from("# Test\n\nEverything was replaced.\n"),
      editorType: "user",
      ifMatch: `"draft-document-${fifth.revision}-sha256-${fifth.contentSha256}"`,
    });
    await submitBrowserDraftChange(user(0), target.draftId);
    const preview = await browserDraftPreview(user(0), target.draftId);
    const result = await acceptDraft(user(0), {
      draftGuid: target.draftId,
      workspaceRevision: preview.workspaceRevision,
    });
    expect(result.proposals[0]?.autoAccepted).toBe(true);
    const promoted = await prisma.documentComment.findUniqueOrThrow({
      where: { draftOriginId: comment.id },
    });
    expect(promoted).toMatchObject({
      disposition: "open",
      anchorHealth: "orphaned",
    });
    expect(
      (promoted.currentAnchor as unknown as CommentAnchorV1Data).anchorRevision,
    ).toBe(5);
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id } }))
        .currentRevisionNumber,
    ).toBe(2);
    const next = await fork(id);
    const inherited = await prisma.draftPreviewComment.findFirstOrThrow({
      where: { targetId: next.id },
    });
    expect(inherited).toMatchObject({
      sourceCommentId: promoted.id,
      anchorHealth: "orphaned",
      disposition: "open",
      sourceDocumentRevision: 2,
    });
    expect(inherited.originalAnchor).toEqual(promoted.originalAnchor);
  });
  it("prevents editing a closed draft comment through browser and agent APIs", async () => {
    const id = await document();
    await mainComment(id, 0);
    const target = await fork(id);
    await stage(target);
    const copy = await prisma.draftPreviewComment.findFirstOrThrow({
      where: { targetId: target.id },
    });
    const closed = await updateDraftPreviewComment(user(0), {
      draftGuid: target.draftId,
      docGuid: id,
      commentId: copy.id,
      rowVersion: copy.rowVersion,
      disposition: "closed",
    });
    const token = `draftsec_${randomBytes(32).toString("base64url")}`;
    await prisma.draft.update({
      where: { id: target.draftId },
      data: {
        mcpClientGrantId: grantId,
        bearerHash: createHash("sha256").update(token).digest("hex"),
        bearerExpiresAt: new Date(Date.now() + 60000),
      },
    });
    for (const [url, headers] of [
      [
        `/api/v1/editorial-drafts/${target.draftId}/preview/documents/${id}/comments/${copy.id}`,
        { cookie: cookies[0]! },
      ],
      [
        `/drafts/${target.draftId}/documents/${id}/comments/${copy.id}`,
        { authorization: `Bearer ${token}` },
      ],
    ] as const) {
      const response = await app.inject({
        method: "PATCH",
        url,
        headers,
        payload: {
          body: "Cannot change this closed comment",
          rowVersion: closed.rowVersion,
        },
      });
      expect(response.statusCode, response.body).toBe(409);
      expect(response.json().code).toBe("COMMENT_CLOSED");
    }
    expect(
      (
        await prisma.draftPreviewComment.findUniqueOrThrow({
          where: { id: copy.id },
        })
      ).body,
    ).toBe(copy.body);
  });

  it("keeps closed main wording when an earlier draft edit is merged", async () => {
    const id = await document(),
      main = await mainComment(id, 0),
      target = await fork(id);
    await stage(target);
    const copy = await prisma.draftPreviewComment.findFirstOrThrow({
      where: { targetId: target.id },
    });
    await updateDraftPreviewComment(user(0), {
      draftGuid: target.draftId,
      docGuid: id,
      commentId: copy.id,
      rowVersion: copy.rowVersion,
      body: "Earlier draft wording",
    });
    await prisma.documentComment.update({
      where: { id: main.id },
      data: {
        body: "Final wording in main",
        disposition: "closed",
        rowVersion: { increment: 1 },
      },
    });
    const frozen = await snapshot(target);
    expect(await wordingConflicts(prisma, frozen)).toHaveLength(0);
    await merge(id, frozen);
    expect(
      await prisma.documentComment.findUniqueOrThrow({
        where: { id: main.id },
      }),
    ).toMatchObject({
      body: "Final wording in main",
      disposition: "closed",
    });
  });
  it("lets scoped agents comment on another owner's style guide and exposes it to both author and owner", async () => {
    const id = await document(1);
    await prisma.document.update({
      where: { id },
      data: { documentType: "document_spec" },
    });
    const agent: Principal = {
      ...user(0),
      channel: "mcp",
      clientName: "Review agent",
      clientGrantId: grantId,
      scopes: new Set(["documents:read", "comments:create"]),
    };
    const input = {
      docGuid: id,
      body: "Add XYZ to this page",
      baseRevision: 1,
    };
    await expect(
      documentCommentCreate(
        { ...agent, scopes: new Set(["documents:read"]) },
        input,
      ),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_SCOPE" });
    const comment = await documentCommentCreate(agent, input);
    expect(comment).toMatchObject({
      body: input.body,
      currentAnchor: null,
      anchorHealth: "unanchored",
      disposition: "open",
      authorId: userIds[0],
      agentName: "Review agent",
    });
    expect(await documentCommentsRead(agent, { docGuid: id })).toMatchObject({
      items: [comment],
      nextCursor: null,
    });
    for (const n of [0, 1]) {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/comments/pending",
        headers: { cookie: cookies[n] },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: comment.id,
            document: { id, title: "Test", documentType: "document_spec" },
            canClose: true,
          }),
        ]),
      );
    }
    const unrelated = await app.inject({
      method: "GET",
      url: "/api/v1/comments/pending",
      headers: { cookie: cookies[2] },
    });
    expect(
      unrelated
        .json()
        .items.some((item: { id: string }) => item.id === comment.id),
    ).toBe(false);
    const shared = await app.inject({
      method: "GET",
      url: "/api/v1/comments/pending?scope=all",
      headers: { cookie: cookies[2] },
    });
    expect(shared.json().items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: comment.id, canClose: false }),
      ]),
    );
    const forbiddenClose = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${id}/comments/${comment.id}/close`,
      headers: { cookie: cookies[2] },
      payload: { rowVersion: 1 },
    });
    expect(forbiddenClose.statusCode).toBe(403);
    const closed = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${id}/comments/${comment.id}/close`,
      headers: { cookie: cookies[1] },
      payload: { rowVersion: 1 },
    });
    expect(closed.statusCode).toBe(200);
    expect(
      (await documentCommentsRead(agent, { docGuid: id })).items,
    ).toHaveLength(0);
    expect(
      (await documentCommentsRead(agent, { docGuid: id, includeClosed: true }))
        .items[0]?.disposition,
    ).toBe("closed");
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id } })).contentMyst,
    ).toBe(source);
  });

  it("validates current revisions and exact quotes for agent comments", async () => {
    const id = await document(1);
    const agent: Principal = {
      ...user(0),
      channel: "mcp",
      scopes: new Set(["documents:read", "comments:create"]),
    };
    const input = {
      docGuid: id,
      body: "Clarify this passage",
      baseRevision: 1,
    };
    await expect(
      documentCommentCreate(agent, { ...input, baseRevision: 2 }),
    ).rejects.toMatchObject({ code: "COMMENT_REVISION_STALE" });
    await expect(
      documentCommentCreate(agent, { ...input, body: "  " }),
    ).rejects.toMatchObject({ code: "INVALID_COMMENT_BODY" });
    await expect(
      documentCommentCreate(agent, { ...input, quote: "missing" }),
    ).rejects.toMatchObject({ code: "INVALID_COMMENT_QUOTE" });
    const attached = await documentCommentCreate(agent, {
      ...input,
      quote: "selected words",
    });
    expect(attached).toMatchObject({
      anchorHealth: "attached",
      currentAnchor: { exactSource: "selected words" },
    });
    await prisma.document.update({
      where: { id },
      data: { contentMyst: source + source },
    });
    await expect(
      documentCommentCreate(agent, { ...input, quote: "selected words" }),
    ).rejects.toMatchObject({ code: "INVALID_COMMENT_QUOTE" });
    await prisma.document.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    await expect(documentCommentCreate(agent, input)).rejects.toMatchObject({
      code: "DOCUMENT_NOT_FOUND",
    });
  });

  it("carries whole-page comments through draft snapshots, rewrites, context exports and promotion", async () => {
    const id = await document();
    await createPublishedComment(user(0), {
      documentId: id,
      body: "Add a section",
      baseRevision: 1,
    });
    const target = await fork(id);
    await stage(target);
    const inherited = await prisma.draftPreviewComment.findFirstOrThrow({
      where: { targetId: target.id },
    });
    expect(inherited).toMatchObject({
      currentAnchor: null,
      originalAnchor: null,
      anchorHealth: "unanchored",
      failedReconciliationRevision: null,
    });
    const addition = await app.inject({
      method: "POST",
      url: `/api/v1/editorial-drafts/${target.draftId}/preview/documents/${id}/comments`,
      headers: { cookie: cookies[0] },
      payload: { body: "Add examples", baseRevision: 1 },
    });
    expect(addition.statusCode).toBe(201);
    const added = addition.json();
    expect(added).toMatchObject({
      currentAnchor: null,
      anchorHealth: "unanchored",
    });
    const context = await loadAiContextComments(target.draftId, target.id, id);
    expect(context.draft).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ body: "Add examples", currentAnchor: null }),
      ]),
    );
    await submitBrowserDraftChange(user(0), target.draftId);
    const preview = await app.inject({
      method: "GET",
      url: `/api/v1/editorial-drafts/${target.draftId}/preview`,
      headers: { cookie: cookies[0] },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().documents[0].comments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: added.id, originalAnchor: null }),
      ]),
    );
    const frozen = await snapshot(target);
    await merge(id, frozen);
    expect(
      await prisma.documentComment.findUniqueOrThrow({
        where: { draftOriginId: added.id },
      }),
    ).toMatchObject({
      currentAnchor: null,
      originalAnchor: null,
      anchorHealth: "unanchored",
      failedReconciliationRevision: null,
    });
    const created = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${id}/comments`,
      headers: { cookie: cookies[1] },
      payload: { body: "Another page suggestion", baseRevision: 1 },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      currentAnchor: null,
      anchorHealth: "unanchored",
    });
    const edit = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}`,
      headers: { cookie: cookies[0] },
      payload: {
        contentMyst: "# Test\n\nEntirely rewritten.\n",
        baseRevision: 1,
      },
    });
    expect(edit.statusCode).toBe(200);
    expect(
      await prisma.documentComment.findUniqueOrThrow({
        where: { id: created.json().id },
      }),
    ).toMatchObject({
      currentAnchor: null,
      anchorHealth: "unanchored",
      lastReconciledRevision: 2,
      failedReconciliationRevision: null,
    });
    await prisma.$transaction((tx) =>
      reconcileComments(tx, id, source, "# Test\n\nEntirely rewritten.\n", 2),
    );
    expect(
      await prisma.commentEvent.count({
        where: { documentId: id, eventType: "anchor_orphaned" },
      }),
    ).toBe(0);
  });
  it("paginates pending feedback without including closed comments or deleted pages", async () => {
    const id = await document(2);
    const first = await createPublishedComment(user(2), {
      documentId: id,
      body: "First suggestion",
      baseRevision: 1,
    });
    const second = await createPublishedComment(user(2), {
      documentId: id,
      body: "Second suggestion",
      baseRevision: 1,
    });
    await prisma.documentComment.update({
      where: { id: first.id },
      data: { createdAt: new Date("2099-01-01T00:00:00Z") },
    });
    await prisma.documentComment.update({
      where: { id: second.id },
      data: { createdAt: new Date("2099-01-02T00:00:00Z") },
    });
    const page = await app.inject({
      method: "GET",
      url: "/api/v1/comments/pending?limit=1",
      headers: { cookie: cookies[2] },
    });
    expect(page.json()).toMatchObject({
      items: [{ id: second.id }],
      nextCursor: second.id,
    });
    const next = await app.inject({
      method: "GET",
      url: `/api/v1/comments/pending?limit=1&cursor=${second.id}`,
      headers: { cookie: cookies[2] },
    });
    expect(next.json().items[0].id).toBe(first.id);
    await prisma.documentComment.update({
      where: { id: second.id },
      data: { disposition: "closed" },
    });
    const open = await app.inject({
      method: "GET",
      url: "/api/v1/comments/pending?limit=1",
      headers: { cookie: cookies[2] },
    });
    expect(open.json().items[0].id).toBe(first.id);
    await prisma.document.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    const deleted = await app.inject({
      method: "GET",
      url: "/api/v1/comments/pending",
      headers: { cookie: cookies[2] },
    });
    expect(
      deleted
        .json()
        .items.some((item: { documentId: string }) => item.documentId === id),
    ).toBe(false);
  });
});
