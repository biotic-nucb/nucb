import { hasOwner, ownedBy, ownershipInclude } from "../documents/ownership.js";
import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import { Prisma, prisma } from "@nucb/database";
import {
  DocumentType,
  type WorkSummary,
  type PublicationSummary,
  type DiscussionSummary,
} from "@nucb/contracts";
import { fail, webPrincipal } from "../../auth/principal.js";
import { HIDDEN_STYLE_GUIDE_IDS } from "../documents/type-availability.js";

const Query = Type.Object({
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
  cursor: Type.Optional(Type.String({ maxLength: 1000 })),
  scope: Type.Optional(Type.Union([Type.Literal("all"), Type.Literal("mine")])),
  q: Type.Optional(Type.String({ maxLength: 300 })),
  type: Type.Optional(DocumentType),
  filter: Type.Optional(
    Type.Union([
      Type.Literal("all"),
      Type.Literal("drafts"),
      Type.Literal("saved-edits"),
    ]),
  ),
  order: Type.Optional(
    Type.Union([Type.Literal("recent"), Type.Literal("library")]),
  ),
});
type QueryData = Static<typeof Query>;
type Cursor = { time: string; id: string; priority: number };
function cursor(value?: string): Cursor | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(value, "base64url").toString(),
    ) as Cursor;
    if (
      typeof parsed.id !== "string" ||
      !parsed.id ||
      parsed.id.length > 100 ||
      typeof parsed.time !== "string" ||
      !Number.isFinite(Date.parse(parsed.time)) ||
      ![0, 1].includes(parsed.priority)
    )
      throw new Error();
    return parsed;
  } catch {
    throw fail(
      "INVALID_CURSOR",
      "This list link has expired. Open the collection again.",
      400,
    );
  }
}
const encode = (time: string, id: string, priority = 0) =>
  Buffer.from(JSON.stringify({ time, id, priority })).toString("base64url");
// These lists share the library's availability rules; no private content is selected.
const available = () =>
  Prisma.sql`d.deleted_at IS NULL AND d.id NOT IN (${Prisma.join(HIDDEN_STYLE_GUIDE_IDS)})`;
