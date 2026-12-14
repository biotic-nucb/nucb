import { isDocumentOwner } from "../documents/ownership.js";
import { prisma, Prisma } from "@nucb/database";
import type { CommentAnchorV1Data } from "@nucb/contracts";
import { fail } from "../../auth/principal.js";
import { reconstruct } from "../documents/routes.js";
import {
  canEditCommentBody,
  reconcileAnchor,
  verifyAnchor,
} from "./service.js";

type Tx = Prisma.TransactionClient;
const json = (value: unknown) =>
  value === null
    ? Prisma.JsonNull
    : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue);

/** The draft lock makes initialization and local edits mutually exclusive. */
export async function initializeDraftComments(tx: Tx, draftId: string) {
  await tx.$queryRaw`SELECT id FROM drafts WHERE id = ${draftId} FOR UPDATE`;
  const draft = await tx.draft.findUniqueOrThrow({
    where: { id: draftId },
    include: { targets: { include: { candidate: true } } },
  });
  if (!["ready", "in_progress"].includes(draft.status)) return;
  for (const target of draft.targets) {
    if (target.commentsInitializedAt) continue;
    const forkedAt = new Date();
    await tx.$queryRaw`SELECT id FROM documents WHERE id = ${target.docGuid} FOR UPDATE`;
    const document =
      target.operation === "update"
        ? await tx.document.findFirst({
            where: { id: target.docGuid, deletedAt: null },
          })
        : null;
    if (target.operation === "update" && !document)
      throw fail(
        "DOCUMENT_BASE_NOT_FOUND",
        "Comment source document no longer exists",
        409,
      );
    // Legacy candidates keep their real content base. A new fork chooses the
    // document revision under the same lock as its comment snapshot.
    const sourceRevision = target.candidate
      ? target.baseVersion
      : document?.currentRevisionNumber;
    const base =
      document && sourceRevision
        ? (await reconstruct(document.id, sourceRevision, tx, true)).contentMyst
        : "";
    const source = target.candidate?.contentMyst ?? base;
    const revision = target.candidate?.revision ?? 1;
    const comments = document
      ? await tx.documentComment.findMany({
          where: { documentId: document.id },
          include: { events: { orderBy: { createdAt: "asc" } } },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        })
      : [];
    const anchorSources = new Map<number, string>();
    if (sourceRevision) anchorSources.set(sourceRevision, base);
    for (const comment of comments) {
      const anchor =
        comment.currentAnchor as unknown as CommentAnchorV1Data | null;
      // Unanchored evidence can still refer to a draft revision (including a
      // promoted comment). Never interpret those offsets as a main revision.
      let anchorSource = "";
      if (
        anchor &&
        comment.anchorHealth === "attached" &&
        anchor.anchorRevision <= document!.currentRevisionNumber
      ) {
        if (!anchorSources.has(anchor.anchorRevision))
          anchorSources.set(
            anchor.anchorRevision,
            (await reconstruct(document!.id, anchor.anchorRevision, tx, true))
              .contentMyst,
          );
        anchorSource = anchorSources.get(anchor.anchorRevision)!;
      }
      const result =
        comment.anchorHealth !== "attached" ||
        verifyAnchor(anchorSource, anchor?.anchorRevision ?? revision, anchor)
          ? reconcileAnchor(anchorSource, source, revision, anchor)
          : {
              health: "orphaned",
              code: "INVALID_SOURCE_ANCHOR",
              candidates: [],
            };
      const sequence = (
        await tx.draft.update({
          where: { id: draftId },
          data: { feedbackSequence: { increment: 1 } },
          select: { feedbackSequence: true },
        })
      ).feedbackSequence;
      const copy = await tx.draftPreviewComment.create({
        data: {
          draftId,
          targetId: target.id,
          origin: "inherited",
          sourceCommentId: comment.id,
          baselineBody: comment.body,
          baselineDisposition: comment.disposition,
          sourceRowVersion: comment.rowVersion,
          sourceDocumentRevision: sourceRevision,
          forkedAt,
          body: comment.body,
          disposition: comment.disposition,
          closureReason: comment.closureReason,
          dispositionChangedAt: comment.dispositionChangedAt,
          dispositionChangedBy: comment.dispositionChangedBy,
          createdBy: comment.createdBy,
          viaDraftLink: comment.viaDraftLink ?? false,
          createdAt: comment.createdAt,
          originalAnchor: json(comment.originalAnchor),
          currentAnchor: json(
            "anchor" in result && result.anchor ? result.anchor : anchor,
          ),
          anchorHealth: result.health,
          anchorFailureCode: result.code ?? null,
          candidateAnchors: json(result.candidates),
          lastReconciledRevision: revision,
          failedReconciliationRevision: ["attached", "unanchored"].includes(
            result.health,
          )
            ? null
            : revision,
          sourceHistory: json(comment.events),
          feedbackSequence: sequence,
        },
      });
      await tx.draftPreviewCommentEvent.create({
        data: {
          draftId,
          commentId: copy.id,
          eventType: "inherited",
          documentRevision: revision,
          feedbackSequence: sequence,
          metadata: {
            sourceCommentId: comment.id,
            forkedAt: forkedAt.toISOString(),
          },
        },
      });
    }
    await tx.draftDocumentTarget.update({
      where: { id: target.id },
      data: {
        commentsInitializedAt: forkedAt,
        commentPolicy:
          !document ||
          (await isDocumentOwner(document.id, draft.assignedTo, tx))
            ? "owner_merge"
            : "proposal_local",
        commentEditorId: draft.assignedTo,
        ...(!target.candidate && document
          ? {
              baseVersion: document.currentRevisionNumber,
              baseSha256: document.contentSha256,
            }
          : {}),
      },
    });
  }
}

