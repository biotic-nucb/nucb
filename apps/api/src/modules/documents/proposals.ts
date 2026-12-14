import { isDocumentOwner } from "./ownership.js";
import { analyzeMyst, assertPublishable, SUPPORT_PROFILE } from "@nucb/myst";
import {
  frozenCommentChanges,
  mergeDraftComments,
  type FrozenComments,
} from "../comments/drafts.js";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import {
  type DocumentTypeData,
  ChangeProposalReview,
  ChangeProposalSummary,
  CompleteChangeProposalReview,
  CreateChangeProposal,
  DocumentId,
  ProposalId,
  SaveChangeProposalReview,
  WithdrawChangeProposal,
} from "@nucb/contracts";
import { Prisma, prisma, proposalGuid } from "@nucb/database";
import { webPrincipal } from "../../auth/principal.js";
import type { Principal } from "../../auth/principal.js";
import {
  PATCH_FORMAT_VERSION,
  contentHash,
  documentPatchCodec,
  mergeContent,
  normalizeContent,
  titleFromContent,
  type PatchHunk,
  type StoredPatch,
} from "./history.js";
import { reconstruct } from "./routes.js";
import {
  COMMENT_ALGORITHM_VERSION,
  reconcileAnchor,
} from "../comments/service.js";
import {
  createProposalAssetReferences,
  createRevisionAssetReferences,
  proposalAssetChanges,
} from "../assets/service.js";

type ProposalHunk = PatchHunk & { id: string };
type ProposalPatch = Omit<StoredPatch, "hunks"> & { hunks: ProposalHunk[] };
type Disposition =
  "pending" | "accepted" | "rejected" | "edited" | "already_present";
type Resolution = "keep_current" | "use_proposed" | "edited";
type ReviewHunk = {
  id: string;
  start: number;
  kind: "content" | "title";
  summary: string;
  base: string;
  proposed: string;
  current: string;
  disposition: Disposition;
  collisionId: string | null;
};

const Params = Type.Object({
  id: DocumentId,
  proposalId: ProposalId,
});
const DocumentParams = Type.Object({ id: DocumentId });
const ListQuery = Type.Object({
  status: Type.Optional(Type.String({ default: "open" })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100, default: 30 })),
  cursor: Type.Optional(Type.String({ format: "date-time" })),
});

const fail = (
  code: string,
  message: string,
  statusCode: number,
  extra: Record<string, unknown> = {},
) => Object.assign(new Error(message), { code, statusCode, ...extra });

function actor(request: Parameters<typeof webPrincipal>[0]) {
  const principal = webPrincipal(request);
  return { id: principal.userId, displayName: principal.displayName };
}

export function trustedProposalPatch(
  base: string,
  proposed: string,
): ProposalPatch {
  const patch = documentPatchCodec.createPatch(base, proposed);
  return {
    ...patch,
    hunks: patch.hunks.map((hunk) => ({ ...hunk, id: randomUUID() })),
  };
}

function proposalPatch(value: unknown): ProposalPatch {
  const patch = value as ProposalPatch;
  documentPatchCodec.applyForward("", {
    ...patch,
    // Validate shape without requiring an applicable parent.
    hunks: [],
  });
  if (
    !patch.hunks.every(
      (hunk) => typeof hunk.id === "string" && hunk.id.length > 0,
    ) ||
    new Set(patch.hunks.map((hunk) => hunk.id)).size !== patch.hunks.length
  )
    throw fail("PATCH_INTEGRITY_FAILURE", "Invalid proposal hunk IDs", 500);
  return patch;
}

function counts(patch: ProposalPatch) {
  return {
    linesAdded: patch.hunks.reduce((sum, h) => sum + h.added.length, 0),
    linesDeleted: patch.hunks.reduce((sum, h) => sum + h.removed.length, 0),
  };
}

function overlaps(a: PatchHunk, b: PatchHunk) {
  if (a.removed.length === 0 && b.removed.length === 0)
    return a.start === b.start;
  const aEnd = a.start + Math.max(a.removed.length, 1);
  const bEnd = b.start + Math.max(b.removed.length, 1);
  return a.start < bEnd && b.start < aEnd;
}

function collisionId(
  kind: string,
  base: string,
  current: string,
  proposed: string,
) {
  return `collision-${contentHash(`${kind}\0${base}\0${current}\0${proposed}`).slice(0, 16)}`;
}

function lineSummary(hunk: ProposalHunk) {
  const first = (hunk.added[0] ?? hunk.removed[0] ?? "change").trim();
  return first.length > 72
    ? `${first.slice(0, 69)}…`
    : first || "Blank line change";
}

