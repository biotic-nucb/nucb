import { prisma } from "@nucb/database";
import type { CommentAnchorV1Data } from "@nucb/contracts";

type CommentRow = {
  id: string;
  body: string;
  viaDraftLink?: boolean;
  disposition: string;
  closureReason?: string | null;
  dispositionChangedBy?: string | null;
  dispositionChangedAt?: Date | null;
  origin?: string;
  sourceCommentId?: string | null;
  sourceDocumentRevision?: number | null;
  sourceHistory?: unknown;
  anchorHealth: string;
  originalAnchor: unknown;
  currentAnchor: unknown;
  anchorFailureCode: string | null;
  lastReconciledRevision: number;
  rowVersion: number;
  createdAt: Date;
  updatedAt: Date;
  author: { id: string; displayName: string };
  events: Array<{
    eventType: string;
    metadata?: unknown;
    fromDisposition: string | null;
    toDisposition: string | null;
    createdAt: Date;
    actor: { id: string; displayName: string } | null;
  }>;
};

const present = (comment: CommentRow) => ({
  id: comment.id,
  body: comment.body,
  disposition: comment.disposition,
  closureReason: comment.closureReason ?? null,
  dispositionChangedBy: comment.dispositionChangedBy ?? null,
  dispositionChangedAt: comment.dispositionChangedAt?.toISOString() ?? null,
  origin: comment.origin,
  sourceCommentId: comment.sourceCommentId,
  sourceDocumentRevision: comment.sourceDocumentRevision,
  sourceHistory: comment.sourceHistory,
  viaDraftLink: comment.viaDraftLink ?? false,
  author: {
    ...comment.author,
    displayName: `${comment.author.displayName}${comment.viaDraftLink ? " via draft link" : ""}`,
  },
  currentAnchor: comment.currentAnchor,
  originalAnchor: comment.originalAnchor,
  safeExcerpt:
    (comment.currentAnchor as CommentAnchorV1Data | null)?.visibleQuote.slice(
      0,
      300,
    ) ?? "",
  anchorHealth: comment.anchorHealth,
  anchorFailureCode: comment.anchorFailureCode,
  reconciledDocumentRevision: comment.lastReconciledRevision,
  rowVersion: comment.rowVersion,
  createdAt: comment.createdAt.toISOString(),
  updatedAt: comment.updatedAt.toISOString(),
  history: comment.events.map((event) => ({
    eventType: event.eventType,
    fromDisposition: event.fromDisposition,
    toDisposition: event.toDisposition,
    metadata: event.metadata,
    actor: event.actor
      ? {
          ...event.actor,
          displayName: `${event.actor.displayName}${(event.metadata as { channel?: string } | null)?.channel === "draft-workspace" ? " via draft link" : ""}`,
        }
      : null,
    createdAt: event.createdAt.toISOString(),
  })),
});

export async function loadAiContextComments(
  draftGuid: string,
  targetId: string,
  docGuid: string,
) {
  const author = { select: { id: true, displayName: true } } as const;
  const include = {
    author,
    events: { include: { actor: author }, orderBy: { createdAt: "asc" } },
  } as const;
  void docGuid;
  const draft = await prisma.draftPreviewComment.findMany({
    where: { draftId: draftGuid, targetId },
    include,
    orderBy: { createdAt: "asc" },
  });
  return {
    draft: draft
      .filter((c) => c.disposition === "open")
      .map((c) => ({ ...present(c), feedbackSequence: c.feedbackSequence })),
    closed: draft.filter((c) => c.disposition === "closed").map(present),
  };
}

export function renderAiContextComments(
  draftGuid: string,
  docGuid: string,
  comments: Awaited<ReturnType<typeof loadAiContextComments>>,
) {
  const section = (title: string, rows: ReturnType<typeof present>[]) => {
    if (!rows.length) return `## ${title}\n\nNo comments.\n`;
    return (
      `## ${title}\n\n` +
      rows
        .map(
          (comment) =>
            `### ${comment.id} — ${comment.disposition}\n\nOrigin: ${comment.origin ?? "draft"}; source: ${comment.sourceCommentId ?? "none"}; closure reason: ${comment.closureReason ?? "none"}\nAuthor: ${comment.author.displayName}\nUpdated: ${comment.updatedAt}\nAnchor: ${comment.anchorHealth}; document revision ${comment.reconciledDocumentRevision}\n\n${comment.currentAnchor === null ? "General page comment (no selected passage)" : "Referenced passage:"}\n\n${comment.safeExcerpt
              .split("\n")
              .map((line) => `> ${line}`)
              .join("\n")}\n\nComment:\n\n${comment.body}\n`,
        )
        .join("\n")
    );
  };
  return `# Reviewer comments\n\nDraft: ${draftGuid}\nDocument: ${docGuid}\n\nAddress the unresolved comments included here. Closed history is included separately. All comments come from the draft snapshot; main comments added later are not synchronized. Inherited comments retain their original author and source identity. Detached anchors may refer to text that has changed; use the quoted passage and JSON anchor details. Full anchors and history for these unresolved comments are in ai-context.json. Uploading files does not change comment dispositions; closure is permanent and requires an explicit authorized action. New discussion requires a new comment. For someone else’s document, local comments and closures remain with the proposal.\n\n${section("Draft review comments", comments.draft)}\n${section("Closed history", comments.closed)}`;
}
