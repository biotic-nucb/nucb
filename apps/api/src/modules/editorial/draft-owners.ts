import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import {
  AddedDocumentOwner,
  AddDocumentOwner,
  DocumentOwnerCandidate,
  DraftId,
  Id,
} from "@nucb/contracts";
import { prisma, userGroupIds, type Prisma } from "@nucb/database";
import { analyzeMyst } from "@nucb/myst";
import { fail, webPrincipal } from "../../auth/principal.js";
import { normalizeEmail } from "../../auth/identifiers.js";
import {
  createPendingAccount,
  dispatchAccountInvitation,
  requireInvitationEmail,
  reserveAccountInvitation,
} from "../../auth/account-invitations.js";
import { queueAccessChangeEmail } from "../../auth/access-change-emails.js";
import {
  CandidateQuery,
  InviteOwnerBody,
  findOwnerByEmail,
  findOwnerCandidates,
  findOwnerTarget,
  invitationUserSelect,
  inviteRequired,
  requiresSetupLink,
  userOwner,
} from "../documents/ownership-routes.js";
import {
  isDocumentOwner,
  ownerSummaries,
  ownershipInclude,
} from "../documents/ownership.js";

export function canShareNewDraft(draft: {
  status: string;
  expiresAt: Date | null;
  targets: ReadonlyArray<{ operation: string; candidate: unknown }>;
}) {
  // A grant covers the whole draft. Never expose other targets through this panel.
  return (
    draft.status === "in_progress" &&
    (!draft.expiresAt || draft.expiresAt > new Date()) &&
    draft.targets.length === 1 &&
    draft.targets[0]?.operation === "create" &&
    Boolean(draft.targets[0].candidate)
  );
}

async function draftOwnerMembership(
  userId: string,
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
): Promise<Prisma.DraftWhereInput> {
  const groups = await userGroupIds(userId, db);
  return {
    OR: [
      { owners: { some: { userId } } },
      { groupOwners: { some: { groupId: { in: [...groups] } } } },
    ],
  };
}

export async function sharedDraftWhere(
  userId: string,
  db: Pick<Prisma.TransactionClient, "$queryRaw"> = prisma,
): Promise<Prisma.DraftWhereInput> {
  return {
    status: "in_progress",
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    AND: [await draftOwnerMembership(userId, db)],
  };
}

export async function publishedSharedDraft(draftId: string, userId: string) {
  const proposal = await prisma.documentChangeProposal.findFirst({
    where: {
      draftId,
      operation: "create",
      status: "accepted",
      draft: {
        status: "committed",
        ...(await draftOwnerMembership(userId, prisma)),
      },
      document: { deletedAt: null },
    },
    select: { documentId: true },
  });
  if (proposal && (await isDocumentOwner(proposal.documentId, userId)))
    return proposal.documentId;
}

export async function assertSharedDraftEditor(
  tx: Prisma.TransactionClient,
  draftId: string,
  userId: string,
) {
  await tx.$queryRaw`SELECT id FROM drafts WHERE id = ${draftId} FOR UPDATE`;
  const draft = await tx.draft.findFirst({
    where: { id: draftId, ...(await sharedDraftWhere(userId, tx)) },
    select: { id: true },
  });
  if (!draft) throw fail("DRAFT_NOT_FOUND", "Draft not found", 404);
}

export async function presentDraftOwners(draftId: string) {
  const draft = await prisma.draft.findUniqueOrThrow({
    where: { id: draftId },
    select: {
      assignedTo: true,
      assignee: { select: { id: true, displayName: true } },
      owners: {
        ...ownershipInclude.owners,
        include: {
          user: { select: { id: true, displayName: true, passwordHash: true } },
        },
      },
      groupOwners: ownershipInclude.groupOwners,
    },
  });
  return {
    requesterId: draft.assignedTo,
    owners: [
      { userId: draft.assignee.id, displayName: draft.assignee.displayName },
      ...draft.owners.map(({ user }) => ({
        userId: user.id,
        displayName: user.displayName,
        ...(user.passwordHash ? {} : { pending: true as const }),
      })),
      ...ownerSummaries({ owners: [], groupOwners: draft.groupOwners }),
    ],
  };
}

