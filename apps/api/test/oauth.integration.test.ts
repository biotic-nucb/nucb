import { createHash, randomBytes, randomUUID } from "node:crypto";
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
const form = (fields: Record<string, string>) => ({
  "content-type": "application/x-www-form-urlencoded",
  payload: new URLSearchParams(fields).toString(),
});

integration("OAuth refresh-token lifecycle", () => {
  const redirectUri = "https://claude.ai/api/mcp/auth_callback";
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  let app: FastifyInstance;
  let database: typeof import("@nucb/database");
  let userId = "";
  let clientId = "";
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
    const { prisma } = database;
    if (userId) {
      const grants = { grant: { userId } };
      await prisma.oAuthRefreshToken.deleteMany({ where: grants });
      await prisma.oAuthAccessToken.deleteMany({ where: grants });
      await prisma.oAuthAuthorizationCode.deleteMany({ where: { userId } });
      await prisma.mcpClientGrant.deleteMany({ where: { userId } });
    }
    if (clientId)
      await prisma.mcpOAuthClient.deleteMany({ where: { id: clientId } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await app.close();
    await prisma.$disconnect();
  });

  const token = (fields: Record<string, string>) => {
    const { payload, ...headers } = form(fields);
    return app.inject({
      method: "POST",
      url: "/oauth/token",
      headers,
      payload,
    });
  };
  const mcpStatus = async (accessToken: string) =>
    (
      await app.inject({
        method: "POST",
        url: "/mcp",
        headers: {
          authorization: `Bearer ${accessToken}`,
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
        },
        payload: {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "refresh-test", version: "1.0.0" },
          },
        },
      })
    ).statusCode;

  it("rotates refresh tokens and revokes the grant when one is reused", async () => {
    const signup = await app.inject({
      method: "POST",
      url: "/api/v1/auth/signup",
      payload: {
        displayName: "OAuth Refresh User",
        email: `oauth-${randomUUID()}@example.com`,
        password: "correct horse battery staple",
      },
    });
    expect(signup.statusCode, signup.body).toBe(201);
    userId = signup.json().id;
    cookie = String(signup.headers["set-cookie"]).split(";")[0]!;

    const metadata = await app.inject(
      "/.well-known/oauth-authorization-server",
    );
    expect(metadata.json().grant_types_supported).toContain("refresh_token");

    const registration = await app.inject({
      method: "POST",
      url: "/oauth/register",
      payload: { client_name: "Claude", redirect_uris: [redirectUri] },
    });
    expect(registration.statusCode, registration.body).toBe(201);
    clientId = registration.json().client_id;
    expect(registration.json().grant_types).toContain("refresh_token");

    const fields = {
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "refresh-state",
    };
    const consent = await app.inject({
      method: "GET",
      url: `/oauth/authorize?${new URLSearchParams(fields)}`,
      headers: { cookie },
    });
    expect(consent.statusCode, consent.body).toBe(200);
    const csrfToken = /name="csrf_token" value="([^"]+)"/.exec(
      consent.body,
    )![1]!;
    const { payload, ...headers } = form({
      ...fields,
      csrf_token: csrfToken,
      decision: "authorize",
    });
    const approved = await app.inject({
      method: "POST",
      url: "/oauth/authorize",
      headers: { ...headers, cookie },
      payload,
    });
    expect(approved.statusCode, approved.body).toBe(302);
    const code = new URL(approved.headers.location!).searchParams.get("code")!;

    await database.prisma.user.update({
      where: { id: userId },
      data: { disabledAt: new Date() },
    });
    const disabledCode = await token({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    expect(disabledCode.statusCode).toBe(400);
    expect(disabledCode.json().error).toBe("invalid_grant");
    await database.prisma.user.update({
      where: { id: userId },
      data: { disabledAt: null },
    });

    const first = await token({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json().refresh_token).toEqual(expect.any(String));

    const second = await token({
      grant_type: "refresh_token",
      refresh_token: first.json().refresh_token,
      client_id: clientId,
    });
    expect(second.statusCode, second.body).toBe(200);
    expect(second.json()).toMatchObject({
      token_type: "Bearer",
      scope: "drafts:read proposals:create documents:read comments:create",
    });
    expect(second.json().refresh_token).not.toBe(first.json().refresh_token);
    expect(await mcpStatus(second.json().access_token)).toBe(200);
    await database.prisma.user.update({
      where: { id: userId },
      data: { disabledAt: new Date() },
    });
    expect(await mcpStatus(second.json().access_token)).toBe(401);
    const disabledRefresh = await token({
      grant_type: "refresh_token",
      refresh_token: second.json().refresh_token,
      client_id: clientId,
    });
    expect(disabledRefresh.statusCode).toBe(400);
    expect(disabledRefresh.json().error).toBe("invalid_grant");
    await database.prisma.user.update({
      where: { id: userId },
      data: { disabledAt: null },
    });

    const otherClient = await token({
      grant_type: "refresh_token",
      refresh_token: second.json().refresh_token,
      client_id: "nucb_someone-else",
    });
    expect(otherClient.statusCode).toBe(400);
    expect(otherClient.json().error).toBe("invalid_grant");

    const reused = await token({
      grant_type: "refresh_token",
      refresh_token: first.json().refresh_token,
      client_id: clientId,
    });
    expect(reused.statusCode).toBe(400);
    expect(reused.json().error).toBe("invalid_grant");

    const afterReuse = await token({
      grant_type: "refresh_token",
      refresh_token: second.json().refresh_token,
      client_id: clientId,
    });
    expect(afterReuse.statusCode).toBe(400);
    expect(await mcpStatus(second.json().access_token)).toBe(401);
  });
});
