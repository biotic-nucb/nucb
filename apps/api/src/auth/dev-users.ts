import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import { prisma } from "@nucb/database";
import { authUser } from "./routes.js";
import { fail } from "./principal.js";
import {
  createSession,
  rawSessionToken,
  setSessionCookie,
  tokenHash,
} from "./session.js";

// Fail closed: unset/test/staging/production environments never enable this.
export const devUserSwitchingEnabled = () =>
  process.env.NODE_ENV === "development" &&
  process.env.DEV_USER_SWITCHING === "true" &&
  !process.env.NUCB_DEPLOYMENT_ENVIRONMENT;

async function switchableUser(name: string) {
  const users = await prisma.user.findMany({
    where: {
      displayName: { equals: name, mode: "insensitive" },
      disabledAt: null,
      email: { not: null },
      passwordHash: { not: null },
    },
    take: 2,
  });
  // Display names are not unique. Never silently choose between two accounts.
  return users.length === 1 ? users[0] : null;
}

export async function devUserRoutes(app: FastifyInstance) {
  // Also guard registration here so this plugin cannot be enabled accidentally.
  if (!devUserSwitchingEnabled()) return;
  const names = [
    ...new Set(
      (process.env.DEV_SWITCH_USERS ?? "")
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  ];
  if (!names.length) return;
  const SwitchBody = Type.Object(
    { user: Type.Union(names.map((name) => Type.Literal(name))) },
    { additionalProperties: false },
  );
  app.addHook("onRequest", async (request, reply) => {
    reply.header("cache-control", "no-store");
    // Inspect the actual socket, never forwarded headers from a client.
    const address = request.raw.socket.remoteAddress;
    if (
      !devUserSwitchingEnabled() ||
      !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address ?? "")
    )
      throw fail("NOT_FOUND", "Route not found", 404);
    // A browser must come from a local account UI, even if CORS is misconfigured.
    const origin = request.headers.origin;
    if (
      origin &&
      !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)
    )
      throw fail("CROSS_SITE_REQUEST", "Cross-site request rejected", 403);
  });

  app.get("/users", async () => {
    const users = await Promise.all(
      names.map(async (name) => {
        const user = await switchableUser(name);
        return { name, id: user?.id ?? null };
      }),
    );
    return { users };
  });

  app.post<{ Body: Static<typeof SwitchBody> }>(
    "/switch",
    { schema: { body: SwitchBody } },
    async (request, reply) => {
      const user = await switchableUser(request.body.user);
      if (!user)
        throw fail(
          "DEV_USER_UNAVAILABLE",
          "This development account is missing or ambiguous. Exactly one active account with this username is required in your local database.",
          409,
        );
      const session = await createSession(user.id);
      const previousToken = rawSessionToken(request);
      if (previousToken)
        await prisma.webSession.updateMany({
          where: { tokenHash: tokenHash(previousToken), revokedAt: null },
          data: { revokedAt: new Date() },
        });
      setSessionCookie(reply, session.rawToken);
      request.log.info({ userId: user.id }, "development user switched");
      return authUser({ ...user, email: user.email! });
    },
  );
}