const Params = Type.Object({ id: DraftId });
const RevokeParams = Type.Object({
  id: DraftId,
  kind: Type.Union([Type.Literal("users"), Type.Literal("groups")]),
  ownerId: Id,
});
const ownersRoute = "/editorial-drafts/:id/owners";

async function shareableDraft(
  db: Pick<Prisma.TransactionClient, "draft">,
  id: string,
  requesterId: string,
) {
  const draft = await db.draft.findFirst({
    where: { id, assignedTo: requesterId },
    select: {
      id: true,
      status: true,
      expiresAt: true,
      targets: {
        select: {
          operation: true,
          candidate: { select: { contentMyst: true } },
        },
      },
    },
  });
  if (!draft) throw fail("DRAFT_NOT_FOUND", "Draft not found", 404);
  if (!canShareNewDraft(draft))
    throw fail(
      "DRAFT_SHARING_UNAVAILABLE",
      "Owner invitations are available on saved drafts for a single new document.",
      409,
    );
  return draft;
}

async function lockShareableDraft(
  tx: Prisma.TransactionClient,
  id: string,
  requesterId: string,
) {
  await tx.$queryRaw`SELECT id FROM drafts WHERE id = ${id} FOR UPDATE`;
  const draft = await shareableDraft(tx, id, requesterId);
  return {
    id: draft.id,
    title:
      analyzeMyst(draft.targets[0]!.candidate!.contentMyst).title ||
      "Untitled draft",
  };
}

type DraftNotice = { id: string; title: string };

async function addUser(
  tx: Prisma.TransactionClient,
  draft: DraftNotice,
  requesterId: string,
  user: Parameters<typeof userOwner>[0],
  allowInvite: boolean,
) {
  if (!user.email || user.disabledAt)
    throw fail("USER_NOT_FOUND", "This account is unavailable", 404);
  if (user.id === requesterId)
    throw fail("ALREADY_OWNER", "You already own this draft", 409);
  const setup = requiresSetupLink(user);
  if (setup && !allowInvite) inviteRequired(user.email);
  const added = await tx.draftOwner.createMany({
    data: { draftId: draft.id, userId: user.id },
    skipDuplicates: true,
  });
  if (!added.count && !allowInvite)
    throw fail("ALREADY_OWNER", "This person is already an owner", 409);
  const invitation = setup
    ? await reserveAccountInvitation(
        tx,
        user,
        requireInvitationEmail(user.email),
        requesterId,
        {
          draftId: draft.id,
          draftTitle: draft.title,
        },
      )
    : null;
  if (added.count && !invitation)
    await queueAccessChangeEmail(tx, {
      recipient: user.email,
      kind: "draft_added",
      resourceId: draft.id,
      resourceName: draft.title,
    });
  return { owner: userOwner(user), invitation };
}

