import { Prisma } from "@prisma/client";
import { prisma } from "./client.js";

export type UserGroupReference =
  { id: string; name?: never } | { id?: never; name: string };

type GroupMembership = {
  userIds?: Iterable<string>;
  groupIds?: Iterable<string>;
};

const groupSelect = {
  id: true,
  name: true,
  users: { select: { id: true } },
  children: { select: { id: true } },
} satisfies Prisma.UserGroupSelect;

const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function normalizeId(id: string) {
  if (!uuidPattern.test(id)) throw new Error(`Invalid GUID: ${id}`);
  return id.toLowerCase();
}

function normalizeName(value: string) {
  const name = value.trim();
  if (!name) throw new Error("A group name is required");
  return name;
}

function groupWhere(reference: UserGroupReference): UserGroupReference {
  return reference.id !== undefined
    ? { id: normalizeId(reference.id) }
    : { name: normalizeName(reference.name) };
}

function uniqueIds(ids: Iterable<string>) {
  return new Set(Array.from(ids, normalizeId));
}

function memberReferences(ids: Iterable<string>) {
  return Array.from(uniqueIds(ids), (id) => ({ id }));
}

export function createUserGroup(
  {
    name,
    creatorId,
    createdAt,
    userIds = [],
    groupIds = [],
  }: GroupMembership & {
    name: string;
    creatorId?: string;
    createdAt?: Date;
  },
  db: Pick<typeof prisma, "userGroup"> = prisma,
) {
  const creator = creatorId === undefined ? undefined : normalizeId(creatorId);
  return db.userGroup.create({
    data: {
      name: normalizeName(name),
      createdAt,
      creator: creator ? { connect: { id: creator } } : undefined,
      users: {
        connect: memberReferences(creator ? [creator, ...userIds] : userIds),
      },
      children: { connect: memberReferences(groupIds) },
    },
    select: groupSelect,
  });
}

export function getUserGroup(reference: UserGroupReference) {
  return prisma.userGroup.findUnique({
    where: groupWhere(reference),
    select: groupSelect,
  });
}

export function listUserGroups() {
  return prisma.userGroup.findMany({
    orderBy: { name: "asc" },
    select: groupSelect,
  });
}

/** Replace each supplied membership list. An empty list clears that relation. */
export function updateUserGroup(
  reference: UserGroupReference,
  { name, userIds, groupIds }: GroupMembership & { name?: string },
) {
  return prisma.$transaction(async (tx) => {
    const where = groupWhere(reference);
    const data = {
      updatedAt: new Date(),
      ...(name !== undefined && { name: normalizeName(name) }),
      ...(groupIds !== undefined && {
        children: { set: memberReferences(groupIds) },
      }),
    };
    if (userIds === undefined)
      return tx.userGroup.update({ where, data, select: groupSelect });

    const group = await tx.userGroup.findUniqueOrThrow({
      where,
      select: { id: true, creatorId: true },
    });
    return tx.userGroup.update({
      where: { id: group.id },
      data: {
        ...data,
        users: {
          set: memberReferences(
            group.creatorId ? [group.creatorId, ...userIds] : userIds,
          ),
        },
      },
      select: groupSelect,
    });
  });
}

export function deleteUserGroup(reference: UserGroupReference) {
  return prisma.userGroup.delete({
    where: groupWhere(reference),
    select: { id: true, name: true },
  });
}

export function userGroupMemberships(userId: string) {
  // Prisma's nesting relation stores the parent in A and the child in B.
  return Prisma.sql`
    WITH RECURSIVE memberships(id) AS (
      SELECT "B" FROM "_UserGroupMembers" WHERE "A" = ${userId}::uuid
      UNION
      SELECT nesting."A" FROM "_UserGroupNesting" nesting
      JOIN memberships ON memberships.id = nesting."B"
    )
  `;
}

export async function userGroupIds(
  userId: string,
  db: Pick<typeof prisma, "$queryRaw"> = prisma,
) {
  const rows = await db.$queryRaw<{ id: string }[]>`
    ${userGroupMemberships(userId)} SELECT id FROM memberships
  `;
  return new Set(rows.map(({ id }) => id));
}

const sqlArray = (values: Set<string>) =>
  Prisma.sql`ARRAY[${values.size ? Prisma.join([...values]) : Prisma.empty}]`;

/** Validate the supplied references and expand membership, including unverified users. */
export async function expandUserGroups(
  {
    userIds = [],
    groups = [],
  }: {
    userIds?: Iterable<string>;
    groups?: Iterable<UserGroupReference>;
  },
  db: Pick<typeof prisma, "$queryRaw"> = prisma,
): Promise<Set<string>> {
  const directUserIds = uniqueIds(userIds);
  const rootIds = new Set<string>();
  const rootNames = new Set<string>();
  for (const reference of groups) {
    const root = groupWhere(reference);
    if (root.id !== undefined) rootIds.add(root.id);
    else rootNames.add(root.name);
  }
  if (!directUserIds.size && !rootIds.size && !rootNames.size) return new Set();

  const [result] = await db.$queryRaw<
    {
      users: string[];
      rootIds: string[];
      rootNames: string[];
    }[]
  >`
    WITH RECURSIVE roots AS (
      SELECT id, name FROM user_groups
      WHERE id = ANY(${sqlArray(rootIds)}::uuid[])
         OR name = ANY(${sqlArray(rootNames)}::text[])
    ), reachable(id) AS (
      SELECT id FROM roots
      UNION
      SELECT nesting."B" FROM "_UserGroupNesting" nesting
      JOIN reachable ON reachable.id = nesting."A"
    ), members(id) AS (
      SELECT id FROM users WHERE id = ANY(${sqlArray(directUserIds)}::uuid[])
      UNION
      SELECT membership."A" FROM "_UserGroupMembers" membership
      JOIN reachable ON reachable.id = membership."B"
    )
    SELECT ARRAY(SELECT id::text FROM members) AS users,
           ARRAY(SELECT id::text FROM roots) AS "rootIds",
           ARRAY(SELECT name FROM roots) AS "rootNames"
  `;
  const users = new Set(result!.users);
  const resolvedIds = new Set(result!.rootIds);
  const resolvedNames = new Set(result!.rootNames);
  for (const id of directUserIds) {
    if (!users.has(id)) throw new Error(`Unknown user: ${id}`);
  }
  for (const id of rootIds) {
    if (!resolvedIds.has(id)) throw new Error(`Unknown group: ${id}`);
  }
  for (const name of rootNames) {
    if (!resolvedNames.has(name)) throw new Error(`Unknown group: ${name}`);
  }
  return users;
}
