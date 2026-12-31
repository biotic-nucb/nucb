import type { FastifyInstance } from "fastify";
import { Type } from "@sinclair/typebox";
import { viewerCatalog, getViewer } from "@nucb/viewers";
import { prisma } from "@nucb/database";
import { collectViewerBindings, parseMystSource } from "@nucb/myst";
import {
  contentHash,
  documentPatchCodec,
  type StoredPatch,
} from "../documents/history.js";
import { fail } from "../../auth/principal.js";
import { describeViewer, viewerDirectory } from "./service.js";
const params = Type.Object({
  viewer: Type.String({ pattern: "^[a-z][a-z0-9-]*$" }),
  installation: Type.Integer({ minimum: 1 }),
});
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
export async function viewerRoutes(app: FastifyInstance) {
  app.get(
    "/viewers",
    {
      schema: {
        querystring: Type.Object({
          format: Type.Optional(Type.String({ maxLength: 30 })),
          query: Type.Optional(Type.String({ maxLength: 200 })),
          status: Type.Optional(
            Type.Union([
              Type.Literal("active"),
              Type.Literal("deprecated"),
              Type.Literal("disabled"),
              Type.Literal("all"),
            ]),
          ),
        }),
      },
    },
    async (request) => {
      const q = request.query as {
        format?: string;
        query?: string;
        status?: "active" | "deprecated" | "disabled" | "all";
      };
      return viewerDirectory({
        ...q,
        status:
          q.status === "all"
            ? ["active", "deprecated", "disabled"]
            : q.status
              ? [q.status]
              : undefined,
      });
    },
  );
  app.get("/viewers/catalog", async () => viewerCatalog);
  app.get(
    "/viewers/:viewer/:installation",
    { schema: { params } },
    async (request) => {
      const p = request.params as { viewer: string; installation: number };
      return describeViewer(p.viewer, p.installation);
    },
  );
  for (const raw of [true, false])
    app.get(
      `/viewers/:viewer/:installation/guide${raw ? ".md" : ""}`,
      { schema: { params } },
      async (request, reply) => {
        const p = request.params as { viewer: string; installation: number };
        const guide = getViewer(
          `${p.viewer}@${p.installation}`,
        )?.release.documentation.find((doc) => doc.content)?.content;
        if (!guide)
          throw fail("VIEWER_NOT_FOUND", "Unknown viewer guide.", 404);
        return raw
          ? reply.type("text/markdown; charset=utf-8").send(guide)
          : reply
              .type("text/html; charset=utf-8")
              .send(
                `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escape(p.viewer)} installation ${p.installation}</title><main><pre style="white-space:pre-wrap;max-width:80ch;margin:2rem auto;font:1rem/1.6 system-ui">${escape(guide)}</pre></main></html>`,
              );
      },
    );
  // Only published, non-deleted documents and their retained history are scanned.
  // No drafts, saved edits, or proposals are exposed by this public report.
  app.get(
    "/viewers/:viewer/:installation/usage",
    {
      schema: {
        params,
        querystring: Type.Object({
          cursor: Type.Optional(Type.String({ maxLength: 30 })),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
        }),
      },
    },
    async (request) => {
      const p = request.params as { viewer: string; installation: number };
      describeViewer(p.viewer, p.installation);
      const q = request.query as { cursor?: string; limit?: number };
      const rows = await prisma.document.findMany({
        where: {
          deletedAt: null,
          isPublic: true,
          currentRevisionNumber: { gte: 1 },
          ...(q.cursor ? { id: { gt: q.cursor } } : {}),
        },
        orderBy: { id: "asc" },
        take: (q.limit ?? 50) + 1,
        include: { revisions: { orderBy: { revisionNumber: "asc" } } },
      });
      const page = rows.slice(0, q.limit ?? 50);
      const ref = `${p.viewer}@${p.installation}`;
      const count = (text: string) =>
        collectViewerBindings(parseMystSource(text).tree).filter(
          (v) => v.binding.ref === ref,
        ).length;
      const items = page.flatMap((doc) => {
        let content = "";
        let historicalReferences = 0;
        for (const revision of doc.revisions) {
          if (contentHash(content) !== revision.parentContentSha256)
            throw new Error("Invalid document history hash");
          content = documentPatchCodec.applyForward(
            content,
            revision.patch as unknown as StoredPatch,
          );
          if (contentHash(content) !== revision.contentSha256)
            throw new Error("Invalid document history hash");
          if (revision.revisionNumber < doc.currentRevisionNumber)
            historicalReferences += count(content);
        }
        const currentReferences = count(doc.contentMyst);
        return currentReferences || historicalReferences
          ? [
              {
                docGuid: doc.id,
                title: doc.title,
                version: doc.currentRevisionNumber,
                currentReferences,
                historicalReferences,
              },
            ]
          : [];
      });
      return {
        ref,
        items,
        nextCursor: rows.length > page.length ? page.at(-1)?.id : null,
        scannedDocuments: page.length,
      };
    },
  );
}