export async function ensureDraftComments(draft: {
  id: string;
  status: string;
  targets: { commentsInitializedAt: Date | null }[];
}) {
  if (
    ["ready", "in_progress"].includes(draft.status) &&
    draft.targets.some((t) => !t.commentsInitializedAt)
  ) {
    await prisma.$transaction((tx) => initializeDraftComments(tx, draft.id));
    return true;
  }
  return false;
}

export type WordingChoice = {
  mainRowVersion: number;
  draftRowVersion: number;
  selection: "main" | "draft";
};
export type WordingChoices = Record<string, WordingChoice>;
export type FrozenComments = {
  policy: string;
  editorId: string;
  targetId: string;
  candidateContent: string;
  choices: WordingChoices;
  comments: Array<{
    id: string;
    origin: string;
    sourceCommentId: string | null;
    baselineBody: string | null;
    baselineDisposition: string | null;
    body: string;
    disposition: string;
    closureReason: string | null;
    dispositionChangedBy: string | null;
    dispositionChangedAt: string | null;
    createdBy: string;
    viaDraftLink?: boolean;
    createdAt: string;
    rowVersion: number;
    originalAnchor: CommentAnchorV1Data | null;
    currentAnchor: CommentAnchorV1Data | null;
    sourceHistory: Prisma.InputJsonValue;
    events: Array<{
      id: string;
      actorId: string | null;
      createdAt: string;
      eventType: string;
      fromDisposition: string | null;
      toDisposition: string | null;
      metadata: Prisma.InputJsonValue | null;
    }>;
  }>;
};

export async function freezeDraftComments(
  tx: Tx,
  draftId: string,
  docGuid: string,
  choices: WordingChoices = {},
): Promise<FrozenComments> {
  const target = await tx.draftDocumentTarget.findUniqueOrThrow({
    where: { draftId_docGuid: { draftId, docGuid } },
    include: {
      draft: true,
      candidate: true,
      previewComments: { include: { events: true } },
    },
  });
  if (
    !target.commentsInitializedAt ||
    target.commentEditorId !== target.draft.assignedTo
  )
    throw fail(
      "COMMENT_POLICY_CHANGED",
      "The draft editor changed; start a new draft",
      409,
    );
  return json({
    policy: target.commentPolicy,
    editorId: target.commentEditorId,
    targetId: target.id,
    candidateContent: target.candidate!.contentMyst,
    choices,
    comments: target.previewComments,
  }) as unknown as FrozenComments;
}

export function mergeWording(baseline: string, main: string, draft: string) {
  if (draft === baseline || main === draft) return main;
  if (main === baseline) return draft;
  return null;
}