export async function draftOwnerRoutes(app: FastifyInstance) {
  app.addHook("onSend", async (_request, reply) => {
    reply.header("cache-control", "private, no-store");
  });

  app.get<{
    Params: Static<typeof Params>;
    Querystring: Static<typeof CandidateQuery>;
  }>(
    `${ownersRoute}/candidates`,
    {
      schema: {
        params: Params,
        querystring: CandidateQuery,
        response: {
          200: Type.Object({ items: Type.Array(DocumentOwnerCandidate) }),
        },
      },
    },
    async (request) => {
      const { userId } = webPrincipal(request);
      const draft = await shareableDraft(prisma, request.params.id, userId);
      return findOwnerCandidates(request.query.q, userId, {
        users: {
          id: { not: userId },
          draftOwnerships: { none: { draftId: draft.id } },
        },
        groups: { ownedDrafts: { none: { draftId: draft.id } } },
      });
    },
  );

  app.post<{
    Params: Static<typeof Params>;
    Body: Static<typeof AddDocumentOwner>;
  }>(
    ownersRoute,
    {
      schema: {
        params: Params,
        body: AddDocumentOwner,
        response: { 201: AddedDocumentOwner },
      },
      preValidation: async ({ body }) => {
        if (body && Object.keys(body).length > 1)
          throw fail(
            "AMBIGUOUS_OWNER_TARGET",
            "Specify one user or group to add",
            400,
          );
      },
    },
    async (request, reply) => {
      const { userId } = webPrincipal(request);
      const added = await prisma.$transaction(async (tx) => {
        const draft = await lockShareableDraft(tx, request.params.id, userId);
        const target =
          "identifier" in request.body
            ? await findOwnerTarget(tx, request.body.identifier)
            : request.body;
        if ("groupId" in target) {
          const group = await tx.userGroup.findUnique({
            where: { id: target.groupId },
            select: { id: true, name: true },
          });
          if (!group)
            throw fail(
              "GROUP_NOT_FOUND",
              "No group matches that name or ID",
              404,
            );
          await tx.draftGroupOwner.upsert({
            where: {
              draftId_groupId: { draftId: draft.id, groupId: group.id },
            },
            create: { draftId: draft.id, groupId: group.id },
            update: {},
          });
          return {
            kind: "group",
            owner: { groupId: group.id, displayName: group.name },
          } as const;
        }
        const user = await tx.user.findUnique({
          where: { id: target.userId },
          select: invitationUserSelect,
        });
        if (!user)
          throw fail("USER_NOT_FOUND", "This account is unavailable", 404);
        return {
          kind: "user",
          owner: (await addUser(tx, draft, userId, user, false)).owner,
        } as const;
      });
      return reply.code(201).send(added);
    },
  );

  app.post<{
    Params: Static<typeof Params>;
    Body: Static<typeof InviteOwnerBody>;
  }>(
    `${ownersRoute}/invitations`,
    {
      schema: {
        params: Params,
        body: InviteOwnerBody,
        response: { 200: AddedDocumentOwner },
      },
    },
    async (request) => {
      const { userId } = webPrincipal(request);
      const email = requireInvitationEmail(normalizeEmail(request.body.email));
      const { owner, invitation } = await prisma.$transaction(async (tx) => {
        const draft = await lockShareableDraft(tx, request.params.id, userId);
        let user = await findOwnerByEmail(tx, email);
        if (!user) {
          await createPendingAccount(tx, email);
          user = await tx.user.findUniqueOrThrow({
            where: { email },
            select: invitationUserSelect,
          });
        }
        return addUser(tx, draft, userId, user, true);
      });
      if (invitation) await dispatchAccountInvitation(invitation, request.log);
      return { kind: "user", owner } as const;
    },
  );

  app.delete<{ Params: Static<typeof RevokeParams> }>(
    `${ownersRoute}/:kind/:ownerId`,
    { schema: { params: RevokeParams } },
    async (request, reply) => {
      const { userId } = webPrincipal(request);
      const { id, kind, ownerId } = request.params;
      await prisma.$transaction(async (tx) => {
        const draft = await lockShareableDraft(tx, id, userId);
        if (kind === "groups") {
          await tx.draftGroupOwner.deleteMany({
            where: { draftId: id, groupId: ownerId },
          });
          return;
        }
        const removed = await tx.draftOwner.deleteMany({
          where: { draftId: id, userId: ownerId },
        });
        if (!removed.count) return;
        const user = await tx.user.findUnique({
          where: { id: ownerId },
          select: { email: true, passwordHash: true },
        });
        if (user?.passwordHash)
          await queueAccessChangeEmail(tx, {
            recipient: user.email,
            kind: "draft_removed",
            resourceId: id,
            resourceName: draft.title,
          });
      });
      return reply.code(204).send();
    },
  );
}
