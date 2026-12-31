import {
  workspaceRoutes,
  workspaceManagementRoutes,
} from "./modules/workspace/routes.js";
import { workspaceOrigin } from "./modules/workspace/access.js";
import { viewerRoutes } from "./modules/viewers/routes.js";
import { homeRoutes } from "./modules/home/routes.js";
import { userGroupRoutes } from "./modules/groups/routes.js";
import { problemReportRoutes } from "./modules/problems/routes.js";
import cors from "@fastify/cors";
import formbody from "@fastify/formbody";
import multipart from "@fastify/multipart";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import Fastify, { type FastifyError } from "fastify";
import { prisma } from "@nucb/database";
import { ownershipRoutes } from "./modules/documents/ownership-routes.js";
import { requireReadableDocument } from "./modules/documents/visibility.js";
import { documentRoutes } from "./modules/documents/routes.js";
import { savedEditRoutes } from "./modules/documents/saved-edits.js";
import { commentRoutes } from "./modules/comments/routes.js";
import { proposalRoutes } from "./modules/documents/proposals.js";
import { draftOwnerRoutes } from "./modules/editorial/draft-owners.js";
import { editorialRoutes } from "./modules/editorial/routes.js";
import { oauthRoutes } from "./modules/oauth/routes.js";
import { mcpRoutes } from "./modules/mcp/routes.js";
import { assetRoutes } from "./modules/assets/routes.js";
import { ASSET_LIMITS } from "./modules/assets/constants.js";
import { protocolRoutes } from "./modules/protocol/routes.js";
import { authRoutes } from "./auth/routes.js";
import { devUserRoutes, devUserSwitchingEnabled } from "./auth/dev-users.js";
import { backupSentinelRoutes } from "./modules/backup-sentinels/routes.js";
import { authenticateWebRequest, rawSessionToken } from "./auth/session.js";
import { fail, webPrincipal } from "./auth/principal.js";

type ApplicationError = FastifyError & {
  documentId?: string;
  diagnostics?: unknown[];
  supportProfile?: string;
  currentVersion?: number;
  baseRevision?: number;
  currentRevision?: number;
  autoMergedContentMyst?: string;
  conflicts?: unknown[];
  collisions?: unknown[];
  retryable?: boolean;
  retryAfter?: number;
  nextAction?: string;
  missingTargets?: unknown[];
  sourcePath?: string;
  missingAssetReference?: string;
  assetUploadUrl?: string;
  previewUrl?: string;
  reviewStatus?: string;
  currentEtag?: string;
  sourceUrl?: string;
  baseSourceUrl?: string;
  lastEditor?: string;
  publishedVersion?: number;
};

function normalizeError(error: ApplicationError) {
  if (error.code === "P2025")
    return {
      status: 404,
      code: "NOT_FOUND",
      message: "Requested record not found",
    };
  if (error.code === "P2002")
    return {
      status: 409,
      code: "ALREADY_EXISTS",
      message: "That record already exists",
    };
  if (error.code === "P2003") return { status: 400, code: "INVALID_REFERENCE" };
  return {
    status: error.statusCode ?? 500,
    code: error.code ?? "INTERNAL_ERROR",
  };
}

// Production serves the web app and the API from one origin and sets only
// API_PUBLIC_URL; WEB_ORIGIN is for split local development.
const webOrigin = () =>
  new URL(
    process.env.WEB_ORIGIN ??
      process.env.API_PUBLIC_URL ??
      "http://localhost:5183",
  ).origin;