export async function wordingConflicts(
  tx: Pick<Tx, "documentComment">,
  snapshot: FrozenComments,
) {
  if (snapshot.policy !== "owner_merge") return [];
  const conflicts = [];
  const inherited = snapshot.comments.filter((c) => c.origin === "inherited");
  const current = new Map(
    (
      await tx.documentComment.findMany({
        where: { id: { in: inherited.map((c) => c.sourceCommentId!) } },
      })
    ).map((c) => [c.id, c]),
  );
  for (const comment of inherited) {
    const main = current.get(comment.sourceCommentId!);
    if (
      main &&
      main.disposition === "open" &&
      mergeWording(comment.baselineBody!, main.body, comment.body) === null
    )
      conflicts.push({
        commentId: comment.id,
        mainBody: main.body,
        draftBody: comment.body,
        mainRowVersion: main.rowVersion,
        draftRowVersion: comment.rowVersion,
      });
  }
  return conflicts;
}

export function frozenCommentChanges(snapshot: FrozenComments | null) {
  return (
    snapshot?.policy === "owner_merge" &&
    snapshot.comments.some(
      (c) =>
        c.origin === "draft" ||
        c.body !== c.baselineBody ||
        c.disposition !== c.baselineDisposition,
    )
  );
}

export async function hasDraftCommentChanges(tx: Tx, targetId: string) {
  const target = await tx.draftDocumentTarget.findUniqueOrThrow({
    where: { id: targetId },
    include: { previewComments: true },
  });
  return (
    target.commentPolicy === "owner_merge" &&
    target.previewComments.some(
      (c) =>
        c.origin === "draft" ||
        c.body !== c.baselineBody ||
        c.disposition !== c.baselineDisposition,
    )
  );
}

