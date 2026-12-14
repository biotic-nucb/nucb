import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import {
  DocumentId,
  DocumentOwner,
  DocumentOwnership,
  InviteDocumentOwner,
  OwnershipInvitation,
} from "@nucb/contracts";
import { prisma, type Prisma } from "@nucb/database";
import { fail, webPrincipal } from "../../auth/principal.js";
import {
  hasOwner,
  isDocumentOwner,
  ownerSummaries,
  ownershipInclude,
} from "./ownership.js";

const Params = Type.Object({ id: DocumentId });
const InvitationParams = Type.Object({
  invitationId: Type.String({ format: "uuid" }),
});
const CandidateQuery = Type.Object({
  q: Type.String({ minLength: 1, maxLength: 254 }),
});
const invitationInclude = {
  document: { select: { id: true, title: true } },
  inviter: { select: { id: true, displayName: true } },
  invitee: { select: { id: true, displayName: true } },
} as const;
type InvitationRow = Prisma.DocumentOwnershipInvitationGetPayload<{
  include: typeof invitationInclude;
}>;
const presentInvitation = (invitation: InvitationRow) => ({
  id: invitation.id,
  documentId: invitation.documentId,
  documentTitle: invitation.document.title,
  inviter: {
    userId: invitation.inviter.id,
    displayName: invitation.inviter.displayName,
  },
  invitee: {
    userId: invitation.invitee.id,
    displayName: invitation.invitee.displayName,
  },
  createdAt: invitation.createdAt.toISOString(),
  acceptedAt: invitation.acceptedAt?.toISOString() ?? null,
});

