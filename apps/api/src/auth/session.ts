import { createHash, randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "@nucb/database";
import { attachWebIdentity } from "./principal.js";
import { EMAIL_VERIFICATION_REQUIRED } from "./verification.js";

export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const COOKIE_DEV = "nucb_session";
const COOKIE_SECURE = "__Secure-nucb_session";

export const tokenHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

const publicUrl = () =>
  new URL(
    process.env.API_PUBLIC_URL ??
      `http://localhost:${process.env.PORT ?? 3000}`,
  );

export const secureCookies = () =>
  publicUrl().protocol === "https:" || process.env.NODE_ENV === "production";

export const sessionCookieName = () =>
  secureCookies() ? COOKIE_SECURE : COOKIE_DEV;

export const sessionCookiePath = () =>
  publicUrl().pathname.replace(/\/$/, "") || "/";

function parseCookies(header?: string) {
  const cookies = new Map<string, string>();
  for (const part of header?.split(";") ?? []) {
    const separator = part.indexOf("=");
    if (separator < 1) continue;
    cookies.set(
      part.slice(0, separator).trim(),
      part.slice(separator + 1).trim(),
    );
  }
  return cookies;
}

export function rawSessionToken(request: Pick<FastifyRequest, "headers">) {
  const cookies = parseCookies(request.headers.cookie);
  return cookies.get(COOKIE_SECURE) ?? cookies.get(COOKIE_DEV);
}

function serializedCookie(value: string, maxAge: number) {
  const secure = secureCookies() ? "; Secure" : "";
  return `${sessionCookieName()}=${value}; Path=${sessionCookiePath()}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function setSessionCookie(reply: FastifyReply, token: string) {
  reply.header("set-cookie", serializedCookie(token, SESSION_TTL_SECONDS));
}

export function clearSessionCookie(reply: FastifyReply) {
  reply.header("set-cookie", serializedCookie("", 0));
}

export async function createSession(userId: string) {
  const rawToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await prisma.webSession.create({
    data: { tokenHash: tokenHash(rawToken), userId, expiresAt },
  });
  return { rawToken, expiresAt };
}

export async function authenticateWebRequest(request: FastifyRequest) {
  const rawToken = rawSessionToken(request);
  if (!rawToken || rawToken.length > 200) return;
  const session = await prisma.webSession.findUnique({
    where: { tokenHash: tokenHash(rawToken) },
    include: { user: true },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) return;
  if (
    session.user.disabledAt ||
    !session.user.email ||
    !session.user.passwordHash
  )
    return;
  attachWebIdentity(request, {
    userId: session.user.id,
    displayName: session.user.displayName,
    email: session.user.email,
    emailVerified:
      !EMAIL_VERIFICATION_REQUIRED || Boolean(session.user.emailVerifiedAt),
    sessionId: session.id,
    channel: "web",
    scopes: new Set(),
  });
  if (session.lastSeenAt.getTime() < Date.now() - 60 * 60 * 1000)
    void prisma.webSession
      .update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
      .catch(() => undefined);
}

export async function cleanupExpiredAuthData() {
  const now = new Date();
  const [sessions, verificationTokens, workspaceSessions, resetTokens] =
    await prisma.$transaction([
      prisma.webSession.deleteMany({
        where: {
          OR: [{ expiresAt: { lt: now } }, { revokedAt: { not: null } }],
        },
      }),
      prisma.emailVerificationToken.deleteMany({
        where: { OR: [{ expiresAt: { lt: now } }, { usedAt: { not: null } }] },
      }),
      prisma.draftWorkspaceSession.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
      prisma.passwordResetToken.deleteMany({
        where: { OR: [{ expiresAt: { lt: now } }, { usedAt: { not: null } }] },
      }),
    ]);
  return (
    sessions.count +
    verificationTokens.count +
    resetTokens.count +
    workspaceSessions.count
  );
}
