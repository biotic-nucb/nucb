import { readableDocument } from "../documents/visibility.js";
import { Prisma, prisma } from "@nucb/database";
import type { CommentAnchorV1Data } from "@nucb/contracts";
import { fail, requireScope, type Principal } from "../../auth/principal.js";
import { verifyAnchor } from "./service.js";

export const publishedCommentInclude = {
  author: true,
  events: {
    where: { eventType: "created" },
    orderBy: { createdAt: "asc" as const },
    take: 1,
  },
} as const;

export function presentPublishedComment(c: {
  id: string;
  documentId: string;
  body: string;
  disposition: string;
  closureReason: string | null;
  anchorHealth: string;
  currentAnchor: unknown;
  anchorFailureCode: string | null;
  rowVersion: number;
  createdAt: Date;
  updatedAt: Date;
  author: { id: string; displayName: string };
  events?: { metadata: unknown }[];
  viaDraftLink?: boolean;
}) {
  const metadata = c.events?.[0]?.metadata as { clientName?: string } | null;
  return {
    id: c.id,
    documentId: c.documentId,
    body: c.body,
    disposition: c.disposition,
    closureReason: c.closureReason,
    anchorHealth: c.anchorHealth,
    currentAnchor: c.currentAnchor,
    safeExcerpt:
      (c.currentAnchor as CommentAnchorV1Data | null)?.visibleQuote.slice(
        0,
        300,
      ) ?? "",
    anchorFailureCode: c.anchorFailureCode,
    rowVersion: c.rowVersion,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    author: `${c.author.displayName}${c.viaDraftLink ? " via draft link" : ""}`,
    viaDraftLink: c.viaDraftLink ?? false,
    authorId: c.author.id,
    agentName: metadata?.clientName ?? null,
  };
}

/** Comments are suggestions on any published document; document ownership is not required. */
export async function createPublishedComment(
  principal: Principal,
  input: {
    documentId: string;
    body: string;
    baseRevision: number;
    anchor?: CommentAnchorV1Data | null;
  },
) {
  if (principal.channel === "draft-workspace")
    throw fail(
      "FORBIDDEN",
      "Draft links cannot change published comments",
      403,
    );
  if (principal.channel === "mcp") {
    requireScope(principal, "documents:read");
    requireScope(principal, "comments:create");
  }
  const body = input.body.trim();
  if (!body || body.length > 10_000)
    throw fail(
      "INVALID_COMMENT_BODY",
      "Comments must contain 1–10,000 nonblank characters",
      422,
    );
  const anchor = input.anchor ?? null;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM documents WHERE id = ${input.documentId} FOR UPDATE`;
    const doc = await tx.document.findFirst({
      where: {
        id: input.documentId,
        deletedAt: null,
        ...(await readableDocument(principal.userId, tx)),
      },
    });
    if (!doc) throw fail("DOCUMENT_NOT_FOUND", "Document not found", 404);
    if (doc.currentRevisionNumber !== input.baseRevision)
      throw fail(
        "COMMENT_REVISION_STALE",
        "The document changed. Read the current version before commenting.",
        409,
      );
    if (!verifyAnchor(doc.contentMyst, doc.currentRevisionNumber, anchor))
      throw fail(
        "INVALID_COMMENT_ANCHOR",
        "The selected text does not match this document revision.",
        422,
      );
    const comment = await tx.documentComment.create({
      data: {
        documentId: doc.id,
        body,
        originalAnchor: anchor ? (anchor as never) : Prisma.JsonNull,
        currentAnchor: anchor ? (anchor as never) : Prisma.JsonNull,
        anchorHealth: anchor ? "attached" : "unanchored",
        lastReconciledRevision: doc.currentRevisionNumber,
        createdBy: principal.userId,
        events: {
          create: {
            documentId: doc.id,
            eventType: "created",
            revisionNumber: doc.currentRevisionNumber,
            actorId: principal.userId,
            metadata: {
              channel: principal.channel,
              clientGrantId: principal.clientGrantId ?? null,
              clientName: principal.clientName ?? null,
            },
          },
        },
      },
      include: publishedCommentInclude,
    });
    return presentPublishedComment(comment);
  });
}
