import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import {
  AddDocumentOwner,
  AddedDocumentOwner,
  DocumentAccessList,
  DocumentId,
  DocumentGroupOwner,
  DocumentOwnerCandidate,
  DocumentOwnership,
  Id,
} from "@nucb/contracts";
import {
  expandUserGroups,
  prisma,
  userGroupIds,
  type Prisma,
} from "@nucb/database";
import {
  findActiveUsernameId,
  normalizeEmail,
  validEmail,
} from "../../auth/identifiers.js";
import { fail, webPrincipal } from "../../auth/principal.js";
import { EMAIL_VERIFICATION_REQUIRED } from "../../auth/verification.js";
import { queueAccessChangeEmail } from "../../auth/access-change-emails.js";
import {
  createPendingAccount,
  dispatchAccountInvitation,
  invitationDeliveryState,
  needsInvitation,
  requireInvitationEmail,
  reserveAccountInvitation,
} from "../../auth/account-invitations.js";
import {
  isDocumentOwner,
  ownerSummaries,
  ownershipInclude,
} from "./ownership.js";

const Params = Type.Object({ id: DocumentId });
const UserOwnerParams = Type.Object({ id: DocumentId, userId: Id });
const GroupOwnerParams = Type.Object({ id: DocumentId, groupId: Id });
export const CandidateQuery = Type.Object({
  q: Type.String({ minLength: 1, maxLength: 254 }),
});
export const InviteOwnerBody = Type.Object({
  email: Type.String({ minLength: 1, maxLength: 254 }),
});
const GrantGroupBody = Type.Union([
  Type.Object({ groupId: Id }, { additionalProperties: false }),
  Type.Object(
    { name: Type.String({ minLength: 1, maxLength: 254 }) },
    { additionalProperties: false },
  ),
]);
const escapeLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");
const activeUser = {
  passwordHash: { not: null },
  email: { not: null },
  disabledAt: null,
} satisfies Prisma.UserWhereInput;

async function lockOwnedDocument(
  tx: Prisma.TransactionClient,
  documentId: string,
  userId: string,
) {
  await tx.$queryRaw`SELECT id FROM documents WHERE id = ${documentId} FOR UPDATE`;
  const document = await tx.document.findFirst({
    where: { id: documentId, deletedAt: null },
    select: { id: true, title: true },
  });
  if (!document) throw fail("NOT_FOUND", "Document not found", 404);
  if (!(await isDocumentOwner(documentId, userId, tx)))
    throw fail(
      "DOCUMENT_OWNER_REQUIRED",
      "Only document owners can manage ownership",
      403,
    );
  return document;
}

async function grantGroup(
  tx: Prisma.TransactionClient,
  documentId: string,
  actorId: string,
  where: Prisma.UserGroupWhereUniqueInput,
) {
  const group = await tx.userGroup.findUnique({
    where,
    select: { id: true, name: true },
  });
  if (!group)
    throw fail("GROUP_NOT_FOUND", "No group matches that name or ID", 404);
  await tx.documentGroupOwner.upsert({
    where: { documentId_groupId: { documentId, groupId: group.id } },
    create: { documentId, groupId: group.id, addedBy: actorId },
    update: {},
  });
  return { groupId: group.id, displayName: group.name };
}

export const invitationUserSelect = {
  id: true,
  displayName: true,
  email: true,
  passwordHash: true,
  disabledAt: true,
  invitation: { select: invitationDeliveryState },
} as const satisfies Prisma.UserSelect;

type InvitationUser = Prisma.UserGetPayload<{
  select: typeof invitationUserSelect;
}>;
type OwnedDocument = { id: string; title: string };

export const userOwner = (user: InvitationUser) => ({
  userId: user.id,
  displayName: user.displayName,
  ...(user.passwordHash ? {} : { pending: true as const }),
});

export const requiresSetupLink = (user: InvitationUser) =>
  !user.passwordHash && (!user.invitation || needsInvitation(user.invitation));

export function inviteRequired(email: string): never {
  requireInvitationEmail(email);
  throw fail(
    "DOCUMENT_INVITE_REQUIRED",
    "Confirm to invite this email address",
    409,
  );
}

function saveUserGrant(
  tx: Prisma.TransactionClient,
  documentId: string,
  actorId: string,
  userId: string,
) {
  return tx.documentOwner.createMany({
    data: { documentId, userId, addedBy: actorId },
    skipDuplicates: true,
  });
}