export function reviewAnalysis(args: {
  proposal: { baseTitle: string; proposedTitle: string; patch: unknown };
  baseContent: string;
  currentTitle: string;
  currentContent: string;
  existingDispositions?: Record<string, Disposition>;
  existingResolutions?: Record<string, string>;
}) {
  const patch = proposalPatch(args.proposal.patch);
  const proposedContent = documentPatchCodec.applyForward(
    args.baseContent,
    patch,
  );
  const currentPatch = documentPatchCodec.createPatch(
    args.baseContent,
    args.currentContent,
  );
  const merged = mergeContent(
    args.baseContent,
    args.currentContent,
    proposedContent,
  );
  const dispositions: Record<string, Disposition> = {
    ...(args.existingDispositions ?? {}),
  };
  const collisions: Array<{
    id: string;
    kind: "content" | "title";
    original: string;
    current: string;
    proposed: string;
    hunkIds: string[];
    resolution: Resolution | null;
  }> = [];

  const hunks: ReviewHunk[] = patch.hunks.map((hunk) => {
    const touching = currentPatch.hunks.filter((candidate) =>
      overlaps(hunk, candidate),
    );
    const exact = touching.some(
      (candidate) =>
        candidate.start === hunk.start &&
        candidate.removed.join("") === hunk.removed.join("") &&
        candidate.added.join("") === hunk.added.join(""),
    );
    if (exact) dispositions[hunk.id] = "already_present";
    else if (!dispositions[hunk.id]) dispositions[hunk.id] = "pending";
    let id: string | null = null;
    let current = hunk.removed.join("");
    if (touching.length && !exact) {
      current = touching.map((candidate) => candidate.added.join("")).join("");
      id = collisionId(
        "content",
        hunk.removed.join(""),
        current,
        hunk.added.join(""),
      );
      const saved = args.existingResolutions?.[id];
      collisions.push({
        id,
        kind: "content",
        original: hunk.removed.join(""),
        current,
        proposed: hunk.added.join(""),
        hunkIds: [hunk.id],
        resolution:
          saved === "keep_current" ||
          saved === "use_proposed" ||
          saved === "edited"
            ? saved
            : null,
      });
    }
    return {
      id: hunk.id,
      start: hunk.start,
      kind: "content" as const,
      summary: lineSummary(hunk),
      base: hunk.removed.join(""),
      proposed: hunk.added.join(""),
      current,
      disposition: dispositions[hunk.id],
      collisionId: id,
    };
  });

  const resolutions = { ...(args.existingResolutions ?? {}) };
  for (const collision of collisions)
    if (!(collision.id in resolutions)) resolutions[collision.id] = "";

  const diff = documentPatchCodec.displayDiff(
    args.baseContent,
    proposedContent,
  );
  let oldIndex = 0;
  const lines = diff.map((line) => {
    const hunk = patch.hunks.find((candidate) => {
      const end = candidate.start + Math.max(candidate.removed.length, 1);
      return oldIndex >= candidate.start && oldIndex < end;
    });
    const result = { ...line, hunkId: hunk?.id ?? null };
    if (line.kind !== "addition") oldIndex += 1;
    return result;
  });
  const workingContent =
    "contentMyst" in merged
      ? (merged.contentMyst ?? args.currentContent)
      : (merged.autoMergedContentMyst ?? args.currentContent);
  return {
    patch,
    proposedContent,
    hunks,
    lines,
    collisions,
    dispositions,
    resolutions,
    workingTitle: titleFromContent(workingContent),
    workingContent,
  };
}

type ProposalSummaryRow = {
  id: string;
  documentId: string;
  baseRevisionNumber: number;
  summary: string | null;
  status: string;
  integrationStatus: string;
  createdAt: Date;
  linesAdded: number;
  linesDeleted: number;
  hunkCount: number;
  rowVersion: number;
  creator: { displayName: string };
  mcpClientGrant?: { clientName: string } | null;
  document: { currentRevisionNumber: number };
  reviewDraft: {
    hunkDispositions: unknown;
    collisionResolutions: unknown;
  } | null;
};

function summaryResponse(row: ProposalSummaryRow) {
  const dispositions = (row.reviewDraft?.hunkDispositions ?? {}) as Record<
    string,
    Disposition
  >;
  const resolutions = (row.reviewDraft?.collisionResolutions ?? {}) as Record<
    string,
    string
  >;
  const reviewed = Object.values(dispositions).filter(
    (value) => value !== "pending",
  ).length;
  return {
    id: row.id,
    documentId: row.documentId,
    baseRevision: row.baseRevisionNumber,
    summary: row.summary,
    status: row.status,
    integrationStatus: row.integrationStatus,
    proposer: row.mcpClientGrant
      ? `${row.creator.displayName} via ${row.mcpClientGrant.clientName}`
      : row.creator.displayName,
    createdAt: row.createdAt.toISOString(),
    linesAdded: row.linesAdded,
    linesDeleted: row.linesDeleted,
    hunkCount: row.hunkCount,
    remainingCount:
      Math.max(0, row.hunkCount - reviewed) +
      Object.values(resolutions).filter((value) => !value).length,
    currentRevision: row.document.currentRevisionNumber,
    hasCollisions: Object.values(resolutions).some((value) => !value),
    hasReviewDraft: Boolean(row.reviewDraft),
    rowVersion: row.rowVersion,
  };
}

