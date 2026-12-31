import { assetContentDisposition } from "../assets/service.js";
import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import {
  AiDocumentDraft,
  CreateAiDocumentEditDraft,
  CreateAiDocumentDraft,
  DocumentId,
  DocumentVisibility,
  DraftId,
  CreateFakeEmail,
  CommentWordingChoices,
} from "@nucb/contracts";
import { prisma } from "@nucb/database";
import { fail, webPrincipal } from "../../auth/principal.js";
import { EMAIL_VERIFICATION_REQUIRED } from "../../auth/verification.js";
import {
  createAiDocumentDraft,
  createAiDocumentEditDraft,
  createFakeEmail,
  loadAssignedDraft,
  openDraftLink,
  presentDraft,
} from "./service.js";
import {
  acceptDraft,
  browserDraftPreview,
  createDraftPreviewComment,
  discardDraft,
  saveBrowserDraftDocument,
  saveDraft,
  draftPreviewAsset,
  draftForBrowser,
  stageBrowserDraftAsset,
  combineDraftEdits,
  updateDraftPreviewComment,
  updateDraftPublicationVisibility,
} from "../protocol/service.js";
import { CommentAnchor } from "@nucb/contracts";
import { revokeGrant } from "../oauth/routes.js";
import { downloadAiContext, uploadAiContext } from "./ai-context.js";
import { AI_CONTEXT_LIMITS, type ContextFile } from "./context-files.js";

const Id = Type.Object({ id: DraftId });
const DocumentParams = Type.Object({ id: DocumentId });
const GuideVersionParams = Type.Object({
  id: Type.String({ format: "uuid" }),
  version: Type.Integer({ minimum: 1 }),
});
const Token = Type.Object({
  token: Type.String({ minLength: 20, maxLength: 200 }),
});
const Grant = Type.Object({ grantId: Type.String({ format: "uuid" }) });
const PreviewDocumentParams = Type.Object({
  id: DraftId,
  docGuid: DocumentId,
});
const PreviewCommentParams = Type.Object({
  id: DraftId,
  docGuid: DocumentId,
  commentId: Type.String({ format: "uuid" }),
});
const PreviewAssetParams = Type.Object({
  id: DraftId,
  assetName: Type.String(),
});
const PreviewDocumentSave = Type.Object(
  {
    contentMyst: Type.String({ maxLength: 2_000_000 }),
    revision: Type.Integer({ minimum: 0 }),
    publishedBaseVersion: Type.Optional(Type.Integer({ minimum: 1 })),
  },
  { additionalProperties: false },
);
const PreviewCommentCreate = Type.Object(
  {
    body: Type.String({ minLength: 1, maxLength: 10_000 }),
    baseRevision: Type.Integer({ minimum: 1 }),
    anchor: Type.Optional(CommentAnchor),
  },
  { additionalProperties: false },
);
const PreviewCommentEdit = Type.Object(
  {
    body: Type.String({ minLength: 1, maxLength: 10_000 }),
    rowVersion: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false },
);
const PreviewCommentState = Type.Object(
  { rowVersion: Type.Integer({ minimum: 1 }) },
  { additionalProperties: false },
);
const PreviewAccept = Type.Object(
  {
    workspaceRevision: Type.Integer({ minimum: 1 }),
    commentChoices: Type.Optional(CommentWordingChoices),
  },
  { additionalProperties: false },
);

const apiOrigin = () =>
  process.env.API_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;
const webOrigin = () =>
  process.env.WEB_ORIGIN ??
  process.env.API_PUBLIC_URL ??
  "http://localhost:5183";

