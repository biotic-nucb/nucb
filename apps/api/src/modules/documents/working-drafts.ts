import { draftGuid, prisma, type Prisma } from "@nucb/database";
import { fail, type Principal } from "../../auth/principal.js";
import { initializeDraftComments } from "../comments/drafts.js";
import { contentHash } from "./history.js";
import { reconstruct } from "./routes.js";

export const activeWorkingDraft = () => ({
  status: { in: ["ready", "in_progress"] },
  OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
});

export async function workingDraftState(
  tx: Prisma.TransactionClient,
  userId: string,
  documentId: string,
) {
  const document = await tx.document.findFirst({
    where: { id: documentId, deletedAt: null },
  });
  if (!document) throw fail("DOCUMENT_NOT_FOUND", "Document not found", 404);
  const [targets, saved, preference] = await Promise.all([
    tx.draftDocumentTarget.findMany({
      where: {
        docGuid: documentId,
        draft: { assignedTo: userId, ...activeWorkingDraft() },
      },
      include: {
        draft: { include: { _count: { select: { targets: true } } } },
        candidate: true,
      },
      orderBy: { draftId: "asc" },
    }),
    tx.documentSavedEdit.findUnique({
      where: { documentId_userId: { documentId, userId } },
    }),
    tx.documentWorkingDraft.findUnique({
      where: { documentId_userId: { documentId, userId } },
    }),
  ]);
  const items = targets.map(({ draft, candidate }) => ({
    draftGuid: draft.id,
    title: candidate?.contentMyst.match(/^#\s+(.+)$/m)?.[1] ?? document.title,
    updatedAt: (candidate?.updatedAt ?? draft.updatedAt).toISOString(),
    targetCount: draft._count.targets,
    lastEditor: candidate?.lastEditorType ?? null,
    agentActive: Boolean(
      draft.agentActiveAt &&
      draft.agentActiveAt.getTime() > Date.now() - 120_000,
    ),
  }));
  const selected = items.find((item) => item.draftGuid === preference?.draftId);
  return {
    hasWork: Boolean(items.length || saved),
    selectedDraftGuid:
      selected?.draftGuid ??
      (items.length === 1 && !saved ? items[0]!.draftGuid : null),
    items,
    savedEdits: saved
      ? {
          id: saved.id,
          rowVersion: saved.rowVersion,
          updatedAt: saved.updatedAt.toISOString(),
        }
      : null,
  };
}

/** All callers lock the assignee first, including legacy saves. This serializes
 * create/resume/migration without making one owner's work visible to another. */
export async function selectWorkingDraft(
  tx: Prisma.TransactionClient,
  principal: Principal,
  args: {
    documentId: string;
    draftGuid?: string;
    savedEditId?: string;
    rowVersion?: number;
    instructions?: string;
  },
) {
  if (args.draftGuid && args.savedEditId)
    throw fail(
      "INVALID_DRAFT_SELECTION",
      "Choose one unfinished copy to continue.",
      400,
    );
  const state = await workingDraftState(tx, principal.userId, args.documentId);
  let selected =
    args.draftGuid ?? (!args.savedEditId ? state.selectedDraftGuid : null);
  if (
    args.draftGuid &&
    !state.items.some((item) => item.draftGuid === args.draftGuid)
  )
    throw fail(
      "DRAFT_NOT_FOUND",
      "This draft is unavailable for this document",
      404,
    );
  const legacy = state.savedEdits;
  if (
    args.savedEditId &&
    (!legacy ||
      legacy.id !== args.savedEditId ||
      legacy.rowVersion !== args.rowVersion)
  )
    throw fail(
      "SAVED_EDITS_CHANGED",
      "The saved copy changed. Reload before choosing it.",
      409,
    );
  if (
    !selected &&
    !args.savedEditId &&
    state.items.length + Number(Boolean(legacy)) > 1
  )
    throw fail(
      "WORKING_DRAFT_CHOICE_REQUIRED",
      "You have more than one unfinished copy. Choose the draft to continue; all copies are preserved.",
      409,
    );
  if (!selected) {
    const saved =
      legacy && (args.savedEditId || !state.items.length)
        ? await tx.documentSavedEdit.findUniqueOrThrow({
            where: { id: legacy.id },
            include: { assets: true },
          })
        : null;
    const document = await tx.document.findUniqueOrThrow({
      where: { id: args.documentId },
    });
    const base = await reconstruct(
      document.id,
      saved?.baseRevision ?? document.currentRevisionNumber,
      tx,
      true,
    );
    const id = draftGuid();
    const draft = await tx.draft.create({
      data: {
        id,
        assignedTo: principal.userId,
        createdBy: principal.userId,
        status: "in_progress",
        reviewStatus: "saved",
        instructions:
          args.instructions ??
          "Continue editing this document with the user. Preserve their saved work.",
        workspaceRevision: saved ? 1 : 0,
        targets: {
          create: {
            docGuid: document.id,
            operation: "update",
            documentType: document.documentType,
            baseVersion: saved?.baseRevision ?? document.currentRevisionNumber,
            baseSha256: contentHash(base.contentMyst),
            ...(saved
              ? {
                  candidate: {
                    create: {
                      draftId: id,
                      contentMyst: saved.contentMyst,
                      contentSha256: contentHash(saved.contentMyst),
                      lastEditorType: "user",
                      lastEditorUserId: principal.userId,
                    },
                  },
                }
              : {}),
          },
        },
      },
      include: { candidates: true },
    });
    await initializeDraftComments(tx, id);
    if (saved) {
      // Keep immutable assets and their retention before removing the old copy.
      // A legacy copy may refer to uploads from a different still-active draft;
      // do not steal that container or drop its access.
      const inaccessible = saved.assets.some(
        (asset) => asset.protocolDraftId && asset.protocolDraftId !== id,
      );
      if (inaccessible)
        throw fail(
          "DRAFT_ASSET_CONFLICT",
          "This saved copy uses another draft's private files. Keep that draft and resolve its files before continuing.",
          409,
        );
      await tx.asset.updateMany({
        where: { id: { in: saved.assets.map((asset) => asset.id) } },
        data: { protocolDraftId: id, proposalEditId: null },
      });
      const candidate = draft.candidates[0]!;
      await tx.draftDocumentRevision.create({
        data: {
          draftId: id,
          targetId: candidate.targetId,
          revision: 1,
          contentMyst: candidate.contentMyst,
          contentSha256: candidate.contentSha256,
          editorType: "user",
          editorUserId: principal.userId,
        },
      });
      const removed = await tx.documentSavedEdit.deleteMany({
        where: { id: saved.id, rowVersion: saved.rowVersion },
      });
      if (removed.count !== 1)
        throw fail(
          "SAVED_EDITS_CHANGED",
          "The saved copy changed. Reload and try again.",
          409,
        );
      if (saved.proposalEditId)
        await tx.proposalEdit.updateMany({
          where: { id: saved.proposalEditId, status: "open" },
          data: { status: "cancelled" },
        });
    }
    selected = id;
  }
  // Opening an old ready draft should allow the user to edit its starting text,
  // even before an agent has uploaded or submitted anything.
  await tx.draft.updateMany({
    where: { id: selected, status: "ready" },
    data: { status: "in_progress" },
  });
  await tx.documentWorkingDraft.upsert({
    where: {
      documentId_userId: {
        documentId: args.documentId,
        userId: principal.userId,
      },
    },
    create: {
      documentId: args.documentId,
      userId: principal.userId,
      draftId: selected,
    },
    update: { draftId: selected },
  });
  return tx.draft.findUniqueOrThrow({
    where: { id: selected },
    include: { targets: true },
  });
}

export async function openWorkingDraft(
  principal: Principal,
  args: Parameters<typeof selectWorkingDraft>[2],
) {
  if (principal.channel !== "web")
    throw fail(
      "WEB_SESSION_REQUIRED",
      "Sign in to choose your working draft",
      403,
    );
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${principal.userId}::uuid FOR UPDATE`;
    const draft = await selectWorkingDraft(tx, principal, args);
    return { draftGuid: draft.id };
  });
}