async function loadProposal(documentId: string, proposalId: string) {
  const row = await prisma.documentChangeProposal.findFirst({
    where: { id: proposalId, documentId },
    include: {
      creator: true,
      document: true,
      reviewDraft: true,
      mcpClientGrant: true,
    },
  });
  if (!row) throw fail("PROPOSAL_NOT_FOUND", "Proposal not found", 404);
  return row;
}

function ensureOpen(row: { status: string }) {
  if (row.status !== "open")
    throw fail("PROPOSAL_NOT_OPEN", "Proposal is no longer open", 409);
}

async function ensureReviewer(
  row: {
    document: {
      id: string;
      documentType: DocumentTypeData;
    };
  },
  userId: string,
  db: Parameters<typeof isDocumentOwner>[2] = prisma,
) {
  if (
    row.document.documentType !== "document_spec" &&
    !(await isDocumentOwner(row.document.id, userId, db))
  )
    throw fail(
      "FORBIDDEN",
      "Only the document owner can review or publish proposals",
      403,
    );
}

function complete(
  patch: ProposalPatch,
  dispositions: Record<string, string>,
  resolutions: Record<string, string>,
) {
  const ids = [...patch.hunks.map((hunk) => hunk.id)];
  if (ids.some((id) => !dispositions[id] || dispositions[id] === "pending"))
    throw fail("PROPOSAL_INCOMPLETE", "Every change must be reviewed", 409);
  if (Object.values(resolutions).some((value) => !value))
    throw fail(
      "PROPOSAL_COLLISION",
      "Every collision needs an explicit resolution",
      409,
    );
}

export async function reconcileComments(
  tx: Pick<typeof prisma, "documentComment" | "commentEvent">,
  documentId: string,
  before: string,
  after: string,
  revision: number,
) {
  const comments = await tx.documentComment.findMany({
    where: { documentId },
  });
  for (const comment of comments) {
    const result = reconcileAnchor(
      before,
      after,
      revision,
      comment.currentAnchor as never,
    );
    await tx.documentComment.update({
      where: { id: comment.id },
      data: ["attached", "unanchored"].includes(result.health)
        ? {
            currentAnchor: result.anchor
              ? (result.anchor as never)
              : Prisma.JsonNull,
            anchorHealth: result.health,
            lastReconciledRevision: revision,
            failedReconciliationRevision: null,
            anchorFailureCode: null,
            candidateAnchors: [],
            anchorConfidence: 1,
            anchorAlgorithmVersion: COMMENT_ALGORITHM_VERSION,
          }
        : {
            anchorHealth: result.health,
            failedReconciliationRevision: revision,
            anchorFailureCode: result.code,
            candidateAnchors: result.candidates as never,
            anchorAlgorithmVersion: COMMENT_ALGORITHM_VERSION,
          },
    });
    if (result.health === "ambiguous" || result.health === "orphaned")
      await tx.commentEvent.create({
        data: {
          commentId: comment.id,
          documentId,
          eventType:
            result.health === "ambiguous"
              ? "anchor_ambiguous"
              : "anchor_orphaned",
          revisionNumber: revision,
          metadata: { code: result.code },
        },
      });
  }
}

export async function createTrustedChangeProposal(args: {
  principal: Principal;
  documentId: string;
  baseRevision: number;
  contentMyst: string;
  summary?: string;
  editorialDraftId?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const base = await reconstruct(args.documentId, args.baseRevision, tx);
    const content = normalizeContent(args.contentMyst);
    const title = titleFromContent(content);
    const myst = assertPublishable(content, args.documentId);
    if (base.contentMyst === content && base.title === title)
      throw fail("NO_CHANGES", "No changes to propose", 409);
    const patch = trustedProposalPatch(base.contentMyst, content);
    const hunkCount = patch.hunks.length;
    if (hunkCount > 500)
      throw fail(
        "PROPOSAL_TOO_LARGE",
        "This proposal has too many separate changes; divide it into smaller proposals",
        413,
      );
    await tx.user.upsert({
      where: { id: args.principal.userId },
      update: { displayName: args.principal.displayName },
      create: {
        id: args.principal.userId,
        displayName: args.principal.displayName,
      },
    });
    const row = await tx.documentChangeProposal.create({
      data: {
        id: proposalGuid(),
        documentId: args.documentId,
        baseRevisionNumber: args.baseRevision,
        baseContentSha256: contentHash(base.contentMyst),
        proposedContentSha256: contentHash(content),
        patch: patch as never,
        baseTitle: base.title,
        proposedTitle: title,
        summary: args.summary?.trim() || null,
        ...counts(patch),
        hunkCount,
        createdBy: args.principal.userId,
        submittedVia: args.principal.channel,
        mcpClientGrantId: args.principal.clientGrantId,
      },
      include: {
        creator: true,
        document: true,
        reviewDraft: true,
        mcpClientGrant: true,
      },
    });
    await createProposalAssetReferences(tx, {
      contentMyst: content,
      documentId: args.documentId,
      proposalId: row.id,
      principal: args.principal,
      draftId: args.editorialDraftId,
    });
    if (args.editorialDraftId) {
      const claimed = await tx.editorialDraft.updateMany({
        where: {
          id: args.editorialDraftId,
          assignedTo: args.principal.userId,
          documentId: args.documentId,
          status: "open",
          proposalId: null,
        },
        data: {
          proposalId: row.id,
          status: "proposal_submitted",
          rowVersion: { increment: 1 },
        },
      });
      if (claimed.count !== 1)
        throw fail(
          "DRAFT_ALREADY_PROPOSED",
          "The draft is no longer open for a proposal",
          409,
        );
    }
    return {
      ...row,
      diagnostics: myst.diagnostics,
      supportProfile: SUPPORT_PROFILE,
    };
  });
}

