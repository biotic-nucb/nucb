import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import { AssetId, AssetMetadata, DocumentId } from "@nucb/contracts";
import { prisma } from "@nucb/database";
import { webPrincipal, fail } from "../../auth/principal.js";
import { assetStore } from "./store.js";
import { ASSET_LIMITS } from "./constants.js";
import {
  assetContentDisposition,
  completeMcpAssetUpload,
  documentAssetManifest,
  ingestAsset,
  loadAuthorizedAsset,
  presentAsset,
} from "./service.js";

const AssetParams = Type.Object({ assetId: AssetId });
const DocumentParams = Type.Object({ id: DocumentId });
type AssetParamsData = Static<typeof AssetParams>;

function etag(hash: string) {
  return `"sha256-${hash}"`;
}
export async function assetRoutes(app: FastifyInstance) {
  app.addHook("onSend", async (_request, reply) => {
    reply.header("cache-control", "private, no-store");
  });
  app.post(
    "/assets",
    { config: { rawBody: false } },
    async (request, reply) => {
      const principal = webPrincipal(request);
      const upload = await request.file({
        limits: { fileSize: ASSET_LIMITS.fileBytes, files: 1, fields: 4 },
      });
      if (!upload) throw fail("ASSET_INVALID", "A file is required", 400);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of upload.file) {
        size += chunk.length;
        if (size > ASSET_LIMITS.fileBytes)
          throw fail(
            "ASSET_TOO_LARGE",
            "The uploaded file exceeds the byte limit",
            413,
          );
        chunks.push(chunk);
      }
      if (upload.file.truncated)
        throw fail(
          "ASSET_TOO_LARGE",
          "The uploaded file exceeds the byte limit",
          413,
        );
      const fields = upload.fields as Record<string, { value?: unknown }>;
      const stagingDocumentId =
        typeof fields.stagingDocumentId?.value === "string"
          ? fields.stagingDocumentId.value
          : undefined;
      const metadata = await ingestAsset({
        principal,
        filename: upload.filename,
        declaredMediaType: upload.mimetype,
        bytes: Buffer.concat(chunks),
        stagingDocumentId,
      });
      request.log.info(
        {
          assetId: metadata.id,
          userId: principal.userId,
          byteSize: metadata.byteSize,
          mediaType: metadata.mediaType,
        },
        "asset upload completed",
      );
      return reply.code(201).send(metadata);
    },
  );

  app.post<{ Params: AssetParamsData }>(
    "/assets/:assetId/mcp-upload",
    async (request, reply) => {
      const authorization = request.headers.authorization;
      const token =
        typeof authorization === "string"
          ? /^Bearer ([A-Za-z0-9_-]{40,100})$/.exec(authorization)?.[1]
          : undefined;
      if (!token)
        throw fail(
          "ASSET_UPLOAD_CAPABILITY_INVALID",
          "A valid asset upload capability is required",
          401,
        );
      if (
        typeof request.headers["content-type"] !== "string" ||
        !request.headers["content-type"]
          .toLocaleLowerCase()
          .startsWith("multipart/form-data;")
      )
        throw fail(
          "BINARY_UPLOAD_REQUIRED",
          "Upload the original file bytes as multipart/form-data field 'file'; JSON and base64 are not accepted",
          415,
        );
      const upload = await request.file({
        limits: {
          fileSize: ASSET_LIMITS.fileBytes,
          files: 1,
          fields: 0,
        },
      });
      if (!upload)
        throw fail(
          "BINARY_UPLOAD_REQUIRED",
          "Upload one original file using multipart field 'file'; base64 and JSON uploads are not accepted",
          400,
        );
      if (upload.fieldname !== "file")
        throw fail(
          "BINARY_UPLOAD_REQUIRED",
          "The raw file must use multipart field 'file'",
          400,
        );
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of upload.file) {
        size += chunk.length;
        if (size > ASSET_LIMITS.fileBytes)
          throw fail(
            "ASSET_TOO_LARGE",
            "The uploaded file exceeds the MCP byte limit",
            413,
          );
        chunks.push(chunk);
      }
      if (upload.file.truncated)
        throw fail(
          "ASSET_TOO_LARGE",
          "The uploaded file exceeds the MCP byte limit",
          413,
        );
      const metadata = await completeMcpAssetUpload({
        assetId: request.params.assetId,
        uploadToken: token,
        bytes: Buffer.concat(chunks),
      });
      request.log.info(
        {
          assetId: metadata.id,
          byteSize: metadata.byteSize,
          mediaType: metadata.mediaType,
        },
        "MCP binary asset upload completed",
      );
      return reply.code(201).header("cache-control", "no-store").send(metadata);
    },
  );

  app.get<{ Params: AssetParamsData }>(
    "/assets/:assetId",
    { schema: { params: AssetParams, response: { 200: AssetMetadata } } },
    async (request) =>
      presentAsset(
        await loadAuthorizedAsset(
          webPrincipal(request),
          request.params.assetId,
        ),
      ),
  );

  const bytes =
    (representation: "original" | "preview") =>
    async (
      request: {
        params: AssetParamsData;
        headers: Record<string, string | string[] | undefined>;
      },
      reply: import("fastify").FastifyReply,
    ) => {
      const principal = webPrincipal(request);
      const asset = await loadAuthorizedAsset(
        principal,
        request.params.assetId,
      );
      const key =
        representation === "preview" ? asset.previewObjectKey : asset.objectKey;
      const hash =
        representation === "preview" ? asset.previewSha256 : asset.sha256;
      const contentType =
        representation === "preview" ? asset.previewMediaType : asset.mediaType;
      if (!key || !hash || !contentType)
        throw fail("ASSET_NOT_READY", "Asset representation is not ready", 409);
      const tag = etag(hash);
      reply
        .header("etag", tag)
        .header("cache-control", "private, no-store")
        .header("x-content-type-options", "nosniff")
        .header(
          "content-disposition",
          representation === "preview"
            ? 'inline; filename="preview.webp"'
            : assetContentDisposition(
                asset.safeFilename,
                asset.originalFilename,
              ),
        );
      if (request.headers["if-none-match"] === tag)
        return reply.code(304).send();
      const object = await assetStore().get(key);
      if (
        object.sha256 !== hash ||
        object.byteSize !==
          (representation === "preview"
            ? asset.previewByteSize
            : asset.byteSize)
      )
        throw fail(
          "ASSET_HASH_MISMATCH",
          "Stored asset integrity check failed",
          500,
        );
      return reply
        .type(contentType)
        .header("content-length", String(object.byteSize))
        .send(Buffer.from(object.bytes));
    };
  app.get<{ Params: AssetParamsData }>(
    "/assets/:assetId/content",
    { schema: { params: AssetParams } },
    bytes("original") as never,
  );
  app.get<{ Params: AssetParamsData }>(
    "/assets/:assetId/preview",
    { schema: { params: AssetParams } },
    bytes("preview") as never,
  );

  app.delete<{ Params: AssetParamsData }>(
    "/assets/:assetId",
    { schema: { params: AssetParams } },
    async (request, reply) => {
      const principal = webPrincipal(request);
      const asset = await prisma.asset.findFirst({
        where: { id: request.params.assetId, createdBy: principal.userId },
        include: { _count: { select: { references: true } } },
      });
      if (!asset) throw fail("ASSET_NOT_FOUND", "Asset not found", 404);
      if (asset._count.references)
        throw fail("ASSET_IN_USE", "Referenced assets cannot be deleted", 409);
      await prisma.asset.delete({ where: { id: asset.id } });
      try {
        if (asset.objectKey) await assetStore().delete(asset.objectKey);
        if (asset.previewObjectKey)
          await assetStore().delete(asset.previewObjectKey);
      } catch {
        throw fail(
          "ASSET_UPLOAD_FAILED",
          "The staged asset was removed but object cleanup must be retried",
          500,
        );
      }
      reply.code(204).send();
    },
  );

  app.get<{ Params: Static<typeof DocumentParams> }>(
    "/documents/:id/assets",
    { schema: { params: DocumentParams } },
    async (request) => {
      webPrincipal(request);
      const document = await prisma.document.findFirst({
        where: { id: request.params.id, deletedAt: null },
      });
      if (!document) throw fail("NOT_FOUND", "Document not found", 404);
      return {
        items: await documentAssetManifest(document.contentMyst, document.id),
      };
    },
  );
}
