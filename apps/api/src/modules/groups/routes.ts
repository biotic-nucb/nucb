import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import {
  Id,
  UserGroupDetails,
  UserGroupSummary,
  USER_GROUP_DAILY_LIMIT,
  USER_GROUP_NAME_MAX_LENGTH,
  type UserGroupSummaryData,
} from "@nucb/contracts";
import {
  createUserGroup,
  userGroupMemberships as memberships,
  prisma,
  Prisma,
} from "@nucb/database";
import {
  findActiveUsernameId,
  normalizeDisplayName,
  normalizeEmail,
} from "../../auth/identifiers.js";
import { fail, webPrincipal } from "../../auth/principal.js";
import { queueAccessChangeEmail } from "../../auth/access-change-emails.js";
import { addGroupMember } from "./members.js";
import {
  dispatchGroupInvitation,
  invitationState,
  needsInvitation,
  prepareGroupInvitation,
  prepareGroupInvitationResend,
  requireInvitationEmail,
} from "./invitations.js";

const GroupParams = Type.Object({ id: Id });
const MemberParams = Type.Object({ id: Id, userId: Id });
const CreateBody = Type.Object({
  name: Type.String({ minLength: 1, maxLength: USER_GROUP_NAME_MAX_LENGTH }),
});
const AddBody = Type.Object({
  identifier: Type.String({ minLength: 1, maxLength: 254 }),
});
const InviteBody = Type.Object(
  { email: Type.String({ minLength: 3, maxLength: 254 }) },
  { additionalProperties: false },
);

async function editableGroup(
  tx: Prisma.TransactionClient,
  id: string,
  userId: string,
) {
  await tx.$queryRaw`SELECT id FROM user_groups WHERE id = ${id}::uuid FOR UPDATE`;
  const [group] = await tx.$queryRaw<
    { id: string; name: string; creatorId: string | null }[]
  >`
    ${memberships(userId)}
    SELECT g.id, g.name, g.creator_id AS "creatorId"
    FROM user_groups g JOIN memberships ON memberships.id = g.id
    WHERE g.id = ${id}::uuid
  `;
  if (!group)
    throw fail(
      "GROUP_MEMBERSHIP_REQUIRED",
      "Only group members can manage this group",
      403,
    );
  return group;
}

function nameTaken() {
  return fail("GROUP_NAME_TAKEN", "A group with that name already exists", 409);
}

