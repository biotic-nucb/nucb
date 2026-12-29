import { createHash, randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

dotenv.config({
  path: resolve(dirname(fileURLToPath(import.meta.url)), "../../../.env"),
  quiet: true,
});
const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

integration("account HTTP lifecycle", () => {
  const email = `account-${randomUUID()}@example.com`;
  const duplicateUsernameEmail = `duplicate-${email}`;
  const password = "correct horse battery staple";
  const replacement = "a newer correct horse battery staple";
  let app: FastifyInstance;
  let database: typeof import("@nucb/database");
  let userId = "";
  let placeholderUserId = "";
  let cookie = "";

  beforeAll(async () => {
    const [databaseModule, applicationModule] = await Promise.all([
      import("@nucb/database"),
      import("../src/app.js"),
    ]);
    database = databaseModule;
    app = applicationModule.buildApp();
  });

  afterAll(async () => {
    if (userId)
      await database.prisma.user.deleteMany({ where: { id: userId } });
    if (placeholderUserId)
      await database.prisma.user.deleteMany({
        where: { id: placeholderUserId },
      });
    await database.prisma.user.deleteMany({
      where: { email: duplicateUsernameEmail },
    });
    await app.close();
    await database.prisma.$disconnect();
  });

  it("signs up without verification, logs in, and resets a password", async () => {
    const signup = await app.inject({
      method: "POST",
      url: "/api/v1/auth/signup",
      payload: { displayName: "Integration User", email, password },
    });
    expect(signup.statusCode, signup.body).toBe(201);
    expect(signup.json()).toMatchObject({
      displayName: "Integration User",
      email,
      emailVerified: true,
    });
    expect(signup.body).not.toContain(password);
    expect(signup.headers["set-cookie"]).toContain("HttpOnly");
    expect(signup.headers["set-cookie"]).toContain("SameSite=Lax");
    cookie = String(signup.headers["set-cookie"]).split(";")[0]!;
    userId = signup.json().id;

    const duplicateUsername = await app.inject({
      method: "POST",
      url: "/api/v1/auth/signup",
      payload: {
        displayName: "  INTEGRATION\t  USER  ",
        email: duplicateUsernameEmail,
        password,
      },
    });
    expect(duplicateUsername.statusCode, duplicateUsername.body).toBe(409);
    expect(duplicateUsername.json().code).toBe("USERNAME_TAKEN");

    const duplicateEmail = await app.inject({
      method: "POST",
      url: "/api/v1/auth/signup",
      payload: { displayName: "Another account", email, password },
    });
    expect(duplicateEmail.statusCode, duplicateEmail.body).toBe(409);
    expect(duplicateEmail.json().code).toBe("ACCOUNT_ALREADY_EXISTS");

    const allowed = await app.inject({
      method: "GET",
      url: "/api/v1/users",
      headers: { cookie },
    });
    expect(allowed.statusCode, allowed.body).toBe(200);
    expect(
      await database.prisma.emailVerificationToken.count({
        where: { userId },
      }),
    ).toBe(0);

    const logout = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { cookie },
    });
    expect(logout.statusCode).toBe(204);
    expect(logout.headers["set-cookie"]).toContain("Max-Age=0");

    const wrong = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: "this password is incorrect" },
    });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().code).toBe("INVALID_CREDENTIALS");

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: email.toUpperCase(), password },
    });
    expect(login.statusCode, login.body).toBe(200);
    const oldCookie = String(login.headers["set-cookie"]).split(";")[0]!;

    const placeholder = await database.prisma.user.create({
      data: { displayName: "Integration User" },
    });
    placeholderUserId = placeholder.id;

    const usernameLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "integration user", password },
    });
    expect(usernameLogin.statusCode, usernameLogin.body).toBe(200);

    const resetToken = `reset-${randomUUID()}-${randomUUID()}`;
    await database.prisma.passwordResetToken.create({
      data: {
        userId,
        tokenHash: hash(resetToken),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const reset = await app.inject({
      method: "POST",
      url: "/api/v1/auth/reset-password",
      payload: { token: resetToken, password: replacement },
    });
    expect(reset.statusCode, reset.body).toBe(200);
    const newCookie = String(reset.headers["set-cookie"]).split(";")[0]!;

    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/auth/me",
          headers: { cookie: oldCookie },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/auth/me",
          headers: { cookie: newCookie },
        })
      ).statusCode,
    ).toBe(200);

    const oldPassword = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password },
    });
    expect(oldPassword.statusCode).toBe(401);
    const newPassword = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: replacement },
    });
    expect(newPassword.statusCode).toBe(200);
  });
  it("rejects disabled accounts even with a valid password, session, or reset token", async () => {
    const { hashPassword } = await import("../src/auth/password.js");
    const id = randomUUID();
    const disabledEmail = `disabled-${id}@example.com`;
    const passwordHash = await hashPassword(password);
    const token = `disabled-${randomUUID()}`;
    const resetToken = `reset-disabled-${randomUUID()}`;
    try {
      await database.prisma.user.create({
        data: {
          id,
          displayName: "Retired account",
          email: disabledEmail,
          passwordHash,
          disabledAt: new Date(),
        },
      });
      await database.prisma.webSession.create({
        data: {
          userId: id,
          tokenHash: hash(token),
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      await database.prisma.passwordResetToken.create({
        data: {
          userId: id,
          tokenHash: hash(resetToken),
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { email: disabledEmail, password },
      });
      expect(login.statusCode).toBe(401);
      const session = await app.inject({
        method: "GET",
        url: "/api/v1/auth/me",
        headers: { cookie: `nucb_session=${token}` },
      });
      expect(session.statusCode).toBe(401);
      const reset = await app.inject({
        method: "POST",
        url: "/api/v1/auth/reset-password",
        payload: { token: resetToken, password: replacement },
      });
      expect(reset.statusCode).toBe(400);
      expect(
        await database.prisma.user.findUnique({ where: { id } }),
      ).toMatchObject({ disabledAt: expect.any(Date), passwordHash });
    } finally {
      await database.prisma.user.deleteMany({ where: { id } });
    }
  });
});