export async function ownershipRoutes(app: FastifyInstance) {
  app.addHook("onSend", async (_request, reply) => {
    reply.header("cache-control", "private, no-store");
  });
  app.get<{
    Params: Static<typeof Params>;
    Querystring: Static<typeof CandidateQuery>;
  }>(
    "/documents/:id/owners/candidates",
    {
      schema: {
        params: Params,
        querystring: CandidateQuery,
        response: { 200: Type.Object({ items: Type.Array(DocumentOwner) }) },
      },
    },
    async (request) => {
      const user = webPrincipal(request);
      const document = await prisma.document.findFirst({
        where: { id: request.params.id, deletedAt: null },
        select: { id: true },
      });
      if (!document) throw fail("NOT_FOUND", "Document not found", 404);
      if (!(await isDocumentOwner(document.id, user.userId)))
        throw fail(
          "DOCUMENT_OWNER_REQUIRED",
          "Only document owners can look up invitees",
          403,
        );
      const query = request.query.q.trim();
      if (!query) return { items: [] };
      // Prisma contains uses LIKE; treat user-entered wildcard characters literally.
      const contains = query.replace(/[\\%_]/g, "\\$&");
      const users = await prisma.user.findMany({
        where: {
          disabledAt: null,
          email: { not: null },
          passwordHash: { not: null },
          documentOwnerships: { none: { documentId: document.id } },
          ownershipInvitations: {
            none: { documentId: document.id, acceptedAt: null },
          },
          OR: [
            { displayName: { contains, mode: "insensitive" } },
            { email: { contains, mode: "insensitive" } },
          ],
        },
        select: { id: true, displayName: true },
        orderBy: [{ displayName: "asc" }, { id: "asc" }],
        take: 10,
      });
      return {
        items: users.map((candidate) => ({
          userId: candidate.id,
          displayName: candidate.displayName,
        })),
      };
    },
  );
  app.get<{ Params: Static<typeof Params> }>(
    "/documents/:id/owners",
    {
      schema: { params: Params, response: { 200: DocumentOwnership } },
    },
    async (request) => {
      const user = webPrincipal(request);
      const document = await prisma.document.findFirst({
        where: { id: request.params.id, deletedAt: null },
        include: ownershipInclude,
      });
      if (!document) throw fail("NOT_FOUND", "Document not found", 404);
      const invitations = await prisma.documentOwnershipInvitation.findMany({
        where: {
          documentId: document.id,
          acceptedAt: null,
          ...(hasOwner(document, user.userId)
            ? {}
            : { inviteeId: user.userId }),
        },
        include: invitationInclude,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      return {
        owners: ownerSummaries(document),
        invitations: invitations.map(presentInvitation),
      };
    },
  );
  app.post<{
    Params: Static<typeof Params>;
    Body: Static<typeof InviteDocumentOwner>;
  }>(
    "/documents/:id/owners/invitations",
    {
      schema: {
        params: Params,
        body: InviteDocumentOwner,
        response: { 201: OwnershipInvitation },
      },
    },
    async (request, reply) => {
      const user = webPrincipal(request);
      const invitation = await prisma.$transaction(async (tx) => {
        // Serialize invitations, acceptance and document deletion on the document.
        await tx.$queryRaw`SELECT id FROM documents WHERE id = ${request.params.id} FOR UPDATE`;
        const document = await tx.document.findFirst({
          where: { id: request.params.id, deletedAt: null },
        });
        if (!document) throw fail("NOT_FOUND", "Document not found", 404);
        if (!(await isDocumentOwner(document.id, user.userId, tx)))
          throw fail(
            "DOCUMENT_OWNER_REQUIRED",
            "Only document owners can invite another owner",
            403,
          );
        const invitee = await tx.user.findFirst({
          where: {
            ...(request.body.userId
              ? { id: request.body.userId, email: { not: null } }
              : {
                  email: {
                    equals: request.body.email!.trim().toLowerCase(),
                    mode: "insensitive" as const,
                  },
                }),
            passwordHash: { not: null },
            disabledAt: null,
          },
        });
        if (!invitee)
          throw fail(
            "USER_NOT_FOUND",
            "This registered account is unavailable",
            404,
          );
        if (await isDocumentOwner(document.id, invitee.id, tx))
          throw fail(
            "ALREADY_OWNER",
            "This person already owns the document",
            409,
          );
        // Retrying or inviting the same person from another owner preserves provenance.
        return tx.documentOwnershipInvitation.upsert({
          where: {
            documentId_inviteeId: {
              documentId: document.id,
              inviteeId: invitee.id,
            },
          },
          create: {
            documentId: document.id,
            inviteeId: invitee.id,
            invitedBy: user.userId,
          },
          update: {},
          include: invitationInclude,
        });
      });
      return reply.code(201).send(presentInvitation(invitation));
    },
  );
  app.get(
    "/ownership-invitations",
    {
      schema: {
        response: {
          200: Type.Object({ items: Type.Array(OwnershipInvitation) }),
        },
      },
    },
    async (request) => {
      const user = webPrincipal(request);
      const invitations = await prisma.documentOwnershipInvitation.findMany({
        where: {
          inviteeId: user.userId,
          acceptedAt: null,
          document: { deletedAt: null },
        },
        include: invitationInclude,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      });
      return { items: invitations.map(presentInvitation) };
    },
  );
  app.post<{ Params: Static<typeof InvitationParams> }>(
    "/ownership-invitations/:invitationId/accept",
    {
      schema: {
        params: InvitationParams,
        response: { 200: OwnershipInvitation },
      },
    },
    async (request) => {
      const user = webPrincipal(request);
      const invitation = await prisma.$transaction(async (tx) => {
        const found = await tx.documentOwnershipInvitation.findFirst({
          where: { id: request.params.invitationId, inviteeId: user.userId },
        });
        if (!found) throw fail("NOT_FOUND", "Invitation not found", 404);
        await tx.$queryRaw`SELECT id FROM documents WHERE id = ${found.documentId} FOR UPDATE`;
        const document = await tx.document.findFirst({
          where: { id: found.documentId, deletedAt: null },
        });
        if (!document) throw fail("NOT_FOUND", "Document not found", 404);
        const current = await tx.documentOwnershipInvitation.findUniqueOrThrow({
          where: { id: found.id },
        });
        if (!current.acceptedAt) {
          if (!(await isDocumentOwner(document.id, current.invitedBy, tx)))
            throw fail(
              "INVITATION_INVALID",
              "The inviter is no longer a document owner",
              409,
            );
          const acceptedAt = new Date();
          await tx.documentOwner.create({
            data: {
              documentId: document.id,
              userId: user.userId,
              addedBy: current.invitedBy,
              addedAt: acceptedAt,
            },
          });
          await tx.documentOwnershipInvitation.update({
            where: { id: current.id },
            data: { acceptedAt },
          });
        }
        return tx.documentOwnershipInvitation.findUniqueOrThrow({
          where: { id: current.id },
          include: invitationInclude,
        });
      });
      return presentInvitation(invitation);
    },
  );
}
