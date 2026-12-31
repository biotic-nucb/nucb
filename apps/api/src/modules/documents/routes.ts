import {
  hasOwner,
  isDocumentOwner,
  ownedBy,
  ownerSummaries,
  ownershipInclude,
  type OwnedDocument,
} from "./ownership.js";
import { analyzeMyst, assertPublishable, SUPPORT_PROFILE } from "@nucb/myst";
import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import {
  type DocumentTypeData,
  DOCUMENT_TYPE_LABELS,
  CreateDocument,
  Document,
  DocumentId,
  RestoreDocument,
  DocumentRevision,
  DocumentVisibility,
  RevisionHistory,
  UpdateDocument,
  SaveNewDocumentDraft,
  SavedNewDocumentDraft,
} from "@nucb/contracts";
import {
  DOCUMENT_TYPE_GUIDE_IDS,
  documentGuid,
  prisma,
  Prisma,
  userGroupIds,
} from "@nucb/database";
import { readableDocument } from "./visibility.js";
import { webPrincipal } from "../../auth/principal.js";
import {
  PATCH_FORMAT_VERSION,
  contentHash,
  documentPatchCodec,
  integrityError,
  hasUnresolvedMergeConflict,
  mergeContent,
  normalizeContent,
  titleFromContent,
  type StoredPatch,
} from "./history.js";
import {
  COMMENT_ALGORITHM_VERSION,
  reconcileAnchor,
} from "../comments/service.js";
import { createRevisionAssetReferences } from "../assets/service.js";
import { consumeSavedEdits } from "./saved-edit-state.js";
import { saveNewDocumentDraft } from "../protocol/service.js";
import {
  assertDocumentTypeAvailable,
  HIDDEN_STYLE_GUIDE_IDS,
} from "./type-availability.js";

const Id = Type.Object({ id: DocumentId });
const Revision = Type.Object({
  id: DocumentId,
  revision: Type.Integer({ minimum: 1 }),
});
const RevisionList = Type.Object({
  cursor: Type.Optional(Type.Integer({ minimum: 1 })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100, default: 30 })),
});
const DocumentListQuery = Type.Object({
  scope: Type.Optional(Type.Literal("mine")),
});
const Compare = Type.Object({
  from: Type.Integer({ minimum: 1 }),
  to: Type.Integer({ minimum: 1 }),
  context: Type.Optional(Type.Integer({ minimum: 0, maximum: 20, default: 3 })),
});
const DOCUMENT_TYPE_GUIDE_ID_SET = new Set<string>(
  Object.values(DOCUMENT_TYPE_GUIDE_IDS),
);
type IdParams = Static<typeof Id>;
type RevisionParams = Static<typeof Revision>;
type DocumentListParams = Static<typeof DocumentListQuery>;
type Update = Static<typeof UpdateDocument>;
type Restore = Static<typeof RestoreDocument>;
const actor = (request: Parameters<typeof webPrincipal>[0]) => {
  const principal = webPrincipal(request);
  return { id: principal.userId, displayName: principal.displayName };
};
const fail = (
  code: string,
  message: string,
  statusCode: number,
  extra: Record<string, unknown> = {},
) => Object.assign(new Error(message), { code, statusCode, ...extra });

export function titleForReconstructedContent(
  content: string,
  legacyTitle: string,
) {
  try {
    return titleFromContent(content);
  } catch (error) {
    // Documents created before titles lived in the source have no level-one
    // heading in older revisions. Preserve their display-only stored title so
    // an editor can submit a modern, heading-bearing revision.
    if ((error as { code?: string }).code === "DOCUMENT_TITLE_REQUIRED")
      return legacyTitle;
    throw error;
  }
}

const slugForAttempt = (slug: string, attempt: number) => {
  if (attempt === 0) return slug;
  const suffix = `-${attempt + 1}`;
  return `${slug.slice(0, 120 - suffix.length).replace(/-+$/, "")}${suffix}`;
};

