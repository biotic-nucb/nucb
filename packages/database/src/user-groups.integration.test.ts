import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  createUserGroup,
  deleteUserGroup,
  expandUserGroups,
  getUserGroup,
  listUserGroups,
  prisma,
  updateUserGroup,
} from "./index.js";

const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");

integration("user groups", () => {
  const key = randomUUID();
  const directId = randomUUID();
  const pendingId = randomUUID();
  const rootName = `Root ${key}`;
  const nestedName = `Nested ${key}`;

  afterAll(async () => {
    await prisma.userGroup.deleteMany({ where: { name: { endsWith: key } } });
    await prisma.user.deleteMany({
      where: { id: { in: [directId, pendingId] } },
    });
    await prisma.$disconnect();
  });

  it("manages direct membership and expands overlapping and cyclic groups", async () => {
    await prisma.user.createMany({
      data: [
        { id: directId, displayName: "Direct user" },
        {
          id: pendingId,
          displayName: "Pending user",
          email: `${key}@example.com`,
        },
      ],
    });
    const nested = await createUserGroup({
      name: nestedName,
      userIds: [pendingId],
    });
    const root = await createUserGroup({
      name: ` ${rootName} `,
      userIds: [directId, directId.toUpperCase()],
      groupIds: [nested.id],
    });
    expect(root).toEqual({
      id: expect.any(String),
      name: rootName,
      users: [{ id: directId }],
      children: [{ id: nested.id }],
    });
    await expect(getUserGroup({ name: rootName })).resolves.toEqual(root);
    await expect(getUserGroup({ id: root.id })).resolves.toEqual(root);
    await expect(listUserGroups()).resolves.toEqual(
      expect.arrayContaining([root, nested]),
    );
    await expect(createUserGroup({ name: rootName })).rejects.toMatchObject({
      code: "P2002",
    });

    await updateUserGroup(
      { name: nestedName },
      { groupIds: [root.id, nested.id] },
    );
    const renamed = await updateUserGroup(
      { id: nested.id },
      { name: `Renamed ${key}` },
    );
    expect(renamed.id).toBe(nested.id);
    await expect(
      expandUserGroups({ groups: [{ name: rootName }] }),
    ).resolves.toEqual(new Set([directId, pendingId]));
    await expect(
      expandUserGroups({
        userIds: new Set([directId, pendingId.toUpperCase()]),
        groups: [{ id: root.id }, { name: rootName }, { id: nested.id }],
      }),
    ).resolves.toEqual(new Set([directId, pendingId]));

    const missing = randomUUID();
    await expect(expandUserGroups({ userIds: [missing] })).rejects.toThrow(
      `Unknown user: ${missing}`,
    );
    await expect(
      expandUserGroups({ groups: [{ id: root.id }, { name: nestedName }] }),
    ).rejects.toThrow(`Unknown group: ${nestedName}`);
    await expect(
      updateUserGroup(
        { id: root.id },
        {
          name: `Invalid ${key}`,
          userIds: [missing],
        },
      ),
    ).rejects.toMatchObject({ code: "P2025" });
    await expect(getUserGroup({ id: root.id })).resolves.toEqual(root);

    await updateUserGroup({ name: rootName }, { userIds: [] });
    await expect(
      expandUserGroups({ groups: [{ id: root.id }] }),
    ).resolves.toEqual(new Set([pendingId]));
    await deleteUserGroup({ name: renamed.name });
    await expect(
      expandUserGroups({ groups: [{ id: root.id }] }),
    ).resolves.toEqual(new Set());
    await expect(getUserGroup({ id: nested.id })).resolves.toBeNull();
  });
});
