import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");

integration("group management", () => {
  const runId = randomUUID();
  const people = ["Creator", "Group_Member", "Outsider", "Pending"];
  const ids = people.map(() => randomUUID());
  const [creatorId, memberId, , pendingId] = ids as [
    string,
    string,
    string,
    string,
  ];
  const name = (value: string) => `${value} ${runId}`;
  const email = (id: string) => `${id}@example.com`;
  let database: typeof import("@nucb/database");
  let app: FastifyInstance;
  let cookies: string[];

  beforeAll(async () => {
    const [db, { buildApp }, { createSession, sessionCookieName }] =
      await Promise.all([
        import("@nucb/database"),
        import("../src/app.js"),
        import("../src/auth/session.js"),
      ]);
    database = db;
    app = buildApp();
    await db.prisma.user.createMany({
      data: ids.map((id, index) => ({
        id,
        displayName: name(people[index]!),
        email: email(id),
        passwordHash: id === pendingId ? null : "test-session-only",
        emailVerifiedAt: id === pendingId ? null : new Date(),
      })),
    });
    cookies = await Promise.all(
      ids
        .slice(0, 3)
        .map(
          async (id) =>
            `${sessionCookieName()}=${(await createSession(id)).rawToken}`,
        ),
    );
  });

  afterAll(async () => {
    await app?.close();
    if (database) {
      await database.prisma.accessChangeEmail.deleteMany({
        where: { recipient: { in: ids.map(email) } },
      });
      await database.prisma.userGroup.deleteMany({
        where: { name: { endsWith: runId } },
      });
      await database.prisma.user.deleteMany({ where: { id: { in: ids } } });
      await database.prisma.$disconnect();
    }
  });

  const create = (cookie: string, groupName: string) =>
    app.inject({
      method: "POST",
      url: "/api/v1/groups",
      headers: { cookie },
      payload: { name: groupName },
    });

  it("adds by username and pending email, lets members remove others, and protects the creator", async () => {
    const [creator, member, outsider] = cookies;
    const root = await create(creator!, ` ${name("Shared")} `);
    expect(root.statusCode, root.body).toBe(201);
    const group = root.json();
    const url = `/api/v1/groups/${group.id}`;
    const request = (
      cookie: string | undefined,
      method: "GET" | "POST" | "DELETE",
      suffix = "",
      identifier?: string,
    ) =>
      app.inject({
        method,
        url: `${url}${suffix}`,
        headers: cookie ? { cookie } : undefined,
        payload: identifier ? { identifier } : undefined,
      });
    expect((await request(undefined, "GET")).statusCode).toBe(401);
    expect((await request(outsider, "GET")).statusCode).toBe(404);
    expect(
      (await request(outsider, "POST", "/members", email(pendingId)))
        .statusCode,
    ).toBe(403);

    const add = await request(
      creator,
      "POST",
      "/members",
      name("group_member"),
    );
    expect(add.statusCode, add.body).toBe(204);
    expect(
      (await request(creator, "POST", "/members", name("group_member")))
        .statusCode,
    ).toBe(204);
    expect(
      (
        await request(
          member,
          "POST",
          "/members",
          email(pendingId).toUpperCase(),
        )
      ).statusCode,
    ).toBe(204);
    const child = await database.createUserGroup({
      name: name("Linked"),
      creatorId: pendingId,
      userIds: [ids[2]!],
    });
    await database.updateUserGroup({ id: group.id }, { groupIds: [child.id] });

    const details = await request(member, "GET");
    expect(details.statusCode, details.body).toBe(200);
    expect(details.json()).toMatchObject({
      creatorId,
      canManage: true,
      users: expect.arrayContaining(
        ids
          .filter((id) => id !== ids[2])
          .map((id) => expect.objectContaining({ id })),
      ),
      children: [{ id: child.id, name: child.name }],
    });
    const list = await app.inject({
      url: "/api/v1/groups",
      headers: { cookie: member },
    });
    expect(list.json()).toEqual({ items: [group] });
    const linked = await app.inject({
      url: `/api/v1/groups/${child.id}`,
      headers: { cookie: member },
    });
    expect(linked.statusCode, linked.body).toBe(200);
    expect(linked.json()).toMatchObject({
      canManage: false,
      creatorId: pendingId,
    });
    const inherited = await app.inject({
      url: "/api/v1/groups",
      headers: { cookie: outsider },
    });
    expect(inherited.json()).toEqual({
      items: [{ id: child.id, name: child.name }, group],
    });
    expect((await request(outsider, "GET")).json().canManage).toBe(true);

    const protectedCreator = await request(
      member,
      "DELETE",
      `/members/${creatorId.toUpperCase()}`,
    );
    expect(protectedCreator.statusCode).toBe(409);
    expect(protectedCreator.json().code).toBe("GROUP_CREATOR_PROTECTED");
    expect(
      (await request(member, "DELETE", `/members/${pendingId}`)).statusCode,
    ).toBe(204);
    expect(
      (await request(creator, "DELETE", `/members/${memberId}`)).statusCode,
    ).toBe(204);
    expect((await request(member, "GET")).statusCode).toBe(404);
    expect(
      (await request(creator, "DELETE", `/members/${ids[2]}`)).statusCode,
    ).toBe(204);
    const notices = await database.prisma.accessChangeEmail.findMany({
      where: { resourceId: group.id },
      orderBy: { id: "asc" },
      select: { kind: true, recipient: true },
    });
    expect(notices).toEqual([
      { kind: "group_added", recipient: email(memberId) },
      { kind: "group_added", recipient: email(pendingId) },
      { kind: "group_removed", recipient: email(pendingId) },
      { kind: "group_removed", recipient: email(memberId) },
    ]);

    const preserved = await database.updateUserGroup(
      { id: group.id },
      { userIds: [] },
    );
    expect(preserved.users).toEqual([{ id: creatorId }]);
  });

  it("enforces name uniqueness and a three-per-UTC-day quota under concurrent requests", async () => {
    const outsider = cookies[2]!;
    const old = await database.createUserGroup({
      name: name("Yesterday"),
      creatorId: ids[2]!,
    });
    const yesterday = new Date();
    yesterday.setUTCHours(0, 0, 0, 0);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    await database.prisma.userGroup.update({
      where: { id: old.id },
      data: { createdAt: yesterday },
    });

    const duplicate = await create(outsider, ` ${old.name} `);
    expect(duplicate.statusCode, duplicate.body).toBe(409);
    expect(duplicate.json().code).toBe("GROUP_NAME_TAKEN");
    const results = await Promise.all(
      ["One", "Two", "Three", "Four"].map((suffix) =>
        create(outsider, name(suffix)),
      ),
    );
    expect(results.map(({ statusCode }) => statusCode).sort()).toEqual([
      201, 201, 201, 429,
    ]);
    expect(
      results.find(({ statusCode }) => statusCode === 429)?.json().code,
    ).toBe("GROUP_DAILY_LIMIT");
  });
});
