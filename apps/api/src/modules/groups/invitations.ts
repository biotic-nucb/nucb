import type { Prisma } from "@nucb/database";
import { queueAccessChangeEmail } from "../../auth/access-change-emails.js";
import {
  createPendingAccount,
  invitationDeliveryState,
  needsInvitation,
  requireInvitationEmail,
  reserveAccountInvitation,
} from "../../auth/account-invitations.js";
import { fail } from "../../auth/principal.js";
import { addGroupMember } from "./members.js";

export {
  dispatchAccountInvitation as dispatchGroupInvitation,
  invitationState,
  needsInvitation,
  requireInvitationEmail,
} from "../../auth/account-invitations.js";

export async function prepareGroupInvitation(
  tx: Prisma.TransactionClient,
  group: { id: string; name: string },
  actorId: string,
  email: string,
) {
  const created = await createPendingAccount(tx, email);
  const user = await tx.user.findUniqueOrThrow({
    where: { email },
    select: {
      id: true,
      disabledAt: true,
      invitation: { select: invitationDeliveryState },
    },
  });
  if (user.disabledAt)
    throw fail(
      "GROUP_MEMBER_NOT_FOUND",
      "No active account matches that email address",
      404,
    );

  const member = await addGroupMember(tx, group.id, user.id);
  if (
    !created.count &&
    (!user.invitation || !needsInvitation(user.invitation))
  ) {
    if (member)
      await queueAccessChangeEmail(tx, {
        recipient: member.email,
        kind: "group_added",
        resourceId: group.id,
        resourceName: group.name,
      });
    return null;
  }
  // The setup email already tells new accounts about the group membership.
  return reserveAccountInvitation(tx, user, email, actorId, {
    groupName: group.name,
  });
}

export async function prepareGroupInvitationResend(
  tx: Prisma.TransactionClient,
  group: { id: string; name: string },
  actorId: string,
  userId: string,
) {
  const user = await tx.user.findFirst({
    where: {
      id: userId,
      groups: { some: { id: group.id } },
      disabledAt: null,
      emailVerifiedAt: null,
      passwordHash: null,
    },
    select: {
      id: true,
      email: true,
      invitation: { select: invitationDeliveryState },
    },
  });
  if (!user?.email || !user.invitation || user.invitation.acceptedAt)
    throw fail(
      "GROUP_INVITE_NOT_PENDING",
      "This member has no pending invitation",
      404,
    );
  return reserveAccountInvitation(
    tx,
    user,
    requireInvitationEmail(user.email),
    actorId,
    { groupName: group.name },
  );
}