export async function userGroupRoutes(app: FastifyInstance) {
  app.get(
    "/groups",
    {
      schema: {
        response: { 200: Type.Object({ items: Type.Array(UserGroupSummary) }) },
      },
    },
    async (request) => {
      const { userId } = webPrincipal(request);
      const items = await prisma.$queryRaw<UserGroupSummaryData[]>`
      ${memberships(userId)}
      SELECT g.id, g.name FROM user_groups g JOIN memberships ON memberships.id = g.id
      ORDER BY g.name
    `;
      return { items };
    },
  );

  app.post<{ Body: Static<typeof CreateBody> }>(
    "/groups",
    { schema: { body: CreateBody, response: { 201: UserGroupSummary } } },
    async (request, reply) => {
      const { userId } = webPrincipal(request);
      const name = request.body.name.trim();
      if (!name || name.includes("\0"))
        throw fail("GROUP_NAME_INVALID", "Enter a valid group name", 400);
      try {
        const group = await prisma.$transaction(async (tx) => {
          // Serialize quota checks and inserts for this account.
          await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
          if (
            await tx.userGroup.findUnique({
              where: { name },
              select: { id: true },
            })
          )
            throw nameTaken();
          const now = new Date();
          const today = new Date(now);
          today.setUTCHours(0, 0, 0, 0);
          const count = await tx.userGroup.count({
            where: { creatorId: userId, createdAt: { gte: today } },
          });
          if (count >= USER_GROUP_DAILY_LIMIT) {
            const tomorrow = new Date(today);
            tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
            throw fail(
              "GROUP_DAILY_LIMIT",
              `You can create up to ${USER_GROUP_DAILY_LIMIT} groups per day. Try again after midnight UTC.`,
              429,
              {
                retryAfter: Math.ceil(
                  (tomorrow.getTime() - now.getTime()) / 1000,
                ),
              },
            );
          }
          return createUserGroup(
            { name, creatorId: userId, createdAt: now },
            tx,
          );
        });
        return reply.code(201).send({ id: group.id, name: group.name });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        )
          throw nameTaken();
        throw error;
      }
    },
  );

  app.get<{ Params: Static<typeof GroupParams> }>(
    "/groups/:id",
    { schema: { params: GroupParams, response: { 200: UserGroupDetails } } },
    async (request) => {
      const { userId } = webPrincipal(request);
      const { id } = request.params;
      return prisma.$transaction(
        async (tx) => {
          const [access] = await tx.$queryRaw<
            { canManage: boolean; canView: boolean }[]
          >`
        ${memberships(userId)},
        visible_groups(id) AS (
          SELECT id FROM memberships
          UNION
          SELECT nesting."B" FROM "_UserGroupNesting" nesting
          JOIN visible_groups ON visible_groups.id = nesting."A"
        )
        SELECT EXISTS(SELECT 1 FROM memberships WHERE id = ${id}::uuid) AS "canManage",
               EXISTS(SELECT 1 FROM visible_groups WHERE id = ${id}::uuid) AS "canView"
      `;
          if (!access?.canView)
            throw fail("GROUP_NOT_FOUND", "Group not found", 404);
          const group = await tx.userGroup.findUniqueOrThrow({
            where: { id },
            select: {
              id: true,
              name: true,
              creatorId: true,
              users: {
                select: {
                  id: true,
                  displayName: true,
                  emailVerifiedAt: true,
                  disabledAt: true,
                  invitation: { select: { sentAt: true, acceptedAt: true } },
                },
                orderBy: [{ displayName: "asc" }, { id: "asc" }],
              },
              children: {
                select: { id: true, name: true },
                orderBy: { name: "asc" },
              },
            },
          });
          return {
            ...group,
            canManage: access.canManage,
            users: group.users.map(
              ({ invitation, emailVerifiedAt, disabledAt, ...user }) => ({
                ...user,
                emailVerified: Boolean(emailVerifiedAt),
                canResendInvite:
                  access.canManage &&
                  !emailVerifiedAt &&
                  !disabledAt &&
                  !!invitation &&
                  !invitation.acceptedAt,
                inviteSentAt: invitation?.acceptedAt
                  ? null
                  : (invitation?.sentAt?.toISOString() ?? null),
              }),
            ),
          };
        },
        { isolationLevel: "RepeatableRead" },
      );
    },
  );

  app.post<{
    Params: Static<typeof GroupParams>;
    Body: Static<typeof AddBody>;
  }>(
    "/groups/:id/members",
    { schema: { params: GroupParams, body: AddBody } },
    async (request, reply) => {
      const { userId } = webPrincipal(request);
      const identifier = normalizeDisplayName(request.body.identifier);
      if (!identifier || identifier.includes("\0"))
        throw fail(
          "GROUP_MEMBER_INVALID",
          "Enter an email address or username",
          400,
        );
      await prisma.$transaction(async (tx) => {
        const group = await editableGroup(tx, request.params.id, userId);
        let memberId: string | undefined;
        if (identifier.includes("@")) {
          const email = normalizeEmail(request.body.identifier);
          const user = await tx.user.findUnique({
            where: { email },
            select: {
              id: true,
              disabledAt: true,
              invitation: { select: invitationState },
            },
          });
          if (user?.disabledAt)
            throw fail(
              "GROUP_MEMBER_NOT_FOUND",
              "No active account matches that email address",
              404,
            );
          if (!user || (user.invitation && needsInvitation(user.invitation))) {
            requireInvitationEmail(email);
            throw fail(
              "GROUP_INVITE_REQUIRED",
              "Confirm to invite this email address",
              409,
            );
          }
          memberId = user.id;
        } else {
          memberId = await findActiveUsernameId(tx, identifier);
        }
        if (!memberId)
          throw fail(
            "GROUP_MEMBER_NOT_FOUND",
            "No user matches that email address or username",
            404,
          );
        const added = await addGroupMember(tx, group.id, memberId);
        if (added)
          await queueAccessChangeEmail(tx, {
            recipient: added.email,
            kind: "group_added",
            resourceId: group.id,
            resourceName: group.name,
          });
      });
      return reply.code(204).send();
    },
  );

  app.post<{
    Params: Static<typeof GroupParams>;
    Body: Static<typeof InviteBody>;
  }>(
    "/groups/:id/invitations",
    {
      schema: {
        params: GroupParams,
        body: InviteBody,
        response: { 200: Type.Object({ sent: Type.Boolean() }) },
      },
    },
    async (request) => {
      const actor = webPrincipal(request);
      const email = requireInvitationEmail(normalizeEmail(request.body.email));
      const invitation = await prisma.$transaction(async (tx) => {
        const group = await editableGroup(tx, request.params.id, actor.userId);
        return prepareGroupInvitation(tx, group, actor.userId, email);
      });
      return {
        sent: invitation
          ? await dispatchGroupInvitation(invitation, request.log)
          : false,
      };
    },
  );

  app.post<{ Params: Static<typeof MemberParams> }>(
    "/groups/:id/members/:userId/resend-invite",
    { schema: { params: MemberParams } },
    async (request, reply) => {
      const actor = webPrincipal(request);
      const invitation = await prisma.$transaction(async (tx) => {
        const group = await editableGroup(tx, request.params.id, actor.userId);
        return prepareGroupInvitationResend(
          tx,
          group,
          actor.userId,
          request.params.userId,
        );
      });
      if (!(await dispatchGroupInvitation(invitation, request.log)))
        throw fail(
          "GROUP_INVITE_EMAIL_FAILED",
          "The invitation email could not be sent.",
          503,
        );
      return reply.code(204).send();
    },
  );

  app.delete<{ Params: Static<typeof MemberParams> }>(
    "/groups/:id/members/:userId",
    { schema: { params: MemberParams } },
    async (request, reply) => {
      const actor = webPrincipal(request);
      const targetId = request.params.userId.toLowerCase();
      await prisma.$transaction(async (tx) => {
        const group = await editableGroup(tx, request.params.id, actor.userId);
        if (targetId === group.creatorId)
          throw fail(
            "GROUP_CREATOR_PROTECTED",
            "The creator cannot be removed from the group",
            409,
          );
        const member = await tx.user.findFirst({
          where: { id: targetId, groups: { some: { id: group.id } } },
          select: { email: true },
        });
        if (!member) return;
        await tx.userGroup.update({
          where: { id: group.id },
          data: { users: { disconnect: { id: targetId } } },
        });
        await queueAccessChangeEmail(tx, {
          recipient: member.email,
          kind: "group_removed",
          resourceId: group.id,
          resourceName: group.name,
        });
      });
      return reply.code(204).send();
    },
  );
}
