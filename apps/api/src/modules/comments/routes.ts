import {
  hasOwnerInGroups,
  isDocumentOwner,
  ownedBy,
  ownershipInclude,
} from "../documents/ownership.js";
import { HIDDEN_STYLE_GUIDE_IDS } from "../documents/type-availability.js";
import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import {
  CommentStateChange,
  CreateComment,
  DocumentId,
  DocumentComment,
  ReattachComment,
  UpdateComment,
} from "@nucb/contracts";
import { Prisma, prisma, userGroupIds } from "@nucb/database";
import {
  createPublishedComment,
  presentPublishedComment as present,
  publishedCommentInclude,
} from "./published.js";
import { webPrincipal } from "../../auth/principal.js";
import {
  assertCommentEditable,
  canEditCommentBody,
  verifyAnchor,
} from "./service.js";

const Id = Type.Object({
  id: DocumentId,
  commentId: Type.Optional(Type.String({ format: "uuid" })),
});
const CommentId = Type.Object({
  id: DocumentId,
  commentId: Type.String({ format: "uuid" }),
});
const List = Type.Object({
  disposition: Type.Optional(
    Type.Union([Type.Literal("open"), Type.Literal("closed")]),
  ),
  anchorHealth: Type.Optional(
    Type.Union([
      Type.Literal("attached"),
      Type.Literal("ambiguous"),
      Type.Literal("orphaned"),
      Type.Literal("unanchored"),
    ]),
  ),
  limit: Type.Optional(
    Type.Integer({ minimum: 1, maximum: 1000, default: 1000 }),
  ),
  cursor: Type.Optional(Type.String({ format: "uuid" })),
});
const fail = (code: string, message: string, statusCode: number) =>
  Object.assign(new Error(message), { code, statusCode });
const actor = (request: Parameters<typeof webPrincipal>[0]) => {
  const principal = webPrincipal(request);
  return { id: principal.userId, displayName: principal.displayName };
};

