import { Prisma, prisma, userGroupIds } from "@nucb/database";
import { fail } from "../../auth/principal.js";
import { ownedBy } from "./ownership.js";

export async function readableDocument(
  userId?: string,
  db: Pick<typeof prisma, "$queryRaw"> = prisma,
): Promise<Pick<Prisma.DocumentWhereInput, "OR" | "isPublic">> {
  if (!userId) return { isPublic: true };
  return {
    OR: [{ isPublic: true }, ownedBy(userId, await userGroupIds(userId, db))],
  };
}

export async function requireReadableDocument(
  id: string,
  userId?: string,
  { includeDeleted = false } = {},
) {
  const document = await prisma.document.findFirst({
    where: {
      id,
      ...(includeDeleted ? {} : { deletedAt: null }),
      ...(await readableDocument(userId)),
    },
    select: { id: true },
  });
  if (!document) throw fail("NOT_FOUND", "Document not found", 404);
}

export async function requireReadableDraftTargets(
  targets: ReadonlyArray<{ operation: string; docGuid: string }>,
  userId: string,
  db: Pick<typeof prisma, "document" | "$queryRaw"> = prisma,
) {
  const ids = targets
    .filter((target) => target.operation !== "create")
    .map((target) => target.docGuid);
  if (!ids.length) return;
  const hidden = await db.document.findFirst({
    where: { id: { in: ids }, NOT: await readableDocument(userId, db) },
    select: { id: true },
  });
  if (hidden) throw fail("DRAFT_NOT_FOUND", "Draft not found", 404);
}

// Home queries use the same direct and transitive group ownership as Prisma.
export function documentOwnerSql(userId: string) {
  return Prisma.sql`(
    EXISTS (SELECT 1 FROM document_owners o WHERE o.document_id = d.id AND o.user_id = ${userId}::uuid)
    OR EXISTS (SELECT 1 FROM document_group_owners o JOIN memberships ON memberships.id = o.group_id WHERE o.document_id = d.id)
  )`;
}

export function readableDocumentSql(userId: string) {
  return Prisma.sql`(d.is_public OR ${documentOwnerSql(userId)})`;
}