export async function proposalRoutes(app: FastifyInstance) {
  app.post<{
    Params: Static<typeof DocumentParams>;
    Body: Static<typeof CreateChangeProposal>;
  }>(
    "/documents/:id/proposals",
    { schema: { params: DocumentParams, body: CreateChangeProposal } },
    async (request, reply) => {
      const principal = webPrincipal(request);
      const row = await createTrustedChangeProposal({
        principal,
        documentId: request.params.id,
        ...request.body,
      });
      reply.code(201);
      return {
        ...summaryResponse(row),
        diagnostics: row.diagnostics,
        supportProfile: row.supportProfile,
      };
    },
  );

  app.get<{
    Params: Static<typeof DocumentParams>;
    Querystring: Static<typeof ListQuery>;
  }>(
    "/documents/:id/proposals",
    { schema: { params: DocumentParams, querystring: ListQuery } },
    async (request) => {
      const limit = request.query.limit ?? 30;
      const rows = await prisma.documentChangeProposal.findMany({
        where: {
          documentId: request.params.id,
          status: request.query.status ?? "open",
          ...(request.query.cursor
            ? { createdAt: { gt: new Date(request.query.cursor) } }
            : {}),
        },
        include: {
          creator: true,
          document: true,
          reviewDraft: true,
          mcpClientGrant: true,
        },
        orderBy: { createdAt: "asc" },
        take: limit + 1,
      });
      return {
        items: rows.slice(0, limit).map(summaryResponse),
        nextCursor:
          rows.length > limit ? rows[limit]?.createdAt.toISOString() : null,
      };
    },
  );

  app.get<{ Params: Static<typeof Params> }>(
    "/documents/:id/proposals/:proposalId",
    { schema: { params: Params, response: { 200: ChangeProposalSummary } } },
    async (request) =>
      summaryResponse(
        await loadProposal(request.params.id, request.params.proposalId),
      ),
  );

  app.post<{ Params: Static<typeof Params> }>(
    "/documents/:id/proposals/:proposalId/review",
    { schema: { params: Params, response: { 200: ChangeProposalReview } } },
    async (request) => {
      const user = actor(request);
      let row = await loadProposal(
        request.params.id,
        request.params.proposalId,
      );
      ensureOpen(row);
      await ensureReviewer(row, user.id);
      const base = await reconstruct(row.documentId, row.baseRevisionNumber);
      if (contentHash(base.contentMyst) !== row.baseContentSha256)
        throw fail(
          "PATCH_INTEGRITY_FAILURE",
          "Proposal base hash mismatch",
          500,
        );
      const existingDispositions = (row.reviewDraft?.hunkDispositions ??
        {}) as Record<string, Disposition>;
      const existingResolutions = (row.reviewDraft?.collisionResolutions ??
        {}) as Record<string, string>;
      let analysis: ReturnType<typeof reviewAnalysis>;
      let workingTitle: string;
      let workingContent: string;
      const laterCollisions: Array<{
        id: string;
        kind: "content" | "title";
        original: string;
        current: string;
        proposed: string;
      }> = [];
      if (row.reviewDraft) {
        const reviewBase = await reconstruct(
          row.documentId,
          row.reviewDraft.reviewBaseRevisionNumber,
        );
        workingContent = documentPatchCodec.applyForward(
          reviewBase.contentMyst,
          row.reviewDraft.draftPatch as unknown as StoredPatch,
        );
        if (contentHash(workingContent) !== row.reviewDraft.draftContentSha256)
          throw fail(
            "PATCH_INTEGRITY_FAILURE",
            "Review draft hash mismatch",
            500,
          );
        if (
          row.document.currentRevisionNumber !==
          row.reviewDraft.reviewBaseRevisionNumber
        ) {
          const rebased = mergeContent(
            reviewBase.contentMyst,
            row.document.contentMyst,
            workingContent,
          );
          workingContent =
            "contentMyst" in rebased && rebased.contentMyst !== undefined
              ? rebased.contentMyst
              : (rebased.autoMergedContentMyst ?? row.document.contentMyst);
          if ("conflicts" in rebased)
            for (const conflict of rebased.conflicts ?? [])
              laterCollisions.push({
                id: collisionId(
                  "content-review",
                  conflict.base,
                  conflict.current,
                  conflict.proposed,
                ),
                kind: "content",
                original: conflict.base,
                current: conflict.current,
                proposed: conflict.proposed,
              });
        }
        workingTitle = titleFromContent(workingContent);
        analysis = reviewAnalysis({
          proposal: row,
          baseContent: base.contentMyst,
          currentTitle: row.document.title,
          currentContent: row.document.contentMyst,
          existingDispositions,
          existingResolutions,
        });
        for (const collision of laterCollisions) {
          const affected = analysis.hunks
            .filter((hunk) => hunk.disposition !== "rejected")
            .map((hunk) => hunk.id);
          const hunkIds = affected.length
            ? affected
            : analysis.hunks[0]
              ? [analysis.hunks[0].id]
              : [];
          const saved = existingResolutions[collision.id];
          analysis.collisions.push({
            ...collision,
            hunkIds,
            resolution:
              saved === "keep_current" ||
              saved === "use_proposed" ||
              saved === "edited"
                ? saved
                : null,
          });
          analysis.resolutions[collision.id] = saved ?? "";
          for (const id of hunkIds) {
            const hunk = analysis.hunks.find((item) => item.id === id);
            if (hunk) hunk.collisionId = collision.id;
          }
        }
      } else {
        analysis = reviewAnalysis({
          proposal: row,
          baseContent: base.contentMyst,
          currentTitle: row.document.title,
          currentContent: row.document.contentMyst,
        });
        workingTitle = analysis.workingTitle;
        workingContent = analysis.workingContent ?? row.document.contentMyst;
        await prisma.$transaction(async (tx) => {
          await tx.user.upsert({
            where: { id: user.id },
            update: { displayName: user.displayName },
            create: user,
          });
          await tx.changeProposalReviewDraft.create({
            data: {
              proposalId: row.id,
              reviewBaseRevisionNumber: row.document.currentRevisionNumber,
              reviewBaseContentSha256: row.document.contentSha256,
              draftContentSha256: contentHash(workingContent),
              draftPatch: documentPatchCodec.createPatch(
                row.document.contentMyst,
                workingContent,
              ) as never,
              reviewBaseTitle: row.document.title,
              draftTitle: workingTitle,
              hunkDispositions: analysis.dispositions,
              collisionResolutions: analysis.resolutions,
              reviewerEdits: [],
              reviewedBy: user.id,
            },
          });
        });
        row = await loadProposal(request.params.id, request.params.proposalId);
      }
      const myst = analyzeMyst(workingContent, row.documentId);
      return {
        proposal: summaryResponse(row),
        proposedTitle: row.proposedTitle,
        reviewBaseRevision: row.document.currentRevisionNumber,
        reviewBaseTitle: row.document.title,
        workingTitle,
        workingContentMyst: workingContent,
        hunks: analysis.hunks,
        lines: analysis.lines,
        collisions: analysis.collisions,
        dispositions: analysis.dispositions,
        collisionResolutions: analysis.resolutions,
        draftRowVersion: row.reviewDraft?.rowVersion ?? 1,
        proposalRowVersion: row.rowVersion,
        hasCommentChanges: Boolean(
          frozenCommentChanges(
            row.commentSnapshot as unknown as FrozenComments | null,
          ),
        ),
        publishable: myst.publishable,
        diagnostics: myst.diagnostics,
        supportProfile: SUPPORT_PROFILE,
        saved: true,
        assetChanges: await proposalAssetChanges(
          base.contentMyst,
          analysis.proposedContent,
        ),
      };
    },
  );

  app.patch<{
    Params: Static<typeof Params>;
    Body: Static<typeof SaveChangeProposalReview>;
  }>(
    "/documents/:id/proposals/:proposalId/review",
    { schema: { params: Params, body: SaveChangeProposalReview } },
    async (request) => {
      const user = actor(request);
      const row = await loadProposal(
        request.params.id,
        request.params.proposalId,
      );
      ensureOpen(row);
      await ensureReviewer(row, user.id);
      if (!row.reviewDraft)
        throw fail("REVIEW_DRAFT_NOT_FOUND", "Review draft not found", 404);
      if (
        request.body.reviewBaseRevision !== row.document.currentRevisionNumber
      )
        throw fail(
          "DOCUMENT_ADVANCED",
          "Document advanced during review",
          409,
          {
            currentRevision: row.document.currentRevisionNumber,
          },
        );
      const content = normalizeContent(request.body.contentMyst);
      const title = titleFromContent(content);
      await createProposalAssetReferences(prisma, {
        contentMyst: content,
        documentId: row.documentId,
        proposalId: row.id,
        principal: webPrincipal(request),
      });
      const base = await reconstruct(
        row.documentId,
        request.body.reviewBaseRevision,
      );
      const patch = proposalPatch(row.patch);
      const expectedIds = [...patch.hunks.map((hunk) => hunk.id)];
      if (expectedIds.some((id) => !request.body.dispositions[id]))
        throw fail(
          "PROPOSAL_INCOMPLETE",
          "Review state is missing a change",
          400,
        );
      if (
        Object.values(request.body.collisionResolutions).some(
          (value) =>
            value !== "" &&
            value !== "keep_current" &&
            value !== "use_proposed" &&
            value !== "edited",
        )
      )
        throw fail("PROPOSAL_COLLISION", "Invalid collision resolution", 400);
      const proposalBase = await reconstruct(
        row.documentId,
        row.baseRevisionNumber,
      );
      const authoritative = reviewAnalysis({
        proposal: row,
        baseContent: proposalBase.contentMyst,
        currentTitle: row.document.title,
        currentContent: row.document.contentMyst,
      });
      if (
        expectedIds.some(
          (id) =>
            request.body.dispositions[id] === "already_present" &&
            authoritative.dispositions[id] !== "already_present",
        )
      )
        throw fail(
          "PROPOSAL_INCOMPLETE",
          "Invalid already-present disposition",
          400,
        );
      const updated = await prisma.changeProposalReviewDraft.updateMany({
        where: {
          proposalId: row.id,
          rowVersion: request.body.rowVersion,
        },
        data: {
          reviewBaseRevisionNumber: request.body.reviewBaseRevision,
          reviewBaseContentSha256: contentHash(base.contentMyst),
          draftContentSha256: contentHash(content),
          draftPatch: documentPatchCodec.createPatch(
            base.contentMyst,
            content,
          ) as never,
          reviewBaseTitle: base.title,
          draftTitle: title,
          hunkDispositions: request.body.dispositions,
          collisionResolutions: request.body.collisionResolutions,
          reviewerEdits: (request.body.reviewerEdits ?? []) as never,
          reviewedBy: user.id,
          rowVersion: { increment: 1 },
        },
      });
      if (updated.count !== 1)
        throw fail(
          "PROPOSAL_ADVANCED",
          "Review draft was updated elsewhere",
          409,
        );
      const draft = await prisma.changeProposalReviewDraft.findUniqueOrThrow({
        where: { proposalId: row.id },
      });
      return {
        rowVersion: draft.rowVersion,
        updatedAt: draft.updatedAt.toISOString(),
      };
    },
  );

  app.post<{
    Params: Static<typeof Params>;
    Body: Static<typeof CompleteChangeProposalReview>;
  }>(
    "/documents/:id/proposals/:proposalId/publish",
    { schema: { params: Params, body: CompleteChangeProposalReview } },
    async (request) => {
      const user = actor(request);
      return prisma.$transaction(async (tx) => {
        await tx.user.upsert({
          where: { id: user.id },
          update: { displayName: user.displayName },
          create: user,
        });
        await tx.$queryRaw`SELECT id FROM document_change_proposals WHERE id = ${request.params.proposalId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM documents WHERE id = ${request.params.id} FOR UPDATE`;
        const row = await tx.documentChangeProposal.findFirst({
          where: {
            id: request.params.proposalId,
            documentId: request.params.id,
          },
          include: { document: true, reviewDraft: true },
        });
        if (!row) throw fail("PROPOSAL_NOT_FOUND", "Proposal not found", 404);
        await ensureReviewer(row, user.id, tx);
        if (row.status === "accepted")
          return {
            status: "accepted",
            appliedRevision:
              row.appliedRevisionNumber ?? row.document.currentRevisionNumber,
            document: {
              id: row.document.id,
              slug: row.document.slug,
              title: row.document.title,
              contentMyst: row.document.contentMyst,
              currentVersion: row.document.currentRevisionNumber,
              createdAt: row.document.createdAt.toISOString(),
              updatedAt: row.document.updatedAt.toISOString(),
            },
          };
        ensureOpen(row);
        if (row.rowVersion !== request.body.proposalRowVersion)
          throw fail("PROPOSAL_ADVANCED", "Proposal changed elsewhere", 409);
        if (!row.reviewDraft)
          throw fail("REVIEW_DRAFT_NOT_FOUND", "Review draft not found", 404);
        if (row.reviewDraft.rowVersion !== request.body.draftRowVersion)
          throw fail(
            "REVIEW_DRAFT_UNSAVED",
            "Save the latest review before publishing",
            409,
          );
        const patch = proposalPatch(row.patch);
        complete(
          patch,
          row.reviewDraft.hunkDispositions as Record<string, string>,
          row.reviewDraft.collisionResolutions as Record<string, string>,
        );
        const reviewBase = await reconstruct(
          row.documentId,
          row.reviewDraft.reviewBaseRevisionNumber,
          tx,
        );
        let content = documentPatchCodec.applyForward(
          reviewBase.contentMyst,
          row.reviewDraft.draftPatch as unknown as StoredPatch,
        );
        if (contentHash(content) !== row.reviewDraft.draftContentSha256)
          throw fail(
            "PATCH_INTEGRITY_FAILURE",
            "Review draft hash mismatch",
            500,
          );
        let title = titleFromContent(content);
        if (
          row.document.currentRevisionNumber !==
          row.reviewDraft.reviewBaseRevisionNumber
        ) {
          const merged = mergeContent(
            reviewBase.contentMyst,
            row.document.contentMyst,
            content,
          );
          if (!("contentMyst" in merged))
            throw fail(
              "PROPOSAL_COLLISION",
              "The document changed in an overlapping region during review",
              409,
              {
                baseRevision: row.reviewDraft.reviewBaseRevisionNumber,
                currentRevision: row.document.currentRevisionNumber,
                autoMergedContentMyst:
                  "contentMyst" in merged
                    ? merged.contentMyst
                    : merged.autoMergedContentMyst,
                conflicts:
                  "conflicts" in merged ? (merged.conflicts ?? []) : [],
              },
            );
          content = merged.contentMyst ?? row.document.contentMyst;
          title = titleFromContent(content);
        }
        assertPublishable(content, row.documentId);
        const contentChanged =
          content !== row.document.contentMyst || title !== row.document.title;
        if (
          !contentChanged &&
          !frozenCommentChanges(
            row.commentSnapshot as unknown as FrozenComments | null,
          )
        )
          throw fail(
            "NO_CHANGES",
            "Use finish without changes for an unchanged result",
            409,
          );
        const revision =
          row.document.currentRevisionNumber + (contentChanged ? 1 : 0);
        const revisionPatch = documentPatchCodec.createPatch(
          row.document.contentMyst,
          content,
        );
        const claimed = await tx.document.updateMany({
          where: {
            id: row.documentId,
            currentRevisionNumber: row.document.currentRevisionNumber,
            deletedAt: null,
          },
          data: {
            title,
            contentMyst: content,
            contentSha256: contentHash(content),
            currentRevisionNumber: revision,
          },
        });
        if (claimed.count !== 1)
          throw fail(
            "DOCUMENT_ADVANCED",
            "Document advanced while publishing",
            409,
          );
        if (contentChanged)
          await tx.documentRevision.create({
            data: {
              documentId: row.documentId,
              revisionNumber: revision,
              parentRevisionNumber: row.document.currentRevisionNumber,
              patch: revisionPatch as never,
              patchFormatVersion: PATCH_FORMAT_VERSION,
              parentContentSha256: row.document.contentSha256,
              contentSha256: contentHash(content),
              titleChanged: row.document.title !== title,
              previousTitle:
                row.document.title !== title ? row.document.title : null,
              newTitle: row.document.title !== title ? title : null,
              ...counts({
                ...revisionPatch,
                hunks: revisionPatch.hunks.map((h) => ({ ...h, id: "" })),
              }),
              changeSummary: row.summary,
              editBaseRevisionNumber: row.baseRevisionNumber,
              createdBy: user.id,
              changeProposalId: row.id,
            },
          });
        if (contentChanged)
          await createRevisionAssetReferences(tx, {
            contentMyst: content,
            documentId: row.documentId,
            revisionNumber: revision,
            principal: {
              userId: user.id,
              displayName: user.displayName,
              channel: "web",
              scopes: new Set(),
            },
          });
        const closed = await tx.documentChangeProposal.updateMany({
          where: { id: row.id, status: "open", rowVersion: row.rowVersion },
          data: {
            status: "accepted",
            appliedRevisionNumber: contentChanged ? revision : null,
            closedBy: user.id,
            closedAt: new Date(),
            rowVersion: { increment: 1 },
          },
        });
        if (closed.count !== 1)
          throw fail(
            "PROPOSAL_ADVANCED",
            "Proposal changed while publishing",
            409,
          );
        await tx.editorialDraft.updateMany({
          where: { proposalId: row.id },
          data: { status: "completed", rowVersion: { increment: 1 } },
        });
        if (contentChanged)
          await reconcileComments(
            tx,
            row.documentId,
            row.document.contentMyst,
            content,
            revision,
          );
        await mergeDraftComments(tx, {
          snapshot: row.commentSnapshot as unknown as FrozenComments | null,
          documentId: row.documentId,
          actorId: user.id,
          finalContent: content,
          revision,
          proposalId: row.id,
        });
        return {
          status: "accepted",
          appliedRevision: revision,
          document: {
            id: row.document.id,
            slug: row.document.slug,
            title,
            contentMyst: content,
            currentVersion: revision,
            createdAt: row.document.createdAt.toISOString(),
            updatedAt: new Date().toISOString(),
          },
        };
      });
    },
  );

  app.post<{
    Params: Static<typeof Params>;
    Body: Static<typeof CompleteChangeProposalReview>;
  }>(
    "/documents/:id/proposals/:proposalId/finish-without-changes",
    { schema: { params: Params, body: CompleteChangeProposalReview } },
    async (request) => {
      const user = actor(request);
      const row = await loadProposal(
        request.params.id,
        request.params.proposalId,
      );
      ensureOpen(row);
      await ensureReviewer(row, user.id);
      if (row.rowVersion !== request.body.proposalRowVersion)
        throw fail("PROPOSAL_ADVANCED", "Proposal changed elsewhere", 409);
      if (!row.reviewDraft)
        throw fail("REVIEW_DRAFT_NOT_FOUND", "Review draft not found", 404);
      if (row.reviewDraft.rowVersion !== request.body.draftRowVersion)
        throw fail(
          "REVIEW_DRAFT_UNSAVED",
          "Save the review before finishing",
          409,
        );
      complete(
        proposalPatch(row.patch),
        row.reviewDraft.hunkDispositions as Record<string, string>,
        row.reviewDraft.collisionResolutions as Record<string, string>,
      );
      const base = await reconstruct(
        row.documentId,
        row.reviewDraft.reviewBaseRevisionNumber,
      );
      let content = documentPatchCodec.applyForward(
        base.contentMyst,
        row.reviewDraft.draftPatch as unknown as StoredPatch,
      );
      let finishedTitle = titleFromContent(content);
      if (
        row.reviewDraft.reviewBaseRevisionNumber !==
        row.document.currentRevisionNumber
      ) {
        const merged = mergeContent(
          base.contentMyst,
          row.document.contentMyst,
          content,
        );
        if (!("contentMyst" in merged))
          throw fail(
            "PROPOSAL_COLLISION",
            "The document changed during review",
            409,
            {
              baseRevision: row.reviewDraft.reviewBaseRevisionNumber,
              currentRevision: row.document.currentRevisionNumber,
              autoMergedContentMyst:
                "contentMyst" in merged
                  ? merged.contentMyst
                  : merged.autoMergedContentMyst,
              conflicts: "conflicts" in merged ? merged.conflicts : [],
            },
          );
        content = merged.contentMyst ?? row.document.contentMyst;
        finishedTitle = titleFromContent(content);
      }
      if (
        content !== row.document.contentMyst ||
        finishedTitle !== row.document.title
      )
        throw fail(
          "NO_CHANGES",
          "The review result still contains changes",
          409,
        );
      const updated = await prisma.$transaction(async (tx) => {
        const changed = await tx.documentChangeProposal.updateMany({
          where: { id: row.id, status: "open", rowVersion: row.rowVersion },
          data: {
            status: "rejected",
            closedBy: user.id,
            closedAt: new Date(),
            rowVersion: { increment: 1 },
          },
        });
        if (changed.count === 1)
          await tx.editorialDraft.updateMany({
            where: { proposalId: row.id },
            data: { status: "completed", rowVersion: { increment: 1 } },
          });
        return changed;
      });
      if (updated.count !== 1)
        throw fail("PROPOSAL_ADVANCED", "Proposal changed elsewhere", 409);
      return { status: "rejected" };
    },
  );

  app.post<{
    Params: Static<typeof Params>;
    Body: Static<typeof WithdrawChangeProposal>;
  }>(
    "/documents/:id/proposals/:proposalId/withdraw",
    { schema: { params: Params, body: WithdrawChangeProposal } },
    async (request) => {
      const user = actor(request);
      const row = await loadProposal(
        request.params.id,
        request.params.proposalId,
      );
      ensureOpen(row);
      const isCollaborativeSpecification =
        row.document.documentType === "document_spec";
      if (
        !isCollaborativeSpecification &&
        row.createdBy !== user.id &&
        !(await isDocumentOwner(row.document.id, user.id))
      )
        throw fail("FORBIDDEN", "You cannot withdraw this proposal", 403);
      if (
        row.reviewDraft &&
        !isCollaborativeSpecification &&
        !(await isDocumentOwner(row.document.id, user.id))
      )
        throw fail(
          "FORBIDDEN",
          "Review has begun; only the owner may withdraw it",
          403,
        );
      const updated = await prisma.$transaction(async (tx) => {
        const changed = await tx.documentChangeProposal.updateMany({
          where: {
            id: row.id,
            status: "open",
            rowVersion: request.body.proposalRowVersion,
          },
          data: {
            status: "withdrawn",
            closedBy: user.id,
            closedAt: new Date(),
            rowVersion: { increment: 1 },
          },
        });
        if (changed.count === 1)
          await tx.editorialDraft.updateMany({
            where: { proposalId: row.id },
            data: {
              status: "open",
              proposalId: null,
              rowVersion: { increment: 1 },
            },
          });
        return changed;
      });
      if (updated.count !== 1)
        throw fail("PROPOSAL_ADVANCED", "Proposal changed elsewhere", 409);
      return { status: "withdrawn" };
    },
  );
}
