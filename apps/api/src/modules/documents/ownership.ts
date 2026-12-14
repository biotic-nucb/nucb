import { prisma, type Prisma } from "@nucb/database";

// Keep all authority checks independent of creator attribution.
export const ownedBy = (userId: string) =>
  ({ owners: { some: { userId } } }) satisfies Prisma.DocumentWhereInput;

export const ownershipInclude = {
  owners: {
    include: { user: { select: { id: true, displayName: true } } },
    orderBy: [{ addedAt: "asc" }, { userId: "asc" }],
  },
} as const satisfies Prisma.DocumentInclude;

export type OwnedDocument = {
  owners: Array<{ userId: string; user: { id: string; displayName: string } }>;
};
export const ownerSummaries = (document: OwnedDocument) =>
  document.owners.map(({ user }) => ({
    userId: user.id,
    displayName: user.displayName,
  }));
export const hasOwner = (document: OwnedDocument, userId: string) =>
  document.owners.some((owner) => owner.userId === userId);

export async function isDocumentOwner(
  documentId: string,
  userId: string,
  db: Pick<typeof prisma, "documentOwner"> = prisma,
) {
  return !!(await db.documentOwner.findUnique({
    where: { documentId_userId: { documentId, userId } },
    select: { userId: true },
  }));
}