export async function homeRoutes(app: FastifyInstance) {
  app.addHook("onSend", async (_request, reply) => {
    reply.header("cache-control", "private, no-store");
  });
  app.get<{ Querystring: QueryData }>(
    "/home/work",
    { schema: { querystring: Query } },
    async (request) => {
      const user = webPrincipal(request);
      const limit = request.query.limit ?? 30;
      const after = cursor(request.query.cursor);
      // A UNION keeps drafts distinct from saved edits and paginates their combined order.
      // LATERAL aggregates guarantee one row per draft, including candidate-free work.
      const rows = await prisma.$queryRaw<
        Array<{
          item: WorkSummary;
          priority: number;
          updated: Date;
          identity: string;
        }>
      >(Prisma.sql`
      WITH work AS (
        SELECT 'draft:' || w.id AS identity,
          CASE WHEN ${request.query.order === "recent"} THEN 0
            WHEN w.review_status IN ('awaiting_review', 'approved') AND w.preview_revision IS NOT NULL AND t.candidates > 0 THEN 0 ELSE 1 END AS priority,
          date_trunc('milliseconds', GREATEST(w.updated_at, w.review_updated_at, t.updated)) AS updated,
          jsonb_build_object('id', w.id, 'kind', 'draft',
            'documentType', CASE WHEN t.total = 1 THEN t.document_type ELSE NULL END,
            'title', COALESCE(NULLIF(BTRIM(e.subject), ''), t.title, 'Untitled draft'),
            'label', CASE WHEN t.total > 1 AND t.creates > 0 AND t.updates > 0 THEN 'Draft with ' || t.total || ' documents'
              WHEN t.updates > 0 THEN 'Draft revision' ELSE 'New document draft' END,
            'reviewStatus', w.review_status,
            'reviewable', w.preview_revision IS NOT NULL AND t.candidates > 0 AND w.review_status IN ('awaiting_review', 'approved', 'saved', 'changes_requested', 'drafting'),
            'href', '/editorial-drafts/' || w.id || '/preview', 'targets', t.targets) AS item
        FROM drafts w
        LEFT JOIN editorial_drafts e ON e.id = w.id
        LEFT JOIN LATERAL (
          SELECT count(*)::int AS total,
            count(*) FILTER (WHERE target.operation = 'create')::int AS creates,
            count(*) FILTER (WHERE target.operation = 'update')::int AS updates,
            count(c.id)::int AS candidates, max(c.updated_at) AS updated,
            max(COALESCE(d.document_type::text, target.document_type::text)) AS document_type,
            min(COALESCE(d.title, NULLIF(BTRIM(substring(c.content_myst from '(?n)^# +([^\r\n]+)')), ''))) AS title,
            COALESCE(jsonb_agg(jsonb_build_object('id', target.doc_guid, 'title', COALESCE(d.title,
              NULLIF(BTRIM(substring(c.content_myst from '(?n)^# +([^\r\n]+)')), ''), 'Untitled draft'),
              'operation', target.operation, 'documentType', COALESCE(d.document_type::text, target.document_type::text)) ORDER BY target.doc_guid), '[]'::jsonb) AS targets
          FROM draft_document_targets target
          LEFT JOIN draft_document_candidates c ON c.target_id = target.id
          LEFT JOIN documents d ON d.id = target.doc_guid
          WHERE target.draft_id = w.id
        ) t ON true
        WHERE w.assigned_to = ${user.userId}::uuid AND w.status IN ('ready', 'in_progress')
          AND (w.expires_at IS NULL OR w.expires_at > now())
          AND NOT EXISTS (SELECT 1 FROM draft_document_targets x JOIN documents d ON d.id = x.doc_guid
            WHERE x.draft_id = w.id AND (d.deleted_at IS NOT NULL OR d.id IN (${Prisma.join(HIDDEN_STYLE_GUIDE_IDS)})))
          AND NOT EXISTS (SELECT 1 FROM draft_document_targets x WHERE x.draft_id = w.id AND x.operation = 'update'
            AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.id = x.doc_guid))
        UNION ALL
        SELECT 'saved-edits:' || s.id, ${request.query.order === "recent" ? 0 : 1}::int, date_trunc('milliseconds', s.updated_at),
          jsonb_build_object('id', s.id, 'kind', 'saved-edits', 'title', d.title, 'label', 'Saved edits', 'documentType', d.document_type,
            'reviewStatus', NULL, 'reviewable', false, 'href', '/documents/' || d.id || '/edit?saved=' || s.id || '&version=' || s.row_version, 'targets', '[]'::jsonb,
            'savedEdit', jsonb_build_object('documentId', d.id, 'id', s.id, 'rowVersion', s.row_version))
        FROM document_saved_edits s JOIN documents d ON d.id = s.document_id
        WHERE s.user_id = ${user.userId}::uuid AND ${available()}
      ) SELECT * FROM work WHERE true
        ${request.query.filter === "drafts" ? Prisma.sql`AND item->>'kind' = 'draft'` : request.query.filter === "saved-edits" ? Prisma.sql`AND item->>'kind' = 'saved-edits'` : Prisma.empty}
        ${after ? Prisma.sql`AND (priority > ${after.priority} OR (priority = ${after.priority} AND (updated < ${new Date(after.time)} OR (updated = ${new Date(after.time)} AND identity > ${after.id}))))` : Prisma.empty}
      ORDER BY priority ASC, updated DESC, identity ASC LIMIT ${limit + 1}
    `);
      return {
        items: rows.slice(0, limit).map((row) => ({
          ...row.item,
          reviewable: Boolean(row.item.reviewable),
          updatedAt: row.updated.toISOString(),
        })),
        nextCursor:
          rows.length > limit
            ? encode(
                rows[limit - 1]!.updated.toISOString(),
                rows[limit - 1]!.identity,
                rows[limit - 1]!.priority,
              )
            : null,
      };
    },
  );
  app.get<{ Querystring: QueryData }>(
    "/home/publications",
    { schema: { querystring: Query } },
    async (request) => {
      const user = webPrincipal(request);
      const limit = request.query.limit ?? 30;
      const after = cursor(request.query.cursor);
      const library = request.query.order === "library";
      const rows = await prisma.$queryRaw<
        Array<Omit<PublicationSummary, "publishedAt"> & { publishedAt: Date }>
      >(Prisma.sql`
      SELECT d.id, d.title, d.document_type AS "documentType", (SELECT string_agg(u.display_name, ', ' ORDER BY o.added_at, o.user_id)
          FROM document_owners o JOIN users u ON u.id = o.user_id WHERE o.document_id = d.id) AS owner,
        d.current_version_number AS "currentVersion", COALESCE(r.revision_number, 1) AS "publishedVersion", date_trunc('milliseconds', COALESCE(r.created_at, d.created_at)) AS "publishedAt",
        actor.display_name AS actor, contributor.display_name AS contributor, r.change_summary AS "changeSummary",
        (SELECT count(*)::int FROM document_comments c WHERE c.document_id = d.id AND c.disposition = 'open') AS "openCommentCount",
        (SELECT count(*)::int FROM document_change_proposals p WHERE p.document_id = d.id AND p.status = 'open') AS "pendingRevisionCount",
        EXISTS (SELECT 1 FROM document_saved_edits s WHERE s.document_id = d.id AND s.user_id = ${user.userId}::uuid) AS "hasSavedEdits"
      FROM documents d
      -- Type-only revisions have identical source hashes. Keep their current version
      -- in the library, but do not present them as new published content activity.
      LEFT JOIN LATERAL (
        SELECT revision_number, created_at, created_by, change_summary, change_proposal_id
        FROM document_revisions WHERE document_id = d.id
          AND (revision_number = 1 OR content_sha256 <> parent_content_sha256 OR title_changed)
        ORDER BY revision_number DESC LIMIT 1
      ) r ON true
      LEFT JOIN users actor ON actor.id = r.created_by
      LEFT JOIN document_change_proposals p ON p.id = r.change_proposal_id
      LEFT JOIN users contributor ON contributor.id = p.created_by AND p.created_by <> r.created_by
      WHERE ${available()}
        ${request.query.scope === "mine" ? Prisma.sql`AND EXISTS (SELECT 1 FROM document_owners o WHERE o.document_id = d.id AND o.user_id = ${user.userId}::uuid)` : Prisma.empty}
        ${request.query.q?.trim() ? Prisma.sql`AND strpos(lower(d.title), lower(${request.query.q.trim()})) > 0` : Prisma.empty}
        ${request.query.type ? Prisma.sql`AND d.document_type::text = ${request.query.type}` : Prisma.empty}
        ${after ? (library ? Prisma.sql`AND d.id > ${after.id}` : Prisma.sql`AND (date_trunc('milliseconds', COALESCE(r.created_at, d.created_at)) < ${new Date(after.time)} OR (date_trunc('milliseconds', COALESCE(r.created_at, d.created_at)) = ${new Date(after.time)} AND d.id > ${after.id}))`) : Prisma.empty}
      ORDER BY ${library ? Prisma.sql`d.id ASC` : Prisma.sql`date_trunc('milliseconds', COALESCE(r.created_at, d.created_at)) DESC, d.id ASC`} LIMIT ${limit + 1}
    `);
      return {
        items: rows.slice(0, limit).map((row) => ({
          ...row,
          publishedAt: row.publishedAt.toISOString(),
        })),
        nextCursor:
          rows.length > limit
            ? encode(
                rows[limit - 1]!.publishedAt.toISOString(),
                rows[limit - 1]!.id,
              )
            : null,
      };
    },
  );
  app.get<{ Querystring: QueryData }>(
    "/home/discussions",
    { schema: { querystring: Query } },
    async (request) => {
      const user = webPrincipal(request);
      const limit = request.query.limit ?? 30;
      const after = cursor(request.query.cursor);
      const rows = await prisma.documentComment.findMany({
        where: {
          disposition: "open",
          document: { deletedAt: null, id: { notIn: HIDDEN_STYLE_GUIDE_IDS } },
          ...(request.query.scope === "all"
            ? {}
            : {
                OR: [
                  { createdBy: user.userId },
                  { document: ownedBy(user.userId) },
                ],
              }),
          ...(after
            ? {
                AND: [
                  {
                    OR: [
                      { createdAt: { lt: new Date(after.time) } },
                      { createdAt: new Date(after.time), id: { lt: after.id } },
                    ],
                  },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          documentId: true,
          body: true,
          createdAt: true,
          author: { select: { id: true, displayName: true } },
          document: {
            select: { title: true, ...ownershipInclude, documentType: true },
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
      });
      const items: DiscussionSummary[] = rows.slice(0, limit).map((row) => ({
        id: row.id,
        documentId: row.documentId,
        documentTitle: row.document.title,
        documentType: row.document.documentType,
        author: row.author.displayName,
        authorId: row.author.id,
        excerpt: row.body
          .replace(/<[^>]*>/g, "")
          .replace(/!?(?:\[([^\]]*)\])\([^)]*\)/g, "$1")
          .replace(/[`*_#>]/g, "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 240),
        relationship: hasOwner(row.document, user.userId)
          ? "On your document"
          : "Your comment",
        createdAt: row.createdAt.toISOString(),
        href: `/documents/${row.documentId}#comment-${row.id}`,
      }));
      return {
        items,
        nextCursor:
          rows.length > limit
            ? encode(
                rows[limit - 1]!.createdAt.toISOString(),
                rows[limit - 1]!.id,
              )
            : null,
      };
    },
  );
}