const isSlugCollision = (error: unknown) => {
  const prismaError = error as {
    code?: string;
    meta?: { target?: string | string[] };
  };
  if (prismaError.code !== "P2002") return false;
  const target = prismaError.meta?.target;
  return Array.isArray(target) ? target.includes("slug") : target === "slug";
};
const candidateTitle = (content: string) => {
  try {
    return titleFromContent(content);
  } catch {
    return null;
  }
};
// Active drafts appear as soon as they are created, even before a candidate or
// preview exists. They remain private to the requester they are assigned to.
const activeDraftTargets = (userId: string, docGuids?: string[]) =>
  prisma.draftDocumentTarget.findMany({
    where: {
      ...(docGuids ? { docGuid: { in: docGuids } } : {}),
      draft: {
        assignedTo: userId,
        status: { in: ["ready", "in_progress"] },
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
    },
    include: { draft: true, candidate: true },
  });

const summary = (
  d: OwnedDocument & {
    id: string;
    slug: string;
    title: string;
    documentType: DocumentTypeData;
    currentRevisionNumber: number;
    updatedAt: Date;
    _count?: { comments: number; changeProposals: number };
  },
) => ({
  id: d.id,
  slug: d.slug,
  title: d.title,
  owner: ownerSummaries(d)
    .map((owner) => owner.displayName)
    .join(", "),
  owners: ownerSummaries(d),
  documentType: d.documentType,
  currentVersion: d.currentRevisionNumber,
  updatedAt: d.updatedAt.toISOString(),
  ...(d._count
    ? {
        pendingRevisionCount: d._count.changeProposals,
        openCommentCount: d._count.comments,
      }
    : {}),
});
const response = async (
  d: OwnedDocument & {
    id: string;
    slug: string;
    title: string;
    documentType: DocumentTypeData;
    currentRevisionNumber: number;
    updatedAt: Date;
    createdAt: Date;
    contentMyst: string;
    isPublic: boolean;
  },
  userId: string,
) => ({
  ...summary(d),
  contentMyst: d.contentMyst,
  diagnostics: analyzeMyst(d.contentMyst, d.id).diagnostics,
  supportProfile: SUPPORT_PROFILE,
  createdAt: d.createdAt.toISOString(),
  canEditDirectly: await hasOwner(d, userId),
  isPublic: d.isPublic,
});
const count = (patch: { hunks: { added: string[]; removed: string[] }[] }) => ({
  linesAdded: patch.hunks.reduce((n, h) => n + h.added.length, 0),
  linesDeleted: patch.hunks.reduce((n, h) => n + h.removed.length, 0),
});

export async function reconstruct(
  documentId: string,
  wanted: number,
  tx: Pick<typeof prisma, "document" | "documentRevision"> = prisma,
  includeDeleted = false,
) {
  const document = await tx.document.findFirstOrThrow({
    where: { id: documentId, ...(includeDeleted ? {} : { deletedAt: null }) },
  });
  if (wanted < 1 || wanted > document.currentRevisionNumber)
    throw fail("REVISION_NOT_FOUND", "Revision not found", 404);
  const revisions = await tx.documentRevision.findMany({
    where: { documentId },
    orderBy: { revisionNumber: "asc" },
  });
  if (revisions.length !== document.currentRevisionNumber)
    throw integrityError("Revision chain is incomplete");
  let content: string;
  let legacyTitle: string;
  if (wanted <= document.currentRevisionNumber - wanted) {
    content = "";
    legacyTitle = "";
    for (const r of revisions.slice(0, wanted)) {
      if (contentHash(content) !== r.parentContentSha256)
        throw integrityError("Parent hash mismatch");
      content = documentPatchCodec.applyForward(
        content,
        r.patch as unknown as StoredPatch,
      );
      if (contentHash(content) !== r.contentSha256)
        throw integrityError("Revision hash mismatch");
      if (r.titleChanged) legacyTitle = r.newTitle ?? legacyTitle;
    }
  } else {
    content = document.contentMyst;
    legacyTitle = document.title;
    if (contentHash(content) !== document.contentSha256)
      throw integrityError("Current document hash mismatch");
    for (const r of revisions.slice(wanted).reverse()) {
      if (contentHash(content) !== r.contentSha256)
        throw integrityError("Revision hash mismatch");
      content = documentPatchCodec.applyBackward(
        content,
        r.patch as unknown as StoredPatch,
      );
      if (contentHash(content) !== r.parentContentSha256)
        throw integrityError("Parent hash mismatch");
      if (r.titleChanged) legacyTitle = r.previousTitle ?? legacyTitle;
    }
  }
  return {
    document,
    title: titleForReconstructedContent(content, legacyTitle),
    contentMyst: content,
  };
}

async function append(
  id: string,
  body: Update,
  user: ReturnType<typeof actor>,
  revert?: Restore,
) {
  for (let attempt = 0; attempt < 3; attempt++)
    try {
      return await prisma.$transaction(async (tx) => {
        await tx.user.upsert({
          where: { id: user.id },
          update: { displayName: user.displayName },
          create: user,
        });
        // Serialize reverts with every publisher and deletion. Lock ownership
        // through publication as well, so a revoked owner cannot publish.
        if (revert) {
          await tx.$queryRaw`SELECT id FROM documents WHERE id = ${id} FOR UPDATE`;
          await tx.$queryRaw`SELECT user_id FROM document_owners
            WHERE document_id = ${id} AND user_id = ${user.id}::uuid FOR SHARE`;
        }
        const current = await tx.document.findFirstOrThrow({
          where: { id, deletedAt: null },
        });
        if (!(await isDocumentOwner(current.id, user.id, tx)))
          throw fail(
            "DOCUMENT_OWNER_REQUIRED",
            "Only the document owner may save changes directly",
            403,
          );
        if (revert && body.baseRevision !== current.currentRevisionNumber)
          throw fail(
            "DOCUMENT_ADVANCED",
            "The document changed. Review the updated comparison before reverting.",
            409,
            {
              currentRevision: current.currentRevisionNumber,
            },
          );
        if (body.baseRevision > current.currentRevisionNumber)
          throw fail("REVISION_NOT_FOUND", "Revision not found", 404);
        if (
          body.documentType !== undefined &&
          body.baseRevision !== current.currentRevisionNumber
        )
          throw fail(
            "DOCUMENT_ADVANCED",
            "The document changed. Reload the editor before changing its type.",
            409,
          );
        const nextDocumentType = body.documentType ?? current.documentType;
        const typeChanged = nextDocumentType !== current.documentType;
        if (typeChanged) assertDocumentTypeAvailable(nextDocumentType);
        const target = revert
          ? await reconstruct(id, revert.revision, tx)
          : null;
        const proposed = target
          ? target.contentMyst
          : normalizeContent(body.contentMyst);
        if (hasUnresolvedMergeConflict(proposed))
          throw fail(
            "UNRESOLVED_MERGE_CONFLICT",
            "Resolve every merge conflict marker before saving",
            409,
          );
        let content = proposed,
          nextTitle = target ? target.title : titleFromContent(proposed);
        if (!revert && body.baseRevision < current.currentRevisionNumber) {
          const base = await reconstruct(id, body.baseRevision, tx),
            merged = mergeContent(
              base.contentMyst,
              current.contentMyst,
              proposed,
            );
          const contentConflicts =
            "conflicts" in merged ? (merged.conflicts ?? []) : [];
          if (!("contentMyst" in merged))
            throw fail(
              "MERGE_CONFLICT",
              "Concurrent changes need resolution",
              409,
              {
                baseRevision: body.baseRevision,
                currentRevision: current.currentRevisionNumber,
                autoMergedContentMyst:
                  "contentMyst" in merged
                    ? merged.contentMyst
                    : merged.conflictedContentMyst,
                conflicts: [...contentConflicts],
              },
            );
          content = (merged as { contentMyst: string }).contentMyst;
          nextTitle = titleFromContent(content);
        }
        assertPublishable(content, current.id);
        if (
          content === current.contentMyst &&
          nextTitle === current.title &&
          !typeChanged
        )
          throw fail("NO_CHANGES", "No changes to save", 409, {
            currentVersion: current.currentRevisionNumber,
          });
        const reason = revert
          ? (revert.reason ?? revert.changeSummary)?.trim() || null
          : null;
        const revertSummary = revert
          ? `Reverted to revision ${revert.revision}${reason ? `: ${reason}` : ""}`
          : null;
        const revision = current.currentRevisionNumber + 1,
          patch = documentPatchCodec.createPatch(current.contentMyst, content);
        const claimed = await tx.document.updateMany({
          where: {
            id,
            deletedAt: null,
            currentRevisionNumber: current.currentRevisionNumber,
          },
          data: {
            title: nextTitle,
            documentType: nextDocumentType,
            contentMyst: content,
            contentSha256: contentHash(content),
            currentRevisionNumber: revision,
          },
        });
        if (claimed.count !== 1)
          throw fail(
            "DOCUMENT_ADVANCED",
            "Document advanced while saving",
            409,
          );
        await tx.documentRevision.create({
          data: {
            documentId: id,
            revisionNumber: revision,
            parentRevisionNumber: current.currentRevisionNumber,
            patch: patch as never,
            patchFormatVersion: PATCH_FORMAT_VERSION,
            parentContentSha256: contentHash(current.contentMyst),
            contentSha256: contentHash(content),
            titleChanged: current.title !== nextTitle,
            previousTitle: current.title !== nextTitle ? current.title : null,
            newTitle: current.title !== nextTitle ? nextTitle : null,
            ...count(patch),
            revertedToRevision: revert?.revision ?? null,
            revertReason: reason,
            changeSummary: revertSummary
              ? [...revertSummary].slice(0, 500).join("")
              : typeChanged
                ? `Change document type from ${DOCUMENT_TYPE_LABELS[current.documentType]} to ${DOCUMENT_TYPE_LABELS[nextDocumentType]}`
                : (body.changeSummary ?? null),
            editBaseRevisionNumber: body.baseRevision,
            createdBy: user.id,
          },
        });
        await createRevisionAssetReferences(tx, {
          contentMyst: content,
          documentId: id,
          revisionNumber: revision,
          verifyOriginals: Boolean(revert),
          principal: {
            userId: user.id,
            displayName: user.displayName,
            channel: "web",
            scopes: new Set(),
          },
        });
        const comments = await tx.documentComment.findMany({
          where: { documentId: id },
        });
        for (const comment of comments) {
          const result = reconcileAnchor(
            current.contentMyst,
            content,
            revision,
            comment.currentAnchor as never,
          );
          if (["attached", "unanchored"].includes(result.health)) {
            await tx.documentComment.update({
              where: { id: comment.id },
              data: {
                currentAnchor: result.anchor
                  ? (result.anchor as never)
                  : Prisma.JsonNull,
                anchorHealth: result.health,
                lastReconciledRevision: revision,
                failedReconciliationRevision: null,
                anchorFailureCode: null,
                candidateAnchors: [],
                anchorConfidence: 1,
                anchorAlgorithmVersion: COMMENT_ALGORITHM_VERSION,
              },
            });
          } else {
            await tx.documentComment.update({
              where: { id: comment.id },
              data: {
                anchorHealth: result.health,
                failedReconciliationRevision: revision,
                anchorFailureCode: result.code,
                candidateAnchors: result.candidates as never,
                anchorAlgorithmVersion: COMMENT_ALGORITHM_VERSION,
              },
            });
            await tx.commentEvent.create({
              data: {
                commentId: comment.id,
                documentId: id,
                eventType:
                  result.health === "ambiguous"
                    ? "anchor_ambiguous"
                    : "anchor_orphaned",
                revisionNumber: revision,
                metadata: { code: result.code },
              },
            });
          }
        }
        if (body.savedEdit)
          await consumeSavedEdits(
            tx,
            id,
            user.id,
            body.savedEdit.id,
            body.savedEdit.rowVersion,
          );
        return tx.document.findUniqueOrThrow({
          where: { id },
          include: ownershipInclude,
        });
      });
    } catch (error) {
      if (
        revert ||
        (error as { code?: string }).code !== "DOCUMENT_ADVANCED" ||
        attempt === 2
      )
        throw error;
    }
  throw fail("DOCUMENT_ADVANCED", "Document continued advancing", 409);
}

export async function documentRoutes(app: FastifyInstance) {
  app.post<{ Body: Static<typeof SaveNewDocumentDraft> }>(
    "/documents/drafts",
    {
      schema: {
        body: SaveNewDocumentDraft,
        response: { 201: SavedNewDocumentDraft },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .header("cache-control", "private, no-store")
        .send(await saveNewDocumentDraft(webPrincipal(request), request.body)),
  );
  app.get<{ Querystring: DocumentListParams }>(
    "/documents",
    { schema: { querystring: DocumentListQuery } },
    async (request) => {
      const user = actor(request);
      const rows = await prisma.document.findMany({
        where: {
          deletedAt: null,
          id: { notIn: HIDDEN_STYLE_GUIDE_IDS },
          ...(request.query.scope === "mine"
            ? ownedBy(user.id, await userGroupIds(user.id))
            : await readableDocument(user.id)),
        },
        orderBy: { id: "asc" },
        include: {
          ...ownershipInclude,
          _count: {
            select: {
              comments: { where: { disposition: "open" } },
              changeProposals: { where: { status: "open" } },
            },
          },
        },
      });
      const draftCounts = new Map<string, number>();
      for (const target of await activeDraftTargets(user.id))
        draftCounts.set(
          target.docGuid,
          (draftCounts.get(target.docGuid) ?? 0) + 1,
        );
      const savedEdits = await prisma.documentSavedEdit.findMany({
        where: { userId: user.id },
        select: { documentId: true },
      });
      const savedDocumentIds = new Set(
        savedEdits.map((saved) => saved.documentId),
      );
      return {
        items: rows.map((row) => ({
          ...summary(row),
          draftCount: draftCounts.get(row.id) ?? 0,
          hasSavedEdits: savedDocumentIds.has(row.id),
        })),
        nextCursor: null,
      };
    },
  );
  app.post<{ Body: Static<typeof CreateDocument> }>(
    "/documents",
    { schema: { body: CreateDocument, response: { 201: Document } } },
    async (request, reply) => {
      const user = actor(request),
        content = normalizeContent(request.body.contentMyst),
        title = titleFromContent(content);
      assertDocumentTypeAvailable(request.body.documentType);
      assertPublishable(content);
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          const d = await prisma.$transaction(async (tx) => {
            await tx.user.upsert({
              where: { id: user.id },
              update: { displayName: user.displayName },
              create: user,
            });
            const document = await tx.document.create({
              data: {
                id: documentGuid(),
                slug: slugForAttempt(request.body.slug, attempt),
                title,
                documentType: request.body.documentType,
                isPublic: request.body.isPublic ?? false,
                contentMyst: content,
                contentSha256: contentHash(content),
                createdBy: user.id,
              },
              include: ownershipInclude,
            });
            const patch = documentPatchCodec.createPatch("", content);
            await tx.documentRevision.create({
              data: {
                documentId: document.id,
                revisionNumber: 1,
                patch: patch as never,
                patchFormatVersion: 1,
                parentContentSha256: contentHash(""),
                contentSha256: contentHash(content),
                titleChanged: true,
                previousTitle: "",
                newTitle: title,
                ...count(patch),
                editBaseRevisionNumber: 0,
                createdBy: user.id,
              },
            });
            await createRevisionAssetReferences(tx, {
              contentMyst: content,
              documentId: document.id,
              revisionNumber: 1,
              principal: {
                userId: user.id,
                displayName: user.displayName,
                channel: "web",
                scopes: new Set(),
              },
            });
            return document;
          });
          reply.code(201);
          return response(d, user.id);
        } catch (error) {
          if (!isSlugCollision(error)) throw error;
        }
      }
      throw fail(
        "SLUG_UNAVAILABLE",
        "Unable to choose a unique document slug",
        409,
      );
    },
  );
  app.get<{ Params: IdParams }>(
    "/documents/:id",
    { schema: { params: Id, response: { 200: Document } } },
    async (request) => {
      const user = actor(request);
      const document = await prisma.document.findFirst({
        where: {
          id: request.params.id,
          deletedAt: null,
          ...(await readableDocument(user.id)),
        },
        include: ownershipInclude,
      });
      if (!document) throw fail("NOT_FOUND", "Document not found", 404);
      return response(document, user.id);
    },
  );
  app.patch<{ Params: IdParams; Body: Static<typeof DocumentVisibility> }>(
    "/documents/:id/visibility",
    {
      schema: {
        params: Id,
        body: DocumentVisibility,
        response: { 200: DocumentVisibility },
      },
    },
    async (request) => {
      const { id } = request.params;
      const { isPublic } = request.body;
      const user = actor(request);
      return prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM documents WHERE id = ${id} FOR UPDATE`;
        const document = await tx.document.findFirst({
          where: { id, deletedAt: null },
          select: { isPublic: true, updatedAt: true },
        });
        if (!document) throw fail("NOT_FOUND", "Document not found", 404);
        if (!(await isDocumentOwner(id, user.id, tx)))
          throw fail(
            "DOCUMENT_OWNER_REQUIRED",
            "Only document owners can change visibility",
            403,
          );
        if (document.isPublic !== isPublic)
          await tx.document.update({
            where: { id },
            data: { isPublic, updatedAt: document.updatedAt },
          });
        return { isPublic };
      });
    },
  );
  // Drafts that create a new document have no Document row to attach to, so
  // they are listed on their own.
  app.get("/drafts/new-documents", async (request, reply) => {
    const user = actor(request);
    const targets = (await activeDraftTargets(user.id)).filter(
      (target) => target.operation === "create",
    );
    const subjects = new Map(
      (
        await prisma.editorialDraft.findMany({
          where: { id: { in: targets.map((target) => target.draftId) } },
          select: { id: true, subject: true },
        })
      ).map((draft) => [draft.id, draft.subject]),
    );
    const items = targets
      .map((target) => ({
        draftGuid: target.draftId,
        subject:
          (target.candidate
            ? candidateTitle(target.candidate.contentMyst)
            : null) ??
          subjects.get(target.draftId) ??
          "Draft from your AI-agent",
        reviewStatus: target.draft.reviewStatus,
        updatedAt: (
          target.candidate?.updatedAt ?? target.draft.updatedAt
        ).toISOString(),
      }))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    return reply.header("cache-control", "no-store").send({ items });
  });
  app.get<{ Params: IdParams }>(
    "/documents/:id/drafts",
    { schema: { params: Id } },
    async (request, reply) => {
      const user = actor(request);
      const targets = await activeDraftTargets(user.id, [request.params.id]);
      const subjects = new Map(
        (
          await prisma.editorialDraft.findMany({
            where: { id: { in: targets.map((target) => target.draftId) } },
            select: { id: true, subject: true },
          })
        ).map((draft) => [draft.id, draft.subject]),
      );
      const items = targets
        .map((target) => ({
          draftGuid: target.draftId,
          subject:
            (target.candidate
              ? candidateTitle(target.candidate.contentMyst)
              : null) ??
            subjects.get(target.draftId) ??
            "Draft from your AI-agent",
          reviewStatus: target.draft.reviewStatus,
          updatedAt: (
            target.candidate?.updatedAt ?? target.draft.updatedAt
          ).toISOString(),
        }))
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
      return reply.header("cache-control", "no-store").send({ items });
    },
  );
  app.patch<{ Params: IdParams; Body: Update }>(
    "/documents/:id",
    {
      schema: { params: Id, body: UpdateDocument, response: { 200: Document } },
    },
    async (request) => {
      const user = actor(request);
      return response(
        await append(request.params.id, request.body, user),
        user.id,
      );
    },
  );
  app.delete<{ Params: IdParams }>(
    "/documents/:id",
    { schema: { params: Id } },
    async (request, reply) => {
      const user = actor(request);
      if (DOCUMENT_TYPE_GUIDE_ID_SET.has(request.params.id))
        throw fail(
          "DOCUMENT_TYPE_GUIDE_REQUIRED",
          "Document type guides can be edited but cannot be deleted",
          409,
        );
      const found = await prisma.$transaction(async (tx) => {
        const document = await tx.document.findFirst({
          where: { id: request.params.id, deletedAt: null },
          select: { id: true },
        });
        if (!document) throw fail("NOT_FOUND", "Document not found", 404);
        if (!(await isDocumentOwner(request.params.id, user.id, tx)))
          throw fail(
            "DOCUMENT_OWNER_REQUIRED",
            "Only the document owner may delete this document",
            403,
          );
        const activeDrafts = await tx.editorialDraft.findMany({
          where: {
            documentId: request.params.id,
            status: { in: ["open", "proposal_submitted"] },
          },
          select: { id: true, proposalId: true },
        });
        const withdrawnAt = new Date();
        const proposalIds = activeDrafts.flatMap((draft) =>
          draft.proposalId ? [draft.proposalId] : [],
        );
        if (proposalIds.length)
          await tx.documentChangeProposal.updateMany({
            where: { id: { in: proposalIds }, status: "open" },
            data: {
              status: "withdrawn",
              closedBy: user.id,
              closedAt: withdrawnAt,
              rowVersion: { increment: 1 },
            },
          });
        if (activeDrafts.length) {
          const draftIds = activeDrafts.map((draft) => draft.id);
          await tx.editorialDraft.updateMany({
            where: { id: { in: draftIds } },
            data: { status: "withdrawn", rowVersion: { increment: 1 } },
          });
          await tx.editorialDraftLink.updateMany({
            where: { draftId: { in: draftIds }, invalidatedAt: null },
            data: { invalidatedAt: withdrawnAt },
          });
        }
        const updated = await tx.document.updateMany({
          where: { id: request.params.id, deletedAt: null },
          data: { deletedAt: new Date() },
        });
        return updated;
      });
      if (!found.count) throw fail("NOT_FOUND", "Document not found", 404);
      reply.code(204).send();
    },
  );
  app.get<{ Params: IdParams; Querystring: Static<typeof RevisionList> }>(
    "/documents/:id/revisions",
    {
      schema: {
        params: Id,
        querystring: RevisionList,
        response: { 200: RevisionHistory },
      },
    },
    async (request) =>
      prisma.$transaction(
        async (tx) => {
          const limit = request.query.limit ?? 30;
          const current = await tx.document.findFirstOrThrow({
            where: { id: request.params.id, deletedAt: null },
          });
          const rows = await tx.documentRevision.findMany({
            where: {
              documentId: request.params.id,
              ...(request.query.cursor
                ? { revisionNumber: { lt: request.query.cursor } }
                : {}),
            },
            include: {
              creator: true,
              changeProposal: { include: { creator: true } },
            },
            orderBy: { revisionNumber: "desc" },
            take: limit + 1,
          });
          return {
            currentRevision: current.currentRevisionNumber,
            canRevert: await isDocumentOwner(current.id, actor(request).id, tx),
            items: rows.slice(0, limit).map((r) => ({
              revision: r.revisionNumber,
              parentRevision: r.parentRevisionNumber,
              createdAt: r.createdAt.toISOString(),
              createdBy: r.creator.displayName,
              changeSummary: r.changeSummary,
              linesAdded: r.linesAdded,
              linesDeleted: r.linesDeleted,
              titleChanged: r.titleChanged,
              revertedToRevision: r.revertedToRevision,
              revertReason: r.revertReason,
              proposal: r.changeProposal
                ? {
                    id: r.changeProposal.id,
                    proposedBy: r.changeProposal.creator.displayName,
                  }
                : null,
            })),
            nextCursor:
              rows.length > limit
                ? (rows[limit - 1]?.revisionNumber ?? null)
                : null,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      ),
  );
  app.get<{ Params: RevisionParams }>(
    "/documents/:id/revisions/:revision",
    { schema: { params: Revision, response: { 200: DocumentRevision } } },
    async (request) =>
      prisma.$transaction(
        async (tx) => {
          const found = await reconstruct(
            request.params.id,
            request.params.revision,
            tx,
          );
          const row = await tx.documentRevision.findUniqueOrThrow({
            where: {
              documentId_revisionNumber: {
                documentId: request.params.id,
                revisionNumber: request.params.revision,
              },
            },
            include: {
              creator: true,
              changeProposal: { include: { creator: true } },
            },
          });
          return {
            revision: row.revisionNumber,
            parentRevision: row.parentRevisionNumber,
            createdAt: row.createdAt.toISOString(),
            createdBy: row.creator.displayName,
            changeSummary: row.changeSummary,
            linesAdded: row.linesAdded,
            linesDeleted: row.linesDeleted,
            titleChanged: row.titleChanged,
            revertedToRevision: row.revertedToRevision,
            revertReason: row.revertReason,
            proposal: row.changeProposal
              ? {
                  id: row.changeProposal.id,
                  proposedBy: row.changeProposal.creator.displayName,
                }
              : null,
            title: found.title,
            contentMyst: found.contentMyst,
            currentRevision: found.document.currentRevisionNumber,
            canRevert: await isDocumentOwner(
              request.params.id,
              actor(request).id,
              tx,
            ),
            matchesCurrent:
              found.title === found.document.title &&
              found.contentMyst === found.document.contentMyst,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      ),
  );
  app.get<{ Params: IdParams; Querystring: Static<typeof Compare> }>(
    "/documents/:id/compare",
    { schema: { params: Id, querystring: Compare } },
    async (request) => {
      if (request.query.from >= request.query.to)
        throw fail(
          "INVALID_COMPARISON",
          "Comparison requires an older From revision",
          400,
        );
      const [from, to] = await prisma.$transaction(
        async (tx) =>
          Promise.all([
            reconstruct(request.params.id, request.query.from, tx),
            reconstruct(request.params.id, request.query.to, tx),
          ]),
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
      return {
        from: request.query.from,
        to: request.query.to,
        title: {
          previous: from.title,
          next: to.title,
          changed: from.title !== to.title,
        },
        lines: documentPatchCodec.displayDiff(from.contentMyst, to.contentMyst),
      };
    },
  );
  app.post<{ Params: IdParams; Body: Restore }>(
    "/documents/:id/restore",
    {
      schema: {
        params: Id,
        body: RestoreDocument,
        response: { 200: Document },
      },
    },
    async (request) => {
      const user = actor(request);
      return response(
        await append(
          request.params.id,
          {
            baseRevision: request.body.baseRevision,
            contentMyst: "",
          },
          user,
          request.body,
        ),
        user.id,
      );
    },
  );
}