export async function editorialRoutes(app: FastifyInstance) {
  app.post<{ Params: Static<typeof Id> }>(
    "/editorial-drafts/:id/preview/assets",
    { schema: { params: Id } },
    async (request, reply) => {
      const principal = webPrincipal(request);
      await draftForBrowser(request.params.id, principal, {
        allowShared: true,
      });
      const file = await request.file({
        limits: { fileSize: 10 * 1024 * 1024, files: 1 },
      });
      if (!file || file.fieldname !== "file")
        throw fail(
          "BINARY_UPLOAD_REQUIRED",
          "Upload a file using multipart field 'file'",
          400,
        );
      const bytes = await file.toBuffer();
      return reply.code(201).send(
        await stageBrowserDraftAsset({
          draftGuid: request.params.id,
          principal,
          filename: file.filename,
          bytes,
        }),
      );
    },
  );
  app.get<{ Params: Static<typeof Id> }>(
    "/editorial-drafts/:id/ai-context",
    { schema: { params: Id } },
    async (request, reply) => {
      const bytes = await downloadAiContext(
        webPrincipal(request),
        request.params.id,
      );
      return reply
        .header("cache-control", "private, no-store")
        .header(
          "content-disposition",
          `attachment; filename="${request.params.id}-ai-context.zip"`,
        )
        .type("application/zip")
        .send(bytes);
    },
  );

  app.post<{ Params: Static<typeof Id> }>(
    "/editorial-drafts/:id/ai-context",
    {
      schema: { params: Id },
      bodyLimit: AI_CONTEXT_LIMITS.totalBytes + 1024 * 1024,
    },
    async (request, reply) => {
      const principal = webPrincipal(request);
      // Authorize before receiving or expanding potentially large archives.
      await draftForBrowser(request.params.id, principal);
      if (!request.isMultipart())
        throw fail(
          "BINARY_UPLOAD_REQUIRED",
          "Upload AI context using multipart/form-data",
          415,
        );
      const uploads: ContextFile[] = [];
      let totalBytes = 0;
      for await (const part of request.parts({
        limits: {
          fileSize: AI_CONTEXT_LIMITS.totalBytes,
          files: AI_CONTEXT_LIMITS.uploads,
          fields: 0,
          parts: AI_CONTEXT_LIMITS.uploads,
        },
      })) {
        if (part.type !== "file" || part.fieldname !== "files")
          throw fail(
            "AI_CONTEXT_UPLOAD_INVALID",
            "Attach files using the multipart field 'files'",
            400,
          );
        const chunks: Buffer[] = [];
        for await (const chunk of part.file) {
          totalBytes += chunk.length;
          if (totalBytes > AI_CONTEXT_LIMITS.totalBytes)
            throw fail(
              "AI_CONTEXT_TOO_LARGE",
              "Uploaded AI context exceeds 100 MiB",
              413,
            );
          chunks.push(chunk);
        }
        if (part.file.truncated)
          throw fail(
            "AI_CONTEXT_TOO_LARGE",
            "Uploaded AI context exceeds 100 MiB",
            413,
          );
        uploads.push({ filename: part.filename, bytes: Buffer.concat(chunks) });
      }
      if (!uploads.length)
        throw fail(
          "AI_CONTEXT_UPLOAD_INVALID",
          "Attach at least one file or ZIP",
          400,
        );
      return reply
        .header("cache-control", "no-store")
        .send(await uploadAiContext(principal, request.params.id, uploads));
    },
  );

  app.get("/users", async (request) => {
    webPrincipal(request);
    const users = await prisma.user.findMany({
      where: {
        passwordHash: { not: null },
        disabledAt: null,
        ...(EMAIL_VERIFICATION_REQUIRED
          ? { emailVerifiedAt: { not: null } }
          : {}),
      },
      select: { id: true, displayName: true },
      orderBy: { displayName: "asc" },
      take: 200,
    });
    return { items: users };
  });

  app.get("/editorial-guides", async () => {
    const rows = await prisma.editorialGuide.findMany({
      where: { deletedAt: null },
      orderBy: { title: "asc" },
    });
    return {
      items: rows.map((guide) => ({
        id: guide.id,
        title: guide.title,
        currentVersion: guide.currentVersion,
      })),
    };
  });

  app.get<{ Params: Static<typeof GuideVersionParams> }>(
    "/editorial-guides/:id/versions/:version",
    { schema: { params: GuideVersionParams } },
    async (request) => {
      const guide = await prisma.editorialGuide.findFirst({
        where: { id: request.params.id, deletedAt: null },
      });
      const version = guide
        ? await prisma.editorialGuideVersion.findUnique({
            where: {
              guideId_versionNumber: {
                guideId: guide.id,
                versionNumber: request.params.version,
              },
            },
          })
        : null;
      if (!guide || !version)
        throw fail("GUIDE_NOT_FOUND", "Editorial guide not found", 404);
      return {
        id: guide.id,
        title: guide.title,
        version: version.versionNumber,
        contentMyst: version.contentMyst,
        contentSha256: version.contentSha256,
      };
    },
  );

  app.post<{ Body: Static<typeof CreateFakeEmail> }>(
    "/fake-emails",
    { schema: { body: CreateFakeEmail } },
    async (request, reply) => {
      const result = await createFakeEmail(
        webPrincipal(request),
        request.body,
        webOrigin(),
      );
      request.log.info(
        { draftId: result.draftId, actorId: webPrincipal(request).userId },
        "fake email draft created",
      );
      reply.code(201);
      return result;
    },
  );

  app.post<{ Body: Static<typeof CreateAiDocumentDraft> }>(
    "/ai-document-drafts",
    {
      schema: {
        body: CreateAiDocumentDraft,
        response: { 201: AiDocumentDraft },
      },
    },
    async (request, reply) => {
      const result = await createAiDocumentDraft(
        webPrincipal(request),
        request.body,
        webOrigin(),
      );
      request.log.info(
        {
          draftId: result.draft.draftId,
          actorId: webPrincipal(request).userId,
        },
        "AI document draft created",
      );
      reply.code(201);
      return result;
    },
  );

  app.post<{
    Params: Static<typeof DocumentParams>;
    Body: Static<typeof CreateAiDocumentEditDraft>;
  }>(
    "/documents/:id/ai-drafts",
    {
      schema: {
        params: DocumentParams,
        body: CreateAiDocumentEditDraft,
        response: { 201: AiDocumentDraft },
      },
    },
    async (request, reply) => {
      const result = await createAiDocumentEditDraft(
        webPrincipal(request),
        { ...request.body, documentId: request.params.id },
        webOrigin(),
      );
      request.log.info(
        {
          draftId: result.draft.draftId,
          actorId: webPrincipal(request).userId,
        },
        "AI document edit draft created",
      );
      reply.code(201);
      return result;
    },
  );

  app.get<{ Params: Static<typeof Token> }>(
    "/editorial-drafts/open/:token",
    { schema: { params: Token }, logLevel: "silent" },
    async (request) => {
      try {
        const result = await openDraftLink(
          webPrincipal(request),
          request.params.token,
          apiOrigin(),
        );
        app.log.info(
          { draftId: result.id, userId: webPrincipal(request).userId },
          "temporary editorial draft link opened",
        );
        return result;
      } catch (raw) {
        const error = raw as Error & { code?: string };
        app.log.info(
          { outcome: error.code ?? "DRAFT_LINK_INVALID" },
          "temporary editorial draft link rejected",
        );
        throw error;
      }
    },
  );

  app.get<{ Params: Static<typeof Id> }>(
    "/editorial-drafts/:id",
    { schema: { params: Id } },
    async (request) =>
      presentDraft(
        await loadAssignedDraft(webPrincipal(request), request.params.id, {
          allowCompleted: true,
        }),
      ),
  );

  app.get<{ Params: Static<typeof Id> }>(
    "/editorial-drafts/:id/preview",
    { schema: { params: Id } },
    async (request, reply) =>
      reply
        .header("cache-control", "no-store")
        .send(
          await browserDraftPreview(webPrincipal(request), request.params.id),
        ),
  );

  app.patch<{
    Params: Static<typeof PreviewDocumentParams>;
    Body: Static<typeof DocumentVisibility>;
  }>(
    "/editorial-drafts/:id/preview/documents/:docGuid/visibility",
    {
      schema: {
        params: PreviewDocumentParams,
        body: DocumentVisibility,
        response: { 200: DocumentVisibility },
      },
    },
    async (request, reply) =>
      reply.header("cache-control", "private, no-store").send(
        await updateDraftPublicationVisibility(webPrincipal(request), {
          draftGuid: request.params.id,
          docGuid: request.params.docGuid,
          isPublic: request.body.isPublic,
        }),
      ),
  );

  app.put<{
    Params: Static<typeof PreviewDocumentParams>;
    Body: Static<typeof PreviewDocumentSave>;
  }>(
    "/editorial-drafts/:id/preview/documents/:docGuid",
    { schema: { params: PreviewDocumentParams, body: PreviewDocumentSave } },
    async (request, reply) => {
      const result = await saveBrowserDraftDocument(webPrincipal(request), {
        draftGuid: request.params.id,
        docGuid: request.params.docGuid,
        ...request.body,
      });
      return reply
        .header("cache-control", "no-store")
        .header("etag", result.etag)
        .send(result);
    },
  );

  app.post<{
    Params: Static<typeof PreviewDocumentParams>;
    Body: { contentMyst: string; revision: number };
  }>(
    "/editorial-drafts/:id/preview/documents/:docGuid/merge",
    {
      schema: {
        params: PreviewDocumentParams,
        body: Type.Object(
          {
            contentMyst: Type.String({ maxLength: 2_000_000 }),
            revision: Type.Integer({ minimum: 0 }),
          },
          { additionalProperties: false },
        ),
      },
    },
    async (request, reply) =>
      reply.header("cache-control", "no-store").send(
        await combineDraftEdits(webPrincipal(request), {
          draftGuid: request.params.id,
          docGuid: request.params.docGuid,
          ...request.body,
        }),
      ),
  );

  app.post<{
    Params: Static<typeof PreviewDocumentParams>;
    Body: Static<typeof PreviewCommentCreate>;
  }>(
    "/editorial-drafts/:id/preview/documents/:docGuid/comments",
    { schema: { params: PreviewDocumentParams, body: PreviewCommentCreate } },
    async (request, reply) => {
      const result = await createDraftPreviewComment(webPrincipal(request), {
        draftGuid: request.params.id,
        docGuid: request.params.docGuid,
        ...request.body,
      });
      return reply.code(201).header("cache-control", "no-store").send(result);
    },
  );

  app.patch<{
    Params: Static<typeof PreviewCommentParams>;
    Body: Static<typeof PreviewCommentEdit>;
  }>(
    "/editorial-drafts/:id/preview/documents/:docGuid/comments/:commentId",
    { schema: { params: PreviewCommentParams, body: PreviewCommentEdit } },
    async (request, reply) =>
      reply.header("cache-control", "no-store").send(
        await updateDraftPreviewComment(webPrincipal(request), {
          draftGuid: request.params.id,
          docGuid: request.params.docGuid,
          commentId: request.params.commentId,
          ...request.body,
        }),
      ),
  );

  for (const [path, closureReason] of [
    ["close", null],
    ["resolve", "addressed"],
    ["ignore", "dismissed"],
  ] as const)
    app.post<{
      Params: Static<typeof PreviewCommentParams>;
      Body: Static<typeof PreviewCommentState>;
    }>(
      `/editorial-drafts/:id/preview/documents/:docGuid/comments/:commentId/${path}`,
      { schema: { params: PreviewCommentParams, body: PreviewCommentState } },
      async (request, reply) =>
        reply.header("cache-control", "no-store").send(
          await updateDraftPreviewComment(webPrincipal(request), {
            draftGuid: request.params.id,
            docGuid: request.params.docGuid,
            commentId: request.params.commentId,
            rowVersion: request.body.rowVersion,
            disposition: "closed",
            closureReason: closureReason ?? undefined,
          }),
        ),
    );

  app.post<{ Params: Static<typeof Id> }>(
    "/editorial-drafts/:id/preview/save",
    { schema: { params: Id } },
    async (request, reply) =>
      reply
        .header("cache-control", "no-store")
        .send(await saveDraft(webPrincipal(request), request.params.id)),
  );

  app.post<{ Params: Static<typeof Id> }>(
    "/editorial-drafts/:id/preview/discard",
    { schema: { params: Id } },
    async (request, reply) =>
      reply
        .header("cache-control", "no-store")
        .send(await discardDraft(webPrincipal(request), request.params.id)),
  );

  app.post<{
    Params: Static<typeof Id>;
    Body: Static<typeof PreviewAccept>;
  }>(
    "/editorial-drafts/:id/preview/accept",
    { schema: { params: Id, body: PreviewAccept } },
    async (request, reply) =>
      reply.header("cache-control", "no-store").send(
        await acceptDraft(webPrincipal(request), {
          draftGuid: request.params.id,
          ...request.body,
        }),
      ),
  );

  app.get<{ Params: Static<typeof PreviewAssetParams> }>(
    "/editorial-drafts/:id/preview/assets/:assetName",
    { schema: { params: PreviewAssetParams } },
    async (request, reply) => {
      const { asset, bytes } = await draftPreviewAsset(
        request.params.id,
        request.params.assetName,
        { principal: webPrincipal(request) },
      );
      return reply
        .header("etag", `"sha256-${asset.sha256}"`)
        .header("cache-control", "private, no-store")
        .header("x-content-type-options", "nosniff")
        .header(
          "content-disposition",
          assetContentDisposition(asset.safeFilename, asset.originalFilename),
        )
        .type(asset.mediaType!)
        .header("content-length", String(asset.byteSize))
        .send(bytes);
    },
  );

  app.post<{ Params: Static<typeof Grant> }>(
    "/mcp-grants/:grantId/revoke",
    { schema: { params: Grant } },
    async (request, reply) => {
      const principal = webPrincipal(request);
      const changed = await prisma.$transaction(async (tx) => {
        const grant = await tx.mcpClientGrant.findFirst({
          where: {
            id: request.params.grantId,
            userId: principal.userId,
            revokedAt: null,
          },
          select: { id: true },
        });
        return grant ? (await revokeGrant(tx, grant.id)).count : 0;
      });
      if (!changed) throw fail("GRANT_NOT_FOUND", "Grant not found", 404);
      reply.code(204);
    },
  );
}
