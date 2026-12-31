import { readableDocument } from "../documents/visibility.js";
import { prisma } from "@nucb/database";
import type { CommentAnchorV1Data } from "@nucb/contracts";
import { fail, requireScope, type Principal } from "../../auth/principal.js";
import {
  createPublishedComment,
  presentPublishedComment,
  publishedCommentInclude,
} from "../comments/published.js";

export async function documentCommentsRead(
  principal: Principal,
  input: {
    docGuid: string;
    includeClosed?: boolean;
    cursor?: string;
    limit?: number;
  },
) {
  requireScope(principal, "documents:read");
  const doc = await prisma.document.findFirst({
    where: {
      id: input.docGuid,
      deletedAt: null,
      ...(await readableDocument(principal.userId)),
    },
    select: { id: true },
  });
  if (!doc) throw fail("DOCUMENT_NOT_FOUND", "Document not found", 404);
  const limit = input.limit ?? 50;
  const rows = await prisma.documentComment.findMany({
    where: {
      documentId: doc.id,
      ...(input.includeClosed ? {} : { disposition: "open" }),
      ...(input.cursor ? { id: { gt: input.cursor } } : {}),
    },
    include: publishedCommentInclude,
    orderBy: { id: "asc" },
    take: limit + 1,
  });
  return {
    items: rows.slice(0, limit).map(presentPublishedComment),
    nextCursor: rows.length > limit ? rows[limit - 1]!.id : null,
  };
}

export async function documentCommentCreate(
  principal: Principal,
  input: {
    docGuid: string;
    body: string;
    baseRevision: number;
    quote?: string;
  },
) {
  requireScope(principal, "documents:read");
  requireScope(principal, "comments:create");
  let anchor: CommentAnchorV1Data | null = null;
  if (input.quote !== undefined) {
    const doc = await prisma.document.findFirst({
      where: {
        id: input.docGuid,
        deletedAt: null,
        ...(await readableDocument(principal.userId)),
      },
    });
    if (!doc) throw fail("DOCUMENT_NOT_FOUND", "Document not found", 404);
    if (doc.currentRevisionNumber !== input.baseRevision)
      throw fail(
        "COMMENT_REVISION_STALE",
        "The document changed. Read the current version before commenting.",
        409,
      );
    const startOffset = doc.contentMyst.indexOf(input.quote);
    if (
      !input.quote ||
      startOffset < 0 ||
      doc.contentMyst.indexOf(input.quote, startOffset + 1) >= 0
    )
      throw fail(
        "INVALID_COMMENT_QUOTE",
        "The quote must match exactly one passage of the current Markdown. Use a longer quote, or omit it for a general page comment.",
        422,
      );
    const endOffset = startOffset + input.quote.length;
    anchor = {
      format: "nucb-comment-anchor",
      version: 1,
      anchorRevision: input.baseRevision,
      startOffset,
      endOffset,
      startAffinity: "after",
      endAffinity: "before",
      exactSource: input.quote,
      visibleQuote: input.quote,
      prefixSource: doc.contentMyst.slice(
        Math.max(0, startOffset - 128),
        startOffset,
      ),
      suffixSource: doc.contentMyst.slice(endOffset, endOffset + 128),
      blockType: null,
      blockPath: null,
      blockFingerprint: null,
    };
  }
  return createPublishedComment(principal, {
    documentId: input.docGuid,
    body: input.body,
    baseRevision: input.baseRevision,
    anchor,
  });
}
