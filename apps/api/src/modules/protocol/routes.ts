import {
  hasOwnerInGroups,
  isDocumentOwner,
  ownershipInclude,
} from "../documents/ownership.js";
import { wordingConflicts, type FrozenComments } from "../comments/drafts.js";
import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import {
  ASSET_UPLOAD_LIMITS,
  DocumentId,
  DocumentOperation,
  DocumentType,
  EditId,
  ProposalEditCreate,
  DraftId,
  CreateComment,
  UpdateComment,
  CommentStateChange,
  CommentWordingChoices,
} from "@nucb/contracts";
import { prisma, userGroupIds } from "@nucb/database";
import {
  fail,
  optionalWebIdentity,
  webPrincipal,
} from "../../auth/principal.js";
import { contentHash } from "../documents/history.js";
import {
  readableDocument,
  requireReadableDocument,
} from "../documents/visibility.js";
import { reconstruct } from "../documents/routes.js";
import { assetStore } from "../assets/store.js";
import {
  assetContentDisposition,
  presentProtocolAsset,
} from "../assets/service.js";
import {
  cancelProposalEdit,
  acceptProtocolProposal,
  closeProtocolProposal,
  commitProposalEdit,
  createProposalEdit,
  createDraft,
  editAsset,
  stageEditAsset,
  stageDocumentAsset,
  stageEditDocument,
  stageDraftAsset,
  stageDraftDocument,
  draftCommentEvents,
  draftDocumentSource,
  draftSourceDocument,
  draftFromBearer,
  draftManifest,
  draftPreviewAsset,
  draftDocumentEtag,
  createDraftPreviewComment,
  updateDraftPreviewComment,
} from "./service.js";

const DraftParams = Type.Object({ draftGuid: DraftId });
const DraftDocumentParams = Type.Object({
  draftGuid: DraftId,
  docGuid: DocumentId,
});
const DraftCommentQuery = Type.Object({
  after: Type.Optional(Type.Integer({ minimum: 0 })),
  includeClosed: Type.Optional(Type.Boolean()),
});
const DraftDocumentQuery = Type.Object({
  version: Type.Optional(Type.Integer({ minimum: 1 })),
});

function publishedBaseHeader(value: string | string[] | undefined) {
  if (value === undefined) return undefined;
  const version = Number(Array.isArray(value) ? value[0] : value);
  if (!Number.isInteger(version) || version < 1)
    throw fail(
      "PUBLISHED_BASE_INVALID",
      "X-Published-Base-Version must be a positive integer",
      400,
      { retryable: true },
    );
  return version;
}
const DraftAssetParams = Type.Object({
  draftGuid: DraftId,
  assetName: Type.String(),
});
const EditParams = Type.Object({ editGuid: EditId });
const EditAssetParams = Type.Object({
  editGuid: EditId,
  assetName: Type.String(),
});
const DocumentParams = Type.Object({ docGuid: DocumentId });
const VersionParams = Type.Object({
  docGuid: DocumentId,
  version: Type.Integer({ minimum: 1 }),
});
const HistoricalContentParams = Type.Object({
  docGuid: DocumentId,
  version: Type.Integer({ minimum: 1 }),
  filename: Type.String(),
});
const AssetParams = Type.Object({ assetName: Type.String() });
const ProposalParams = Type.Object({
  docGuid: DocumentId,
  proposalId: Type.String({
    pattern:
      "^proposal_[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$",
  }),
});

const rawDocumentReader = (request: object) => {
  const identity = optionalWebIdentity(request);
  return identity?.emailVerified ? identity.userId : undefined;
};

