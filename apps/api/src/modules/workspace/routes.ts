import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import { prisma } from "@nucb/database";
import { CommentAnchor, DraftId, DocumentId } from "@nucb/contracts";
import { fail, webPrincipal } from "../../auth/principal.js";
import { assetContentDisposition } from "../assets/service.js";
import { ASSET_LIMITS } from "../assets/constants.js";
import {
  browserDraftPreview,
  saveBrowserDraftDocument,
  createDraftPreviewComment,
  updateDraftPreviewComment,
  stageBrowserDraftAsset,
  draftPreviewAsset,
  submitBrowserDraftChange,
  draftForEditing,
  combineDraftEdits,
} from "../protocol/service.js";
import {
  issueWorkspaceLink,
  manageWorkspaceLinks,
  openWorkspaceSession,
  workspaceCookie,
  workspaceOrigin,
  workspacePrincipal,
} from "./access.js";

const Params = Type.Object({ id: DraftId });
const DocParams = Type.Object({ id: DraftId, docGuid: DocumentId });
const CommentParams = Type.Object({
  id: DraftId,
  docGuid: DocumentId,
  commentId: Type.String({ format: "uuid" }),
});
const CommentState = Type.Object(
  { rowVersion: Type.Integer({ minimum: 1 }) },
  { additionalProperties: false },
);
const Save = Type.Object(
  {
    contentMyst: Type.String({ maxLength: 2_000_000 }),
    revision: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

const principalFor = (request: {
  params: { id: string };
  headers: { cookie?: string };
  query: unknown;
}) =>
  workspacePrincipal(
    request.params.id,
    request.headers.cookie,
    (request.query as { grant?: string }).grant,
  );

export async function workspaceRoutes(app: FastifyInstance) {
  const attempts = new Map<string, { count: number; until: number }>();
  app.addHook("onRequest", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    reply.header("referrer-policy", "no-referrer");
    const expected = new URL(workspaceOrigin());
    if (request.headers.host !== expected.host)
      throw fail(
        "WORKSPACE_ORIGIN_REQUIRED",
        "Use the isolated editing workspace origin",
        403,
      );
    if (
      !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
      request.headers.origin !== expected.origin
    )
      throw fail(
        "CROSS_SITE_REQUEST",
        "Workspace request origin rejected",
        403,
      );
    const key = `${request.ip}:${request.method === "GET" ? "read" : "write"}`;
    const now = Date.now();
    if (attempts.size >= 10_000)
      for (const [k, v] of attempts) if (v.until <= now) attempts.delete(k);
    const slot = attempts.get(key);
    if (!slot || slot.until <= now) {
      if (attempts.size >= 10_000)
        throw fail(
          "WORKSPACE_RATE_LIMIT",
          "Workspace is busy. Try again shortly.",
          429,
        );
      attempts.set(key, { count: 1, until: now + 60_000 });
    } else if (++slot.count > (request.method === "GET" ? 600 : 120))
      throw fail(
        "WORKSPACE_RATE_LIMIT",
        "Too many workspace requests. Try again shortly.",
        429,
        { retryAfter: 60 },
      );
  });

  app.post<{
    Params: Static<typeof DocParams>;
    Body: { contentMyst: string; revision: number };
  }>(
    "/:id/documents/:docGuid/merge",
    {
      schema: {
        params: DocParams,
        body: Type.Object(
          {
            contentMyst: Type.String({ maxLength: 2_000_000 }),
            revision: Type.Integer({ minimum: 0 }),
          },
          { additionalProperties: false },
        ),
      },
    },
    async (request) =>
      combineDraftEdits(await principalFor(request), {
        draftGuid: request.params.id,
        docGuid: request.params.docGuid,
        ...request.body,
      }),
  );

  app.post<{ Params: Static<typeof Params>; Body: { key: string } }>(
    "/:id/session",
    {
      schema: {
        params: Params,
        body: Type.Object(
          { key: Type.String({ maxLength: 100 }) },
          { additionalProperties: false },
        ),
      },
    },
    async (request, reply) => {
      const session = await openWorkspaceSession(
        request.params.id,
        request.body.key,
      );
      const secure = new URL(workspaceOrigin()).protocol === "https:";
      const name =
        process.env.NODE_ENV === "production"
          ? workspaceCookie(session.grantId)
          : `nucb_workspace_${session.grantId}`;
      reply.header(
        "set-cookie",
        `${name}=${session.raw}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${secure ? "; Secure" : ""}`,
      );
      return {
        expiresAt: session.expiresAt.toISOString(),
        grantId: session.grantId,
      };
    },
  );

  app.get<{ Params: Static<typeof Params> }>(
    "/:id/preview",
    { schema: { params: Params } },
    async (request) => {
      const p = await principalFor(request);
      return browserDraftPreview(p, request.params.id);
    },
  );
  app.put<{ Params: Static<typeof DocParams>; Body: Static<typeof Save> }>(
    "/:id/documents/:docGuid",
    {
      schema: { params: DocParams, body: Save },
      bodyLimit: 2_100_000,
    },
    async (request, reply) => {
      const p = await principalFor(request);
      const result = await saveBrowserDraftDocument(p, {
        draftGuid: request.params.id,
        docGuid: request.params.docGuid,
        ...request.body,
      });
      request.log.info(
        {
          channel: p.channel,
          ...p.workspace,
          operation: "save",
          revision: result.revision,
        },
        "workspace save",
      );
      return reply.header("etag", result.etag).send(result);
    },
  );
  app.get<{ Params: Static<typeof DocParams> }>(
    "/:id/documents/:docGuid/history",
    { schema: { params: DocParams } },
    async (request) => {
      const p = await principalFor(request);
      const draft = await draftForEditing(request.params.id, p);
      const target = draft.targets.find(
        (t) => t.docGuid === request.params.docGuid,
      );
      if (!target)
        throw fail("DOCUMENT_NOT_FOUND", "Draft target not found", 404);
      return {
        items: await prisma.draftDocumentRevision.findMany({
          where: { targetId: target.id },
          select: {
            revision: true,
            contentMyst: true,
            contentSha256: true,
            editorType: true,
            editorProvenance: true,
            createdAt: true,
          },
          orderBy: { revision: "desc" },
        }),
      };
    },
  );
  app.post<{ Params: Static<typeof Params> }>(
    "/:id/prepare",
    { schema: { params: Params } },
    async (request) => {
      const p = await principalFor(request);
      const result = await submitBrowserDraftChange(p, request.params.id);
      return {
        workspaceRevision: result.workspaceRevision,
        warnings: result.warnings,
        diagnostics: result.diagnostics,
      };
    },
  );
  app.post<{ Params: Static<typeof Params> }>(
    "/:id/assets",
    { schema: { params: Params } },
    async (request) => {
      const p = await principalFor(request);
      const file = await request.file({
        limits: { fileSize: ASSET_LIMITS.fileBytes, files: 1, fields: 0 },
      });
      if (!file) throw fail("UPLOAD_REQUIRED", "Attach one file", 400);
      const bytes = await file.toBuffer();
      if (file.file.truncated)
        throw fail("ASSET_TOO_LARGE", "File exceeds the upload limit", 413);
      const result = await stageBrowserDraftAsset({
        draftGuid: request.params.id,
        principal: p,
        filename: file.filename,
        bytes,
      });
      request.log.info(
        { channel: p.channel, ...p.workspace, operation: "upload" },
        "workspace upload",
      );
      return result;
    },
  );
  app.get<{ Params: { id: string; assetName: string } }>(
    "/:id/assets/:assetName",
    {
      schema: {
        params: Type.Object({
          id: DraftId,
          assetName: Type.String({ maxLength: 255 }),
        }),
      },
    },
    async (request, reply) => {
      const p = await principalFor(request);
      const { asset, bytes } = await draftPreviewAsset(
        request.params.id,
        request.params.assetName,
        { principal: p },
      );
      return reply
        .header("etag", `"sha256-${asset.sha256}"`)
        .header(
          "content-disposition",
          assetContentDisposition(asset.safeFilename, asset.originalFilename),
        )
        .type(asset.mediaType!)
        .send(bytes);
    },
  );
  app.post<{
    Params: Static<typeof DocParams>;
    Body: {
      body: string;
      baseRevision: number;
      anchor?: Static<typeof CommentAnchor>;
    };
  }>(
    "/:id/documents/:docGuid/comments",
    {
      schema: {
        params: DocParams,
        body: Type.Object(
          {
            body: Type.String({ minLength: 1, maxLength: 10_000 }),
            baseRevision: Type.Integer({ minimum: 1 }),
            anchor: Type.Optional(CommentAnchor),
          },
          { additionalProperties: false },
        ),
      },
    },
    async (request, reply) => {
      const p = await principalFor(request);
      return reply.code(201).send(
        await createDraftPreviewComment(p, {
          draftGuid: request.params.id,
          docGuid: request.params.docGuid,
          ...request.body,
        }),
      );
    },
  );
  app.patch<{
    Params: Static<typeof CommentParams>;
    Body: { body: string; rowVersion: number };
  }>(
    "/:id/documents/:docGuid/comments/:commentId",
    {
      schema: {
        params: CommentParams,
        body: Type.Object(
          {
            body: Type.String({ minLength: 1, maxLength: 10_000 }),
            rowVersion: Type.Integer({ minimum: 1 }),
          },
          { additionalProperties: false },
        ),
      },
    },
    async (request) =>
      updateDraftPreviewComment(await principalFor(request), {
        draftGuid: request.params.id,
        docGuid: request.params.docGuid,
        commentId: request.params.commentId,
        ...request.body,
      }),
  );
  for (const [action, reason] of [
    ["close", undefined],
    ["resolve", "addressed"],
    ["ignore", "dismissed"],
  ] as const)
    app.post<{
      Params: Static<typeof CommentParams>;
      Body: Static<typeof CommentState>;
    }>(
      `/:id/documents/:docGuid/comments/:commentId/${action}`,
      { schema: { params: CommentParams, body: CommentState } },
      async (request) =>
        updateDraftPreviewComment(await principalFor(request), {
          draftGuid: request.params.id,
          docGuid: request.params.docGuid,
          commentId: request.params.commentId,
          rowVersion: request.body.rowVersion,
          disposition: "closed",
          closureReason: reason,
        }),
    );
}

/** These routes are only registered on the account API. */
export async function workspaceManagementRoutes(app: FastifyInstance) {
  app.get<{ Params: Static<typeof Params> }>(
    "/editorial-drafts/:id/workspace-links",
    { schema: { params: Params } },
    async (request) => ({
      items: await manageWorkspaceLinks(
        webPrincipal(request),
        request.params.id,
      ),
    }),
  );
  app.post<{ Params: Static<typeof Params> }>(
    "/editorial-drafts/:id/workspace-links",
    { schema: { params: Params } },
    async (request, reply) =>
      reply
        .header("cache-control", "private, no-store")
        .send(
          await issueWorkspaceLink(webPrincipal(request), request.params.id),
        ),
  );
  app.post<{ Params: { id: string; grantId: string } }>(
    "/editorial-drafts/:id/workspace-links/:grantId/revoke",
    {
      schema: {
        params: Type.Object({
          id: DraftId,
          grantId: Type.Union([
            Type.String({ format: "uuid" }),
            Type.Literal("all"),
          ]),
        }),
      },
    },
    async (request) => ({
      items: await manageWorkspaceLinks(
        webPrincipal(request),
        request.params.id,
        request.params.grantId,
      ),
    }),
  );
}
