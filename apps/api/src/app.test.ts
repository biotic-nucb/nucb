import { beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  findDocument: vi.fn(),
  findSession: vi.fn(),
  backupDeleteMany: vi.fn(),
  backupCreate: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock("@nucb/database", () => ({
  DOCUMENT_GUID_PATTERN:
    "^doc_[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$",
  DOCUMENT_AUTHORING_GUIDE_ID: "doc_A7KRM3V9WX",
  DOCUMENT_TYPE_GUIDE_IDS: {
    component: "doc_C8VQN2S4WY",
    component_summary: "doc_S9FTR3K6NW",
    protocol: "doc_P7RDM4X9KA",
    definition: "doc_F5NKM8R2XA",
    guide: "doc_G3TYW8N2QC",
    document_spec: "doc_D6MZK5V7RH",
  },
  prisma: {
    $queryRaw: database.queryRaw,
    $transaction: database.transaction,
    document: {
      findFirst: database.findDocument,
      findUnique: database.findDocument,
    },
    webSession: { findUnique: database.findSession },
    backupSentinel: {
      deleteMany: database.backupDeleteMany,
      create: database.backupCreate,
    },
  },
}));

import { buildApp } from "./app.js";

describe("application health boundary", () => {
  beforeEach(() => {
    database.queryRaw.mockResolvedValue([{ "?column?": 1 }]);
    database.findDocument.mockReset();
    database.findSession.mockReset();
    database.findSession.mockResolvedValue(null);
    database.backupDeleteMany.mockReset();
    database.backupCreate.mockReset();
    database.transaction.mockReset();
    database.transaction.mockImplementation(async (callback) =>
      callback({
        backupSentinel: {
          deleteMany: database.backupDeleteMany,
          create: database.backupCreate,
        },
      }),
    );
  });

  it("requires authentication for the application API", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/documents/doc_C8VQN2S4WY",
    });
    await app.close();

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      code: "AUTHENTICATION_REQUIRED",
      title: "Sign in to continue",
      detail: "Sign in to continue",
    });
    expect(response.body).not.toContain("prisma");
  });

  it("keeps backup sentinels private and returns only a committed insertion", async () => {
    const oldToken = process.env.BACKUP_SENTINEL_TOKEN;
    process.env.BACKUP_SENTINEL_TOKEN = "test-backup-token";
    const id = "5d6ff8b7-3820-497c-bcd3-69696cf79dc5";
    const value = "a".repeat(64);
    database.backupCreate.mockResolvedValue({ id, value });
    const app = buildApp();
    const denied = await app.inject({
      method: "POST",
      url: "/internal/backup-sentinels",
      payload: { id, value },
    });
    const accepted = await app.inject({
      method: "POST",
      url: "/internal/backup-sentinels",
      headers: { "x-nucb-backup-token": "test-backup-token" },
      payload: { id, value },
    });
    await app.close();
    if (oldToken === undefined) delete process.env.BACKUP_SENTINEL_TOKEN;
    else process.env.BACKUP_SENTINEL_TOKEN = oldToken;

    expect(denied.statusCode).toBe(403);
    expect(accepted.statusCode).toBe(201);
    expect(accepted.json()).toEqual({ id, value });
    expect(database.backupDeleteMany).toHaveBeenCalledOnce();
    expect(database.backupCreate).toHaveBeenCalledWith({ data: { id, value } });
  });

  it("rejects a duplicate backup sentinel instead of treating it as success", async () => {
    const oldToken = process.env.BACKUP_SENTINEL_TOKEN;
    process.env.BACKUP_SENTINEL_TOKEN = "test-backup-token";
    database.backupCreate.mockRejectedValue(
      Object.assign(new Error("unique"), { code: "P2002" }),
    );
    const app = buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/internal/backup-sentinels",
      headers: { "x-nucb-backup-token": "test-backup-token" },
      payload: {
        id: "5d6ff8b7-3820-497c-bcd3-69696cf79dc5",
        value: "b".repeat(64),
      },
    });
    await app.close();
    if (oldToken === undefined) delete process.env.BACKUP_SENTINEL_TOKEN;
    else process.env.BACKUP_SENTINEL_TOKEN = oldToken;

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: "ALREADY_EXISTS" });
  });

  it("does not expose Prisma query details for missing records", async () => {
    const app = buildApp();
    app.get("/test/missing-record", async () => {
      throw Object.assign(
        new Error("Invalid `prisma.document.findFirstOrThrow()` invocation"),
        { code: "P2025" },
      );
    });
    const response = await app.inject({
      method: "GET",
      url: "/test/missing-record",
    });
    await app.close();

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({
      code: "NOT_FOUND",
      title: "Requested record not found",
      detail: "Requested record not found",
    });
    expect(response.body).not.toContain("prisma");
  });

  it("serves raw current Markdown publicly without a JSON envelope", async () => {
    const contentMyst = "# Public protocol\n";
    const sha256 =
      "43e47942453e037f234475ae0fc5d41ec655ea346c30d0f7a6fc025b9799d8ca";
    database.findDocument.mockResolvedValueOnce({
      id: "doc_C8VQN2S4WY",
      title: "Public protocol",
      contentMyst,
      contentSha256: sha256,
      currentRevisionNumber: 1,
      deletedAt: null,
      createdAt: new Date("2026-09-14T00:00:00Z"),
      updatedAt: new Date("2026-09-14T00:00:00Z"),
    });
    const app = buildApp();
    const response = await app.inject({
      method: "GET",
      url: "/documents/doc_C8VQN2S4WY.md",
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/markdown");
    expect(response.body).toBe(contentMyst);
  });

  it("returns Gone for a deleted Document's current content", async () => {
    database.findDocument.mockResolvedValueOnce({
      id: "doc_C8VQN2S4WY",
      currentRevisionNumber: 2,
      deletedAt: new Date(),
    });
    const app = buildApp();
    const response = await app.inject({
      method: "GET",
      url: "/documents/doc_C8VQN2S4WY.md",
    });
    await app.close();

    expect(response.statusCode).toBe(410);
    expect(response.json()).toMatchObject({ code: "DOCUMENT_DELETED" });
  });

  it("returns a request id for live requests", async () => {
    const app = buildApp();
    const response = await app.inject({ method: "GET", url: "/health/live" });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.headers["x-request-id"]).toBeTruthy();
    expect(response.json()).toEqual({ status: "ok" });
  });

  it("returns ready when the database is available", async () => {
    const app = buildApp();
    const response = await app.inject({ method: "GET", url: "/health/ready" });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });

  it("allows browser preflight for document updates", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "OPTIONS",
      url: "/api/v1/documents/C8VQN2S4WY",
      headers: {
        origin: "http://localhost:5183",
        "access-control-request-method": "PATCH",
      },
    });
    await app.close();

    expect(response.statusCode).toBe(204);
    expect(response.headers["access-control-allow-methods"]).toContain("PATCH");
  });

  it("rejects state-changing browser requests from another origin", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin: "https://attacker.example" },
      payload: { email: "person@example.com", password: "password" },
    });
    await app.close();

    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe("CROSS_SITE_REQUEST");
  });

  it("lets the OAuth authorize route validate its own CSRF token", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/oauth/authorize",
      headers: {
        origin: "null",
        "sec-fetch-site": "cross-site",
        cookie: "nucb_session=existing-session",
      },
      payload: {},
    });
    await app.close();

    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe("invalid_request");
  });

  it("requires a bearer token at the MCP boundary", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        "content-type": "application/json",
        "x-nucb-user": "demoauthor",
      },
      payload: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    });
    await app.close();

    expect(response.statusCode).toBe(401);
    expect(response.headers["www-authenticate"]).toContain(
      "resource_metadata=",
    );
    expect(response.json()).toEqual({ error: "invalid_token" });
  });

  it("publishes MCP protected-resource and authorization metadata", async () => {
    const app = buildApp();
    const [resource, authorization] = await Promise.all([
      app.inject({
        method: "GET",
        url: "/.well-known/oauth-protected-resource/mcp",
      }),
      app.inject({
        method: "GET",
        url: "/.well-known/oauth-authorization-server",
      }),
    ]);
    await app.close();

    expect(resource.statusCode).toBe(200);
    expect(resource.json()).toMatchObject({
      resource: "http://localhost:3000/mcp",
      authorization_servers: ["http://localhost:3000"],
    });
    expect(authorization.json()).toMatchObject({
      issuer: "http://localhost:3000",
      code_challenge_methods_supported: ["S256"],
    });
  });
});
