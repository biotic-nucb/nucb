import { randomBytes } from "node:crypto";
import { prisma, type Prisma } from "@nucb/database";
import {
  sendDocumentInvitationEmail,
  sendDraftInvitationEmail,
  sendGroupInvitationEmail,
} from "./email.js";
import { isSingleMailbox } from "./identifiers.js";
import { fail } from "./principal.js";
import { rateLimit } from "./rate-limit.js";
import { tokenHash } from "./session.js";

type InvitationContext =
  | { groupName: string }
  | { documentTitle: string; documentId: string }
  | { draftTitle: string; draftId: string };

const inviteLifetime = 7 * 24 * 60 * 60 * 1000;
const deliveryWindow = 15 * 60 * 1000;

export const invitationState = {
  expiresAt: true,
  sendingAt: true,
  sentAt: true,
  acceptedAt: true,
} as const;
export const invitationDeliveryState = {
  ...invitationState,
  tokenHash: true,
} as const;

export function needsInvitation(
  invitation: Prisma.UserInvitationGetPayload<{
    select: typeof invitationState;
  }>,
) {
  return (
    !invitation.acceptedAt &&
    (!!invitation.sendingAt ||
      !invitation.sentAt ||
      invitation.expiresAt <= new Date())
  );
}

export function requireInvitationEmail(email: string) {
  // Keep the address a single mailbox when it is handed to the mail transport.
  if (!isSingleMailbox(email))
    throw fail("EMAIL_INVALID", "Enter a valid email address", 400);
  return email;
}

function sendingInvitation(prefix: "GROUP" | "DOCUMENT") {
  return fail(
    `${prefix}_INVITE_SENDING`,
    "An invitation is already being sent. Try again shortly.",
    409,
  );
}

export function createPendingAccount(
  tx: Prisma.TransactionClient,
  email: string,
) {
  return tx.user.createMany({
    data: { email, displayName: email.slice(0, email.indexOf("@")) },
    skipDuplicates: true,
  });
}

export async function reserveAccountInvitation(
  tx: Prisma.TransactionClient,
  user: {
    id: string;
    invitation: Prisma.UserInvitationGetPayload<{
      select: typeof invitationDeliveryState;
    }> | null;
  },
  email: string,
  actorId: string,
  context: InvitationContext,
) {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - deliveryWindow);
  const previous = user.invitation;
  const prefix = "groupName" in context ? "GROUP" : "DOCUMENT";
  if (previous?.sendingAt && previous.sendingAt > staleBefore)
    throw sendingInvitation(prefix);
  rateLimit("account-invitation", actorId, 10);
  const token = randomBytes(32).toString("base64url");
  const delivery = {
    tokenHash: tokenHash(token),
    expiresAt: new Date(now.getTime() + inviteLifetime),
    sendingAt: now,
  };
  if (previous) {
    const reserved = await tx.userInvitation.updateMany({
      where: {
        userId: user.id,
        tokenHash: previous.tokenHash,
        acceptedAt: null,
      },
      data: delivery,
    });
    if (!reserved.count) throw sendingInvitation(prefix);
  } else {
    const created = await tx.userInvitation.createMany({
      data: { userId: user.id, ...delivery },
      skipDuplicates: true,
    });
    if (!created.count) throw sendingInvitation(prefix);
  }
  return {
    userId: user.id,
    email,
    context,
    token,
    tokenHash: delivery.tokenHash,
    previousLink:
      previous?.sentAt && !previous.sendingAt && previous.expiresAt > now
        ? { tokenHash: previous.tokenHash, expiresAt: previous.expiresAt }
        : null,
  };
}

export async function dispatchAccountInvitation(
  invitation: Awaited<ReturnType<typeof reserveAccountInvitation>>,
  log: Parameters<typeof sendGroupInvitationEmail>[3],
) {
  const where = { userId: invitation.userId, tokenHash: invitation.tokenHash };
  const release = () =>
    prisma.userInvitation.updateMany({
      where: { ...where, acceptedAt: null },
      data: {
        sendingAt: null,
        ...(invitation.previousLink ?? { expiresAt: new Date() }),
      },
    });
  const { context, email, token } = invitation;
  let delivery;
  try {
    delivery =
      "groupName" in context
        ? await sendGroupInvitationEmail(email, context.groupName, token, log)
        : "draftId" in context
          ? await sendDraftInvitationEmail(
              email,
              context.draftTitle,
              token,
              log,
              context.draftId,
            )
          : await sendDocumentInvitationEmail(
              email,
              context.documentTitle,
              token,
              log,
              context.documentId,
            );
  } catch {
    await release();
    throw fail(
      "groupName" in context
        ? "GROUP_INVITE_EMAIL_FAILED"
        : "DOCUMENT_INVITE_EMAIL_FAILED",
      "The invitation email could not be sent. Try again.",
      503,
    );
  }
  if (delivery.status === "suppressed") {
    await release();
    return false;
  }
  await prisma.userInvitation.updateMany({
    where,
    data: { sendingAt: null, sentAt: new Date() },
  });
  return true;
}
