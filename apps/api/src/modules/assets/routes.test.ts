import { createHash } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASSET_UPLOAD_LIMITS } from "@nucb/contracts";
import { prisma } from "@nucb/database";
import { attachWebIdentity } from "../../auth/principal.js";
import { protocolRoutes } from "../protocol/routes.js";
import { assetRoutes } from "./routes.js";
import { MemoryAssetStore, setAssetStoreForTests } from "./store.js";

const userId = "00000000-0000-4000-8000-000000000001";

describe("arbitrary file attachments over HTTP", () => {
  let app: FastifyInstance;
  let stored: Record<string, unknown>;

  beforeEach(async () => {
    stored = {};
    vi.spyOn(prisma, "$queryRaw").mockResolvedValue([]);
    setAssetStoreForTests(new MemoryAssetStore());
    vi.spyOn(prisma.documentOwner, "findUnique").mockResolvedValue({
      userId,
    } as never);
    vi.spyOn(prisma.user, "upsert").mockResolvedValue({ id: userId } as never);
    vi.spyOn(prisma.asset, "create").mockImplementation(({ data }) => {
      stored = { ...data, references: [] };
      return Promise.resolve(stored) as never;
    });
    vi.spyOn(prisma.asset, "update").mockImplementation(({ data }) => {
      stored = { ...stored, ...data };
      return Promise.resolve(stored) as never;
    });
    vi.spyOn(prisma.asset, "findFirst").mockImplementation(
      () => Promise.resolve(stored.id ? stored : null) as never,
    );
    vi.spyOn(prisma.asset, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.document, "findFirst").mockResolvedValue({
      createdBy: userId,
    } as never);
    const expiresAt = new Date(Date.now() + 60_000);
    vi.spyOn(prisma.draft, "findUnique").mockResolvedValue({
      id: "draft_A7KRM3V9WX",
      assignedTo: userId,
      assignee: { displayName: "test" },
      status: "in_progress",
      expiresAt,
      bearerExpiresAt: expiresAt,
      bearerHash: createHash("sha256")
        .update(`draftsec_${"a".repeat(43)}`)
        .digest("hex"),
      targets: [],
      stagedAssets: [],
      mcpClientGrant: { revokedAt: null, expiresAt },
    } as never);
    vi.spyOn(prisma.draft, "findFirst").mockResolvedValue({
      id: "draft_A7KRM3V9WX",
    } as never);
    app = Fastify();
    app.addHook("onRequest", async (request) => {
      attachWebIdentity(request, {
        userId,
        displayName: "test",
        channel: "web",
        scopes: new Set(),
        email: "test@example.com",
        emailVerified: true,
        sessionId: "test",
      });
    });
    await app.register(multipart, {
      limits: { fileSize: ASSET_UPLOAD_LIMITS.fileBytes },
      throwFileSizeLimit: false,
    });
    await app.register(assetRoutes);
    await app.register(protocolRoutes, { prefix: "/protocol" });
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
    setAssetStoreForTests();
  });

  function upload(
    filename: string,
    bytes: Buffer,
    mediaType = "application/octet-stream",
    url = "/assets",
  ) {
    const boundary = "attachment-test-boundary";
    return app.inject({
      method: "POST",
      url,
      headers: {
        "content-type": `multipart/form-data; boundary=${boundary}`,
        authorization: `Bearer draftsec_${"a".repeat(43)}`,
      },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mediaType}\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
  }

  it("stores GenBank bytes and returns a working download link without an image preview", async () => {
    const bytes = Buffer.from(
      "LOCUS       sequence\nORIGIN\n        1 acgt\n//\n",
    );
    const uploaded = await upload(
      "sequence.gb",
      bytes,
      "chemical/seq-na-genbank",
    );
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    const asset = uploaded.json();
    expect(asset).toMatchObject({
      filename: "sequence.gb",
      mediaType: "application/octet-stream",
      byteSize: bytes.length,
      width: null,
      height: null,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      imageMyst: `[Download sequence.gb](${asset.sourcePath})`,
    });
    expect(asset.figureMyst).toBeUndefined();
    expect(stored.previewObjectKey).toBeUndefined();
    const response = await app.inject({ url: `/assets/${asset.id}/content` });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers["content-type"]).toBe("application/octet-stream");
    expect(response.headers["content-disposition"]).toBe(
      'attachment; filename="sequence.gb"',
    );
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.rawPayload).toEqual(bytes);
  });

  it("accepts a file at the limit and rejects a multipart file one byte above it", async () => {
    const accepted = await upload(
      "sequence.gb",
      Buffer.alloc(ASSET_UPLOAD_LIMITS.fileBytes),
    );
    expect(accepted.statusCode, accepted.body).toBe(201);
    expect(accepted.json().byteSize).toBe(ASSET_UPLOAD_LIMITS.fileBytes);
    const rejected = await upload(
      "sequence.gb",
      Buffer.alloc(ASSET_UPLOAD_LIMITS.fileBytes + 1),
    );
    expect(rejected.statusCode, rejected.body).toBe(413);
    expect(rejected.json().code).toBe("ASSET_TOO_LARGE");
  });

  it.each([
    "/protocol/documents/doc_A7KRM3V9WX/assets",
    "/protocol/drafts/draft_A7KRM3V9WX/assets",
  ])(
    "accepts GenBank files through %s and enforces the same size limit",
    async (url) => {
      const bytes = Buffer.alloc(ASSET_UPLOAD_LIMITS.fileBytes, "A");
      const uploaded = await upload(
        "sequence.gb",
        bytes,
        "application/octet-stream",
        url,
      );
      expect(uploaded.statusCode, uploaded.body).toBe(201);
      expect(uploaded.json()).toMatchObject({
        mediaType: "application/octet-stream",
        byteSize: bytes.length,
      });
      expect(stored.canonicalName).toMatch(
        /^asset_[A-Z1-9]{10}_[A-Z2-7]{12}\.gb$/,
      );
      const downloaded = await app.inject({
        url: `/protocol/assets/${stored.canonicalName}`,
      });
      expect(downloaded.statusCode, downloaded.body).toBe(200);
      expect(downloaded.headers["content-disposition"]).toBe(
        'attachment; filename="sequence.gb"',
      );
      expect(downloaded.rawPayload.equals(bytes)).toBe(true);
      const rejected = await upload(
        "too-large.gb",
        Buffer.alloc(ASSET_UPLOAD_LIMITS.fileBytes + 1),
        "application/octet-stream",
        url,
      );
      expect(rejected.statusCode, rejected.body).toBe(413);
      expect(rejected.json().code).toBe("ASSET_TOO_LARGE");
    },
  );

  it("continues to generate previews for real PNG files even without an image MIME label", async () => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    const response = await upload("plot.png", png);
    expect(response.statusCode, response.body).toBe(201);
    expect(response.json()).toMatchObject({
      mediaType: "image/png",
      width: 1,
      height: 1,
    });
    const preview = await app.inject({
      url: `/assets/${response.json().id}/preview`,
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.headers["content-type"]).toBe("image/webp");
  });
});