function notifyUserGrant(
  tx: Prisma.TransactionClient,
  document: OwnedDocument,
  recipient: string | null,
) {
  return queueAccessChangeEmail(tx, {
    recipient,
    kind: "document_added",
    resourceId: document.id,
    resourceName: document.title,
  });
}

async function grantUser(
  tx: Prisma.TransactionClient,
  document: OwnedDocument,
  actorId: string,
  userId: string,
) {
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: invitationUserSelect,
  });
  if (!user?.email || user.disabledAt)
    throw fail("USER_NOT_FOUND", "This account is unavailable", 404);
  if (requiresSetupLink(user)) inviteRequired(user.email);
  const added = await saveUserGrant(tx, document.id, actorId, user.id);
  if (!added.count)
    throw fail("ALREADY_OWNER", "This person is already a direct owner", 409);
  await notifyUserGrant(tx, document, user.email);
  return userOwner(user);
}

const ambiguousOwner = () =>
  fail(
    "OWNER_TARGET_AMBIGUOUS",
    "Multiple matches. Choose a user or group from the list.",
    409,
  );

export async function findOwnerByEmail(
  tx: Prisma.TransactionClient,
  email: string,
) {
  const accounts = await tx.user.findMany({
    where: { email: { equals: escapeLike(email), mode: "insensitive" } },
    select: invitationUserSelect,
    take: 2,
  });
  if (accounts.length > 1) throw ambiguousOwner();
  return accounts[0];
}

async function inviteOwner(
  tx: Prisma.TransactionClient,
  document: OwnedDocument,
  actorId: string,
  email: string,
) {
  let user = await findOwnerByEmail(tx, email);
  if (!user) {
    await createPendingAccount(tx, email);
    user = await tx.user.findUniqueOrThrow({
      where: { email },
      select: invitationUserSelect,
    });
  }
  if (!user.email || user.disabledAt)
    throw fail("USER_NOT_FOUND", "This account is unavailable", 404);
  const added = await saveUserGrant(tx, document.id, actorId, user.id);
  const invitation = requiresSetupLink(user)
    ? await reserveAccountInvitation(
        tx,
        user,
        requireInvitationEmail(user.email),
        actorId,
        { documentTitle: document.title, documentId: document.id },
      )
    : null;
  if (added.count && !invitation)
    await notifyUserGrant(tx, document, user.email);
  return { owner: userOwner(user), invitation };
}

async function expandDocumentOwners(
  tx: Prisma.TransactionClient,
  documentId: string,
) {
  const document = await tx.document.findFirst({
    where: { id: documentId, deletedAt: null },
    select: {
      owners: { select: { userId: true } },
      groupOwners: { select: { groupId: true } },
    },
  });
  if (!document) throw fail("NOT_FOUND", "Document not found", 404);
  return expandUserGroups(
    {
      userIds: document.owners.map(({ userId }) => userId),
      groups: document.groupOwners.map(({ groupId }) => ({ id: groupId })),
    },
    tx,
  );
}

async function requireRemainingOwner(
  tx: Prisma.TransactionClient,
  documentId: string,
) {
  const owners = await expandDocumentOwners(tx, documentId);
  const remaining = await tx.user.findFirst({
    where: {
      ...activeUser,
      id: { in: [...owners] },
      ...(EMAIL_VERIFICATION_REQUIRED
        ? { emailVerifiedAt: { not: null } }
        : {}),
    },
    select: { id: true },
  });
  if (!remaining)
    throw fail(
      "LAST_DOCUMENT_OWNER",
      "A document must have at least one active owner",
      409,
    );
}