export function buildApp() {
  const isolatedWorkspace = new URL(workspaceOrigin());
  const app = Fastify({
    logger: {
      redact: [
        "req.headers.authorization",
        "req.headers.cookie",
        "res.headers.set-cookie",
      ],
    },
    genReqId: () => crypto.randomUUID(),
    trustProxy: process.env.TRUST_PROXY === "true",
  });

  app.register(cors, {
    origin: [webOrigin(), isolatedWorkspace.origin],
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "content-type",
      "authorization",
      "mcp-protocol-version",
      "mcp-session-id",
      "if-match",
    ],
    exposedHeaders: [
      "etag",
      "digest",
      "content-length",
      "x-request-id",
      "x-draft-workspace-revision",
      "x-draft-document-revision",
    ],
  });
  app.addHook("preValidation", async (request) => {
    if (!request.url.includes("/comments") && !request.url.endsWith("/drafts"))
      return;
    const forbidden = new Set([
      "origin",
      "sourceCommentId",
      "commentPolicy",
      "propagationPolicy",
      "createdBy",
      "author",
      "authorId",
      "commentEditorId",
      "dispositionChangedBy",
      "dispositionChangedAt",
      "createdAt",
      "baselineBody",
      "baselineDisposition",
      "sourceRowVersion",
      "sourceDocumentRevision",
      "forkedAt",
      "draftOriginId",
      "sourceHistory",
      "viaDraftLink",
      "editorProvenance",
      "workspace",
      "grantId",
      "sessionId",
      "disposition",
    ]);
    const check = (body: unknown): void => {
      if (!body || typeof body !== "object") return;
      for (const [key, value] of Object.entries(body)) {
        if (forbidden.has(key))
          throw fail(
            "COMMENT_PROVENANCE_FORBIDDEN",
            "Comment provenance, authorship and state are server-controlled",
            400,
          );
        if (key === "targets" && Array.isArray(value)) value.forEach(check);
      }
    };
    check(request.body);
  });
  app.register(formbody);
  app.addContentTypeParser(
    [
      "text/markdown",
      "application/octet-stream",
      "application/pdf",
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/svg+xml",
    ],
    { parseAs: "buffer" },
    (_request, body, done) => done(null, body),
  );
  app.register(multipart, {
    limits: {
      fileSize: ASSET_LIMITS.fileBytes,
      files: 1,
      fields: 4,
      parts: 5,
    },
    throwFileSizeLimit: false,
  });
  app.register(swagger, {
    openapi: { info: { title: "NucleusB API", version: "0.1.0" } },
  });
  app.register(swaggerUi, { routePrefix: "/docs" });

  app.addHook("onRequest", async (request, reply) => {
    const workspaceHost = request.headers.host === isolatedWorkspace.host;
    const workspaceSource = request.headers.origin === isolatedWorkspace.origin;
    const workspacePath = request.url.startsWith("/api/v1/workspace/");
    if (workspaceHost || workspaceSource) {
      if (!workspacePath && !request.url.startsWith("/api/v1/viewers"))
        throw fail(
          "WORKSPACE_ROUTE_FORBIDDEN",
          "This operation is unavailable in the draft workspace",
          403,
        );
    }
    if (workspacePath) {
      reply.header("cache-control", "private, no-store");
      return;
    }
    if (!workspaceHost && !workspaceSource)
      await authenticateWebRequest(request);
  });
  app.addHook("preHandler", async (request) => {
    if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
    if (
      request.method === "POST" &&
      request.routeOptions.url === "/oauth/authorize"
    )
      return;
    const origin = request.headers.origin;
    if (request.url.startsWith("/api/v1/workspace/")) return;
    const allowedOrigins = new Set(
      [
        webOrigin(),
        process.env.API_PUBLIC_URL ??
          `http://localhost:${process.env.PORT ?? 3000}`,
      ].map((value) => new URL(value).origin),
    );
    if (origin) {
      if (!allowedOrigins.has(origin))
        throw fail("CROSS_SITE_REQUEST", "Cross-site request rejected", 403);
      return;
    }
    if (
      rawSessionToken(request) &&
      request.headers["sec-fetch-site"] === "cross-site"
    )
      throw fail("CROSS_SITE_REQUEST", "Cross-site request rejected", 403);
  });

  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("x-frame-options", "DENY");
  });

  app.setErrorHandler((rawError, request, reply) => {
    const error = rawError as ApplicationError;
    const { status, code, message } = normalizeError(error);
    if (error.retryAfter) reply.header("retry-after", error.retryAfter);
    if (status >= 500) request.log.error({ err: error }, "request failed");
    const publicMessage = message ?? error.message;
    const title = status >= 500 ? "Internal server error" : publicMessage;

    if (request.url.startsWith("/oauth/") && status < 500) {
      const oauthCode =
        code === "FST_ERR_VALIDATION" || code === "INVALID_REDIRECT_URI"
          ? "invalid_request"
          : code.toLowerCase();
      return reply
        .code(status)
        .type("application/json")
        .header("cache-control", "no-store")
        .send({ error: oauthCode, error_description: error.message });
    }

    reply
      .code(status)
      .type("application/problem+json")
      .send({
        type: `https://nucb.local/problems/${code.toLowerCase()}`,
        title,
        status,
        detail: status >= 500 ? undefined : publicMessage,
        code,
        diagnostics: error.diagnostics,
        supportProfile: error.supportProfile,
        retryable: error.retryable ?? status >= 500,
        requestId: request.id,
        currentVersion: error.currentVersion,
        baseRevision: error.baseRevision,
        currentRevision: error.currentRevision,
        autoMergedContentMyst: error.autoMergedContentMyst,
        conflicts: error.conflicts,
        collisions: error.collisions,
        nextAction: error.nextAction,
        missingTargets: error.missingTargets,
        sourcePath: error.sourcePath,
        missingAssetReference: error.missingAssetReference,
        assetUploadUrl: error.assetUploadUrl,
        previewUrl: error.previewUrl,
        reviewStatus: error.reviewStatus,
        currentEtag: error.currentEtag,
        sourceUrl: error.sourceUrl,
        baseSourceUrl: error.baseSourceUrl,
        lastEditor: error.lastEditor,
        publishedVersion: error.publishedVersion,
        documentId: error.documentId,
      });
  });

  app.get("/health/live", async () => ({ status: "ok" }));
  app.get("/health/ready", async () => {
    await prisma.$queryRaw`SELECT 1`;
    return { status: "ok" };
  });
  app.get("/api/v1/openapi.json", async () => app.swagger());
  // This is deliberately outside the public API namespace and is not proxied
  // by Caddy. Authorization also checks the raw container-local socket.
  app.register(backupSentinelRoutes);
  app.register(authRoutes, { prefix: "/api/v1/auth" });
  if (devUserSwitchingEnabled())
    app.register(devUserRoutes, { prefix: "/api/v1/auth/dev" });
  app.register(
    async (api) => {
      api.addHook("preHandler", async (request, reply) => {
        const url = request.routeOptions.url;
        if (!url || !/^\/api\/v1\/documents\/:id(?:\/|$)/.test(url)) return;
        reply.header("cache-control", "private, no-store");
        const { id } = request.params as { id: string };
        // The document GET filters in its own query. All nested routes share this gate.
        if (
          url === "/api/v1/documents/:id" &&
          ["GET", "HEAD"].includes(request.method)
        )
          return;
        await requireReadableDocument(id, webPrincipal(request).userId);
      });
      api.register(documentRoutes);
      api.register(ownershipRoutes);
      api.register(homeRoutes);
      api.register(userGroupRoutes);
      api.register(problemReportRoutes);
      api.register(savedEditRoutes);
      api.register(commentRoutes);
      api.register(proposalRoutes);
      api.register(editorialRoutes);
      api.register(draftOwnerRoutes);
      api.register(workspaceManagementRoutes);
      api.register(workspaceRoutes, { prefix: "/workspace" });
      api.register(assetRoutes);
      api.register(viewerRoutes);
    },
    { prefix: "/api/v1" },
  );
  app.register(oauthRoutes);
  app.register(mcpRoutes);
  app.register(protocolRoutes);

  return app;
}
