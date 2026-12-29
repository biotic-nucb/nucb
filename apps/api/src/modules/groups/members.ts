import type { Prisma } from "@nucb/database";

// Both membership routes serialize changes on the group before calling this.
export async function addGroupMember(
  tx: Prisma.TransactionClient,
  groupId: string,
  userId: string,
) {
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      email: true,
      groups: { where: { id: groupId }, select: { id: true } },
    },
  });
  if (user.groups.length) return null;
  await tx.userGroup.update({
    where: { id: groupId },
    data: { users: { connect: { id: userId } } },
  });
  return { email: user.email };
}