async function readableProtocolAsset(
  assetName: string,
  request: { headers: Record<string, string | string[] | undefined> },
) {
  const asset = await prisma.asset.findFirst({
    where: { canonicalName: assetName, status: "ready" },
    include: {
      references: {
        include: {
          document: { include: ownershipInclude },
        },
      },
    },
  });
  if (!asset) throw fail("ASSET_NOT_FOUND", "Asset not found", 404);
  const publishedReferences = asset.references.filter(
    (reference) => reference.referenceKind === "revision",
  );
  const isPublic = publishedReferences.some(
    ({ document }) => document.isPublic,
  );
  if (isPublic) return asset;

  if (!optionalWebIdentity(request))
    throw fail("ASSET_NOT_FOUND", "Asset not found", 404);
  const principal = webPrincipal(request);
  if (!publishedReferences.length && asset.createdBy === principal.userId)
    return asset;
  const groupIds = await userGroupIds(principal.userId);
  if (
    !asset.references.some(({ document }) =>
      hasOwnerInGroups(document, principal.userId, groupIds),
    )
  )
    throw fail("ASSET_NOT_FOUND", "Asset not found", 404);
  return asset;
}
const DraftCreate = Type.Object(
  {
    instructions: Type.String({ minLength: 1, maxLength: 10_000 }),
    assignedTo: Type.Optional(Type.String({ format: "uuid" })),
    expiresAt: Type.Optional(Type.String({ format: "date-time" })),
    permittedContext: Type.Optional(Type.Array(DocumentId, { maxItems: 100 })),
    targets: Type.Array(
      Type.Object({
        operation: DocumentOperation,
        docGuid: Type.Optional(DocumentId),
        documentType: Type.Optional(DocumentType),
      }),
      { minItems: 1, maxItems: 100 },
    ),
  },
  { additionalProperties: false },
);

function bearer(header: string | undefined) {
  const token = /^Bearer (draftsec_[A-Za-z0-9_-]{40,100})$/.exec(
    header ?? "",
  )?.[1];
  if (!token)
    throw fail("DRAFT_NOT_ALLOWED", "Draft access is not authorized", 401);
  return token;
}

function bytes(body: unknown) {
  if (Buffer.isBuffer(body)) return body;
  if (typeof body === "string") return Buffer.from(body);
  throw fail(
    "BINARY_UPLOAD_REQUIRED",
    "The request body must contain raw bytes",
    415,
  );
}

function immutableHeaders(reply: FastifyReply, sha256: string) {
  const tag = `"sha256-${sha256}"`;
  return reply
    .header("etag", tag)
    .header(
      "digest",
      `sha-256=:${Buffer.from(sha256, "hex").toString("base64")}:`,
    )
    .header("cache-control", "private, no-store")
    .header("x-content-type-options", "nosniff");
}

