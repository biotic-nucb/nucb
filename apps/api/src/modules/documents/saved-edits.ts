import { isDocumentOwner } from "./ownership.js";
import {
  CANONICAL_ASSET_PATH_PATTERN,
  MANAGED_ASSET_PATH_PATTERN,
  parseMystSource,
} from "@nucb/myst";
import {
  DocumentId,
  SaveDocumentEdits,
  SavedDocumentEdits,
} from "@nucb/contracts";
import { prisma } from "@nucb/database";
import { Type, type Static } from "@sinclair/typebox";
import type { FastifyInstance } from "fastify";
import { fail, webPrincipal } from "../../auth/principal.js";
import { reconstruct } from "./routes.js";
import { commitProposalEdit } from "../protocol/service.js";
import { consumeSavedEdits, savedEditsChanged } from "./saved-edit-state.js";
import {
  openWorkingDraft,
  workingDraftState,
  activeWorkingDraft,
} from "./working-drafts.js";
import { DraftId, WorkingDraftState } from "@nucb/contracts";

const Params = Type.Object({ id: DocumentId });
const Version = Type.Object(
  {
    savedEditId: Type.String({ format: "uuid" }),
    rowVersion: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false },
);

export async function savedEditRoutes(app: FastifyInstance) {
  app.get<{ Params: Static<typeof Params> }>(
    "/documents/:id/working-draft",
    { schema: { params: Params, response: { 200: WorkingDraftState } } },
    async (request, reply) => {
      const principal = webPrincipal(request);
      return reply
        .header("cache-control", "no-store")
        .send(
          await prisma.$transaction((tx) =>
            workingDraftState(tx, principal.userId, request.params.id),
          ),
        );
    },
  );
  const Choose = Type.Object(
    {
      draftGuid: Type.Optional(DraftId),
      savedEditId: Type.Optional(Type.String({ format: "uuid" })),
      rowVersion: Type.Optional(Type.Integer({ minimum: 1 })),
    },
    { additionalProperties: false },
  );
  app.post<{ Params: Static<typeof Params>; Body: Static<typeof Choose> }>(
    "/documents/:id/working-draft",
    { schema: { params: Params, body: Choose } },
    async (request, reply) =>
      reply.header("cache-control", "no-store").send(
        await openWorkingDraft(webPrincipal(request), {
          documentId: request.params.id,
          ...request.body,
        }),
      ),
  );
  app.get<{ Params: Static<typeof Params> }>(
    "/documents/:id/saved-edits",
    {
      schema: {
        params: Params,
        response: {
          200: Type.Object({
            savedEdits: Type.Union([SavedDocumentEdits, Type.Null()]),
          }),
        },
      },
    },
    async (request, reply) => {
      const user = webPrincipal(request);
      const documentId = request.params.id;
      const document = await prisma.document.findFirst({
        where: { id: documentId, deletedAt: null },
      });
      if (!document) throw fail("NOT_FOUND", "Document not found", 404);
      const saved = await prisma.documentSavedEdit.findUnique({
        where: { documentId_userId: { documentId, userId: user.userId } },
      });
      reply.header("cache-control", "no-store");
      if (!saved) return { savedEdits: null };
      const base = await reconstruct(documentId, saved.baseRevision);
      return {
        savedEdits: {
          ...saved,
          baseContentMyst: base.contentMyst,
          updatedAt: saved.updatedAt.toISOString(),
        },
      };
    },
  );

  app.put<{
    Params: Static<typeof Params>;
    Body: Static<typeof SaveDocumentEdits>;
  }>(
    "/documents/:id/saved-edits",
    {
      schema: {
        params: Params,
        body: SaveDocumentEdits,
        response: { 200: SavedDocumentEdits },
      },
    },
    async (request, reply) => {
      const user = webPrincipal(request);
      const documentId = request.params.id;
      const body = request.body;
      const base = await reconstruct(documentId, body.baseRevision);
      // Incomplete or invalid MyST remains saveable. Only recognised, accessible
      // uploads are pinned against cleanup, without creating public references.
      const paths = parseMystSource(body.contentMyst).assets;
      const names = paths.flatMap(({ sourcePath }) => {
        const name = CANONICAL_ASSET_PATH_PATTERN.exec(sourcePath)?.[1];
        return name ? [name] : [];
      });
      const ids = paths.flatMap(({ sourcePath }) => {
        const id = MANAGED_ASSET_PATH_PATTERN.exec(sourcePath)?.[1];
        return id ? [id] : [];
      });
      try {
        const saved = await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.userId}::uuid FOR UPDATE`;
          const shared = await tx.draftDocumentTarget.findFirst({
            where: {
              docGuid: documentId,
              draft: { assignedTo: user.userId, ...activeWorkingDraft() },
            },
          });
          if (shared)
            throw fail(
              "WORKING_DRAFT_REQUIRED",
              "This document now uses a shared working draft. Reopen the document editor to continue; your text is still here.",
              409,
            );
          const previous = await tx.documentSavedEdit.findUnique({
            where: { documentId_userId: { documentId, userId: user.userId } },
          });
          if (
            (previous?.rowVersion ?? 0) !== body.rowVersion ||
            previous?.id !== body.savedEditId
          )
            throw savedEditsChanged();
          // A contributor may have become an owner since saving this copy.
          // Preserve its private edit binding even when the owner UI omits it.
          const proposalEditId =
            body.proposalEditId ?? previous?.proposalEditId;
          if (
            previous?.proposalEditId &&
            previous.proposalEditId !== proposalEditId
          )
            throw savedEditsChanged();
          if (
            !(await isDocumentOwner(documentId, user.userId, tx)) &&
            !proposalEditId
          )
            throw fail(
              "EDIT_REQUIRED",
              "Prepare a proposal edit before saving",
              400,
            );
          if (proposalEditId) {
            const claimed = await tx.proposalEdit.updateMany({
              where: {
                id: proposalEditId,
                docGuid: documentId,
                createdBy: user.userId,
                operation: "update",
                baseVersion: body.baseRevision,
                status: "open",
                OR: [
                  { expiresAt: { gt: new Date() } },
                  { savedEdit: { isNot: null } },
                ],
              },
              data: { updatedAt: new Date() },
            });
            if (claimed.count !== 1)
              throw fail(
                "EDIT_NOT_WRITABLE",
                "This proposal edit is unavailable. Reopen the editor before saving.",
                409,
              );
          }
          const assets = await tx.asset.findMany({
            where: {
              status: "ready",
              AND: [
                { OR: [{ id: { in: ids } }, { canonicalName: { in: names } }] },
                {
                  OR: [
                    { createdBy: user.userId },
                    { references: { some: { documentId } } },
                  ],
                },
              ],
            },
            select: { id: true },
          });
          const data = {
            contentMyst: body.contentMyst,
            baseRevision: body.baseRevision,
            proposalEditId: proposalEditId ?? null,
          };
          if (!previous)
            return tx.documentSavedEdit.create({
              data: {
                ...data,
                documentId,
                userId: user.userId,
                assets: { connect: assets },
              },
            });
          const claimed = await tx.documentSavedEdit.updateMany({
            where: { id: previous.id, rowVersion: body.rowVersion },
            data: { ...data, rowVersion: { increment: 1 } },
          });
          if (claimed.count !== 1) throw savedEditsChanged();
          return tx.documentSavedEdit.update({
            where: { id: previous.id },
            data: { assets: { set: assets } },
          });
        });
        return reply.header("cache-control", "no-store").send({
          ...saved,
          baseContentMyst: base.contentMyst,
          updatedAt: saved.updatedAt.toISOString(),
        });
      } catch (error) {
        if ((error as { code?: string }).code === "P2002")
          throw savedEditsChanged();
        throw error;
      }
    },
  );

  app.post<{
    Params: Static<typeof Params>;
    Body: { contentMyst: string; savedEditId: string; rowVersion: number };
  }>(
    "/documents/:id/saved-edits/propose",
    {
      schema: {
        params: Params,
        body: Type.Object(
          {
            contentMyst: Type.String({ maxLength: 2_000_000 }),
            savedEditId: Type.String({ format: "uuid" }),
            rowVersion: Type.Integer({ minimum: 1 }),
          },
          { additionalProperties: false },
        ),
      },
    },
    async (request, reply) => {
      const user = webPrincipal(request);
      const document = await prisma.document.findFirst({
        where: { id: request.params.id, deletedAt: null },
      });
      if (!document) throw fail("NOT_FOUND", "Document not found", 404);
      if (await isDocumentOwner(document.id, user.userId))
        throw fail(
          "PUBLISH_REQUIRED",
          "Publish changes to your own document directly",
          400,
        );
      const saved = await prisma.documentSavedEdit.findUnique({
        where: {
          documentId_userId: { documentId: document.id, userId: user.userId },
        },
      });
      if (!saved?.proposalEditId) throw savedEditsChanged();
      return reply
        .header("cache-control", "no-store")
        .send(
          await commitProposalEdit(saved.proposalEditId, user, request.body),
        );
    },
  );

  app.delete<{ Params: Static<typeof Params>; Body: Static<typeof Version> }>(
    "/documents/:id/saved-edits",
    { schema: { params: Params, body: Version } },
    async (request, reply) => {
      const user = webPrincipal(request);
      await prisma.$transaction(async (tx) => {
        const saved = await tx.documentSavedEdit.findUnique({
          where: {
            documentId_userId: {
              documentId: request.params.id,
              userId: user.userId,
            },
          },
        });
        if (saved?.proposalEditId) {
          const closed = await tx.proposalEdit.updateMany({
            where: { id: saved.proposalEditId, status: "open" },
            data: { status: "cancelled" },
          });
          if (closed.count !== 1) throw savedEditsChanged();
          await tx.editDocumentCandidate.deleteMany({
            where: { editId: saved.proposalEditId },
          });
          await tx.asset.updateMany({
            where: { proposalEditId: saved.proposalEditId },
            data: { proposalEditId: null },
          });
        }
        await consumeSavedEdits(
          tx,
          request.params.id,
          user.userId,
          request.body.savedEditId,
          request.body.rowVersion,
        );
      });
      return reply.code(204).send();
    },
  );
}
