import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import { prisma } from "@nucb/database";
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  verifyPassword,
} from "./password.js";
import { fail, optionalWebIdentity } from "./principal.js";
import { rateLimit } from "./rate-limit.js";
import {
  clearSessionCookie,
  createSession,
  rawSessionToken,
  setSessionCookie,
  tokenHash,
} from "./session.js";
import { sendPasswordResetEmail, sendVerificationEmail } from "./email.js";
import { EMAIL_VERIFICATION_REQUIRED } from "./verification.js";

const Email = Type.String({ minLength: 3, maxLength: 254 });
const Password = Type.String({ minLength: 1, maxLength: 128 });
const Token = Type.String({ minLength: 32, maxLength: 200 });
const SignupBody = Type.Object(
  {
    displayName: Type.String({ minLength: 1, maxLength: 80 }),
    email: Email,
    password: Password,
  },
  { additionalProperties: false },
);
const LoginBody = Type.Object(
  { email: Type.String({ minLength: 1, maxLength: 254 }), password: Password },
  { additionalProperties: false },
);
const TokenBody = Type.Object(
  { token: Token },
  { additionalProperties: false },
);
const ResetRequestBody = Type.Object(
  { email: Email },
  { additionalProperties: false },
);
const ResetBody = Type.Object(
  { token: Token, password: Password },
  { additionalProperties: false },
);

const normalizeEmail = (value: string) =>
  value.trim().toLocaleLowerCase("en-US");
const normalizeDisplayName = (value: string) =>
  value.trim().replace(/\s+/g, " ");
const validEmail = (value: string) =>
  value.length <= 254 &&
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) &&
  ![...value].some((character) => {
    const code = character.codePointAt(0)!;
    return code < 32 || code === 127;
  });
const opaqueToken = () => randomBytes(32).toString("base64url");
export const authUser = (user: {
  id: string;
  displayName: string;
  email: string;
  emailVerifiedAt: Date | null;
}) => ({
  id: user.id,
  displayName: user.displayName,
  email: user.email,
  emailVerified: !EMAIL_VERIFICATION_REQUIRED || Boolean(user.emailVerifiedAt),
});

function requireEmail(value: string) {
  const email = normalizeEmail(value);
  if (!validEmail(email))
    throw fail("EMAIL_INVALID", "Enter a valid email address", 400);
  return email;
}

async function findLoginUser(value: string) {
  const identifier = normalizeDisplayName(value);
  if (identifier.includes("@"))
    return prisma.user.findUnique({
      where: { email: normalizeEmail(identifier) },
    });
  return prisma.user.findFirst({
    where: {
      displayName: { equals: identifier, mode: "insensitive" },
      disabledAt: null,
      email: { not: null },
      passwordHash: { not: null },
    },
  });
}

function clientKey(request: FastifyRequest, email = "") {
  return `${request.ip}:${email}`;
}

async function newVerificationToken(userId: string) {
  const rawToken = opaqueToken();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await prisma.$transaction([
    prisma.emailVerificationToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: new Date() },
    }),
    prisma.emailVerificationToken.create({
      data: { userId, tokenHash: tokenHash(rawToken), expiresAt },
    }),
  ]);
  return rawToken;
}

async function newPasswordResetToken(userId: string) {
  const rawToken = opaqueToken();
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  await prisma.$transaction([
    prisma.passwordResetToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: new Date() },
    }),
    prisma.passwordResetToken.create({
      data: { userId, tokenHash: tokenHash(rawToken), expiresAt },
    }),
  ]);
  return rawToken;
}

