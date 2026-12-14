import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import { fail } from "../../auth/principal.js";
import { ASSET_LIMITS } from "../assets/constants.js";
import {
  editorialWorkspaceContext,
  editorialWorkspaceSubmitProposal,
  editorialWorkspaceUploadAsset,
} from "./service.js";

const WorkspaceParams = Type.Object({
  workspaceId: Type.String({ format: "uuid" }),
});
type WorkspaceParamsData = Static<typeof WorkspaceParams>;
const DOCUMENT_BYTE_LIMIT = 2_000_000;

function workspaceToken(authorization: string | undefined) {
  const token = /^Bearer ([A-Za-z0-9_-]{40,100})$/.exec(
    authorization ?? "",
  )?.[1];
  if (!token)
    throw fail(
      "EDITORIAL_WORKSPACE_INVALID",
      "A valid editorial workspace capability is required",
      401,
    );
  return token;
}

function requireMultipart(contentType: string | undefined) {
  if (!contentType?.toLocaleLowerCase().startsWith("multipart/form-data;"))
    throw fail(
      "BINARY_UPLOAD_REQUIRED",
      "Use multipart/form-data with local files; JSON, base64, and inline document payloads are not accepted",
      415,
    );
}

const webOrigin = () =>
  process.env.WEB_ORIGIN ??
  process.env.API_PUBLIC_URL ??
  "http://localhost:5183";

export async function editorialWorkspaceRoutes(app: FastifyInstance) {
  app.get<{ Params: WorkspaceParamsData }>(
    "/editorial-workspaces/:workspaceId/context",
    { schema: { params: WorkspaceParams } },
    async (request, reply) => {
      const result = await editorialWorkspaceContext(
        request.params.workspaceId,
        workspaceToken(request.headers.authorization),
      );
      return reply.header("cache-control", "no-store").send(result);
    },
  );

  app.post<{ Params: WorkspaceParamsData }>(
    "/editorial-workspaces/:workspaceId/assets",
    { schema: { params: WorkspaceParams } },
    async (request, reply) => {
      const token = workspaceToken(request.headers.authorization);
      requireMultipart(request.headers["content-type"]);
      const upload = await request.file({
        limits: {
          fileSize: ASSET_LIMITS.fileBytes,
          files: 1,
          fields: 0,
        },
      });
      if (!upload || upload.fieldname !== "file")
        throw fail(
          "BINARY_UPLOAD_REQUIRED",
          "Upload one original file using multipart field 'file'",
          400,
        );
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of upload.file) {
        size += chunk.length;
        if (size > ASSET_LIMITS.fileBytes)
          throw fail(
            "ASSET_TOO_LARGE",
            "The file exceeds the workspace byte limit",
            413,
          );
        chunks.push(chunk);
      }
      if (upload.file.truncated)
        throw fail(
          "ASSET_TOO_LARGE",
          "The file exceeds the workspace byte limit",
          413,
        );
      const result = await editorialWorkspaceUploadAsset(
        request.params.workspaceId,
        token,
        {
          filename: upload.filename,
          mediaType: upload.mimetype,
          bytes: Buffer.concat(chunks),
        },
      );
      request.log.info(
        {
          workspaceId: request.params.workspaceId,
          assetId: result.id,
          byteSize: result.byteSize,
          mediaType: result.mediaType,
        },
        "editorial workspace asset uploaded",
      );
      return reply.code(201).header("cache-control", "no-store").send(result);
    },
  );

  app.post<{ Params: WorkspaceParamsData }>(
    "/editorial-workspaces/:workspaceId/proposal",
    { schema: { params: WorkspaceParams } },
    async (request, reply) => {
      const token = workspaceToken(request.headers.authorization);
      requireMultipart(request.headers["content-type"]);
      let documentBytes: Buffer | undefined;
      let summary: string | undefined;
      for await (const part of request.parts({
        limits: {
          fileSize: DOCUMENT_BYTE_LIMIT,
          files: 1,
          fields: 1,
          parts: 2,
        },
      })) {
        if (part.type === "file") {
          if (part.fieldname !== "document" || documentBytes)
            throw fail(
              "DOCUMENT_UPLOAD_REQUIRED",
              "Upload exactly one local document using multipart field 'document'",
              400,
            );
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of part.file) {
            size += chunk.length;
            if (size > DOCUMENT_BYTE_LIMIT)
              throw fail(
                "PROPOSAL_TOO_LARGE",
                "The proposal document exceeds the byte limit",
                413,
              );
            chunks.push(chunk);
          }
          if (part.file.truncated)
            throw fail(
              "PROPOSAL_TOO_LARGE",
              "The proposal document exceeds the byte limit",
              413,
            );
          documentBytes = Buffer.concat(chunks);
        } else if (part.fieldname === "summary") {
          if (typeof part.value !== "string" || [...part.value].length > 500)
            throw fail("INVALID_SUMMARY", "Proposal summary is invalid", 400);
          summary = part.value;
        } else {
          throw fail(
            "DOCUMENT_UPLOAD_REQUIRED",
            "Only multipart fields 'document' and optional 'summary' are accepted",
            400,
          );
        }
      }
      if (!documentBytes)
        throw fail(
          "DOCUMENT_UPLOAD_REQUIRED",
          "Upload document.md using multipart field 'document'",
          400,
        );
      let contentMyst: string;
      try {
        contentMyst = new TextDecoder("utf-8", { fatal: true }).decode(
          documentBytes,
        );
      } catch {
        throw fail(
          "DOCUMENT_ENCODING_INVALID",
          "The proposal document must be valid UTF-8 text",
          400,
        );
      }
      const result = await editorialWorkspaceSubmitProposal(
        request.params.workspaceId,
        token,
        { contentMyst, summary },
        webOrigin(),
      );
      request.log.info(
        {
          workspaceId: request.params.workspaceId,
          proposalId: result.proposalId,
          draftId: result.draftId,
        },
        "editorial workspace proposal submitted",
      );
      return reply.code(201).header("cache-control", "no-store").send(result);
    },
  );
}