export async function commentRoutes(app: FastifyInstance) {
  const PendingQuery = Type.Object({
    scope: Type.Optional(
      Type.Union([Type.Literal("mine"), Type.Literal("all")]),
    ),
    cursor: Type.Optional(Type.String({ format: "uuid" })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
  });
  app.get<{ Querystring: Static<typeof PendingQuery> }>(
    "/comments/pending",
    { schema: { querystring: PendingQuery } },
    async (request) => {
      const user = webPrincipal(request);
      const groupIds = await userGroupIds(user.userId);
      const limit = request.query.limit ?? 50;
      const rows = await prisma.documentComment.findMany({
        where: {
          disposition: "open",
          document: { deletedAt: null, id: { notIn: HIDDEN_STYLE_GUIDE_IDS } },
          ...(request.query.scope === "all"
            ? {}
            : {
                OR: [
                  { document: ownedBy(user.userId, groupIds) },
                  { createdBy: user.userId },
                ],
              }),
        },
        include: {
          ...publishedCommentInclude,
          document: {
            select: {
              id: true,
              title: true,
              documentType: true,
              ...ownershipInclude,
            },
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...(request.query.cursor
          ? { cursor: { id: request.query.cursor }, skip: 1 }
          : {}),
        take: limit + 1,
      });
      return {
        items: rows.slice(0, limit).map((row) => ({
          ...present(row),
          document: {
            id: row.document.id,
            title: row.document.title,
            documentType: row.document.documentType,
          },
          canClose:
            row.author.id === user.userId ||
            hasOwnerInGroups(row.document, user.userId, groupIds),
        })),
        nextCursor: rows.length > limit ? rows[limit - 1]!.id : null,
      };
    },
  );
  app.get<{ Params: Static<typeof Id>; Querystring: Static<typeof List> }>(
    "/documents/:id/comments",
    { schema: { params: Id, querystring: List } },
    async (request) => {
      await prisma.document.findFirstOrThrow({
        where: { id: request.params.id, deletedAt: null },
      });
      const limit = request.query.limit ?? 1000;
      const rows = await prisma.documentComment.findMany({
        where: {
          documentId: request.params.id,
          ...(request.query.disposition
            ? { disposition: request.query.disposition }
            : {}),
          ...(request.query.anchorHealth
            ? { anchorHealth: request.query.anchorHealth }
            : {}),
        },
        include: publishedCommentInclude,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        ...(request.query.cursor
          ? { cursor: { id: request.query.cursor }, skip: 1 }
          : {}),
        take: limit + 1,
      });
      return {
        items: rows.slice(0, limit).map(present),
        nextCursor: rows.length > limit ? rows[limit - 1]!.id : null,
      };
    },
  );
  app.post<{ Params: Static<typeof Id>; Body: Static<typeof CreateComment> }>(
    "/documents/:id/comments",
    {
      schema: {
        params: Id,
        body: CreateComment,
        response: { 201: DocumentComment },
      },
    },
    async (request, reply) => {
      const comment = await createPublishedComment(webPrincipal(request), {
        documentId: request.params.id,
        ...request.body,
      });
      reply.code(201);
      return comment;
    },
  );
  app.patch<{
    Params: Static<typeof CommentId>;
    Body: Static<typeof UpdateComment>;
  }>(
    "/documents/:id/comments/:commentId",
    {
      schema: {
        params: CommentId,
        body: UpdateComment,
        response: { 200: DocumentComment },
      },
    },
    async (request) => {
      const user = actor(request);
      const c = await prisma.documentComment.findFirst({
        where: {
          id: request.params.commentId,
          documentId: request.params.id,
          document: { deletedAt: null },
        },
        include: publishedCommentInclude,
      });
      if (!c) throw fail("COMMENT_NOT_FOUND", "Comment not found", 404);
      if (!canEditCommentBody(c.createdBy, user.id))
        throw fail("FORBIDDEN", "Only the author can edit this comment.", 403);
      assertCommentEditable(c.disposition);
      if (c.rowVersion !== request.body.rowVersion)
        throw fail("COMMENT_ADVANCED", "Comment changed by another user.", 409);
      const changed = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM documents WHERE id = ${request.params.id} FOR UPDATE`;
        const current = await tx.documentComment.findUniqueOrThrow({
          where: { id: c.id },
        });
        assertCommentEditable(current.disposition);
        const next = await tx.documentComment.update({
          where: { id: c.id, rowVersion: c.rowVersion, disposition: "open" },
          data: {
            body: request.body.body.trim(),
            rowVersion: { increment: 1 },
          },
          include: publishedCommentInclude,
        });
        await tx.commentEvent.create({
          data: {
            commentId: c.id,
            documentId: c.documentId,
            eventType: "edited",
            revisionNumber: c.lastReconciledRevision,
            actorId: user.id,
            metadata: { before: c.body, after: next.body },
          },
        });
        return next;
      });
      return present(changed);
    },
  );
  for (const [path, closureReason] of [
    ["close", null],
    ["resolve", "addressed"],
    ["ignore", "dismissed"],
  ] as const)
    app.post<{
      Params: Static<typeof CommentId>;
      Body: Static<typeof CommentStateChange>;
    }>(
      `/documents/:id/comments/:commentId/${path}`,
      {
        schema: {
          params: CommentId,
          body: CommentStateChange,
          response: { 200: DocumentComment },
        },
      },
      async (request) => {
        const user = actor(request);
        const c = await prisma.documentComment.findFirst({
          where: {
            id: request.params.commentId,
            documentId: request.params.id,
            document: { deletedAt: null },
          },
          include: publishedCommentInclude,
        });
        if (!c) throw fail("COMMENT_NOT_FOUND", "Comment not found", 404);
        const document = await prisma.document.findUniqueOrThrow({
          where: { id: c.documentId },
        });
        if (!(
          c.createdBy === user.id ||
          (await isDocumentOwner(document.id, user.id))
        ))
          throw fail(
            "FORBIDDEN",
            "Only the author or document owner can close this comment",
            403,
          );
        if (c.disposition === "closed") return present(c);
        if (c.rowVersion !== request.body.rowVersion)
          throw fail(
            "COMMENT_ADVANCED",
            "Comment changed by another user.",
            409,
          );
        const changed = await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM documents WHERE id = ${request.params.id} FOR UPDATE`;
          const owner = await tx.document.findUniqueOrThrow({
            where: { id: c.documentId },
          });
          if (
            owner.deletedAt ||
            !(
              c.createdBy === user.id ||
              (await isDocumentOwner(owner.id, user.id, tx))
            )
          )
            throw fail(
              "FORBIDDEN",
              "Comment closure is no longer authorized",
              403,
            );
          const current = await tx.documentComment.findUniqueOrThrow({
            where: { id: c.id },
            include: publishedCommentInclude,
          });
          if (current.disposition === "closed") {
            if (
              current.closureReason === closureReason &&
              current.dispositionChangedBy === user.id
            )
              return current;
            await tx.commentEvent.create({
              data: {
                commentId: c.id,
                documentId: c.documentId,
                eventType: "closed",
                fromDisposition: "open",
                toDisposition: "closed",
                revisionNumber: current.lastReconciledRevision,
                actorId: user.id,
                metadata: {
                  reason: closureReason,
                  context: "main",
                  concurrent: true,
                },
              },
            });
            return current;
          }
          const next = await tx.documentComment.update({
            where: { id: c.id, rowVersion: c.rowVersion },
            data: {
              disposition: "closed",
              closureReason,
              dispositionChangedBy: user.id,
              dispositionChangedAt: new Date(),
              rowVersion: { increment: 1 },
            },
            include: publishedCommentInclude,
          });
          if (c.disposition !== "closed")
            await tx.commentEvent.create({
              data: {
                commentId: c.id,
                documentId: c.documentId,
                eventType: "closed",
                fromDisposition: c.disposition,
                toDisposition: "closed",
                metadata: { reason: closureReason, context: "main" },
                revisionNumber: c.lastReconciledRevision,
                actorId: user.id,
              },
            });
          return next;
        });
        return present(changed);
      },
    );
  app.post<{
    Params: Static<typeof CommentId>;
    Body: Static<typeof ReattachComment>;
  }>(
    "/documents/:id/comments/:commentId/reattach",
    {
      schema: {
        params: CommentId,
        body: ReattachComment,
        response: { 200: DocumentComment },
      },
    },
    async (request) => {
      const user = actor(request);
      const doc = await prisma.document.findFirstOrThrow({
        where: { id: request.params.id, deletedAt: null },
      });
      const c = await prisma.documentComment.findFirst({
        where: { id: request.params.commentId, documentId: doc.id },
        include: publishedCommentInclude,
      });
      if (!c) throw fail("COMMENT_NOT_FOUND", "Comment not found", 404);
      if (c.rowVersion !== request.body.rowVersion)
        throw fail("COMMENT_ADVANCED", "Comment changed by another user.", 409);
      if (request.body.baseRevision !== doc.currentRevisionNumber)
        throw fail(
          "COMMENT_REVISION_STALE",
          "The document changed. Reselect text in the current version.",
          409,
        );
      if (
        !verifyAnchor(
          doc.contentMyst,
          doc.currentRevisionNumber,
          request.body.anchor,
        )
      )
        throw fail(
          "INVALID_COMMENT_ANCHOR",
          "The selected text does not match this document revision.",
          422,
        );
      const changed = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM documents WHERE id = ${request.params.id} FOR UPDATE`;
        const head = await tx.document.findUniqueOrThrow({
          where: { id: doc.id },
        });
        if (
          head.deletedAt ||
          head.currentRevisionNumber !== request.body.baseRevision
        )
          throw fail(
            "COMMENT_REVISION_STALE",
            "Document changed; reselect text",
            409,
          );
        const next = await tx.documentComment.update({
          where: { id: c.id, rowVersion: c.rowVersion },
          data: {
            currentAnchor: request.body.anchor as never,
            anchorHealth: "attached",
            failedReconciliationRevision: null,
            anchorFailureCode: null,
            candidateAnchors: [],
            lastReconciledRevision: doc.currentRevisionNumber,
            rowVersion: { increment: 1 },
          },
          include: publishedCommentInclude,
        });
        await tx.commentEvent.create({
          data: {
            commentId: c.id,
            documentId: doc.id,
            eventType: "reattached",
            fromAnchor:
              c.currentAnchor === null
                ? Prisma.JsonNull
                : (c.currentAnchor as never),
            toAnchor: request.body.anchor as never,
            revisionNumber: doc.currentRevisionNumber,
            actorId: user.id,
          },
        });
        return next;
      });
      return present(changed);
    },
  );
}