export async function authRoutes(app: FastifyInstance) {
  app.get("/me", async (request, reply) => {
    const identity = optionalWebIdentity(request);
    reply.header("cache-control", "no-store");
    if (!identity)
      throw fail("AUTHENTICATION_REQUIRED", "Sign in to continue", 401);
    return authUser({
      id: identity.userId,
      displayName: identity.displayName,
      email: identity.email,
      emailVerifiedAt: identity.emailVerified ? new Date() : null,
    });
  });

  app.post<{ Body: Static<typeof SignupBody> }>(
    "/signup",
    { schema: { body: SignupBody } },
    async (request, reply) => {
      const email = requireEmail(request.body.email);
      const displayName = normalizeDisplayName(request.body.displayName);
      if (!displayName)
        throw fail("DISPLAY_NAME_REQUIRED", "Enter your name", 400);
      rateLimit("signup", clientKey(request, email), 5);
      const passwordHash = await hashPassword(request.body.password);
      let user;
      try {
        user = await prisma.user.create({
          data: { displayName, email, passwordHash },
        });
      } catch (error) {
        if ((error as { code?: string }).code === "P2002")
          throw fail(
            "ACCOUNT_ALREADY_EXISTS",
            "An account already exists for that email address",
            409,
          );
        throw error;
      }
      const session = await createSession(user.id);
      setSessionCookie(reply, session.rawToken);
      if (EMAIL_VERIFICATION_REQUIRED) {
        const verificationToken = await newVerificationToken(user.id);
        await sendVerificationEmail(
          email,
          displayName,
          verificationToken,
          request.log,
        );
      }
      request.log.info({ userId: user.id }, "account created");
      return reply
        .code(201)
        .header("cache-control", "no-store")
        .send(authUser({ ...user, email, emailVerifiedAt: null }));
    },
  );

  app.post<{ Body: Static<typeof LoginBody> }>(
    "/login",
    { schema: { body: LoginBody } },
    async (request, reply) => {
      const identifier = normalizeDisplayName(request.body.email);
      rateLimit("login-account", clientKey(request, identifier), 10);
      rateLimit("login-ip", request.ip, 50);
      const user = await findLoginUser(identifier);
      const valid = await verifyPassword(
        request.body.password,
        user?.passwordHash ?? DUMMY_PASSWORD_HASH,
      );
      if (!user?.email || user.disabledAt || !user.passwordHash || !valid)
        throw fail(
          "INVALID_CREDENTIALS",
          "Username, email address, or password is incorrect",
          401,
        );
      const session = await createSession(user.id);
      setSessionCookie(reply, session.rawToken);
      request.log.info({ userId: user.id }, "session created");
      return reply
        .header("cache-control", "no-store")
        .send(authUser({ ...user, email: user.email }));
    },
  );

  app.post("/logout", async (request, reply) => {
    const rawToken = rawSessionToken(request);
    if (rawToken)
      await prisma.webSession.updateMany({
        where: { tokenHash: tokenHash(rawToken), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    clearSessionCookie(reply);
    return reply.code(204).send();
  });

  app.post<{ Body: Static<typeof TokenBody> }>(
    "/verify-email",
    { schema: { body: TokenBody } },
    async (request, reply) => {
      rateLimit("verify-email", request.ip, 20);
      const now = new Date();
      const user = await prisma.$transaction(async (tx) => {
        const record = await tx.emailVerificationToken.findUnique({
          where: { tokenHash: tokenHash(request.body.token) },
          include: { user: true },
        });
        if (
          !record ||
          record.user.disabledAt ||
          record.usedAt ||
          record.expiresAt <= now
        )
          throw fail(
            "VERIFICATION_TOKEN_INVALID",
            "This verification link is invalid or expired",
            400,
          );
        const used = await tx.emailVerificationToken.updateMany({
          where: { id: record.id, usedAt: null },
          data: { usedAt: now },
        });
        if (used.count !== 1)
          throw fail(
            "VERIFICATION_TOKEN_INVALID",
            "This verification link is invalid or expired",
            400,
          );
        return tx.user.update({
          where: { id: record.userId },
          data: { emailVerifiedAt: record.user.emailVerifiedAt ?? now },
        });
      });
      request.log.info({ userId: user.id }, "email verified");
      return reply
        .header("cache-control", "no-store")
        .send(authUser({ ...user, email: user.email! }));
    },
  );

  app.post("/resend-verification", async (request, reply) => {
    if (!EMAIL_VERIFICATION_REQUIRED) return reply.code(204).send();
    const identity = optionalWebIdentity(request);
    if (!identity)
      throw fail("AUTHENTICATION_REQUIRED", "Sign in to continue", 401);
    if (identity.emailVerified) return reply.code(204).send();
    rateLimit("resend-verification", clientKey(request, identity.email), 3);
    const rawToken = await newVerificationToken(identity.userId);
    await sendVerificationEmail(
      identity.email,
      identity.displayName,
      rawToken,
      request.log,
    );
    return reply.code(204).send();
  });

  app.post<{ Body: Static<typeof ResetRequestBody> }>(
    "/forgot-password",
    { schema: { body: ResetRequestBody } },
    async (request, reply) => {
      const email = requireEmail(request.body.email);
      rateLimit("forgot-password", clientKey(request, email), 5);
      const user = await prisma.user.findUnique({ where: { email } });
      if (
        user?.email &&
        !user.disabledAt &&
        user.passwordHash &&
        (!EMAIL_VERIFICATION_REQUIRED || user.emailVerifiedAt)
      ) {
        const rawToken = await newPasswordResetToken(user.id);
        await sendPasswordResetEmail(
          user.email,
          user.displayName,
          rawToken,
          request.log,
        );
      }
      return reply.code(202).send({
        message:
          "If an account exists for that address, a reset link has been sent.",
      });
    },
  );

  app.post<{ Body: Static<typeof ResetBody> }>(
    "/reset-password",
    { schema: { body: ResetBody } },
    async (request, reply) => {
      rateLimit("reset-password", request.ip, 20);
      const passwordHash = await hashPassword(request.body.password);
      const now = new Date();
      const user = await prisma.$transaction(async (tx) => {
        const record = await tx.passwordResetToken.findUnique({
          where: { tokenHash: tokenHash(request.body.token) },
          include: { user: true },
        });
        if (
          !record ||
          record.user.disabledAt ||
          record.usedAt ||
          record.expiresAt <= now
        )
          throw fail(
            "RESET_TOKEN_INVALID",
            "This password reset link is invalid or expired",
            400,
          );
        const used = await tx.passwordResetToken.updateMany({
          where: { id: record.id, usedAt: null },
          data: { usedAt: now },
        });
        if (used.count !== 1)
          throw fail(
            "RESET_TOKEN_INVALID",
            "This password reset link is invalid or expired",
            400,
          );
        await tx.webSession.updateMany({
          where: { userId: record.userId, revokedAt: null },
          data: { revokedAt: now },
        });
        return tx.user.update({
          where: { id: record.userId },
          data: { passwordHash },
        });
      });
      const session = await createSession(user.id);
      setSessionCookie(reply, session.rawToken);
      request.log.info({ userId: user.id }, "password reset completed");
      return reply
        .header("cache-control", "no-store")
        .send(authUser({ ...user, email: user.email! }));
    },
  );
}