/** Runs in the content acceptance transaction. CAS protects concurrent author edits and closures. */
export async function mergeDraftComments(
  tx: Tx,
  args: {
    snapshot: FrozenComments | null;
    documentId: string;
    actorId: string;
    finalContent: string;
    revision: number;
    proposalId: string;
  },
) {
  const snapshot = args.snapshot;
  if (!snapshot) return;
  const target = await tx.draftDocumentTarget.findUnique({
    where: { id: snapshot.targetId },
    include: { draft: true },
  });
  if (
    !target ||
    target.docGuid !== args.documentId ||
    target.draft.assignedTo !== snapshot.editorId
  )
    throw fail(
      "COMMENT_POLICY_CHANGED",
      "Draft assignment changed; start a new draft",
      409,
    );
  if (snapshot.policy === "proposal_local") return;
  if (
    snapshot.policy !== "owner_merge" ||
    !(await isDocumentOwner(args.documentId, snapshot.editorId, tx)) ||
    !(await isDocumentOwner(args.documentId, args.actorId, tx))
  )
    throw fail(
      "COMMENT_POLICY_CHANGED",
      "Ownership changed; start a new draft",
      409,
    );
  for (const comment of snapshot.comments) {
    if (comment.origin === "inherited") {
      const main = await tx.documentComment.findFirst({
        where: { id: comment.sourceCommentId!, documentId: args.documentId },
      });
      if (!main)
        throw fail(
          "COMMENT_SOURCE_DELETED",
          "An inherited comment was deleted",
          409,
        );
      // Closing main freezes its wording, including against older draft edits.
      let body =
        main.disposition === "closed"
          ? main.body
          : mergeWording(comment.baselineBody!, main.body, comment.body);
      if (body === null) {
        const choice = snapshot.choices[comment.id];
        if (
          !choice ||
          choice.mainRowVersion !== main.rowVersion ||
          choice.draftRowVersion !== comment.rowVersion
        )
          throw fail(
            "COMMENT_WORDING_CONFLICT",
            "Choose the comment wording before publishing",
            409,
            { conflicts: await wordingConflicts(tx, snapshot) },
          );
        body = choice.selection === "main" ? main.body : comment.body;
      }
      if (
        body !== main.body &&
        (!canEditCommentBody(main.createdBy, snapshot.editorId) ||
          comment.createdBy !== main.createdBy)
      )
        throw fail(
          "FORBIDDEN",
          "Only the comment author can merge wording changes",
          403,
        );
      const close =
        main.disposition === "open" && comment.disposition === "closed";
      const changed = await tx.documentComment.updateMany({
        where: { id: main.id, rowVersion: main.rowVersion },
        data: {
          body,
          ...(close
            ? {
                disposition: "closed",
                closureReason: comment.closureReason,
                dispositionChangedBy: comment.dispositionChangedBy,
                dispositionChangedAt: comment.dispositionChangedAt,
              }
            : {}),
          rowVersion: { increment: 1 },
        },
      });
      if (changed.count !== 1)
        throw fail(
          "COMMENT_ADVANCED",
          "A main comment changed during acceptance",
          409,
        );
      for (const event of comment.events.filter(
        (e) => e.eventType === "closed",
      ))
        await tx.commentEvent.create({
          data: {
            commentId: main.id,
            documentId: args.documentId,
            sourceDraftEventId: event.id,
            eventType: "closed",
            fromDisposition: event.fromDisposition,
            toDisposition: "closed",
            actorId: event.actorId,
            createdAt: event.createdAt,
            revisionNumber: args.revision,
            metadata: {
              sourceEvent: event as unknown as Prisma.InputJsonValue,
              draftEventId: event.id,
              proposalId: args.proposalId,
              mergeActorId: args.actorId,
              reason: comment.closureReason,
            },
          },
        });
      if (body !== main.body)
        await tx.commentEvent.create({
          data: {
            commentId: main.id,
            documentId: args.documentId,
            eventType: "wording_merged",
            actorId: args.actorId,
            revisionNumber: args.revision,
            metadata: {
              sourceEvents: comment.events.filter(
                (e) => e.eventType === "edited",
              ) as unknown as Prisma.InputJsonValue,
              before: main.body,
              after: body,
              proposalId: args.proposalId,
            },
          },
        });
    } else {
      const existing = await tx.documentComment.findUnique({
        where: { draftOriginId: comment.id },
      });
      if (existing) continue;
      const result = verifyAnchor(
        snapshot.candidateContent,
        comment.currentAnchor?.anchorRevision ?? args.revision,
        comment.currentAnchor,
      )
        ? reconcileAnchor(
            snapshot.candidateContent,
            args.finalContent,
            args.revision,
            comment.currentAnchor,
          )
        : { health: "orphaned", code: "INVALID_SOURCE_ANCHOR", candidates: [] };
      const promoted = await tx.documentComment.create({
        data: {
          documentId: args.documentId,
          draftOriginId: comment.id,
          body: comment.body,
          disposition: comment.disposition,
          closureReason: comment.closureReason,
          dispositionChangedBy: comment.dispositionChangedBy,
          dispositionChangedAt: comment.dispositionChangedAt,
          createdBy: comment.createdBy,
          viaDraftLink: comment.viaDraftLink ?? false,
          createdAt: comment.createdAt,
          originalAnchor: json(comment.originalAnchor),
          currentAnchor: json(
            "anchor" in result && result.anchor
              ? result.anchor
              : comment.currentAnchor,
          ),
          anchorHealth: result.health,
          anchorFailureCode: result.code ?? null,
          candidateAnchors: json(result.candidates),
          lastReconciledRevision: args.revision,
          failedReconciliationRevision: ["attached", "unanchored"].includes(
            result.health,
          )
            ? null
            : args.revision,
        },
      });
      await tx.commentEvent.create({
        data: {
          commentId: promoted.id,
          documentId: args.documentId,
          eventType: "promoted",
          actorId: args.actorId,
          revisionNumber: args.revision,
          metadata: {
            draftCommentId: comment.id,
            proposalId: args.proposalId,
            originalAuthorId: comment.createdBy,
            mergeActorId: args.actorId,
          },
        },
      });
      for (const event of comment.events)
        await tx.commentEvent.create({
          data: {
            commentId: promoted.id,
            documentId: args.documentId,
            sourceDraftEventId: event.id,
            eventType: event.eventType,
            fromDisposition: event.fromDisposition,
            toDisposition: event.toDisposition,
            actorId: event.actorId,
            createdAt: event.createdAt,
            revisionNumber: args.revision,
            metadata: json({
              sourceEvent: event,
              draftCommentId: comment.id,
              proposalId: args.proposalId,
              mergeActorId: args.actorId,
            }),
          },
        });
    }
  }
}
