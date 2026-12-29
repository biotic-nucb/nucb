import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import { Prisma, prisma } from "@nucb/database";
import { EmailPreferences, Id } from "@nucb/contracts";
import {
  emailDeliveryEnabled,
  setEmailDelivery,
  unsubscribeEmail,
} from "./email-preferences.js";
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
import {
  findActiveUsernameId,
  normalizeDisplayName,
  normalizeEmail,
  validEmail,
} from "./identifiers.js";

const Email = Type.String({ minLength: 3, maxLength: 254 });
const DisplayName = Type.String({ minLength: 1, maxLength: 80 });
const Password = Type.String({ minLength: 1, maxLength: 128 });
const Token = Type.String({ minLength: 32, maxLength: 200 });
const SignupBody = Type.Object(
  {
    displayName: DisplayName,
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
const AcceptInvitationBody = Type.Object(
  { token: Token, displayName: DisplayName, password: Password },
  { additionalProperties: false },
);
const EmailPreferencesUpdate = Type.Pick(EmailPreferences, ["enabled"], {
  additionalProperties: false,
});
const UnsubscribeBody = Type.Object(
  { token: Id },
  { additionalProperties: false },
);

function signedInEmail(request: FastifyRequest) {
  const identity = optionalWebIdentity(request);
  if (!identity)
    throw fail("AUTHENTICATION_REQUIRED", "Sign in to continue", 401);
  return identity.email;
}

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

function requireUsername(value: string) {
  const username = normalizeDisplayName(value);
  if (!username || username.includes("\0"))
    throw fail("DISPLAY_NAME_REQUIRED", "Enter a username", 400);
  return username;
}

function rethrowUsernameConflict(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002" &&
    /users_username_key|nucb_username_key/.test(String(error.meta?.target))
  )
    throw fail(
      "USERNAME_TAKEN",
      "That username is already in use. Choose a different one.",
      409,
    );
  throw error;
}

async function findLoginUser(value: string) {
  const identifier = normalizeDisplayName(value);
  if (identifier.includes("@"))
    return prisma.user.findUnique({
      where: { email: normalizeEmail(identifier) },
    });
  const id = await findActiveUsernameId(prisma, identifier);
  return id ? prisma.user.findUnique({ where: { id } }) : null;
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

  app.get(
    "/email-preferences",
    { schema: { response: { 200: EmailPreferences } } },
    async (request, reply) => {
      const email = signedInEmail(request);
      reply.header("cache-control", "private, no-store");
      return { email, enabled: await emailDeliveryEnabled(email) };
    },
  );

  app.put<{ Body: Static<typeof EmailPreferencesUpdate> }>(
    "/email-preferences",
    {
      schema: {
        body: EmailPreferencesUpdate,
        response: { 200: EmailPreferences },
      },
    },
    async (request, reply) => {
      const email = signedInEmail(request);
      const { enabled } = request.body;
      await setEmailDelivery(email, enabled);
      reply.header("cache-control", "private, no-store");
      return { email, enabled };
    },
  );

  app.post<{ Body: Static<typeof UnsubscribeBody> }>(
    "/unsubscribe",
    { schema: { body: UnsubscribeBody } },
    async (request, reply) => {
      rateLimit("unsubscribe-email", request.ip, 30);
      await unsubscribeEmail(request.body.token);
      return reply.header("cache-control", "no-store").code(204).send();
    },
  );

  app.post<{ Body: Static<typeof SignupBody> }>(
    "/signup",
    { schema: { body: SignupBody } },
    async (request, reply) => {
      const email = requireEmail(request.body.email);
      const displayName = requireUsername(request.body.displayName);
      rateLimit("signup", clientKey(request, email), 5);
      const passwordHash = await hashPassword(request.body.password);
      let user;
      try {
        user = await prisma.user.create({
          data: { displayName, email, passwordHash },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002" &&
          ["email", "users_email_key"].includes(String(error.meta?.target))
        )
          throw fail(
            "ACCOUNT_ALREADY_EXISTS",
            "An account already exists for that email address",
            409,
          );
        rethrowUsernameConflict(error);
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

  app.post<{ Body: Static<typeof AcceptInvitationBody> }>(
    "/accept-invitation",
    { schema: { body: AcceptInvitationBody } },
    async (request, reply) => {
      rateLimit("accept-invitation", request.ip, 20);
      const displayName = requireUsername(request.body.displayName);
      const passwordHash = await hashPassword(request.body.password);
      const now = new Date();
      const invalid = () =>
        fail(
          "INVITATION_INVALID",
          "This invitation link is invalid, expired, or already used",
          400,
        );
      const user = await prisma
        .$transaction(async (tx) => {
          const invitation = await tx.userInvitation.updateManyAndReturn({
            where: {
              tokenHash: tokenHash(request.body.token),
              acceptedAt: null,
              expiresAt: { gt: now },
            },
            data: { acceptedAt: now },
            select: { userId: true },
          });
          if (!invitation[0]) throw invalid();
          const [activated] = await tx.user.updateManyAndReturn({
            where: {
              id: invitation[0].userId,
              email: { not: null },
              passwordHash: null,
              disabledAt: null,
            },
            data: { displayName, passwordHash, emailVerifiedAt: now },
            select: {
              id: true,
              email: true,
              displayName: true,
              emailVerifiedAt: true,
            },
          });
          if (!activated?.email) throw invalid();
          return authUser({ ...activated, email: activated.email });
        })
        .catch(rethrowUsernameConflict);
      const session = await createSession(user.id);
      setSessionCookie(reply, session.rawToken);
      return reply.header("cache-control", "no-store").send(user);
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
    if (!(await emailDeliveryEnabled(identity.email)))
      return reply.code(204).send();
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
        (!EMAIL_VERIFICATION_REQUIRED || user.emailVerifiedAt) &&
        (await emailDeliveryEnabled(user.email))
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
          "If the account can receive email, a reset link has been sent.",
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
