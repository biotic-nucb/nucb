import { expandUserGroups, prisma, type Prisma } from "@nucb/database";

// Keep all authority checks independent of creator attribution.
export const ownedBy = (userId: string, groupIds: ReadonlySet<string>) =>
  ({
    OR: [
      { owners: { some: { userId } } },
      { groupOwners: { some: { groupId: { in: [...groupIds] } } } },
    ],
  }) satisfies Prisma.DocumentWhereInput;

export const ownershipInclude = {
  owners: {
    include: { user: { select: { id: true, displayName: true } } },
    orderBy: [{ addedAt: "asc" }, { userId: "asc" }],
  },
  groupOwners: {
    include: { group: { select: { id: true, name: true } } },
    orderBy: [{ addedAt: "asc" }, { groupId: "asc" }],
  },
} as const satisfies Prisma.DocumentInclude;

export type OwnedDocument = {
  owners: Array<{ userId: string; user: { id: string; displayName: string } }>;
  groupOwners: Array<{ groupId: string; group: { id: string; name: string } }>;
};
export const ownerSummaries = (document: OwnedDocument) => [
  ...document.owners.map(({ user }) => ({
    userId: user.id,
    displayName: user.displayName,
  })),
  ...document.groupOwners.map(({ group }) => ({
    groupId: group.id,
    displayName: group.name,
  })),
];

type OwnerReferences = {
  owners: Array<{ userId: string }>;
  groupOwners: Array<{ groupId: string }>;
};

export const hasOwnerInGroups = (
  document: OwnerReferences,
  userId: string,
  groupIds: ReadonlySet<string>,
) =>
  document.owners.some((owner) => owner.userId === userId) ||
  document.groupOwners.some(({ groupId }) => groupIds.has(groupId));

export async function hasOwner(
  document: OwnerReferences,
  userId: string,
  db: Pick<typeof prisma, "$queryRaw"> = prisma,
) {
  if (document.owners.some((owner) => owner.userId === userId)) return true;
  if (!document.groupOwners.length) return false;
  const users = await expandUserGroups(
    { groups: document.groupOwners.map(({ groupId }) => ({ id: groupId })) },
    db,
  );
  return users.has(userId);
}

export async function isDocumentOwner(
  documentId: string,
  userId: string,
  db: Pick<
    typeof prisma,
    "documentOwner" | "documentGroupOwner" | "$queryRaw"
  > = prisma,
) {
  const direct = await db.documentOwner.findUnique({
    where: { documentId_userId: { documentId, userId } },
    select: { userId: true },
  });
  if (direct) return true;
  const groupOwners = await db.documentGroupOwner.findMany({
    where: { documentId },
    select: { groupId: true },
  });
  return hasOwner({ owners: [], groupOwners }, userId, db);
}
