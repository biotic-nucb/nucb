import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sendGroupInvitationEmail } from "../src/auth/email.js";

vi.mock("../src/auth/email.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/auth/email.js")>()),
  sendGroupInvitationEmail: vi.fn(),
}));

const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");

integration("group invitations", () => {
  const key = randomUUID();
  const creatorEmail = `creator-${key}@example.com`;
  const inviteeEmail = `invitee-${key}@example.com`;
  const groupName = `Invitation test ${key}`;
  const mail = vi
    .mocked(sendGroupInvitationEmail)
    .mockResolvedValue({ status: "sent" });
  let app: FastifyInstance;
  let db: typeof import("@nucb/database");
  let cookie: string;
  let groupId: string;

  beforeAll(async () => {
    const [database, { buildApp }, { createSession, sessionCookieName }] =
      await Promise.all([
        import("@nucb/database"),
        import("../src/app.js"),
        import("../src/auth/session.js"),
      ]);
    db = database;
    app = buildApp();
    const creator = await db.prisma.user.create({
      data: {
        displayName: "Group invitation creator",
        email: creatorEmail,
        passwordHash: "test-session-only",
        emailVerifiedAt: new Date(),
      },
    });
    const session = await createSession(creator.id);
    cookie = `${sessionCookieName()}=${session.rawToken}`;
    groupId = (
      await db.createUserGroup({ name: groupName, creatorId: creator.id })
    ).id;
  });

  afterAll(async () => {
    await app?.close();
    if (db) {
      await db.prisma.userGroup.deleteMany({ where: { name: groupName } });
      await db.prisma.user.deleteMany({
        where: { email: { in: [creatorEmail, inviteeEmail] } },
      });
      await db.prisma.$disconnect();
    }
  });

  it("tracks verification, resends pending invitations, and activates the original member once", async () => {
    const groupPath = `/api/v1/groups/${groupId}`;
    const findMember = () =>
      db.prisma.user.findUnique({
        where: { email: inviteeEmail },
        include: { invitation: true },
      });
    const add = (identifier: string) =>
      app.inject({
        method: "POST",
        url: `${groupPath}/members`,
        headers: { cookie },
        payload: { identifier },
      });
    const confirm = () =>
      app.inject({
        method: "POST",
        url: `${groupPath}/invitations`,
        headers: { cookie },
        payload: { email: inviteeEmail },
      });
    const accept = (token: string, displayName = "Invited account") =>
      app.inject({
        method: "POST",
        url: "/api/v1/auth/accept-invitation",
        payload: {
          token,
          password: "a new unique passphrase",
          displayName,
        },
      });
    const resend = (userId: string) =>
      app.inject({
        method: "POST",
        url: `${groupPath}/members/${userId}/resend-invite`,
        headers: { cookie },
      });

    const lookup = await add(inviteeEmail.toUpperCase());
    expect(lookup.statusCode, lookup.body).toBe(409);
    expect(lookup.json().code).toBe("GROUP_INVITE_REQUIRED");
    expect((await add("not-an-email@also-invalid")).json().code).toBe(
      "EMAIL_INVALID",
    );
    expect(await findMember()).toBeNull();
    expect(mail).not.toHaveBeenCalled();

    mail.mockResolvedValueOnce({ status: "suppressed" });
    expect((await confirm()).json()).toEqual({ sent: false });
    expect((await findMember())?.invitation).toMatchObject({
      sentAt: null,
      sendingAt: null,
    });

    mail.mockRejectedValueOnce(new Error("Transport temporarily unavailable"));
    const failed = await confirm();
    expect(failed.statusCode, failed.body).toBe(503);
    const pending = await findMember();
    expect(pending).toMatchObject({
      passwordHash: null,
      emailVerifiedAt: null,
      invitation: { sentAt: null, sendingAt: null },
    });
    expect((await add(inviteeEmail)).json().code).toBe("GROUP_INVITE_REQUIRED");

    const sent = await confirm();
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json()).toEqual({ sent: true });
    expect(mail).toHaveBeenLastCalledWith(
      inviteeEmail,
      groupName,
      expect.any(String),
      expect.any(Object),
    );
    const token = mail.mock.lastCall![2];
    const invitee = await findMember();
    expect(invitee?.id).toBe(pending?.id);
    expect(invitee?.invitation?.sentAt).toBeInstanceOf(Date);
    expect(invitee?.invitation?.tokenHash).not.toBe(token);
    expect((await confirm()).json()).toEqual({ sent: false });
    expect(mail).toHaveBeenCalledTimes(3);

    const roster = await app.inject({ url: groupPath, headers: { cookie } });
    expect(roster.json().users).toContainEqual(
      expect.objectContaining({
        id: invitee?.id,
        emailVerified: false,
        canResendInvite: true,
        inviteSentAt: invitee?.invitation?.sentAt?.toISOString(),
      }),
    );
    expect(roster.json().users).toContainEqual(
      expect.objectContaining({
        displayName: "Group invitation creator",
        emailVerified: true,
        canResendInvite: false,
      }),
    );
    expect((await resend(randomUUID())).statusCode).toBe(404);

    mail.mockRejectedValueOnce(new Error("Transport temporarily unavailable"));
    expect((await resend(invitee!.id)).statusCode).toBe(503);
    expect((await findMember())?.invitation).toMatchObject({
      tokenHash: invitee!.invitation!.tokenHash,
      expiresAt: invitee!.invitation!.expiresAt,
      sentAt: invitee!.invitation!.sentAt,
    });
    const resent = await resend(invitee!.id);
    expect(resent.statusCode, resent.body).toBe(204);
    const newToken = mail.mock.lastCall![2];
    expect(newToken).not.toBe(token);
    expect((await findMember())!.invitation!.sentAt!.getTime()).toBeGreaterThan(
      invitee!.invitation!.sentAt!.getTime(),
    );
    expect((await accept(token)).json().code).toBe("INVITATION_INVALID");

    const signup = await app.inject({
      method: "POST",
      url: "/api/v1/auth/signup",
      payload: {
        email: inviteeEmail,
        password: "a new unique passphrase",
        displayName: "Unverified claimant",
      },
    });
    expect(signup.statusCode).toBe(409);

    const duplicateName = await accept(
      newToken,
      "  GROUP invitation CREATOR  ",
    );
    expect(duplicateName.statusCode, duplicateName.body).toBe(409);
    expect(duplicateName.json().code).toBe("USERNAME_TAKEN");
    expect((await findMember())?.invitation?.acceptedAt).toBeNull();

    const accepted = await accept(newToken);
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(accepted.json()).toMatchObject({
      id: invitee?.id,
      emailVerified: true,
    });
    const inviteeCookie = String(accepted.headers["set-cookie"]).split(";")[0]!;
    const groups = await app.inject({
      url: "/api/v1/groups",
      headers: { cookie: inviteeCookie },
    });
    expect(groups.json()).toEqual({
      items: [{ id: groupId, name: groupName }],
    });
    expect((await accept(newToken)).json().code).toBe("INVITATION_INVALID");
    expect((await findMember())?.invitation?.acceptedAt).toBeInstanceOf(Date);
    const activatedRoster = await app.inject({
      url: groupPath,
      headers: { cookie },
    });
    expect(activatedRoster.json().users).toContainEqual(
      expect.objectContaining({
        id: invitee?.id,
        emailVerified: true,
        canResendInvite: false,
      }),
    );
    expect((await resend(invitee!.id)).statusCode).toBe(404);
  });
});