export async function findOwnerTarget(
  tx: Prisma.TransactionClient,
  raw: string,
): Promise<{ groupId: string } | { userId: string }> {
  const name = raw.trim();
  if (!name || name.includes("\0"))
    throw fail("OWNER_REQUIRED", "Enter a username, group name, or email", 400);
  const email = normalizeEmail(name);
  const [usernameId, group, emailUser] = await Promise.all([
    findActiveUsernameId(tx, name),
    tx.userGroup.findUnique({ where: { name }, select: { id: true } }),
    validEmail(email) ? findOwnerByEmail(tx, email) : undefined,
  ]);
  const emailUserId = emailUser?.disabledAt ? undefined : emailUser?.id;
  const userId = usernameId ?? emailUserId;
  if (
    (group && userId) ||
    (usernameId && emailUserId && usernameId !== emailUserId)
  )
    throw ambiguousOwner();
  if (group) return { groupId: group.id };
  if (userId) return { userId };
  if (emailUser?.disabledAt)
    throw fail("USER_NOT_FOUND", "This account is unavailable", 404);
  if (validEmail(email)) inviteRequired(email);

  throw fail(
    "OWNER_TARGET_NOT_FOUND",
    "No registered user or group matches that entry",
    404,
  );
}

export async function findOwnerCandidates(
  term: string,
  userId: string,
  exclude: { users: Prisma.UserWhereInput; groups: Prisma.UserGroupWhereInput },
) {
  const query = term.trim();
  if (!query) return { items: [] };
  const memberGroupIds = await userGroupIds(userId);
  const contains = escapeLike(query);
  const [users, groups] = await Promise.all([
    prisma.user.findMany({
      where: {
        ...activeUser,
        ...exclude.users,
        OR: [
          { displayName: { contains, mode: "insensitive" } },
          { email: { contains, mode: "insensitive" } },
        ],
      },
      select: { id: true, displayName: true },
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      take: 10,
    }),
    prisma.userGroup.findMany({
      where: {
        ...exclude.groups,
        OR: [
          { name: query },
          {
            id: { in: [...memberGroupIds] },
            name: { contains, mode: "insensitive" },
          },
        ],
      },
      select: { id: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: 10,
    }),
  ]);
  return {
    items: [
      ...users.map(({ id, displayName }) => ({ userId: id, displayName })),
      ...groups.map(({ id, name }) => ({ groupId: id, displayName: name })),
    ],
  };
}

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
        response: {
          200: Type.Object({ items: Type.Array(DocumentOwnerCandidate) }),
        },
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
          "Only document owners can look up users and groups",
          403,
        );
      return findOwnerCandidates(request.query.q, user.userId, {
        users: { documentOwnerships: { none: { documentId: document.id } } },
        groups: { ownedDocuments: { none: { documentId: document.id } } },
      });
    },
  );
  app.get<{ Params: Static<typeof Params> }>(
    "/documents/:id/owners/everyone",
    { schema: { params: Params, response: { 200: DocumentAccessList } } },
    async (request) => {
      const actor = webPrincipal(request);
      return prisma.$transaction(
        async (tx) => {
          const users = await expandDocumentOwners(tx, request.params.id);
          if (!users.has(actor.userId))
            throw fail(
              "DOCUMENT_OWNER_REQUIRED",
              "Only document owners can view everyone with access",
              403,
            );
          const people = await tx.user.findMany({
            where: { id: { in: [...users] } },
            select: { id: true, displayName: true },
          });
          people.sort(
            (a, b) =>
              a.displayName.localeCompare(b.displayName, undefined, {
                sensitivity: "base",
              }) || a.id.localeCompare(b.id),
          );
          return {
            items: people.map(({ id, displayName }) => ({
              userId: id,
              displayName,
            })),
          };
        },
        { isolationLevel: "RepeatableRead" },
      );
    },
  );
  app.post<{
    Params: Static<typeof Params>;
    Body: Static<typeof AddDocumentOwner>;
  }>(
    "/documents/:id/owners",
    {
      schema: {
        params: Params,
        body: AddDocumentOwner,
        response: { 201: AddedDocumentOwner },
      },
      preValidation: async ({ body }) => {
        if (body && Object.keys(body).length > 1) {
          throw fail(
            "AMBIGUOUS_OWNER_TARGET",
            "Specify one user or group to add",
            400,
          );
        }
      },
    },
    async (request, reply) => {
      const actor = webPrincipal(request);
      const documentId = request.params.id;
      const added = await prisma.$transaction(async (tx) => {
        const document = await lockOwnedDocument(tx, documentId, actor.userId);
        const target =
          "identifier" in request.body
            ? await findOwnerTarget(tx, request.body.identifier)
            : request.body;
        if ("groupId" in target)
          return {
            kind: "group",
            owner: await grantGroup(tx, documentId, actor.userId, {
              id: target.groupId,
            }),
          } as const;
        return {
          kind: "user",
          owner: await grantUser(tx, document, actor.userId, target.userId),
        } as const;
      });
      return reply.code(201).send(added);
    },
  );
  app.post<{
    Params: Static<typeof Params>;
    Body: Static<typeof InviteOwnerBody>;
  }>(
    "/documents/:id/owners/invitations",
    {
      schema: {
        params: Params,
        body: InviteOwnerBody,
        response: { 200: AddedDocumentOwner },
      },
    },
    async (request) => {
      const actor = webPrincipal(request);
      const email = requireInvitationEmail(normalizeEmail(request.body.email));
      const { owner, invitation } = await prisma.$transaction(async (tx) => {
        const document = await lockOwnedDocument(
          tx,
          request.params.id,
          actor.userId,
        );
        return inviteOwner(tx, document, actor.userId, email);
      });
      if (invitation) await dispatchAccountInvitation(invitation, request.log);
      return { kind: "user", owner } as const;
    },
  );
  app.get<{ Params: Static<typeof Params> }>(
    "/documents/:id/owners",
    {
      schema: { params: Params, response: { 200: DocumentOwnership } },
    },
    async (request) => {
      webPrincipal(request);
      const document = await prisma.document.findFirst({
        where: { id: request.params.id, deletedAt: null },
        include: {
          ...ownershipInclude,
          owners: {
            ...ownershipInclude.owners,
            include: {
              user: {
                select: {
                  id: true,
                  displayName: true,
                  email: true,
                  passwordHash: true,
                },
              },
            },
          },
        },
      });
      if (!document) throw fail("NOT_FOUND", "Document not found", 404);
      const pending = new Set(
        document.owners
          .filter(({ user }) => user.email && !user.passwordHash)
          .map(({ userId }) => userId),
      );
      return {
        owners: ownerSummaries(document).map((owner) =>
          "userId" in owner && pending.has(owner.userId)
            ? { ...owner, pending: true as const }
            : owner,
        ),
      };
    },
  );
  app.post<{
    Params: Static<typeof Params>;
    Body: Static<typeof GrantGroupBody>;
  }>(
    "/documents/:id/owners/groups",
    {
      schema: {
        params: Params,
        body: GrantGroupBody,
        response: { 201: DocumentGroupOwner },
      },
    },
    async (request, reply) => {
      const user = webPrincipal(request);
      const documentId = request.params.id;
      const member = await prisma.$transaction(async (tx) => {
        await lockOwnedDocument(tx, documentId, user.userId);
        const where =
          "groupId" in request.body
            ? { id: request.body.groupId }
            : { name: request.body.name.trim() };
        return grantGroup(tx, documentId, user.userId, where);
      });
      return reply.code(201).send(member);
    },
  );
  app.delete<{ Params: Static<typeof UserOwnerParams> }>(
    "/documents/:id/owners/users/:userId",
    { schema: { params: UserOwnerParams } },
    async (request, reply) => {
      const actor = webPrincipal(request);
      const { id, userId } = request.params;
      await prisma.$transaction(async (tx) => {
        const document = await lockOwnedDocument(tx, id, actor.userId);
        const owner = await tx.documentOwner.findUnique({
          where: { documentId_userId: { documentId: id, userId } },
          select: { user: { select: { email: true } } },
        });
        if (!owner) return;
        await tx.documentOwner.delete({
          where: { documentId_userId: { documentId: id, userId } },
        });
        await requireRemainingOwner(tx, id);
        await queueAccessChangeEmail(tx, {
          recipient: owner.user.email,
          kind: "document_removed",
          resourceId: id,
          resourceName: document.title,
        });
      });
      return reply.code(204).send();
    },
  );
  app.delete<{ Params: Static<typeof GroupOwnerParams> }>(
    "/documents/:id/owners/groups/:groupId",
    { schema: { params: GroupOwnerParams } },
    async (request, reply) => {
      const actor = webPrincipal(request);
      const { id, groupId } = request.params;
      await prisma.$transaction(async (tx) => {
        await lockOwnedDocument(tx, id, actor.userId);
        const removed = await tx.documentGroupOwner.deleteMany({
          where: { documentId: id, groupId },
        });
        if (removed.count) await requireRemainingOwner(tx, id);
      });
      return reply.code(204).send();
    },
  );
}
