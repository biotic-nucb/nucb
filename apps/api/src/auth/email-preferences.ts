import { prisma } from "@nucb/database";
import { normalizeEmail } from "./identifiers.js";
import { fail } from "./principal.js";
import { tokenHash } from "./session.js";

const emailKeyFor = (email: string) => tokenHash(normalizeEmail(email));

export function preferenceForDelivery(email: string) {
  const emailKey = emailKeyFor(email);
  return prisma.emailDeliveryPreference.upsert({
    where: { emailKey },
    create: { emailKey },
    update: { emailKey },
    select: { unsubscribedAt: true, unsubscribeToken: true },
  });
}

export async function emailDeliveryEnabled(email: string) {
  const preference = await prisma.emailDeliveryPreference.findUnique({
    where: { emailKey: emailKeyFor(email) },
    select: { unsubscribedAt: true },
  });
  return !preference?.unsubscribedAt;
}

export async function setEmailDelivery(email: string, enabled: boolean) {
  const emailKey = emailKeyFor(email);
  const unsubscribedAt = enabled ? null : new Date();
  await prisma.emailDeliveryPreference.upsert({
    where: { emailKey },
    create: { emailKey, unsubscribedAt },
    update: { unsubscribedAt },
  });
}

export async function unsubscribeEmail(unsubscribeToken: string) {
  const updated = await prisma.emailDeliveryPreference.updateMany({
    where: { unsubscribeToken },
    data: { unsubscribedAt: new Date() },
  });
  if (!updated.count)
    throw fail(
      "UNSUBSCRIBE_LINK_INVALID",
      "This unsubscribe link is invalid",
      404,
    );
}
