import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({
  findUser: vi.fn(),
  createSession: vi.fn(),
  revokeSession: vi.fn(),
}));
vi.mock("@nucb/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@nucb/database")>()),
  prisma: {
    user: { findMany: database.findUser },
    webSession: {
      create: database.createSession,
      updateMany: database.revokeSession,
    },
  },
}));

import { buildApp } from "../app.js";
import { devUserRoutes } from "./dev-users.js";
import { tokenHash } from "./session.js";

const demoreviewer = {
  id: "7f1219c1-3551-485a-9b5c-24b1d0e2c738",
  displayName: "demoreviewer",
  email: "demoreviewer@example.test",
  passwordHash: "password-hash",
  disabledAt: null,
  emailVerifiedAt: new Date(),
};

async function devApp() {
  const app = Fastify();
  app.register(devUserRoutes, { prefix: "/api/v1/auth/dev" });
  await app.ready();
  return app;
}

describe("development user switching", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DEV_USER_SWITCHING", "true");
    vi.stubEnv("DEV_SWITCH_USERS", "demoauthor,demoreviewer");
    vi.stubEnv("NUCB_DEPLOYMENT_ENVIRONMENT", "");
    vi.stubEnv("API_PUBLIC_URL", "http://localhost:3000");
    vi.clearAllMocks();
    database.findUser.mockResolvedValue([demoreviewer]);
    database.createSession.mockResolvedValue({});
    database.revokeSession.mockResolvedValue({ count: 1 });
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(["production", "test", "staging", ""])(
    "does not register either route when NODE_ENV is %s, even with the flag set",
    async (environment) => {
      vi.stubEnv("NODE_ENV", environment);
      vi.stubEnv("WORKSPACE_ORIGIN", "https://workspace.example.com");
      const app = buildApp();
      for (const [method, url] of [
        ["GET", "/api/v1/auth/dev/users"],
        ["POST", "/api/v1/auth/dev/switch"],
      ] as const) {
        const response = await app.inject({
          method,
          url,
          payload: method === "POST" ? { user: "demoreviewer" } : undefined,
        });
        expect(response.statusCode).toBe(404);
        expect(response.headers["set-cookie"]).toBeUndefined();
      }
      expect(database.findUser).not.toHaveBeenCalled();
      expect(database.createSession).not.toHaveBeenCalled();
      await app.close();
    },
  );

  it.each([
    ["DEV_USER_SWITCHING", ""],
    ["DEV_USER_SWITCHING", "false"],
    ["DEV_SWITCH_USERS", ""],
    ["NUCB_DEPLOYMENT_ENVIRONMENT", "staging"],
    ["NUCB_DEPLOYMENT_ENVIRONMENT", "production"],
  ])("keeps routes unavailable with %s=%s", async (key, value) => {
    vi.stubEnv(key, value);
    const app = await devApp();
    expect((await app.inject("/api/v1/auth/dev/users")).statusCode).toBe(404);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/dev/switch",
          payload: { user: "demoreviewer" },
        })
      ).statusCode,
    ).toBe(404);
    expect(database.findUser).not.toHaveBeenCalled();
    await app.close();
  });

  it("issues a normal HttpOnly session and revokes the replaced session", async () => {
    const app = await devApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/dev/switch",
      headers: {
        origin: "http://localhost:5183",
        cookie: "nucb_session=old-token",
      },
      payload: { user: "demoreviewer" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      id: demoreviewer.id,
      displayName: "demoreviewer",
    });
    expect(response.body).not.toContain("passwordHash");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["set-cookie"]).toContain("HttpOnly; SameSite=Lax");
    expect(database.createSession).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: demoreviewer.id,
        tokenHash: expect.any(String),
      }),
    });
    expect(database.revokeSession).toHaveBeenCalledWith({
      where: { tokenHash: tokenHash("old-token"), revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    await app.close();
  });

  it("uses the active account directly without a seed or merge record", async () => {
    const canonical = {
      ...demoreviewer,
      id: "registered-demoauthor",
      displayName: "demoauthor",
    };
    database.findUser.mockResolvedValue([canonical]);
    const app = await devApp();
    expect(
      (await app.inject("/api/v1/auth/dev/users")).json().users[0],
    ).toEqual({ name: "demoauthor", id: canonical.id });
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/dev/switch",
      payload: { user: "demoauthor" },
    });
    expect(response.json().id).toBe(canonical.id);
    expect(database.findUser).toHaveBeenCalledWith({
      where: {
        displayName: { equals: "demoauthor", mode: "insensitive" },
        disabledAt: null,
        email: { not: null },
        passwordHash: { not: null },
      },
      take: 2,
    });
    await app.close();
  });

  it.each([
    { users: [] },
    { users: [demoreviewer, { ...demoreviewer, id: "another-demoreviewer" }] },
  ])("refuses missing or ambiguous accounts", async ({ users }) => {
    database.findUser.mockResolvedValue(users);
    const app = await devApp();
    expect(
      (await app.inject("/api/v1/auth/dev/users")).json().users[0].id,
    ).toBeNull();
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/dev/switch",
          payload: { user: "demoreviewer" },
        })
      ).statusCode,
    ).toBe(409);
    expect(database.createSession).not.toHaveBeenCalled();
    await app.close();
  });

  it("rejects arbitrary accounts and spoofed loopback forwarded headers", async () => {
    const app = await devApp();
    const invalid = await app.inject({
      method: "POST",
      url: "/api/v1/auth/dev/switch",
      payload: { user: "demoreader" },
    });
    expect(invalid.statusCode).toBe(400);
    for (const method of ["GET", "POST"] as const) {
      const remote = await app.inject({
        method,
        url: `/api/v1/auth/dev/${method === "GET" ? "users" : "switch"}`,
        remoteAddress: "192.0.2.1",
        headers: { "x-forwarded-for": "127.0.0.1" },
        ...(method === "POST" ? { payload: { user: "demoreviewer" } } : {}),
      });
      expect(remote.statusCode).toBe(404);
    }
    const crossSite = await app.inject({
      method: "POST",
      url: "/api/v1/auth/dev/switch",
      headers: { origin: "https://evil.example" },
      payload: { user: "demoreviewer" },
    });
    expect(crossSite.statusCode).toBe(403);
    expect(database.createSession).not.toHaveBeenCalled();
    await app.close();
  });
});