export async function protocolRoutes(app: FastifyInstance) {
  app.addHook("preHandler", async (request, reply) => {
    const url = request.routeOptions.url;
    if (!url) return;
    if (url.startsWith("/assets/:assetName"))
      reply.header("cache-control", "private, no-store");
    if (!url.startsWith("/documents/:docGuid")) return;
    reply.header("cache-control", "private, no-store");
    // These endpoints filter their document lookup directly.
    if (
      url === "/documents/:docGuid.md" ||
      url === "/documents/:docGuid/metadata"
    )
      return;
    const { docGuid } = request.params as { docGuid: string };
    const userId = ["GET", "HEAD"].includes(request.method)
      ? rawDocumentReader(request)
      : webPrincipal(request).userId;
    await requireReadableDocument(docGuid, userId, {
      includeDeleted: url.startsWith("/documents/:docGuid/versions/"),
    });
  });
  app.post<{ Body: Static<typeof DraftCreate> }>(
    "/drafts",
    { schema: { body: DraftCreate } },
    async (request, reply) =>
      reply
        .code(201)
        .send(await createDraft(webPrincipal(request), request.body)),
  );

  app.get<{ Params: Static<typeof DraftParams> }>(
    "/drafts/:draftGuid",
    { schema: { params: DraftParams } },
    async (request, reply) => {
      const draft = await draftFromBearer(
        request.params.draftGuid,
        bearer(request.headers.authorization),
      );
      return reply
        .header("cache-control", "no-store")
        .send(await draftManifest(draft));
    },
  );

  app.get<{
    Params: Static<typeof DraftDocumentParams>;
    Querystring: Static<typeof DraftDocumentQuery>;
  }>(
    "/drafts/:draftGuid/sources/:docGuid.md",
    {
      schema: { params: DraftDocumentParams, querystring: DraftDocumentQuery },
    },
    async (request, reply) => {
      const document = await draftSourceDocument(
        request.params.draftGuid,
        bearer(request.headers.authorization),
        request.params.docGuid,
        request.query.version,
      );
      return reply
        .header("cache-control", "private, no-store")
        .header("etag", `"sha256-${document.contentSha256}"`)
        .header("x-content-type-options", "nosniff")
        .type("text/markdown; charset=utf-8")
        .send(document.contentMyst);
    },
  );

  app.get<{
    Params: Static<typeof DraftDocumentParams>;
    Querystring: Static<typeof DraftDocumentQuery>;
  }>(
    "/drafts/:draftGuid/documents/:docGuid.md",
    {
      schema: { params: DraftDocumentParams, querystring: DraftDocumentQuery },
    },
    async (request, reply) => {
      const { draft, candidate } = await draftDocumentSource(
        request.params.draftGuid,
        bearer(request.headers.authorization),
        request.params.docGuid,
        request.query.version,
      );
      return reply
        .header("cache-control", "no-store")
        .header("etag", draftDocumentEtag(candidate))
        .header(
          "digest",
          `sha-256=:${Buffer.from(candidate.contentSha256, "hex").toString("base64")}:`,
        )
        .header("x-draft-workspace-revision", draft.workspaceRevision)
        .header("x-draft-document-revision", candidate.revision)
        .type("text/markdown; charset=utf-8")
        .send(candidate.contentMyst);
    },
  );

  app.get<{
    Params: Static<typeof DraftDocumentParams>;
    Querystring: Static<typeof DraftCommentQuery>;
  }>(
    "/drafts/:draftGuid/documents/:docGuid/comments",
    { schema: { params: DraftDocumentParams, querystring: DraftCommentQuery } },
    async (request, reply) =>
      reply
        .header("cache-control", "no-store")
        .send(
          await draftCommentEvents(
            request.params.draftGuid,
            bearer(request.headers.authorization),
            request.params.docGuid,
            request.query.after ?? 0,
            request.query.includeClosed ?? false,
          ),
        ),
  );

  // A bearer always acts as the assigned editor; identity and provenance are server-derived.
  const commentActor = async (draftGuid: string, token: string) => {
    const draft = await draftFromBearer(draftGuid, token);
    return {
      userId: draft.assignedTo,
      displayName: draft.assignee.displayName,
      channel: "mcp" as const,
      scopes: new Set<string>(),
    };
  };
  app.post<{
    Params: Static<typeof DraftDocumentParams>;
    Body: Static<typeof CreateComment>;
  }>(
    "/drafts/:draftGuid/documents/:docGuid/comments",
    { schema: { params: DraftDocumentParams, body: CreateComment } },
    async (request, reply) => {
      const token = bearer(request.headers.authorization);
      return reply.code(201).send(
        await createDraftPreviewComment(
          await commentActor(request.params.draftGuid, token),
          {
            ...request.params,
            ...request.body,
            bearer: token,
          },
        ),
      );
    },
  );
  const DraftCommentParams = Type.Composite([
    DraftDocumentParams,
    Type.Object({ commentId: Type.String({ format: "uuid" }) }),
  ]);
  app.patch<{
    Params: Static<typeof DraftCommentParams>;
    Body: Static<typeof UpdateComment>;
  }>(
    "/drafts/:draftGuid/documents/:docGuid/comments/:commentId",
    { schema: { params: DraftCommentParams, body: UpdateComment } },
    async (request) => {
      const token = bearer(request.headers.authorization);
      return updateDraftPreviewComment(
        await commentActor(request.params.draftGuid, token),
        { ...request.params, ...request.body, bearer: token },
      );
    },
  );
  for (const [path, closureReason] of [
    ["close", null],
    ["resolve", "addressed"],
    ["ignore", "dismissed"],
  ] as const) {
    app.post<{
      Params: Static<typeof DraftCommentParams>;
      Body: Static<typeof CommentStateChange>;
    }>(
      `/drafts/:draftGuid/documents/:docGuid/comments/:commentId/${path}`,
      { schema: { params: DraftCommentParams, body: CommentStateChange } },
      async (request) => {
        const token = bearer(request.headers.authorization);
        return updateDraftPreviewComment(
          await commentActor(request.params.draftGuid, token),
          {
            ...request.params,
            ...request.body,
            bearer: token,
            disposition: "closed",
            closureReason: closureReason ?? undefined,
          },
        );
      },
    );
  }

  app.get<{ Params: Static<typeof DraftAssetParams> }>(
    "/drafts/:draftGuid/assets/:assetName",
    { schema: { params: DraftAssetParams } },
    async (request, reply) => {
      const { asset, bytes: content } = await draftPreviewAsset(
        request.params.draftGuid,
        request.params.assetName,
        { bearer: bearer(request.headers.authorization) },
      );
      return immutableHeaders(reply, asset.sha256!)
        .header("cache-control", "private, no-store")
        .header(
          "content-disposition",
          assetContentDisposition(asset.safeFilename, asset.originalFilename),
        )
        .type(asset.mediaType!)
        .header("content-length", String(asset.byteSize))
        .send(content);
    },
  );

  app.put<{ Params: Static<typeof DraftDocumentParams> }>(
    "/drafts/:draftGuid/documents/:docGuid.md",
    { schema: { params: DraftDocumentParams }, bodyLimit: 2_000_000 },
    async (request, reply) => {
      if (
        typeof request.headers["content-type"] !== "string" ||
        !request.headers["content-type"]
          .toLowerCase()
          .startsWith("text/markdown")
      )
        throw fail(
          "DOCUMENT_INVALID",
          "Candidate uploads must contain raw UTF-8 Markdown",
          415,
          {
            retryable: true,
            nextAction:
              "Retry this exact URL with Content-Type text/markdown and the Markdown bytes as the request body.",
          },
        );
      if (
        request.headers["x-document-operation"] !== undefined ||
        request.headers["x-base-version"] !== undefined ||
        request.headers["x-base-sha256"] !== undefined
      )
        throw fail(
          "DOCUMENT_INVALID",
          "Draft operation, base, and hash headers must not be sent",
          400,
          {
            retryable: true,
            nextAction:
              "Retry this exact URL with only the Draft bearer, Content-Type text/markdown, and the Markdown bytes.",
          },
        );
      const result = await stageDraftDocument({
        draftGuid: request.params.draftGuid,
        bearer: bearer(request.headers.authorization),
        docGuid: request.params.docGuid,
        bytes: bytes(request.body),
        ifMatch: request.headers["if-match"],
        publishedBaseVersion: publishedBaseHeader(
          request.headers["x-published-base-version"],
        ),
      });
      return reply
        .header("cache-control", "no-store")
        .header("etag", result.etag)
        .header("x-draft-workspace-revision", result.workspaceRevision)
        .header("x-draft-document-revision", result.revision)
        .send(result);
    },
  );

  app.post<{ Params: Static<typeof DraftParams> }>(
    "/drafts/:draftGuid/assets",
    {
      schema: { params: DraftParams },
      bodyLimit: ASSET_UPLOAD_LIMITS.fileBytes + 64 * 1024,
    },
    async (request, reply) => {
      const draftBearer = bearer(request.headers.authorization);
      await draftFromBearer(request.params.draftGuid, draftBearer);
      if (
        typeof request.headers["content-type"] !== "string" ||
        !request.headers["content-type"]
          .toLowerCase()
          .startsWith("multipart/form-data")
      )
        throw fail(
          "BINARY_UPLOAD_REQUIRED",
          "Asset uploads must use multipart/form-data",
          415,
          {
            retryable: true,
            nextAction:
              'Retry this exact URL with multipart/form-data and one file field named "file".',
          },
        );
      const upload = await request.file({
        limits: { fileSize: ASSET_UPLOAD_LIMITS.fileBytes, files: 1 },
      });
      if (!upload || upload.fieldname !== "file")
        throw fail(
          "BINARY_UPLOAD_REQUIRED",
          "Upload one multipart file field named file",
          400,
          {
            retryable: true,
            nextAction:
              'Retry this URL with Content-Type multipart/form-data and one file field named "file".',
          },
        );
      const chunks: Buffer[] = [];
      for await (const chunk of upload.file) chunks.push(chunk);
      if (upload.file.truncated)
        throw fail("ASSET_TOO_LARGE", "The asset is too large", 413, {
          retryable: true,
          nextAction: "Upload a file no larger than 10 MB to the same URL.",
        });
      const result = await stageDraftAsset({
        draftGuid: request.params.draftGuid,
        bearer: draftBearer,
        filename: upload.filename,
        bytes: Buffer.concat(chunks),
      });
      return reply.code(201).header("cache-control", "no-store").send(result);
    },
  );

  app.post<{ Body: Static<typeof ProposalEditCreate> }>(
    "/proposal-edits",
    { schema: { body: ProposalEditCreate } },
    async (request, reply) =>
      reply
        .code(201)
        .header("cache-control", "no-store")
        .send(await createProposalEdit(webPrincipal(request), request.body)),
  );

  app.put<{ Params: Static<typeof EditParams> }>(
    "/proposal-edits/:editGuid/document.md",
    { schema: { params: EditParams }, bodyLimit: 2_000_000 },
    async (request, reply) => {
      if (
        typeof request.headers["content-type"] !== "string" ||
        !request.headers["content-type"]
          .toLowerCase()
          .startsWith("text/markdown")
      )
        throw fail(
          "DOCUMENT_INVALID",
          "Candidate uploads must contain raw UTF-8 Markdown",
          415,
        );
      return reply
        .header("cache-control", "no-store")
        .send(
          await stageEditDocument(
            request.params.editGuid,
            webPrincipal(request),
            bytes(request.body),
          ),
        );
    },
  );

  app.post<{ Params: Static<typeof EditParams> }>(
    "/proposal-edits/:editGuid/assets",
    {
      schema: { params: EditParams },
      bodyLimit: ASSET_UPLOAD_LIMITS.fileBytes + 64 * 1024,
    },
    async (request, reply) => {
      const upload = await request.file({
        limits: { fileSize: ASSET_UPLOAD_LIMITS.fileBytes, files: 1 },
      });
      if (!upload || upload.fieldname !== "file")
        throw fail(
          "BINARY_UPLOAD_REQUIRED",
          "Upload one multipart file field",
          400,
        );
      const chunks: Buffer[] = [];
      for await (const chunk of upload.file) chunks.push(chunk);
      if (upload.file.truncated)
        throw fail("ASSET_TOO_LARGE", "The asset is too large", 413);
      const result = await stageEditAsset({
        editGuid: request.params.editGuid,
        principal: webPrincipal(request),
        filename: upload.filename,
        bytes: Buffer.concat(chunks),
      });
      return reply.code(201).header("cache-control", "no-store").send(result);
    },
  );

  app.get<{ Params: Static<typeof EditAssetParams> }>(
    "/proposal-edits/:editGuid/assets/:assetName",
    { schema: { params: EditAssetParams } },
    async (request, reply) => {
      const { asset, object } = await editAsset(
        request.params.editGuid,
        request.params.assetName,
        webPrincipal(request),
      );
      return immutableHeaders(reply, asset.sha256!)
        .header("cache-control", "private, no-store")
        .header(
          "content-disposition",
          assetContentDisposition(asset.safeFilename, asset.originalFilename),
        )
        .type(asset.mediaType!)
        .send(Buffer.from(object.bytes));
    },
  );

  app.post<{ Params: Static<typeof EditParams> }>(
    "/proposal-edits/:editGuid/commit",
    { schema: { params: EditParams } },
    async (request, reply) => {
      if (
        request.body !== undefined &&
        request.body !== null &&
        request.body !== ""
      )
        throw fail(
          "DOCUMENT_INVALID",
          "Proposal edit commit does not accept a request body",
          400,
        );
      return reply
        .header("cache-control", "no-store")
        .send(
          await commitProposalEdit(
            request.params.editGuid,
            webPrincipal(request),
          ),
        );
    },
  );

  app.delete<{ Params: Static<typeof EditParams> }>(
    "/proposal-edits/:editGuid",
    { schema: { params: EditParams } },
    async (request) =>
      cancelProposalEdit(request.params.editGuid, webPrincipal(request)),
  );

  app.post<{ Params: Static<typeof DocumentParams> }>(
    "/documents/:docGuid/assets",
    {
      schema: { params: DocumentParams },
      bodyLimit: ASSET_UPLOAD_LIMITS.fileBytes + 64 * 1024,
    },
    async (request, reply) => {
      const upload = await request.file({
        limits: { fileSize: ASSET_UPLOAD_LIMITS.fileBytes, files: 1 },
      });
      if (!upload || upload.fieldname !== "file")
        throw fail(
          "BINARY_UPLOAD_REQUIRED",
          "Upload one multipart file field",
          400,
        );
      const chunks: Buffer[] = [];
      for await (const chunk of upload.file) chunks.push(chunk);
      if (upload.file.truncated)
        throw fail("ASSET_TOO_LARGE", "The asset is too large", 413);
      const result = await stageDocumentAsset({
        docGuid: request.params.docGuid,
        principal: webPrincipal(request),
        filename: upload.filename,
        bytes: Buffer.concat(chunks),
      });
      return reply.code(201).header("cache-control", "no-store").send(result);
    },
  );

  const commentReview = async (
    request: Parameters<typeof webPrincipal>[0],
    docGuid: string,
    proposalId: string,
  ) => {
    const principal = webPrincipal(request);
    const proposal = await prisma.documentChangeProposal.findFirst({
      where: { id: proposalId, documentId: docGuid },
      include: { document: true },
    });
    if (!proposal || !(await isDocumentOwner(docGuid, principal.userId)))
      throw fail(
        "FORBIDDEN",
        "Only the document owner can review comment wording",
        403,
      );
    return proposal;
  };
  app.get<{ Params: Static<typeof ProposalParams> }>(
    "/documents/:docGuid/proposals/:proposalId/comment-review",
    { schema: { params: ProposalParams } },
    async (request) => {
      const proposal = await commentReview(
        request,
        request.params.docGuid,
        request.params.proposalId,
      );
      const snapshot =
        proposal.commentSnapshot as unknown as FrozenComments | null;
      return {
        conflicts: snapshot ? await wordingConflicts(prisma, snapshot) : [],
        choices: snapshot?.choices ?? {},
        rowVersion: proposal.rowVersion,
      };
    },
  );
  const CommentReviewSave = Type.Object(
    {
      rowVersion: Type.Integer({ minimum: 1 }),
      choices: CommentWordingChoices,
    },
    { additionalProperties: false },
  );
  app.put<{
    Params: Static<typeof ProposalParams>;
    Body: Static<typeof CommentReviewSave>;
  }>(
    "/documents/:docGuid/proposals/:proposalId/comment-review",
    { schema: { params: ProposalParams, body: CommentReviewSave } },
    async (request) => {
      const proposal = await commentReview(
        request,
        request.params.docGuid,
        request.params.proposalId,
      );
      if (proposal.status !== "open" || !proposal.commentSnapshot)
        throw fail("PROPOSAL_NOT_OPEN", "No open comment review", 409);
      const snapshot = proposal.commentSnapshot as unknown as FrozenComments;
      for (const conflict of await wordingConflicts(prisma, snapshot)) {
        const choice = request.body.choices[conflict.commentId];
        if (
          choice &&
          (choice.mainRowVersion !== conflict.mainRowVersion ||
            choice.draftRowVersion !== conflict.draftRowVersion)
        )
          throw fail(
            "COMMENT_ADVANCED",
            "Comment changed; review its current wording",
            409,
          );
      }
      const changed = await prisma.documentChangeProposal.updateMany({
        where: {
          id: proposal.id,
          status: "open",
          rowVersion: request.body.rowVersion,
        },
        data: {
          commentSnapshot: {
            ...snapshot,
            choices: request.body.choices,
          } as never,
          rowVersion: { increment: 1 },
        },
      });
      if (changed.count !== 1)
        throw fail("PROPOSAL_ADVANCED", "Proposal changed during review", 409);
      return { rowVersion: proposal.rowVersion + 1 };
    },
  );

  app.post<{ Params: Static<typeof ProposalParams> }>(
    "/documents/:docGuid/proposals/:proposalId/accept",
    { schema: { params: ProposalParams } },
    async (request) =>
      acceptProtocolProposal(
        webPrincipal(request),
        request.params.docGuid,
        request.params.proposalId,
      ),
  );

  for (const status of ["rejected", "withdrawn"] as const)
    app.post<{ Params: Static<typeof ProposalParams> }>(
      `/documents/:docGuid/proposals/:proposalId/${status === "rejected" ? "reject" : "withdraw"}`,
      { schema: { params: ProposalParams } },
      async (request) =>
        closeProtocolProposal(
          webPrincipal(request),
          request.params.docGuid,
          request.params.proposalId,
          status,
        ),
    );

  app.get<{ Params: Static<typeof DocumentParams> }>(
    "/documents/:docGuid/metadata",
    { schema: { params: DocumentParams } },
    async (request) => {
      const document = await prisma.document.findUnique({
        where: {
          id: request.params.docGuid,
          ...(await readableDocument(rawDocumentReader(request))),
        },
      });
      if (
        !document ||
        (document.deletedAt && document.currentRevisionNumber === 0)
      )
        throw fail("NOT_FOUND", "Document not found", 404);
      return {
        id: document.id,
        title: document.title,
        deleted: Boolean(document.deletedAt),
        createdAt: document.createdAt.toISOString(),
        updatedAt: document.updatedAt.toISOString(),
        current: {
          version: document.currentRevisionNumber,
          sha256: document.contentSha256,
          contentUrl: `/documents/${document.id}.md`,
        },
      };
    },
  );

  app.get<{ Params: Static<typeof DocumentParams> }>(
    "/documents/:docGuid.md",
    { schema: { params: DocumentParams } },
    async (request, reply) => {
      const document = await prisma.document.findUnique({
        where: {
          id: request.params.docGuid,
          ...(await readableDocument(rawDocumentReader(request))),
        },
      });
      if (
        !document ||
        (document.deletedAt && document.currentRevisionNumber === 0)
      )
        throw fail("NOT_FOUND", "Document not found", 404);
      if (document.deletedAt)
        throw fail("DOCUMENT_DELETED", "Document is deleted", 410);
      if (contentHash(document.contentMyst) !== document.contentSha256)
        throw fail(
          "DOCUMENT_INTEGRITY_FAILURE",
          "Document integrity check failed",
          500,
        );
      return immutableHeaders(reply, document.contentSha256)
        .type("text/markdown; charset=utf-8")
        .send(document.contentMyst);
    },
  );

  app.get<{ Params: Static<typeof VersionParams> }>(
    "/documents/:docGuid/versions/:version/metadata",
    { schema: { params: VersionParams } },
    async (request) => {
      const revision = await prisma.documentRevision.findUnique({
        where: {
          documentId_revisionNumber: {
            documentId: request.params.docGuid,
            revisionNumber: request.params.version,
          },
        },
      });
      if (!revision) throw fail("NOT_FOUND", "Document version not found", 404);
      return {
        documentId: revision.documentId,
        version: revision.revisionNumber,
        parentVersion: revision.parentRevisionNumber,
        sha256: revision.contentSha256,
        createdAt: revision.createdAt.toISOString(),
        contentUrl: `/documents/${revision.documentId}/versions/${revision.revisionNumber}/${revision.documentId}.md`,
      };
    },
  );

  app.get<{ Params: Static<typeof HistoricalContentParams> }>(
    "/documents/:docGuid/versions/:version/:filename",
    { schema: { params: HistoricalContentParams } },
    async (request, reply) => {
      if (request.params.filename !== `${request.params.docGuid}.md`)
        throw fail("NOT_FOUND", "Document version not found", 404);
      const version = await reconstruct(
        request.params.docGuid,
        request.params.version,
        prisma,
        true,
      );
      const sha256 = contentHash(version.contentMyst);
      return immutableHeaders(reply, sha256)
        .type("text/markdown; charset=utf-8")
        .send(version.contentMyst);
    },
  );

  app.get<{ Params: Static<typeof AssetParams> }>(
    "/assets/:assetName/metadata",
    { schema: { params: AssetParams } },
    async (request) => {
      const asset = await readableProtocolAsset(
        request.params.assetName,
        request,
      );
      return presentProtocolAsset(asset);
    },
  );

  app.get<{ Params: Static<typeof AssetParams> }>(
    "/assets/:assetName",
    { schema: { params: AssetParams } },
    async (request, reply) => {
      const asset = await readableProtocolAsset(
        request.params.assetName,
        request,
      );
      if (!asset || !asset.objectKey || !asset.sha256 || !asset.mediaType)
        throw fail("ASSET_NOT_FOUND", "Asset not found", 404);
      const object = await assetStore().get(asset.objectKey);
      const actual = createHash("sha256").update(object.bytes).digest("hex");
      if (actual !== asset.sha256 || object.sha256 !== asset.sha256)
        throw fail(
          "ASSET_HASH_MISMATCH",
          "Stored asset integrity check failed",
          500,
        );
      return immutableHeaders(reply, asset.sha256)
        .header(
          "content-disposition",
          assetContentDisposition(asset.safeFilename, asset.originalFilename),
        )
        .type(asset.mediaType)
        .header("content-length", String(asset.byteSize))
        .send(Buffer.from(object.bytes));
    },
  );
}
