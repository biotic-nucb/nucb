import {
  DRAFT_REFRESH_INSTRUCTION,
  DRAFT_COMMENT_INSTRUCTION,
  DRAFT_WORKSPACE_INSTRUCTION,
} from "./agent-instructions.js";
import {
  assertWorkspaceAccess,
  issueWorkspaceLink,
  workspaceProvenance,
} from "../workspace/access.js";
import {
  assertSharedDraftEditor,
  canShareNewDraft,
  presentDraftOwners,
  publishedSharedDraft,
  sharedDraftWhere,
} from "../editorial/draft-owners.js";
import {
  readableDocument,
  requireReadableDocument,
  requireReadableDraftTargets,
} from "../documents/visibility.js";
import { isDocumentOwner, ownedBy } from "../documents/ownership.js";
import { validateContentViewers, viewerDiscovery } from "../viewers/service.js";
import {
  authoringReference,
  loadAuthoringContext,
} from "../editorial/authoring-context.js";
import { analyzeMyst, assertPublishable, SUPPORT_PROFILE } from "@nucb/myst";
import {
  initializeDraftComments,
  ensureDraftComments,
  freezeDraftComments,
  hasDraftCommentChanges,
  mergeDraftComments,
  wordingConflicts,
  type FrozenComments,
  type WordingChoices,
} from "../comments/drafts.js";
import { createHash, randomBytes } from "node:crypto";
import {
  DOCUMENT_TYPE_GUIDE_IDS,
  assetGuid,
  documentGuid,
  editGuid,
  prisma,
  proposalGuid,
  draftGuid,
  userGroupIds,
} from "@nucb/database";
import { Prisma } from "@nucb/database";
import type { Principal } from "../../auth/principal.js";
import { fail, requireScope } from "../../auth/principal.js";
import {
  createRevisionAssetReferences,
  ingestProtocolAsset,
  prepareProtocolAsset,
  presentProtocolAsset,
  shortSha256,
} from "../assets/service.js";
import { assetStore } from "../assets/store.js";
import { CANONICAL_ASSET_PATH_PATTERN } from "../assets/constants.js";
import {
  assetReferenceAlias,
  findLocalAssetReferences,
  parseAssetReferences,
} from "../assets/references.js";
import {
  contentHash,
  documentPatchCodec,
  mergeContent,
  normalizeContent,
  PATCH_FORMAT_VERSION,
  titleFromContent,
  hasUnresolvedMergeConflict,
} from "../documents/history.js";
import { reconstruct } from "../documents/routes.js";
import {
  consumeSavedEdits,
  savedEditsChanged,
} from "../documents/saved-edit-state.js";
import {
  reconcileComments,
  trustedProposalPatch,
} from "../documents/proposals.js";
import {
  assertCommentEditable,
  canEditCommentBody,
  canCloseComment,
  reconcileAnchor,
  verifyAnchor,
} from "../comments/service.js";
import type { CommentAnchorV1Data, DocumentTypeData } from "@nucb/contracts";
import { assertDocumentTypeAvailable } from "../documents/type-availability.js";
import {
  activeWorkingDraft,
  selectWorkingDraft,
} from "../documents/working-drafts.js";

const DRAFT_BEARER_TTL_MS = 4 * 60 * 60 * 1000;
const EDIT_TTL_MS = 4 * 60 * 60 * 1000;
const DOCUMENT_LIMIT = 2_000_000;

const hash = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex");

const apiOrigin = () =>
  (
    process.env.API_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 3000}`
  ).replace(/\/$/, "");

const webOrigin = () =>
  (
    process.env.WEB_ORIGIN ??
    process.env.API_PUBLIC_URL ??
    "http://localhost:5183"
  ).replace(/\/$/, "");

export const draftPreviewUrl = (draftId: string) =>
  `${webOrigin()}/editorial-drafts/${draftId}/preview`;

export const draftDocumentEtag = (candidate: {
  revision: number;
  contentSha256: string;
}) =>
  `"draft-document-${candidate.revision}-sha256-${candidate.contentSha256}"`;

const draftDocumentUrl = (draftId: string, docGuid: string) =>
  `${apiOrigin()}/drafts/${draftId}/documents/${docGuid}.md`;

const draftSourceUrl = (draftId: string, docGuid: string) =>
  `${apiOrigin()}/drafts/${draftId}/sources/${docGuid}.md`;

const draftCommentsUrl = (draftId: string, docGuid: string) =>
  `${apiOrigin()}/drafts/${draftId}/documents/${docGuid}/comments`;

// Drafts only expire when their creator set an explicit expiresAt. Otherwise
// the requester keeps the draft until they publish, propose, or discard it.
function expired(status: string, expiresAt: Date | null) {
  return (
    ["ready", "in_progress"].includes(status) &&
    expiresAt !== null &&
    expiresAt <= new Date()
  );
}

function writableDraft(draft: { status: string; expiresAt: Date | null }) {
  return (
    draft.status === "in_progress" && !expired(draft.status, draft.expiresAt)
  );
}

async function expireDraftIfNeeded(draft: {
  id: string;
  status: string;
  expiresAt: Date | null;
}) {
  if (!expired(draft.status, draft.expiresAt)) return false;
  await prisma.$transaction([
    prisma.draft.updateMany({
      where: { id: draft.id, status: { in: ["ready", "in_progress"] } },
      data: { status: "expired", bearerHash: null, bearerExpiresAt: null },
    }),
    prisma.draftDocumentCandidate.deleteMany({ where: { draftId: draft.id } }),
    prisma.draftPreviewComment.deleteMany({ where: { draftId: draft.id } }),
    prisma.asset.updateMany({
      where: { protocolDraftId: draft.id, references: { none: {} } },
      data: { protocolDraftId: null },
    }),
    prisma.editorialDraft.updateMany({
      where: { id: draft.id, status: "open" },
      data: { status: "withdrawn", rowVersion: { increment: 1 } },
    }),
  ]);
  return true;
}

export async function cleanupExpiredDrafts(now = new Date()) {
  const drafts = await prisma.draft.findMany({
    where: {
      status: { in: ["ready", "in_progress"] },
      expiresAt: { lte: now },
    },
    select: { id: true, status: true, expiresAt: true },
  });
  let count = 0;
  for (const draft of drafts) if (await expireDraftIfNeeded(draft)) count += 1;
  return count;
}

function draftAllowed(
  draft: { assignedTo: string; mcpClientGrantId: string | null },
  principal: Principal,
) {
  return (
    draft.assignedTo === principal.userId &&
    (!draft.mcpClientGrantId ||
      draft.mcpClientGrantId === principal.clientGrantId)
  );
}

export async function draftOpen(principal: Principal, draftGuid: string) {
  requireScope(principal, "drafts:read");
  if (principal.channel !== "mcp" || !principal.clientGrantId)
    throw fail("DRAFT_NOT_FOUND", "Draft not found", 404);
  const draft = await prisma.draft.findUnique({
    where: { id: draftGuid },
    include: {
      targets: {
        orderBy: { docGuid: "asc" },
        include: { candidate: true },
      },
      stagedAssets: {
        where: { status: "ready" },
        orderBy: { canonicalName: "asc" },
      },
      proposals: { orderBy: { id: "asc" } },
    },
  });
  if (!draft || !draftAllowed(draft, principal))
    throw fail("DRAFT_NOT_FOUND", "Draft not found", 404);
  await requireReadableDraftTargets(draft.targets, principal.userId);
  if (await expireDraftIfNeeded(draft))
    throw fail("DRAFT_EXPIRED", "Draft expired", 410);
  if (draft.status === "committed") {
    if (draft.commitResult)
      return draft.commitResult as {
        draftGuid: string;
        status: "committed";
        proposals: Array<{
          proposalId: string;
          docGuid: string;
          integrationStatus: string;
        }>;
      };
    return {
      draftGuid: draft.id,
      status: "committed" as const,
      proposals: draft.proposals.map((proposal) => ({
        proposalId: proposal.id,
        docGuid: proposal.documentId,
        integrationStatus: proposal.integrationStatus,
      })),
    };
  }
  if (draft.status === "expired")
    throw fail("DRAFT_EXPIRED", "Draft expired", 410, { retryable: false });
  if (draft.status === "committing")
    throw fail(
      "DRAFT_NOT_WRITABLE",
      "The requester is accepting this draft",
      409,
      {
        retryable: true,
        nextAction: `Call draft_open again with only {"draftGuid":"${draft.id}"} in a few seconds to read the result.`,
      },
    );
  if (draft.status === "cancelled")
    throw fail("DRAFT_DISCARDED", "The requester discarded this draft", 409, {
      retryable: false,
      nextAction:
        "Tell the user this draft was discarded. If they want to start again, ask them for a new draft id.",
    });
  if (!["ready", "in_progress"].includes(draft.status))
    throw fail("DRAFT_NOT_WRITABLE", "Draft is no longer writable", 409, {
      retryable: false,
    });
  if (await ensureDraftComments(draft)) return draftOpen(principal, draftGuid);
  const { targetContextById, authoringGuide } = await draftTargetContexts(
    draft.id,
    draft.targets,
    draft.assignedTo,
  );
  const acceptActions = await draftAcceptActions(draft);
  const bearer = `draftsec_${randomBytes(32).toString("base64url")}`;
  const bearerExpiresAt = new Date(
    Math.min(
      draft.expiresAt?.getTime() ?? Infinity,
      Date.now() + DRAFT_BEARER_TTL_MS,
    ),
  );
  const opened = await prisma.draft.updateMany({
    where: {
      id: draft.id,
      status: { in: ["ready", "in_progress"] },
      workspaceRevision: draft.workspaceRevision,
    },
    data: {
      status: "in_progress",
      bearerHash: hash(bearer),
      bearerExpiresAt,
      mcpClientGrantId: principal.clientGrantId,
      agentActiveAt: new Date(),
      reviewStatus: "drafting",
    },
  });
  if (opened.count !== 1)
    throw fail(
      "DRAFT_ADVANCED",
      "This draft changed or closed while the agent was opening it. Open it again to read the current state.",
      409,
      { retryable: true },
    );
  const updated = await prisma.draft.findUniqueOrThrow({
    where: { id: draft.id },
  });
  return {
    draftGuid: draft.id,
    status: updated.status,
    instructions: draft.instructions,
    expiresAt: draft.expiresAt?.toISOString() ?? null,
    bearer,
    bearerExpiresAt: bearerExpiresAt.toISOString(),
    authoringGuide,
    viewerCatalog: viewerDiscovery(),
    assetUploadUrl: draftAssetUploadUrl(draft.id),
    ...(await issueWorkspaceLink(principal, draft.id, { skipPrivate: true })),
    reviewUrl: draftPreviewUrl(draft.id),
    workspaceRevision: updated.workspaceRevision,
    feedbackSequence: updated.feedbackSequence,
    ...(draft.previewRevision !== null
      ? { previewUrl: draftPreviewUrl(draft.id) }
      : {}),
    targets: draft.targets.map((target) => ({
      ...draftTargetResult(
        draft.id,
        target,
        targetContextById.get(target.docGuid),
      ),
      acceptAction: acceptActions.get(target.docGuid)!,
      ...(target.candidate
        ? {
            revision: target.candidate.revision,
            etag: draftDocumentEtag(target.candidate),
            lastEditor: target.candidate.lastEditorType,
          }
        : {}),
    })),
    permittedContext: draft.permittedContext,
    manifestUrl: `${apiOrigin()}/drafts/${draft.id}`,
    nextActions: draftNextActions(draft.id, draft.targets),
  };
}

// What the requester's Accept button does for each target: owners (and
// authors of brand-new documents) publish directly; everyone else sends a
// change proposal to the document's owner.
export async function draftAcceptActions(draft: {
  assignedTo: string;
  targets: Array<{
    docGuid: string;
    operation: string;
    commentPolicy?: string | null;
    commentEditorId?: string | null;
  }>;
}) {
  const owned = new Set(
    (
      await prisma.document.findMany({
        where: {
          id: {
            in: draft.targets
              .filter((target) => target.operation === "update")
              .map((target) => target.docGuid),
          },
          ...ownedBy(draft.assignedTo, await userGroupIds(draft.assignedTo)),
        },
        select: { id: true },
      })
    ).map((document) => document.id),
  );
  for (const target of draft.targets) {
    if (target.commentEditorId && target.commentEditorId !== draft.assignedTo)
      throw fail(
        "COMMENT_POLICY_CHANGED",
        "Draft editor changed; start a new draft",
        409,
      );
    if (
      target.commentPolicy === "owner_merge" &&
      target.operation !== "create" &&
      !owned.has(target.docGuid)
    )
      throw fail(
        "COMMENT_POLICY_CHANGED",
        "Document ownership changed; start a new draft",
        409,
      );
  }
  return new Map<string, "publish" | "propose">(
    draft.targets.map((target) => [
      target.docGuid,
      target.operation === "create" || owned.has(target.docGuid)
        ? "publish"
        : "propose",
    ]),
  );
}

type TransferTarget = {
  operation: string;
  docGuid: string;
  documentType?: keyof typeof DOCUMENT_TYPE_GUIDE_IDS | null;
  baseVersion: number | null;
};

const draftAssetUploadUrl = (draftId: string) =>
  `${apiOrigin()}/drafts/${draftId}/assets`;

type DraftTargetContext = {
  documentType: keyof typeof DOCUMENT_TYPE_GUIDE_IDS;
  documentSpecification: {
    docGuid: string;
    name: string;
    contentUrl: string;
  };
};

async function draftTargetContexts(
  draftId: string,
  targets: TransferTarget[],
  userId: string,
) {
  // Older update targets did not persist the type. Their document remains a
  // valid fallback. Older protocol create targets used the default guide type.
  const legacyUpdateIds = targets
    .filter((target) => target.operation === "update" && !target.documentType)
    .map((target) => target.docGuid);
  const legacyDocuments = await prisma.document.findMany({
    where: { id: { in: legacyUpdateIds }, deletedAt: null },
    select: { id: true, documentType: true },
  });
  const legacyTypes = new Map(
    legacyDocuments.map((document) => [document.id, document.documentType]),
  );
  const types = targets.map((target) => {
    const documentType =
      target.documentType ??
      (target.operation === "create"
        ? "guide"
        : legacyTypes.get(target.docGuid));
    if (!documentType)
      throw fail(
        "DOCUMENT_SPECIFICATION_NOT_FOUND",
        `The document type for ${target.docGuid} was not found`,
        500,
      );
    return { target, documentType };
  });
  const context = await loadAuthoringContext(
    types.map(({ documentType }) => documentType),
    userId,
  );
  const authoringGuide = {
    ...authoringReference(context.authoringGuide),
    contentUrl: `${draftSourceUrl(draftId, context.authoringGuide.id)}?version=${context.authoringGuide.currentRevisionNumber}`,
  };
  const targetContextById = new Map<string, DraftTargetContext>(
    types.map(({ target, documentType }) => {
      const specification = context.specifications.get(documentType)!;
      return [
        target.docGuid,
        {
          documentType,
          documentSpecification: {
            docGuid: specification.id,
            name: specification.title,
            contentUrl: draftSourceUrl(draftId, specification.id),
          },
        },
      ];
    }),
  );
  return { targetContextById, authoringGuide };
}

function presentDraftTarget(
  draftId: string,
  target: TransferTarget & { candidate?: unknown },
  context?: DraftTargetContext,
) {
  return {
    operation: target.operation,
    docGuid: target.docGuid,
    ...(context ?? {}),
    ...(target.baseVersion ? { baseVersion: target.baseVersion } : {}),
    ...(target.operation === "update"
      ? {
          contentUrl: draftSourceUrl(draftId, target.docGuid),
          baseContentUrl: draftSourceUrl(draftId, target.docGuid),
        }
      : {}),
    ...(Object.hasOwn(target, "candidate")
      ? { candidateStaged: Boolean(target.candidate) }
      : {}),
  };
}

function draftTargetResult(
  draftId: string,
  target: TransferTarget & { candidate?: unknown },
  context?: DraftTargetContext,
) {
  const result = presentDraftTarget(draftId, target, context);
  return {
    ...result,
    candidateUploadUrl: draftDocumentUrl(draftId, target.docGuid),
    ...(target.candidate
      ? { contentUrl: draftDocumentUrl(draftId, target.docGuid) }
      : {}),
    commentsUrl: draftCommentsUrl(draftId, target.docGuid),
  };
}

function draftNextActions(
  draftId: string,
  targets: Array<TransferTarget & { candidate?: unknown }>,
) {
  const drafted = targets.some((target) => target.candidate);
  return [
    'HTTP transfers: returned transfer URLs are ordinary HTTP endpoints, not MCP tool parameters. Every download and upload needs the returned Draft bearer in an HTTP "Authorization: Bearer …" header, so it requires an HTTP client that can set request headers, such as Bash with curl. localhost and 127.0.0.1 URLs are reachable only from the user\'s own machine. Download authoringGuide.contentUrl and every documentSpecification.contentUrl before writing. The shared guide applies to every document type; type-specific style guides add requirements.' +
      " " +
      DRAFT_REFRESH_INSTRUCTION,
    ...(drafted
      ? [
          `A draft already exists. Before revising, GET the manifest (${apiOrigin()}/drafts/${draftId}), each target's contentUrl, and its commentsUrl: the requester may have edited or commented since your last read or write, even if their latest chat message does not mention it.`,
        ]
      : []),
    ...targets
      .filter((target) => target.operation === "update")
      .map(
        (target) =>
          `Download the published version of ${target.docGuid} with HTTP GET using local curl and the Draft bearer from ${draftSourceUrl(draftId, target.docGuid)}.`,
      ),
    `Upload any new asset file with HTTP POST using local curl to ${draftAssetUploadUrl(draftId)}. Send the Draft bearer in the Authorization header and use multipart/form-data with exactly one field named "file". Any file extension is accepted, up to 10 MB per file. Reference the same filename in the Markdown; use image syntax for PNG, JPEG, WebP, or SVG and ordinary download links for other files. draft_submit_change rewrites the reference to the stored asset.`,
    ...targets.map(
      (target) =>
        `Upload UTF-8 Markdown for ${target.docGuid} with HTTP PUT using local curl to ${draftDocumentUrl(draftId, target.docGuid)}. Send the Draft bearer in the Authorization header, set Content-Type to "text/markdown; charset=utf-8", and send the raw Markdown bytes as the body. When a draft already exists, also send If-Match with the ETag of the version you started from.`,
    ),
    `On the first editing pass and every later pass, GET each target’s commentsUrl before editing, even before any candidate exists. Read the returned comments snapshot (open by default), including unanchored quotes. Use includeClosed=true to retrieve closed history; items is the incremental event stream. ${DRAFT_COMMENT_INSTRUCTION}`,
    `After every document and asset is uploaded, call draft_submit_change with only {"draftGuid":"${draftId}"}. ${DRAFT_WORKSPACE_INSTRUCTION} Summarize your work in chat, not in comments.`,
  ];
}

// Manual new-document saves use the same private workspace and publication
// boundary as other drafts. Persist the candidate and its history atomically;
// unfinished source is validated only when the user chooses to publish.
export async function saveNewDocumentDraft(
  principal: Principal,
  args: {
    documentType: DocumentTypeData;
    contentMyst: string;
    isPublic?: boolean;
  },
) {
  if (principal.channel !== "web")
    throw fail("WEB_SESSION_REQUIRED", "Sign in to save a document draft", 403);
  assertDocumentTypeAvailable(args.documentType);
  const contentMyst = normalizeContent(args.contentMyst);
  const id = draftGuid();
  const docGuid = documentGuid();
  await prisma.$transaction(async (tx) => {
    const draft = await tx.draft.create({
      data: {
        id,
        instructions: "Continue writing this document.",
        assignedTo: principal.userId,
        createdBy: principal.userId,
        status: "in_progress",
        reviewStatus: "saved",
        workspaceRevision: 1,
        previewRevision: 1,
        previewedAt: new Date(),
        reviewUpdatedAt: new Date(),
        targets: {
          create: {
            docGuid,
            operation: "create",
            documentType: args.documentType,
            publishPublicly: args.isPublic ?? false,
            candidate: {
              create: {
                draftId: id,
                contentMyst,
                contentSha256: contentHash(contentMyst),
                lastEditorType: "user",
                lastEditorUserId: principal.userId,
              },
            },
          },
        },
      },
      include: { candidates: true },
    });
    await initializeDraftComments(tx, id);
    await recordDraftDocumentRevision(tx, draft.candidates[0]!);
  });
  return {
    draftGuid: id,
    docGuid,
    href: `/editorial-drafts/${id}/preview`,
  };
}

export async function createDraft(
  principal: Principal,
  args: {
    instructions: string;
    assignedTo?: string;
    expiresAt?: string;
    permittedContext?: string[];
    targets: Array<{
      operation: "create" | "update";
      docGuid?: string;
      documentType?: DocumentTypeData;
    }>;
  },
) {
  if (!args.targets.length)
    throw fail(
      "DRAFT_CANDIDATE_MISSING",
      "A Draft needs at least one document target",
      400,
    );
  const targets: Prisma.DraftDocumentTargetCreateWithoutDraftInput[] = [];
  for (const item of args.targets) {
    const docGuid = item.docGuid ?? documentGuid();
    if (item.operation === "update") {
      if (!item.docGuid)
        throw fail(
          "DOCUMENT_BASE_NOT_FOUND",
          "Update targets require a document",
          400,
        );
      const document = await prisma.document.findFirst({
        where: {
          id: docGuid,
          deletedAt: null,
          ...(await readableDocument(principal.userId)),
        },
      });
      if (!document)
        throw fail("DOCUMENT_BASE_NOT_FOUND", "Document base not found", 404);
      targets.push({
        docGuid,
        operation: item.operation,
        documentType: document.documentType,
        baseVersion: document.currentRevisionNumber,
        baseSha256: document.contentSha256,
      });
      continue;
    }
    if (item.docGuid)
      throw fail(
        "DOCUMENT_TARGET_NOT_ALLOWED",
        "Create targets receive a server-allocated Document ID",
        400,
      );
    if (!item.documentType)
      throw fail(
        "DOCUMENT_TYPE_REQUIRED",
        "Create targets require a document type",
        400,
      );
    assertDocumentTypeAvailable(item.documentType);
    targets.push({
      docGuid,
      operation: item.operation,
      documentType: item.documentType,
      baseVersion: null,
      baseSha256: null,
    });
  }
  if (new Set(targets.map((item) => item.docGuid)).size !== targets.length)
    throw fail("DRAFT_NOT_ALLOWED", "Draft targets must be unique", 400);
  const expiresAt = args.expiresAt ? new Date(args.expiresAt) : null;
  if (
    expiresAt &&
    (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date())
  )
    throw fail("DRAFT_EXPIRED", "Draft expiration must be in the future", 400);
  const assignedTo = args.assignedTo ?? principal.userId;
  await Promise.all([
    prisma.user.upsert({
      where: { id: principal.userId },
      update: { displayName: principal.displayName },
      create: { id: principal.userId, displayName: principal.displayName },
    }),
    assignedTo === principal.userId
      ? Promise.resolve()
      : prisma.user.findUniqueOrThrow({
          where: { id: assignedTo, disabledAt: null },
        }),
  ]);
  const draft = await prisma.$transaction(async (tx) => {
    // The account editor and agents serialize creation on the same assignee.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${assignedTo}::uuid FOR UPDATE`;
    if (
      assignedTo === principal.userId &&
      args.targets.length === 1 &&
      args.targets[0]!.operation === "update"
    ) {
      const documentId = args.targets[0]!.docGuid!;
      if (
        principal.channel === "mcp" &&
        !(await isDocumentOwner(documentId, principal.userId, tx))
      )
        throw fail(
          "DOCUMENT_OWNER_REQUIRED",
          "Agents can only start edit drafts for documents owned by the connected user.",
          403,
          {
            nextAction:
              "Ask the user to create the draft in the UI first, then use draft_open with its ID.",
          },
        );
      const resumed = await selectWorkingDraft(
        tx,
        { ...principal, userId: assignedTo },
        { documentId, instructions: args.instructions },
      );
      if (
        principal.channel === "mcp" &&
        resumed.mcpClientGrantId &&
        resumed.mcpClientGrantId !== principal.clientGrantId
      )
        throw fail(
          "DRAFT_CLIENT_MISMATCH",
          "Your working draft is connected to another agent client. Open it on the account website to manage agent access.",
          409,
        );
      return tx.draft.update({
        where: { id: resumed.id },
        data: {
          instructions:
            resumed.instructions === args.instructions
              ? resumed.instructions
              : `${resumed.instructions}\n\n${args.instructions}`,
          permittedContext: [
            ...new Set([
              ...(Array.isArray(resumed.permittedContext)
                ? resumed.permittedContext.filter(
                    (item): item is string => typeof item === "string",
                  )
                : []),
              ...(args.permittedContext ?? []),
            ]),
          ],
        },
        include: { targets: true },
      });
    }
    // Do not silently fork overlapping grouped work. The user can explicitly
    // open the existing group or finish it before starting another group.
    const overlap = await tx.draftDocumentTarget.findFirst({
      where: {
        docGuid: {
          in: targets
            .filter((target) => target.operation === "update")
            .map((target) => target.docGuid),
        },
        draft: { assignedTo, ...activeWorkingDraft() },
      },
    });
    const legacyOverlap = await tx.documentSavedEdit.findFirst({
      where: {
        userId: assignedTo,
        documentId: {
          in: targets
            .filter((target) => target.operation === "update")
            .map((target) => target.docGuid),
        },
      },
    });
    if ((overlap || legacyOverlap) && assignedTo === principal.userId)
      throw fail(
        "WORKING_DRAFT_CHOICE_REQUIRED",
        "A document already has unfinished work. Continue that draft before starting an overlapping group.",
        409,
      );
    const created = await tx.draft.create({
      data: {
        id: draftGuid(),
        instructions: args.instructions,
        permittedContext: args.permittedContext ?? [],
        assignedTo,
        createdBy: principal.userId,
        mcpClientGrantId:
          principal.channel === "mcp" ? principal.clientGrantId : undefined,
        expiresAt,
        targets: { create: targets },
      },
      include: { targets: true },
    });
    await initializeDraftComments(tx, created.id);
    await requireReadableDraftTargets(targets, assignedTo, tx);
    if (assignedTo !== principal.userId)
      await requireReadableDraftTargets(targets, principal.userId, tx);
    // Comment initialization locks every target document until commit. Check
    // ownership under those locks so an MCP-created edit cannot race a transfer.
    const updateIds = targets
      .filter((target) => target.operation === "update")
      .map((target) => target.docGuid);
    if (principal.channel === "mcp" && updateIds.length) {
      const owned = await tx.document.count({
        where: {
          id: { in: updateIds },
          ...ownedBy(
            principal.userId,
            await userGroupIds(principal.userId, tx),
          ),
          deletedAt: null,
        },
      });
      if (owned !== updateIds.length)
        throw fail(
          "DOCUMENT_OWNER_REQUIRED",
          "Agents can only start edit drafts for documents owned by the connected user. For someone else's document, the user must create the draft in the UI first.",
          403,
          {
            nextAction:
              "Ask the user to create an edit draft in the document UI, then use draft_open with that draft's ID.",
          },
        );
    }
    return tx.draft.findUniqueOrThrow({
      where: { id: created.id },
      include: { targets: true },
    });
  });
  return {
    draftGuid: draft.id,
    status: draft.status,
    instructions: draft.instructions,
    expiresAt: draft.expiresAt?.toISOString() ?? null,
    permittedContext: draft.permittedContext,
    targets: draft.targets.map((target) => ({
      operation: target.operation,
      docGuid: target.docGuid,
      ...(target.baseVersion ? { baseVersion: target.baseVersion } : {}),
    })),
  };
}

export async function draftFromBearer(draftGuid: string, bearer: string) {
  const draft = await prisma.draft.findUnique({
    where: { id: draftGuid },
    include: {
      targets: {
        orderBy: { docGuid: "asc" },
        include: { candidate: true },
      },
      candidates: { orderBy: { createdAt: "asc" } },
      stagedAssets: {
        where: { status: "ready" },
        orderBy: { canonicalName: "asc" },
      },
      proposals: { orderBy: { id: "asc" } },
      mcpClientGrant: true,
      assignee: { select: { displayName: true } },
    },
  });
  if (
    draft &&
    (draft.status === "expired" || expired(draft.status, draft.expiresAt))
  ) {
    await expireDraftIfNeeded(draft);
    throw fail("DRAFT_EXPIRED", "Draft expired", 410, { retryable: false });
  }
  const valid =
    draft &&
    writableDraft(draft) &&
    draft.bearerExpiresAt &&
    draft.bearerExpiresAt > new Date() &&
    draft.bearerHash === hash(bearer) &&
    draft.mcpClientGrant &&
    !draft.mcpClientGrant.revokedAt &&
    draft.mcpClientGrant.expiresAt > new Date();
  if (!valid) {
    if (draft?.status === "cancelled")
      throw fail("DRAFT_DISCARDED", "The requester discarded this draft", 409, {
        retryable: false,
      });
    if (draft?.status === "committed")
      throw fail(
        "DRAFT_NOT_WRITABLE",
        "The requester already accepted this draft",
        409,
        {
          retryable: false,
          nextAction: `Call draft_open with only {"draftGuid":"${draft.id}"} to read the result.`,
        },
      );
    throw fail("DRAFT_NOT_ALLOWED", "Draft access is not authorized", 401, {
      retryable: true,
      nextAction: `The Draft bearer may have expired. Call draft_open with only {"draftGuid":"${draftGuid}"} to get a new one.`,
    });
  }
  await requireReadableDraftTargets(draft.targets, draft.assignedTo);
  if (await ensureDraftComments(draft))
    return draftFromBearer(draftGuid, bearer);
  return draft;
}

export async function draftForBrowser(
  draftGuid: string,
  principal: Principal,
  { allowShared = false, publishedDestination = false } = {},
) {
  if (principal.channel !== "web")
    throw fail("DRAFT_NOT_FOUND", "Draft not found", 404);
  const load = (where: Prisma.DraftWhereInput) =>
    prisma.draft.findFirst({
      where: { id: draftGuid, ...where },
      include: {
        targets: {
          orderBy: { docGuid: "asc" },
          include: { candidate: true },
        },
        candidates: { orderBy: { createdAt: "asc" } },
        stagedAssets: {
          where: { status: "ready" },
          orderBy: { canonicalName: "asc" },
        },
        proposals: { orderBy: { id: "asc" } },
        mcpClientGrant: true,
        assignee: { select: { displayName: true } },
      },
    });
  const draft =
    (await load({ assignedTo: principal.userId })) ??
    (allowShared ? await load(await sharedDraftWhere(principal.userId)) : null);
  if (!draft && publishedDestination) {
    const documentId = await publishedSharedDraft(draftGuid, principal.userId);
    if (documentId)
      throw fail("DRAFT_PUBLISHED", "This draft has been published.", 409, {
        documentId,
      });
  }
  if (
    !draft ||
    (draft.assignedTo !== principal.userId && !canShareNewDraft(draft))
  )
    throw fail("DRAFT_NOT_FOUND", "Draft not found", 404);
  await requireReadableDraftTargets(draft.targets, principal.userId);
  if (await expireDraftIfNeeded(draft))
    return {
      ...draft,
      status: "expired",
      candidates: [],
      stagedAssets: [],
      targets: draft.targets.map((target) => ({
        ...target,
        candidate: null,
      })),
    };
  if (await ensureDraftComments(draft))
    return draftForBrowser(draftGuid, principal, {
      allowShared,
      publishedDestination,
    });
  return draft;
}

/** Authorize draft collaboration without granting account/review authority. */
export async function draftForEditing(draftGuid: string, principal: Principal) {
  if (principal.channel !== "draft-workspace")
    return draftForBrowser(draftGuid, principal, { allowShared: true });
  await assertWorkspaceAccess(principal, draftGuid);
  const draft = await prisma.draft.findUniqueOrThrow({
    where: { id: draftGuid },
    include: {
      targets: { orderBy: { docGuid: "asc" }, include: { candidate: true } },
      candidates: { orderBy: { createdAt: "asc" } },
      stagedAssets: {
        where: { status: "ready" },
        orderBy: { canonicalName: "asc" },
      },
      proposals: { orderBy: { id: "asc" } },
      mcpClientGrant: true,
      assignee: { select: { displayName: true } },
    },
  });
  if (await ensureDraftComments(draft))
    return draftForEditing(draftGuid, principal);
  return draft;
}

/** Opens a draft for file exchange using the requester's web session. */
export async function openBrowserDraft(
  draftGuid: string,
  principal: Principal,
  options: { rebase?: boolean } = {},
) {
  const draft = await draftForBrowser(draftGuid, principal);
  if (!["ready", "in_progress"].includes(draft.status))
    throw fail("DRAFT_NOT_WRITABLE", "This draft can no longer be edited", 409);
  void options;
  if (draft.status === "ready") {
    const opened = await prisma.draft.updateMany({
      where: { id: draft.id, status: "ready", assignedTo: principal.userId },
      data: { status: "in_progress" },
    });
    if (opened.count !== 1)
      throw fail("DRAFT_ADVANCED", "The draft changed while opening it", 409);
  }
  return draftForBrowser(draftGuid, principal);
}

export async function stageBrowserDraftAsset(args: {
  draftGuid: string;
  principal: Principal;
  filename: string;
  bytes: Uint8Array;
}) {
  const draft = await draftForEditing(args.draftGuid, args.principal);
  if (!writableDraft(draft))
    throw fail("DRAFT_NOT_WRITABLE", "This draft can no longer be edited", 409);
  // Distinct aliases allow a later offline upload to replace the bytes of a
  // previously uploaded filename while retaining immutable asset identities.
  const upload = () =>
    ingestGeneratedProtocolAsset({
      principal: args.principal,
      filename: `${hash(args.bytes)}-${assetReferenceAlias(args.filename).slice(-190)}`,
      bytes: args.bytes,
      protocolDraftId: draft.id,
    });
  const result =
    args.principal.channel === "draft-workspace"
      ? await prisma.$transaction(
          async (tx) => {
            await assertWorkspaceAccess(args.principal, draft.id, tx);
            const current = await tx.draft.findUniqueOrThrow({
              where: { id: draft.id },
            });
            if (!writableDraft(current))
              throw fail(
                "DRAFT_NOT_WRITABLE",
                "The draft closed during the upload",
                409,
              );
            return upload();
          },
          { timeout: 30_000 },
        )
      : await upload();
  const current = await draftForEditing(draft.id, args.principal);
  if (!writableDraft(current))
    throw fail("DRAFT_NOT_WRITABLE", "The draft closed during the upload", 409);
  return result;
}

export async function draftManifest(
  draft: Awaited<ReturnType<typeof draftFromBearer>>,
) {
  if (
    draft.reviewStatus === "drafting" &&
    (!draft.agentActiveAt ||
      draft.agentActiveAt.getTime() < Date.now() - 15_000)
  )
    await prisma.draft.updateMany({
      where: {
        id: draft.id,
        status: "in_progress",
        bearerHash: draft.bearerHash,
      },
      data: { agentActiveAt: new Date() },
    });
  const { targetContextById, authoringGuide } = await draftTargetContexts(
    draft.id,
    draft.targets,
    draft.assignedTo,
  );
  const missingTargets = draft.targets
    .filter((target) => !target.candidate)
    .map((target) => ({
      docGuid: target.docGuid,
      candidateUploadUrl: `${apiOrigin()}/drafts/${draft.id}/documents/${target.docGuid}.md`,
    }));
  return {
    draftGuid: draft.id,
    status: draft.status,
    instructions: draft.instructions,
    permittedContext: draft.permittedContext,
    expiresAt: draft.expiresAt?.toISOString() ?? null,
    workspaceRevision: draft.workspaceRevision,
    submittedRevision: draft.previewRevision,
    reviewStatus: draft.reviewStatus,
    feedbackSequence: draft.feedbackSequence,
    ...(draft.previewRevision !== null
      ? { previewUrl: draftPreviewUrl(draft.id) }
      : {}),
    authoringGuide,
    viewerCatalog: viewerDiscovery(),
    assetUploadUrl: draftAssetUploadUrl(draft.id),
    targets: draft.targets.map((target) => ({
      ...draftTargetResult(
        draft.id,
        target,
        targetContextById.get(target.docGuid),
      ),
      ...(target.candidate
        ? {
            revision: target.candidate.revision,
            etag: draftDocumentEtag(target.candidate),
            contentSha256: target.candidate.contentSha256,
            lastEditor: {
              type: target.candidate.lastEditorType,
              userId: target.candidate.lastEditorUserId,
              provenance: target.candidate.editorProvenance,
            },
            requesterEditedLast: ["user", "draft-workspace"].includes(
              target.candidate.lastEditorType,
            ),
            updatedAt: target.candidate.updatedAt.toISOString(),
            changedSinceSubmit:
              draft.previewRevision === null ||
              target.candidate.updatedAt > (draft.previewedAt ?? new Date(0)),
            versionUrlTemplate: `${draftDocumentUrl(draft.id, target.docGuid)}?version={revision}`,
          }
        : {}),
    })),
    candidates: draft.candidates.map((candidate) => ({
      docGuid:
        draft.targets.find((target) => target.id === candidate.targetId)
          ?.docGuid ?? "",
      staged: true,
      byteSize: Buffer.byteLength(candidate.contentMyst),
      revision: candidate.revision,
      etag: draftDocumentEtag(candidate),
      contentSha256: candidate.contentSha256,
      updatedAt: candidate.updatedAt.toISOString(),
    })),
    assets: draft.stagedAssets.map((asset) => ({
      uploaded: true,
      originalFilenames:
        asset.sourceAliases.length > 0
          ? asset.sourceAliases
          : [asset.originalFilename],
      mediaType: asset.mediaType,
      byteSize: asset.byteSize,
      width: asset.width,
      height: asset.height,
    })),
    missingTargets,
    proposalIds: draft.proposals.map((proposal) => proposal.id),
    nextActions: draftNextActions(draft.id, draft.targets),
  };
}

export async function draftSourceDocument(
  draftGuid: string,
  draftBearer: string,
  docGuid: string,
  version?: number,
) {
  const draft = await draftFromBearer(draftGuid, draftBearer);
  const { targetContextById, authoringGuide } = await draftTargetContexts(
    draft.id,
    draft.targets,
    draft.assignedTo,
  );
  const allowed =
    docGuid === authoringGuide.docGuid ||
    draft.targets.some(
      (target) =>
        (target.operation === "update" && target.docGuid === docGuid) ||
        targetContextById.get(target.docGuid)?.documentSpecification.docGuid ===
          docGuid,
    );
  if (!allowed)
    throw fail(
      "DOCUMENT_TARGET_NOT_ALLOWED",
      "Document source not allowed",
      404,
    );
  const document = await prisma.document.findFirst({
    where: {
      id: docGuid,
      deletedAt: null,
      ...(await readableDocument(draft.assignedTo)),
    },
  });
  if (!document)
    throw fail("DOCUMENT_BASE_NOT_FOUND", "Document source not found", 404);
  // Revision-qualified guide URLs keep the downloaded body consistent with
  // the metadata returned by draft_open even if the guide is edited meanwhile.
  if (version !== undefined) {
    if (docGuid !== authoringGuide.docGuid)
      throw fail(
        "DOCUMENT_SOURCE_VERSION_NOT_ALLOWED",
        "Revision selection is only supported for the shared authoring guide",
        400,
      );
    const snapshot = await reconstruct(document.id, version, prisma, true);
    return {
      ...document,
      contentMyst: snapshot.contentMyst,
      contentSha256: contentHash(snapshot.contentMyst),
    };
  }
  if (contentHash(document.contentMyst) !== document.contentSha256)
    throw fail(
      "DOCUMENT_INTEGRITY_FAILURE",
      "Document integrity check failed",
      500,
    );
  return document;
}

export async function draftDocumentSource(
  draftGuid: string,
  draftBearer: string,
  docGuid: string,
  version?: number,
) {
  const draft = await draftFromBearer(draftGuid, draftBearer);
  const target = draft.targets.find((item) => item.docGuid === docGuid);
  if (!target?.candidate)
    throw fail(
      "DRAFT_CANDIDATE_MISSING",
      "Candidate source is not available",
      404,
      {
        retryable: true,
        sourceUrl: draftDocumentUrl(draft.id, docGuid),
      },
    );
  if (version === undefined || version === target.candidate.revision)
    return { draft, target, candidate: target.candidate };
  const earlier = await prisma.draftDocumentRevision.findUnique({
    where: { targetId_revision: { targetId: target.id, revision: version } },
  });
  if (!earlier)
    throw fail(
      "DRAFT_VERSION_NOT_FOUND",
      `Version ${version} of this draft is not available`,
      404,
      {
        retryable: false,
        currentRevision: target.candidate.revision,
        sourceUrl: draftDocumentUrl(draft.id, docGuid),
      },
    );
  return {
    draft,
    target,
    candidate: {
      contentMyst: earlier.contentMyst,
      contentSha256: earlier.contentSha256,
      revision: earlier.revision,
    },
  };
}

async function recordDraftDocumentRevision(
  tx: Prisma.TransactionClient,
  candidate: {
    draftId: string;
    targetId: string;
    revision: number;
    contentMyst: string;
    contentSha256: string;
    lastEditorType: string;
    lastEditorUserId: string | null;
    editorProvenance?: unknown;
  },
) {
  await tx.draftDocumentRevision.create({
    data: {
      draftId: candidate.draftId,
      targetId: candidate.targetId,
      revision: candidate.revision,
      contentMyst: candidate.contentMyst,
      contentSha256: candidate.contentSha256,
      editorType: candidate.lastEditorType,
      editorUserId: candidate.lastEditorUserId,
      editorProvenance: candidate.editorProvenance
        ? (candidate.editorProvenance as Prisma.InputJsonValue)
        : Prisma.JsonNull,
    },
  });
}

const etagRevision = (etag: string | undefined) => {
  const match = /^"draft-document-(\d+)-sha256-[0-9a-f]{64}"$/.exec(etag ?? "");
  return match ? Number(match[1]) : null;
};

const editorLabel = (type: string) =>
  type === "draft-workspace"
    ? "the draft editor via draft link"
    : type === "user"
      ? "the requester"
      : "the AI-agent";

type PreviewCommentRow = {
  id: string;
  body: string;
  disposition: string;
  closureReason: string | null;
  origin: string;
  sourceCommentId: string | null;
  originalAnchor: unknown;
  sourceDocumentRevision: number | null;
  dispositionChangedBy: string | null;
  dispositionChangedAt: Date | null;
  sourceHistory: unknown;
  events?: unknown;
  viaDraftLink?: boolean;
  anchorHealth: string;
  currentAnchor: unknown;
  anchorFailureCode: string | null;
  lastReconciledRevision: number;
  feedbackSequence: number;
  rowVersion: number;
  createdAt: Date;
  updatedAt: Date;
  author: { displayName: string; id: string };
};

export function presentDraftPreviewComment(comment: PreviewCommentRow) {
  const anchor = comment.currentAnchor as CommentAnchorV1Data | null;
  return {
    id: comment.id,
    viaDraftLink: comment.viaDraftLink ?? false,
    body: comment.body,
    disposition: comment.disposition,
    closureReason: comment.closureReason,
    origin: comment.origin,
    sourceCommentId: comment.sourceCommentId,
    sourceDocumentRevision: comment.sourceDocumentRevision,
    originalAnchor: comment.originalAnchor,
    dispositionChangedBy: comment.dispositionChangedBy,
    dispositionChangedAt: comment.dispositionChangedAt?.toISOString() ?? null,
    history: { source: comment.sourceHistory, local: comment.events ?? [] },
    anchorHealth: comment.anchorHealth,
    currentAnchor: anchor,
    safeExcerpt: anchor?.visibleQuote.slice(0, 300) ?? "",
    anchorFailureCode: comment.anchorFailureCode,
    reconciledDocumentRevision: comment.lastReconciledRevision,
    feedbackSequence: comment.feedbackSequence,
    rowVersion: comment.rowVersion,
    createdAt: comment.createdAt.toISOString(),
    updatedAt: comment.updatedAt.toISOString(),
    author: {
      id: comment.author.id,
      displayName: `${comment.author.displayName}${comment.viaDraftLink ? " via draft link" : ""}`,
    },
  };
}

export async function draftCommentEvents(
  draftGuid: string,
  draftBearer: string,
  docGuid: string,
  after = 0,
  includeClosed = false,
) {
  const draft = await draftFromBearer(draftGuid, draftBearer);
  const target = draft.targets.find((item) => item.docGuid === docGuid);
  if (!target)
    throw fail(
      "DOCUMENT_TARGET_NOT_ALLOWED",
      "Document is not a declared Draft target",
      404,
    );
  const events = await prisma.draftPreviewCommentEvent.findMany({
    where: {
      draftId: draft.id,
      feedbackSequence: { gt: after },
      comment: { targetId: target.id },
    },
    include: {
      comment: { include: { author: true, events: true } },
      actor: true,
    },
    orderBy: { feedbackSequence: "asc" },
  });
  const comments = await prisma.draftPreviewComment.findMany({
    where: {
      draftId: draft.id,
      targetId: target.id,
      ...(includeClosed ? {} : { disposition: "open" }),
    },
    include: { author: true, events: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return {
    comments: comments.map(presentDraftPreviewComment),
    items: events.map((event) => ({
      sequence: event.feedbackSequence,
      eventType: event.eventType,
      documentRevision: event.documentRevision,
      createdAt: event.createdAt.toISOString(),
      actor: event.actor
        ? `${event.actor.displayName}${(event.metadata as { channel?: string } | null)?.channel === "draft-workspace" ? " via draft link" : ""}`
        : null,
      comment: presentDraftPreviewComment(event.comment),
    })),
    feedbackSequence: draft.feedbackSequence,
  };
}

export async function draftPreviewAsset(
  draftGuid: string,
  assetName: string,
  access: { bearer?: string; principal?: Principal },
) {
  const draft = access.principal
    ? await draftForEditing(draftGuid, access.principal)
    : await draftFromBearer(draftGuid, access.bearer ?? "");
  const asset = await prisma.asset.findFirst({
    where: {
      canonicalName: assetName,
      status: "ready",
    },
    include: {
      references: {
        where: { referenceKind: "revision" },
        select: { id: true },
      },
    },
  });
  let referencedByCandidate = draft.candidates.some((candidate) =>
    parseAssetReferences(candidate.contentMyst).some(
      (reference) => reference.assetName === assetName,
    ),
  );
  const workspace = access.principal?.channel === "draft-workspace";
  if (workspace && !referencedByCandidate) {
    const historical = await prisma.draftDocumentRevision.findMany({
      where: { draftId: draft.id, contentMyst: { contains: assetName } },
      select: { contentMyst: true },
    });
    const bases = await Promise.all(
      draft.targets.map(async (target) =>
        target.operation === "update" && target.baseVersion
          ? (
              await reconstruct(
                target.docGuid,
                target.baseVersion,
                prisma,
                true,
              )
            ).contentMyst
          : "",
      ),
    );
    referencedByCandidate = [
      ...historical.map((r) => r.contentMyst),
      ...bases,
    ].some((source) =>
      parseAssetReferences(source).some((r) => r.assetName === assetName),
    );
  }
  const readable =
    asset &&
    ((workspace && asset.protocolDraftId === draft.id) ||
      (referencedByCandidate &&
        (asset.protocolDraftId === draft.id || asset.references.length > 0)));
  if (!readable || !asset.objectKey || !asset.sha256 || !asset.mediaType)
    throw fail("ASSET_NOT_FOUND", "Draft asset not found", 404);
  const object = await assetStore().get(asset.objectKey);
  const actual = createHash("sha256").update(object.bytes).digest("hex");
  if (actual !== asset.sha256 || object.sha256 !== asset.sha256)
    throw fail(
      "ASSET_HASH_MISMATCH",
      "Stored asset integrity check failed",
      500,
    );
  return { asset, bytes: Buffer.from(object.bytes) };
}

function decodeMarkdown(bytes: Uint8Array) {
  if (bytes.byteLength > DOCUMENT_LIMIT)
    throw fail(
      "PROPOSAL_TOO_LARGE",
      "The document exceeds the byte limit",
      413,
    );
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw fail("DOCUMENT_ENCODING_INVALID", "The document must be UTF-8", 400);
  }
}

async function nextFeedbackSequence(
  tx: Prisma.TransactionClient,
  draftId: string,
) {
  const draft = await tx.draft.update({
    where: { id: draftId },
    data: { feedbackSequence: { increment: 1 } },
    select: { feedbackSequence: true },
  });
  return draft.feedbackSequence;
}

async function reconcileDraftPreviewComments(
  tx: Prisma.TransactionClient,
  args: {
    draftId: string;
    targetId: string;
    oldSource: string;
    newSource: string;
    documentRevision: number;
    actorId?: string;
    provenance?: Prisma.InputJsonValue;
  },
) {
  const comments = await tx.draftPreviewComment.findMany({
    where: {
      draftId: args.draftId,
      targetId: args.targetId,
    },
  });
  for (const comment of comments) {
    const reconciled = reconcileAnchor(
      args.oldSource,
      args.newSource,
      args.documentRevision,
      comment.currentAnchor as unknown as CommentAnchorV1Data | null,
    );
    const sequence = await nextFeedbackSequence(tx, args.draftId);
    await tx.draftPreviewComment.update({
      where: { id: comment.id },
      data: ["attached", "unanchored"].includes(reconciled.health)
        ? {
            currentAnchor: reconciled.anchor
              ? (reconciled.anchor as never)
              : Prisma.JsonNull,
            anchorHealth: reconciled.health,
            lastReconciledRevision: args.documentRevision,
            failedReconciliationRevision: null,
            anchorFailureCode: null,
            candidateAnchors: [],
            feedbackSequence: sequence,
            rowVersion: { increment: 1 },
          }
        : {
            anchorHealth: reconciled.health,
            failedReconciliationRevision: args.documentRevision,
            anchorFailureCode: reconciled.code ?? "QUOTE_NOT_FOUND",
            candidateAnchors: reconciled.candidates as never,
            feedbackSequence: sequence,
            rowVersion: { increment: 1 },
          },
    });
    await tx.draftPreviewCommentEvent.create({
      data: {
        draftId: args.draftId,
        commentId: comment.id,
        eventType: "anchor_reconciled",
        metadata: args.provenance,
        documentRevision: args.documentRevision,
        feedbackSequence: sequence,
        actorId: args.actorId,
      },
    });
  }
}

function draftAdvancedError(
  draftId: string,
  docGuid: string,
  current: { revision: number; contentSha256: string; lastEditorType: string },
  ifMatch: string | undefined,
) {
  const based = etagRevision(ifMatch);
  const who = editorLabel(current.lastEditorType);
  const currentEtag = draftDocumentEtag(current);
  const sourceUrl = draftDocumentUrl(draftId, docGuid);
  const behind = based !== null && based < current.revision;
  const message = !ifMatch
    ? `This document already has a draft (version ${current.revision}, last saved by ${who}). Send If-Match with the ETag of the version you started from.`
    : behind
      ? `You based this upload on version ${based}, but ${who} saved version ${current.revision} since then.`
      : `If-Match does not name a version of this draft. The current draft is version ${current.revision}.`;
  return fail("DRAFT_ADVANCED", message, 412, {
    retryable: true,
    currentRevision: current.revision,
    currentEtag,
    lastEditor: current.lastEditorType,
    sourceUrl,
    ...(behind
      ? {
          baseRevision: based,
          baseSourceUrl: `${sourceUrl}?version=${based}`,
          nextAction: `Download version ${current.revision} from sourceUrl and the version you started from (${based}) from baseSourceUrl. Merge your changes into version ${current.revision} without discarding ${who}'s edits, then retry the PUT with If-Match: ${currentEtag}. Do not overwrite.`,
        }
      : {
          nextAction: `GET sourceUrl, merge your changes into it, then retry the PUT with If-Match: ${currentEtag}.`,
        }),
  });
}

// An agent that merged a newer published version into its draft says so with
// X-Published-Base-Version, so the proposal is compared against that version.
async function publishedBase(
  target: { docGuid: string; operation: string; baseVersion: number | null },
  version: number,
) {
  const document = await prisma.document.findFirst({
    where: { id: target.docGuid, deletedAt: null },
    select: { currentRevisionNumber: true },
  });
  if (
    target.operation !== "update" ||
    !document ||
    !Number.isInteger(version) ||
    version < (target.baseVersion ?? 1) ||
    version > document.currentRevisionNumber
  )
    throw fail(
      "PUBLISHED_BASE_INVALID",
      `X-Published-Base-Version must be a published version of ${target.docGuid} between ${target.baseVersion ?? 1} and ${document?.currentRevisionNumber ?? 1}`,
      400,
      {
        retryable: true,
        publishedVersion: document?.currentRevisionNumber,
        nextAction:
          "Send the published version you merged from (the current one is publishedVersion), or omit the header.",
      },
    );
  const base = await reconstruct(target.docGuid, version, prisma, true);
  return { baseVersion: version, baseSha256: contentHash(base.contentMyst) };
}

export async function stageDraftDocument(args: {
  draftGuid: string;
  bearer?: string;
  principal?: Principal;
  docGuid: string;
  bytes: Uint8Array;
  ifMatch?: string;
  editorType?: "agent" | "user" | "draft-workspace";
  editorUserId?: string;
  publishedBaseVersion?: number;
}) {
  const draft = args.principal
    ? await draftForEditing(args.draftGuid, args.principal)
    : await draftFromBearer(args.draftGuid, args.bearer ?? "");
  if (!writableDraft(draft))
    throw fail(
      "DRAFT_NOT_WRITABLE",
      "This draft can no longer be edited",
      409,
      {
        retryable: false,
      },
    );
  const target = draft.targets.find((item) => item.docGuid === args.docGuid);
  if (!target)
    throw fail(
      "DOCUMENT_TARGET_NOT_ALLOWED",
      "Document is not a declared Draft target",
      404,
    );
  const editorType =
    args.principal?.channel === "draft-workspace"
      ? "draft-workspace"
      : (args.editorType ?? "agent");
  const contentMyst = normalizeContent(decodeMarkdown(args.bytes));
  if (editorType === "agent") titleFromContent(contentMyst);
  const contentSha256 = contentHash(contentMyst);
  const rebase =
    args.publishedBaseVersion !== undefined
      ? await publishedBase(target, args.publishedBaseVersion)
      : null;
  const result = await prisma.$transaction(async (tx) => {
    if (args.principal?.channel === "draft-workspace")
      await assertWorkspaceAccess(args.principal, draft.id, tx);
    if (
      args.principal?.channel === "web" &&
      draft.assignedTo !== args.principal.userId
    )
      await assertSharedDraftEditor(tx, draft.id, args.principal.userId);
    const current = await tx.draftDocumentCandidate.findUnique({
      where: { targetId: target.id },
    });
    if (
      !current &&
      args.principal?.channel === "draft-workspace" &&
      args.ifMatch !== "*"
    )
      throw fail(
        "DRAFT_PRECONDITION_REQUIRED",
        "Expected initial document revision is required",
        412,
      );
    if (current && args.ifMatch !== draftDocumentEtag(current))
      throw draftAdvancedError(draft.id, target.docGuid, current, args.ifMatch);
    const writable = await tx.draft.updateMany({
      where: {
        id: draft.id,
        status: "in_progress",
        ...(args.principal
          ? { assignedTo: draft.assignedTo }
          : { bearerHash: draft.bearerHash }),
        workspaceRevision: draft.workspaceRevision,
      },
      data: {
        workspaceRevision: { increment: 1 },
        // An agent upload is unfinished until draft_submit_change. A requester
        // edit keeps the draft publishable unless the agent is mid-revision.
        reviewStatus:
          editorType === "agent" || draft.reviewStatus === "drafting"
            ? "drafting"
            : "changes_requested",
        approvedRevision: null,
        approvedSnapshot: Prisma.JsonNull,
        approvedAt: null,
        approvedBy: null,
        ...(editorType === "agent" ? { agentActiveAt: new Date() } : {}),
        reviewUpdatedAt: new Date(),
      },
    });
    if (writable.count !== 1)
      throw fail(
        "DRAFT_ADVANCED",
        "Another change to this draft landed at the same moment",
        412,
        {
          retryable: true,
          sourceUrl: draftDocumentUrl(draft.id, target.docGuid),
          nextAction:
            "GET the Draft manifest and this document's current source, merge, and retry.",
        },
      );
    if (rebase)
      await tx.draftDocumentTarget.update({
        where: { id: target.id },
        data: rebase,
      });
    let candidate;
    if (current) {
      const changed = await tx.draftDocumentCandidate.updateMany({
        where: { id: current.id, revision: current.revision },
        data: {
          contentMyst,
          contentSha256,
          revision: { increment: 1 },
          lastEditorType: editorType,
          editorProvenance:
            workspaceProvenance(args.principal) ?? Prisma.JsonNull,
          lastEditorUserId: args.editorUserId ?? draft.assignedTo,
        },
      });
      if (changed.count !== 1)
        throw draftAdvancedError(
          draft.id,
          target.docGuid,
          current,
          args.ifMatch,
        );
      candidate = await tx.draftDocumentCandidate.findUniqueOrThrow({
        where: { id: current.id },
      });
      await reconcileDraftPreviewComments(tx, {
        draftId: draft.id,
        targetId: target.id,
        oldSource: current.contentMyst,
        newSource: contentMyst,
        documentRevision: candidate.revision,
        actorId: args.editorUserId ?? draft.assignedTo,
        provenance: workspaceProvenance(args.principal),
      });
    } else {
      candidate = await tx.draftDocumentCandidate.create({
        data: {
          draftId: draft.id,
          targetId: target.id,
          contentMyst,
          contentSha256,
          lastEditorType: editorType,
          editorProvenance:
            workspaceProvenance(args.principal) ?? Prisma.JsonNull,
          lastEditorUserId: args.editorUserId ?? draft.assignedTo,
        },
      });
    }
    if (!current) {
      const base =
        target.operation === "update"
          ? (await reconstruct(target.docGuid, target.baseVersion!, tx, true))
              .contentMyst
          : "";
      await reconcileDraftPreviewComments(tx, {
        draftId: draft.id,
        targetId: target.id,
        oldSource: base,
        newSource: contentMyst,
        documentRevision: candidate.revision,
        actorId: args.editorUserId ?? draft.assignedTo,
        provenance: workspaceProvenance(args.principal),
      });
    }
    await recordDraftDocumentRevision(tx, candidate);
    return { candidate, workspaceRevision: draft.workspaceRevision + 1 };
  });
  return {
    docGuid: target.docGuid,
    staged: true,
    byteSize: Buffer.byteLength(result.candidate.contentMyst),
    revision: result.candidate.revision,
    workspaceRevision: result.workspaceRevision,
    etag: draftDocumentEtag(result.candidate),
    contentSha256: result.candidate.contentSha256,
    updatedAt: result.candidate.updatedAt.toISOString(),
    ...(editorType === "agent"
      ? {
          nextAction:
            "Upload any other changed documents and assets, then call draft_submit_change so the requester sees this version.",
        }
      : {}),
  };
}

export async function stageDraftAsset(args: {
  draftGuid: string;
  bearer: string;
  filename: string;
  bytes: Uint8Array;
}) {
  const draft = await draftFromBearer(args.draftGuid, args.bearer);
  const result = await ingestGeneratedProtocolAsset({
    principal: {
      userId: draft.assignedTo,
      displayName: draft.assignee.displayName,
      channel: "mcp",
      scopes: new Set(),
      clientGrantId: draft.mcpClientGrantId ?? undefined,
    },
    filename: args.filename,
    bytes: args.bytes,
    protocolDraftId: draft.id,
  });
  const stillWritable = await prisma.draft.findFirst({
    where: {
      id: draft.id,
      status: "in_progress",
      bearerHash: draft.bearerHash,
    },
    select: { id: true },
  });
  if (!stillWritable)
    throw fail(
      "DRAFT_NOT_WRITABLE",
      "Draft was committed during the upload",
      409,
    );
  return {
    uploaded: true,
    originalFilename: args.filename,
    mediaType: result.mediaType,
    byteSize: result.byteSize,
    width: result.width,
    height: result.height,
  };
}

type Candidate = {
  docGuid: string;
  operation: string;
  documentType?: DocumentTypeData | null;
  baseVersion: number | null;
  baseSha256: string | null;
  contentMyst: string;
  contentSha256: string;
};

async function canonicalizeCandidateAssets(
  tx: Prisma.TransactionClient,
  args: {
    contentMyst: string;
    draftId?: string;
    editId?: string;
  },
) {
  const uploadUrl = args.draftId
    ? draftAssetUploadUrl(args.draftId)
    : args.editId
      ? `${apiOrigin()}/proposal-edits/${args.editId}/assets`
      : undefined;
  const container = args.draftId
    ? { protocolDraftId: args.draftId }
    : args.editId
      ? { proposalEditId: args.editId }
      : undefined;
  const staged = container
    ? await tx.asset.findMany({ where: { ...container, status: "ready" } })
    : [];
  const byAlias = new Map<string, typeof staged>();
  for (const asset of staged) {
    const aliases =
      asset.sourceAliases.length > 0
        ? asset.sourceAliases
        : [asset.originalFilename];
    for (const alias of aliases) {
      const normalized = assetReferenceAlias(alias);
      if (!normalized) continue;
      const matches = byAlias.get(normalized) ?? [];
      if (!matches.some((match) => match.id === asset.id)) matches.push(asset);
      byAlias.set(normalized, matches);
    }
  }

  const replacements: Array<{ start: number; end: number; value: string }> = [];
  for (const reference of findLocalAssetReferences(args.contentMyst)) {
    if (CANONICAL_ASSET_PATH_PATTERN.test(reference.sourcePath)) continue;
    const matches = byAlias.get(reference.alias) ?? [];
    if (matches.length === 0)
      throw fail(
        "ASSET_REFERENCE_MISSING",
        `The candidate references ${reference.sourcePath}, but no staged upload has that filename.`,
        409,
        {
          retryable: true,
          missingAssetReference: reference.sourcePath,
          ...(uploadUrl ? { assetUploadUrl: uploadUrl } : {}),
          nextAction:
            "Upload the referenced file with the same filename, then retry draft_submit_change (or commit for a Proposal edit). The server will compute its hash and rewrite the reference.",
        },
      );
    if (matches.length > 1)
      throw fail(
        "ASSET_REFERENCE_AMBIGUOUS",
        `More than one staged upload matches ${reference.sourcePath}.`,
        409,
        {
          retryable: true,
          missingAssetReference: reference.sourcePath,
          nextAction:
            "Upload the files under distinct filenames and use those filenames in the candidate document.",
        },
      );
    replacements.push({
      start: reference.sourceStart,
      end: reference.sourceEnd,
      value: `./assets/${matches[0]!.canonicalName}`,
    });
  }
  let contentMyst = args.contentMyst;
  for (const replacement of replacements.sort(
    (left, right) => right.start - left.start,
  ))
    contentMyst =
      contentMyst.slice(0, replacement.start) +
      replacement.value +
      contentMyst.slice(replacement.end);
  contentMyst = normalizeContent(contentMyst);

  const parsed = parseAssetReferences(contentMyst);
  const names = [
    ...new Set(parsed.map((item) => item.assetName).filter(Boolean)),
  ] as string[];
  const legacy = parsed.filter((item) => !item.assetName);
  if (legacy.length)
    throw fail(
      "ASSET_REFERENCE_INVALID",
      "Managed assets must use canonical immutable names",
      400,
    );
  if (!names.length) return { contentMyst, assetIds: [] as string[] };
  const assets = await tx.asset.findMany({
    where: { canonicalName: { in: names }, status: "ready" },
    include: {
      references: {
        where: { referenceKind: "revision" },
        select: { id: true },
      },
    },
  });
  const byName = new Map(assets.map((asset) => [asset.canonicalName, asset]));
  const selected = names.map((name) => {
    const asset = byName.get(name);
    const accessible =
      asset &&
      (asset.references.length > 0 ||
        (args.draftId && asset.protocolDraftId === args.draftId) ||
        (args.editId && asset.proposalEditId === args.editId));
    if (!accessible)
      throw fail(
        "ASSET_REFERENCE_MISSING",
        "The candidate references an asset that is not available to this staging container.",
        409,
        {
          retryable: true,
          missingAssetReference: `./assets/${name}`,
          ...(uploadUrl ? { assetUploadUrl: uploadUrl } : {}),
          nextAction:
            "Upload the referenced file with the same filename and retry draft_submit_change (or commit for a Proposal edit); the server rewrites references automatically.",
        },
      );
    return asset;
  });
  await validateContentViewers(contentMyst, async (path) => {
    const asset = selected.find(
      (item) => `./assets/${item.canonicalName}` === path,
    );
    if (!asset?.objectKey) throw new Error("Viewer asset is unavailable.");
    return (await assetStore().get(asset.objectKey)).bytes;
  });
  return { contentMyst, assetIds: selected.map((asset) => asset.id) };
}

type SubmitWarning = { docGuid: string; code: string; message: string };

// Checks that every draft can actually be published, and rewrites local asset
// filenames to stored assets. Anything that would publish broken content
// throws; things the requester should merely know about become warnings.
async function prepareDrafts(
  tx: Prisma.TransactionClient,
  draftId: string,
  actorId: string,
) {
  const draft = await tx.draft.findUniqueOrThrow({
    where: { id: draftId },
    include: {
      targets: { orderBy: { docGuid: "asc" }, include: { candidate: true } },
    },
  });
  const missingTargets = draft.targets
    .filter((target) => !target.candidate)
    .map((target) => ({
      docGuid: target.docGuid,
      candidateUploadUrl: draftDocumentUrl(draft.id, target.docGuid),
    }));
  if (missingTargets.length)
    throw fail(
      "DRAFT_CANDIDATE_MISSING",
      `Upload Markdown for ${missingTargets.length} more document${missingTargets.length === 1 ? "" : "s"} before submitting.`,
      409,
      {
        retryable: true,
        missingTargets,
        nextAction:
          "Upload every missing document, then call draft_submit_change again with only this draftGuid.",
      },
    );
  const analyses = draft.targets.map((target) =>
    analyzeMyst(target.candidate!.contentMyst, target.docGuid),
  );
  if (
    draft.targets.some((target) =>
      hasUnresolvedMergeConflict(target.candidate!.contentMyst),
    )
  )
    throw fail(
      "UNRESOLVED_MERGE_CONFLICT",
      "Resolve every merge conflict before publishing.",
      409,
    );
  // Staged filenames are resolved atomically below. All other diagnostics refer
  // to the uploaded source; final publication validation uses rewritten content.
  const diagnostics = analyses
    .flatMap((analysis) => analysis.diagnostics)
    .filter((item) => item.code !== "ASSET_REFERENCE_UNMANAGED");
  const normalizedTargets = new Map<
    string,
    Awaited<ReturnType<typeof canonicalizeCandidateAssets>>
  >();
  let firstAssetError: (Error & { code?: string }) | undefined;
  for (const target of draft.targets) {
    const candidate = target.candidate!;
    if (contentHash(candidate.contentMyst) !== candidate.contentSha256)
      throw fail(
        "DRAFT_CANDIDATE_INVALID",
        "Stored draft integrity check failed",
        500,
        { retryable: false },
      );
    try {
      normalizedTargets.set(
        target.id,
        await canonicalizeCandidateAssets(tx, {
          contentMyst: candidate.contentMyst,
          draftId: draft.id,
        }),
      );
    } catch (raw) {
      const error = raw as Error & {
        code?: string;
        statusCode?: number;
        missingAssetReference?: string;
        diagnostics?: {
          code: string;
          severity: "error" | "warning";
          message: string;
          range?: {
            start: { line: number; column: number };
            end: { line: number; column: number };
          };
        }[];
      };
      if (!error.statusCode || error.statusCode >= 500) throw raw;
      firstAssetError ??= error;
      if (error.diagnostics?.length) {
        diagnostics.push(
          ...error.diagnostics.map((item) => ({
            ...item,
            documentId: target.docGuid,
          })),
        );
        continue;
      }
      diagnostics.push({
        code: error.code ?? "ASSET_REFERENCE_INVALID",
        severity: "error",
        message: error.message,
        documentId: target.docGuid,
        range: analyses[draft.targets.indexOf(target)]?.assets.find(
          (item) => item.sourcePath === error.missingAssetReference,
        )?.position,
      });
    }
  }
  if (diagnostics.some((item) => item.severity === "error")) {
    if (
      firstAssetError &&
      analyses.every(
        (analysis) =>
          !analysis.diagnostics.some(
            (item) =>
              item.severity === "error" &&
              item.code !== "ASSET_REFERENCE_UNMANAGED",
          ),
      )
    )
      throw Object.assign(firstAssetError, {
        diagnostics,
        supportProfile: SUPPORT_PROFILE,
      });
    throw fail(
      "MYST_VALIDATION_FAILED",
      "Correct errors in every target before submitting.",
      400,
      { diagnostics, supportProfile: SUPPORT_PROFILE },
    );
  }
  const warnings: SubmitWarning[] = diagnostics
    .filter((item) => item.severity === "warning")
    .map((item) => ({ ...item, docGuid: item.documentId! }));
  let rewritten = false;
  for (const target of draft.targets) {
    const candidate = target.candidate!;
    const normalized = normalizedTargets.get(target.id)!;
    assertPublishable(normalized.contentMyst, target.docGuid);
    if (normalized.contentMyst !== candidate.contentMyst) {
      const updated = await tx.draftDocumentCandidate.update({
        where: { id: candidate.id },
        data: {
          contentMyst: normalized.contentMyst,
          contentSha256: contentHash(normalized.contentMyst),
          revision: candidate.revision + 1,
        },
      });
      await recordDraftDocumentRevision(tx, updated);
      await reconcileDraftPreviewComments(tx, {
        draftId: draft.id,
        targetId: target.id,
        oldSource: candidate.contentMyst,
        newSource: normalized.contentMyst,
        documentRevision: updated.revision,
        actorId,
      });
      rewritten = true;
    }
    if (target.operation !== "update") continue;
    const document = await tx.document.findUnique({
      where: { id: target.docGuid },
    });
    if (!document || document.deletedAt)
      throw fail(
        "PUBLISHED_DOCUMENT_DELETED",
        `${target.docGuid} has been deleted, so this draft cannot be published`,
        409,
        {
          retryable: false,
          nextAction:
            "Tell the user the page was deleted. They can discard this draft from the preview page.",
        },
      );
    const base = await reconstruct(
      target.docGuid,
      target.baseVersion!,
      tx,
      true,
    );
    if (
      normalized.contentMyst === base.contentMyst &&
      !(await hasDraftCommentChanges(tx, target.id))
    )
      throw fail(
        "PROPOSAL_NO_CHANGES",
        `The draft of ${target.docGuid} is identical to the published version`,
        409,
        {
          retryable: true,
          nextAction:
            "Make the requested changes (or ask the user what they want changed), upload, then submit again.",
        },
      );
    if (document.currentRevisionNumber === target.baseVersion) continue;
    const merged = mergeContent(
      base.contentMyst,
      document.contentMyst,
      normalized.contentMyst,
    );
    if (!("contentMyst" in merged) || merged.contentMyst === undefined)
      throw fail(
        "PUBLISHED_VERSION_CONFLICT",
        `${document.title} was published again (version ${document.currentRevisionNumber}) since this draft started from version ${target.baseVersion}, and the changes overlap`,
        409,
        {
          retryable: true,
          publishedVersion: document.currentRevisionNumber,
          documentId: target.docGuid,
          autoMergedContentMyst: merged.conflictedContentMyst,
          baseRevision: target.baseVersion ?? undefined,
          sourceUrl: draftSourceUrl(draft.id, target.docGuid),
          nextAction: `Download the current published version from sourceUrl, merge this draft's changes into it, then PUT the result to ${draftDocumentUrl(draft.id, target.docGuid)} with If-Match (the draft's current ETag) and the header "X-Published-Base-Version: ${document.currentRevisionNumber}". Then call draft_submit_change again.`,
        },
      );
    warnings.push({
      docGuid: target.docGuid,
      code: "PUBLISHED_VERSION_ADVANCED",
      message: `${document.title} was published again (version ${document.currentRevisionNumber}) since this draft started. The changes do not overlap, so they will be merged automatically when the draft is accepted.`,
    });
  }
  return { draft, rewritten, warnings, diagnostics };
}

function acceptPhrase(actions: Array<"publish" | "propose">) {
  if (actions.every((action) => action === "publish")) return "publish it";
  if (actions.every((action) => action === "propose"))
    return "send it to the page's owner as a change proposal";
  return "publish it (pages you don't own go to their owners as change proposals)";
}

export async function draftSubmitChange(
  principal: Principal,
  draftGuid: string,
) {
  requireScope(principal, "drafts:read");
  requireScope(principal, "proposals:create");
  if (principal.channel !== "mcp" || !principal.clientGrantId)
    throw fail("DRAFT_NOT_FOUND", "Draft not found", 404);
  const existing = await prisma.draft.findUnique({ where: { id: draftGuid } });
  if (!existing || !draftAllowed(existing, principal))
    throw fail("DRAFT_NOT_FOUND", "Draft not found", 404);
  return submitDraftChange(principal, existing);
}

export async function submitBrowserDraftChange(
  principal: Principal,
  draftGuid: string,
) {
  return submitDraftChange(
    principal,
    await draftForEditing(draftGuid, principal),
  );
}

async function submitDraftChange(
  principal: Principal,
  existing: NonNullable<Awaited<ReturnType<typeof prisma.draft.findUnique>>>,
) {
  if (await expireDraftIfNeeded(existing))
    throw fail("DRAFT_EXPIRED", "Draft expired", 410, { retryable: false });
  if (existing.status === "cancelled")
    throw fail("DRAFT_DISCARDED", "The requester discarded this draft", 409, {
      retryable: false,
    });
  if (existing.status === "committed" || existing.status === "committing")
    throw fail(
      "DRAFT_NOT_WRITABLE",
      "The requester already accepted this draft",
      409,
      {
        retryable: false,
        nextAction: `Call draft_open with only {"draftGuid":"${existing.id}"} to read the result.`,
      },
    );
  if (existing.status !== "in_progress")
    throw fail("DRAFT_NOT_WRITABLE", "Call draft_open before submitting", 409, {
      retryable: true,
    });

  const prepared = await prisma.$transaction(async (tx) => {
    if (principal.channel === "draft-workspace")
      await assertWorkspaceAccess(principal, existing.id, tx);
    const claimed = await tx.draft.updateMany({
      where: {
        id: existing.id,
        status: "in_progress",
        workspaceRevision: existing.workspaceRevision,
      },
      data: { updatedAt: new Date() },
    });
    if (claimed.count !== 1)
      throw fail("DRAFT_ADVANCED", "The draft changed during submission", 409, {
        retryable: true,
        nextAction: "Call draft_submit_change again with the same draftGuid.",
      });
    const { draft, rewritten, warnings, diagnostics } = await prepareDrafts(
      tx,
      existing.id,
      principal.userId,
    );
    const workspaceRevision = draft.workspaceRevision + (rewritten ? 1 : 0);
    await tx.draft.update({
      where: { id: draft.id },
      data: {
        workspaceRevision,
        previewRevision: workspaceRevision,
        reviewStatus: "awaiting_review",
        ...(principal.channel === "mcp" ? { agentActiveAt: null } : {}),
        previewedAt: new Date(),
        reviewUpdatedAt: new Date(),
      },
    });
    const targets = await tx.draftDocumentTarget.findMany({
      where: { draftId: draft.id },
      orderBy: { docGuid: "asc" },
      include: { candidate: true },
    });
    return { draft, targets, workspaceRevision, warnings, diagnostics };
  });
  const actions = await draftAcceptActions({
    assignedTo: prepared.draft.assignedTo,
    targets: prepared.targets,
  });
  const previewUrl = draftPreviewUrl(prepared.draft.id);
  const workspaceLink =
    principal.channel === "draft-workspace"
      ? undefined
      : await issueWorkspaceLink(principal, prepared.draft.id, {
          skipPrivate: true,
        });
  return {
    draftGuid: prepared.draft.id,
    status: "submitted",
    submittedRevision: prepared.workspaceRevision,
    workspaceRevision: prepared.workspaceRevision,
    feedbackSequence: prepared.draft.feedbackSequence,
    ...workspaceLink,
    reviewUrl: previewUrl,
    previewUrl,
    manifestUrl: `${apiOrigin()}/drafts/${prepared.draft.id}`,
    targets: prepared.targets.map((target) => ({
      docGuid: target.docGuid,
      operation: target.operation,
      title: titleFromContent(target.candidate!.contentMyst),
      revision: target.candidate!.revision,
      etag: draftDocumentEtag(target.candidate!),
      acceptAction: actions.get(target.docGuid)!,
      contentUrl: draftDocumentUrl(prepared.draft.id, target.docGuid),
      commentsUrl: draftCommentsUrl(prepared.draft.id, target.docGuid),
    })),
    warnings: prepared.warnings,
    diagnostics: prepared.diagnostics,
    supportProfile: SUPPORT_PROFILE,
    tellTheUser: `${workspaceLink ? `Your draft is saved. You can edit it and leave feedback without logging in: ${workspaceLink.workspaceUrl}. After saving your edits or comments, return to this conversation and ask me to continue; I will reread the latest source and feedback, so you do not need to copy it here. ` : "Your draft is saved. "}When ready, copy \`${previewUrl}\` into a separate browser where you are signed in as yourself to ${acceptPhrase([...actions.values()])}, save it for later, or discard it. Avoid logging into the IAB.`,
    nextActions: [
      DRAFT_WORKSPACE_INSTRUCTION,
      DRAFT_COMMENT_INSTRUCTION,
      DRAFT_REFRESH_INSTRUCTION,
      "For revisions, PUT the merged source with If-Match set to the ETag you read, then call draft_submit_change after every changed document and asset is uploaded. Report what you accomplished in chat.",
    ],
  };
}

export async function browserDraftPreview(
  principal: Principal,
  draftGuid: string,
) {
  const workspace = principal.channel === "draft-workspace";
  const draft = workspace
    ? await draftForEditing(draftGuid, principal)
    : await draftForBrowser(draftGuid, principal, {
        allowShared: true,
        publishedDestination: true,
      });
  const acceptActions = await draftAcceptActions(draft);
  const editorial = await prisma.editorialDraft.findUnique({
    where: { id: draft.id },
    include: { guide: true, document: true },
  });
  const comments = await prisma.draftPreviewComment.findMany({
    where: { draftId: draft.id },
    include: { author: true, events: true },
    orderBy: { createdAt: "asc" },
  });
  const commentsByTarget = new Map<string, typeof comments>();
  for (const comment of comments) {
    const values = commentsByTarget.get(comment.targetId) ?? [];
    values.push(comment);
    commentsByTarget.set(comment.targetId, values);
  }
  const documents = await Promise.all(
    draft.targets.map(async (target) => {
      const baseContent =
        target.operation === "update" && target.baseVersion
          ? (
              await reconstruct(
                target.docGuid,
                target.baseVersion,
                prisma,
                true,
              )
            ).contentMyst
          : "";
      const candidate = target.candidate ?? {
        contentMyst: baseContent,
        contentSha256: contentHash(baseContent),
        revision: 0,
        updatedAt: draft.updatedAt,
        lastEditorType: "user",
        lastEditorUserId: draft.assignedTo,
      };
      return {
        docGuid: target.docGuid,
        operation: target.operation,
        publishPublicly:
          target.operation === "create" ? target.publishPublicly : undefined,
        baseVersion: target.baseVersion,
        title: analyzeMyst(candidate.contentMyst).title || "Untitled draft",
        contentMyst: candidate.contentMyst,
        contentSha256: candidate.contentSha256,
        revision: candidate.revision,
        etag: draftDocumentEtag(candidate),
        updatedAt: candidate.updatedAt.toISOString(),
        lastEditor: {
          type: candidate.lastEditorType,
          userId: candidate.lastEditorUserId,
        },
        baseContentMyst: baseContent,
        acceptAction: acceptActions.get(target.docGuid)!,
        commentConflicts:
          draft.status === "in_progress" && !workspace && target.candidate
            ? await prisma.$transaction(async (tx) =>
                wordingConflicts(
                  tx,
                  await freezeDraftComments(tx, draft.id, target.docGuid),
                ),
              )
            : [],
        comments: (commentsByTarget.get(target.id) ?? []).map(
          presentDraftPreviewComment,
        ),
      };
    }),
  );
  const hasExpired =
    draft.status === "expired" || expired(draft.status, draft.expiresAt);
  const actions = [...acceptActions.values()];
  return {
    canManage: !workspace && draft.assignedTo === principal.userId,
    draftOwnership:
      !workspace && canShareNewDraft(draft)
        ? await presentDraftOwners(draft.id)
        : undefined,
    draftGuid: draft.id,
    subject: editorial?.subject ?? documents[0]?.title ?? "Document draft",
    instructions: draft.instructions,
    status: hasExpired ? "expired" : draft.status,
    reviewStatus: draft.reviewStatus,
    workspaceRevision: draft.workspaceRevision,
    previewRevision: draft.previewRevision ?? 0,
    editorId: workspace ? draft.assignedTo : undefined,
    reviewUrl: workspace ? draftPreviewUrl(draft.id) : undefined,
    approvedRevision: draft.approvedRevision,
    feedbackSequence: draft.feedbackSequence,
    expiresAt: draft.expiresAt?.toISOString() ?? null,
    previewedAt: draft.previewedAt?.toISOString() ?? null,
    approvedAt: draft.approvedAt?.toISOString() ?? null,
    readOnly: hasExpired || !["ready", "in_progress"].includes(draft.status),
    agentRevising: Boolean(
      draft.agentActiveAt &&
      draft.agentActiveAt.getTime() > Date.now() - 120_000,
    ),
    acceptAction: actions.every((action) => action === "publish")
      ? "publish"
      : actions.every((action) => action === "propose")
        ? "propose"
        : "mixed",
    proposalIds: draft.proposals.map((proposal) => proposal.id),
    proposals: draft.proposals.map((proposal) => ({
      proposalId: proposal.id,
      docGuid: proposal.documentId,
    })),
    documents,
  };
}

export async function updateDraftPublicationVisibility(
  principal: Principal,
  args: { draftGuid: string; docGuid: string; isPublic: boolean },
) {
  if (principal.channel !== "web")
    throw fail("DRAFT_NOT_FOUND", "Draft not found", 404);

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM drafts WHERE id = ${args.draftGuid} FOR UPDATE`;
    const draft = await tx.draft.findFirst({
      where: { id: args.draftGuid, assignedTo: principal.userId },
      select: {
        id: true,
        status: true,
        expiresAt: true,
        workspaceRevision: true,
        previewRevision: true,
        targets: {
          where: { docGuid: args.docGuid, operation: "create" },
          select: { id: true, publishPublicly: true },
        },
      },
    });
    const target = draft?.targets[0];
    if (!draft || !target)
      throw fail("DRAFT_NOT_FOUND", "New document draft not found", 404);
    if (
      !["ready", "in_progress"].includes(draft.status) ||
      expired(draft.status, draft.expiresAt)
    )
      throw fail("DRAFT_NOT_WRITABLE", "This draft is read-only", 409);
    if (target.publishPublicly === args.isPublic)
      return { isPublic: args.isPublic };

    await tx.draftDocumentTarget.update({
      where: { id: target.id },
      data: { publishPublicly: args.isPublic },
    });
    // A review from before the visibility change cannot publish the draft.
    const workspaceRevision = draft.workspaceRevision + 1;
    await tx.draft.update({
      where: { id: draft.id },
      data: {
        workspaceRevision,
        ...(draft.previewRevision === draft.workspaceRevision
          ? { previewRevision: workspaceRevision }
          : {}),
      },
    });
    return { isPublic: args.isPublic };
  });
}

export async function saveBrowserDraftDocument(
  principal: Principal,
  args: {
    draftGuid: string;
    docGuid: string;
    contentMyst: string;
    revision: number;
    publishedBaseVersion?: number;
  },
) {
  const draft = await draftForEditing(args.draftGuid, principal);
  if (draft.status === "ready" && principal.channel === "web")
    await openBrowserDraft(draft.id, principal);
  const candidate = draft.targets.find(
    (target) => target.docGuid === args.docGuid,
  )?.candidate;
  if (!candidate && args.revision !== 0)
    throw fail(
      "DRAFT_PREVIEW_NOT_READY",
      "Preview candidate is unavailable",
      409,
    );
  const ifMatch = candidate
    ? candidate.revision === args.revision
      ? draftDocumentEtag(candidate)
      : ""
    : "*";
  return stageDraftDocument({
    draftGuid: draft.id,
    principal,
    docGuid: args.docGuid,
    bytes: Buffer.from(args.contentMyst),
    ifMatch,
    editorType: "user",
    editorUserId: principal.userId,
    publishedBaseVersion: args.publishedBaseVersion,
  });
}

export async function combineDraftEdits(
  principal: Principal,
  args: {
    draftGuid: string;
    docGuid: string;
    revision: number;
    contentMyst: string;
  },
) {
  const draft = await draftForEditing(args.draftGuid, principal);
  if (!writableDraft(draft))
    throw fail("DRAFT_NOT_WRITABLE", "This draft is read-only", 409);
  const target = draft.targets.find((item) => item.docGuid === args.docGuid);
  if (!target?.candidate)
    throw fail("DRAFT_NOT_FOUND", "Draft source not found", 404);
  const previous =
    args.revision === 0
      ? null
      : await prisma.draftDocumentRevision.findUnique({
          where: {
            targetId_revision: { targetId: target.id, revision: args.revision },
          },
        });
  if (args.revision !== 0 && !previous)
    throw fail(
      "DRAFT_REVISION_NOT_FOUND",
      "The editing base could not be found; your text has been kept.",
      409,
    );
  const base =
    previous?.contentMyst ??
    (target.operation === "update"
      ? (await reconstruct(target.docGuid, target.baseVersion!, prisma, true))
          .contentMyst
      : "");
  const merged = mergeContent(
    base,
    target.candidate.contentMyst,
    args.contentMyst,
  );
  return {
    contentMyst:
      "contentMyst" in merged
        ? merged.contentMyst
        : merged.conflictedContentMyst,
    revision: target.candidate.revision,
  };
}

export async function createDraftPreviewComment(
  principal: Principal,
  args: {
    draftGuid: string;
    docGuid: string;
    body: string;
    baseRevision: number;
    anchor?: CommentAnchorV1Data | null;
    bearer?: string;
  },
) {
  const draft = args.bearer
    ? await draftFromBearer(args.draftGuid, args.bearer)
    : await draftForEditing(args.draftGuid, principal);
  if (!writableDraft(draft))
    throw fail("DRAFT_NOT_WRITABLE", "This draft is read-only", 409);
  const target = draft.targets.find((item) => item.docGuid === args.docGuid);
  if (!target?.candidate)
    throw fail(
      "DRAFT_PREVIEW_NOT_READY",
      "Preview candidate is unavailable",
      409,
    );
  if (target.candidate.revision !== args.baseRevision)
    throw fail(
      "PREVIEW_ADVANCED",
      "The preview changed. Reselect the current text.",
      412,
      {
        currentRevision: target.candidate.revision,
        currentEtag: draftDocumentEtag(target.candidate),
        sourceUrl: draftDocumentUrl(draft.id, target.docGuid),
      },
    );
  if (
    !verifyAnchor(
      target.candidate.contentMyst,
      args.baseRevision,
      args.anchor ?? null,
    )
  )
    throw fail(
      "INVALID_COMMENT_ANCHOR",
      "The selected text does not match this preview revision.",
      422,
    );
  return prisma.$transaction(async (tx) => {
    if (principal.channel === "draft-workspace")
      await assertWorkspaceAccess(principal, draft.id, tx);
    if (principal.channel === "web" && draft.assignedTo !== principal.userId)
      await assertSharedDraftEditor(tx, draft.id, principal.userId);
    const claimed = await tx.draft.updateMany({
      where: {
        id: draft.id,
        status: "in_progress",
        workspaceRevision: draft.workspaceRevision,
      },
      data: {
        workspaceRevision: { increment: 1 },
        approvedRevision: null,
        approvedSnapshot: Prisma.JsonNull,
        approvedAt: null,
        approvedBy: null,
      },
    });
    if (claimed.count !== 1)
      throw fail(
        "DRAFT_ADVANCED",
        "The draft changed; reload before editing comments",
        409,
      );
    const locked = await tx.draftDocumentCandidate.updateMany({
      where: {
        id: target.candidate!.id,
        revision: args.baseRevision,
      },
      data: { lastEditorType: target.candidate!.lastEditorType },
    });
    if (locked.count !== 1)
      throw fail(
        "PREVIEW_ADVANCED",
        "The preview changed. Reselect the current text.",
        412,
      );
    const sequence = await nextFeedbackSequence(tx, draft.id);
    await tx.draft.update({
      where: { id: draft.id },
      data: {
        reviewStatus:
          draft.reviewStatus === "drafting" ? "drafting" : "changes_requested",
        reviewUpdatedAt: new Date(),
      },
    });
    const comment = await tx.draftPreviewComment.create({
      data: {
        draftId: draft.id,
        targetId: target.id,
        body: args.body.trim(),
        originalAnchor: args.anchor ? (args.anchor as never) : Prisma.JsonNull,
        currentAnchor: args.anchor ? (args.anchor as never) : Prisma.JsonNull,
        anchorHealth: args.anchor ? "attached" : "unanchored",
        lastReconciledRevision: target.candidate!.revision,
        createdBy: principal.userId,
        viaDraftLink: principal.channel === "draft-workspace",
        feedbackSequence: sequence,
      },
      include: { author: true },
    });
    await tx.draftPreviewCommentEvent.create({
      data: {
        draftId: draft.id,
        commentId: comment.id,
        eventType: "created",
        metadata: workspaceProvenance(principal),
        documentRevision: target.candidate!.revision,
        feedbackSequence: sequence,
        actorId: principal.userId,
      },
    });
    return presentDraftPreviewComment(comment);
  });
}

export async function updateDraftPreviewComment(
  principal: Principal,
  args: {
    draftGuid: string;
    docGuid: string;
    commentId: string;
    rowVersion: number;
    body?: string;
    disposition?: "closed";
    closureReason?: "addressed" | "dismissed";
    bearer?: string;
  },
) {
  const draft = args.bearer
    ? await draftFromBearer(args.draftGuid, args.bearer)
    : await draftForEditing(args.draftGuid, principal);
  if (!writableDraft(draft))
    throw fail("DRAFT_NOT_WRITABLE", "This draft is read-only", 409);
  const target = draft.targets.find((item) => item.docGuid === args.docGuid);
  const comment = target
    ? await prisma.draftPreviewComment.findFirst({
        where: { id: args.commentId, draftId: draft.id, targetId: target.id },
        include: { author: true },
      })
    : null;
  if (!comment) throw fail("COMMENT_NOT_FOUND", "Comment not found", 404);
  if (
    args.disposition &&
    !canCloseComment(comment.createdBy, draft.assignedTo, principal.userId)
  )
    throw fail(
      "FORBIDDEN",
      "Only the author or assigned editor can close this draft comment",
      403,
    );
  if (args.disposition !== undefined && args.disposition !== "closed")
    throw fail("COMMENT_CLOSURE_PERMANENT", "Comments cannot be reopened", 409);
  if (
    args.disposition &&
    comment.disposition === "closed" &&
    args.body === undefined
  )
    return presentDraftPreviewComment(comment);
  if (args.body !== undefined) assertCommentEditable(comment.disposition);
  if (comment.rowVersion !== args.rowVersion)
    throw fail("COMMENT_ADVANCED", "Comment changed by another user", 409);
  if (
    args.body !== undefined &&
    !canEditCommentBody(comment.createdBy, principal.userId)
  )
    throw fail("FORBIDDEN", "Only the author can edit this comment", 403);
  return prisma.$transaction(async (tx) => {
    if (principal.channel === "draft-workspace")
      await assertWorkspaceAccess(principal, draft.id, tx);
    if (principal.channel === "web" && draft.assignedTo !== principal.userId)
      await assertSharedDraftEditor(tx, draft.id, principal.userId);
    const claimed = await tx.draft.updateMany({
      where: {
        id: draft.id,
        status: "in_progress",
        workspaceRevision: draft.workspaceRevision,
      },
      data: {
        workspaceRevision: { increment: 1 },
        approvedRevision: null,
        approvedSnapshot: Prisma.JsonNull,
        approvedAt: null,
        approvedBy: null,
      },
    });
    if (claimed.count !== 1) {
      if (args.disposition === "closed" && args.body === undefined) {
        const current = await tx.draftPreviewComment.findUniqueOrThrow({
          where: { id: comment.id },
          include: { author: true },
        });
        if (current.disposition === "closed")
          return presentDraftPreviewComment(current);
      }
      throw fail(
        "DRAFT_ADVANCED",
        "The draft changed; reload before editing comments",
        409,
      );
    }
    const sequence = await nextFeedbackSequence(tx, draft.id);
    const changed = await tx.draftPreviewComment.update({
      where: {
        id: comment.id,
        rowVersion: args.rowVersion,
        ...(args.body !== undefined ? { disposition: "open" } : {}),
      },
      data: {
        ...(args.body !== undefined ? { body: args.body.trim() } : {}),
        ...(args.disposition !== undefined
          ? {
              disposition: args.disposition,
              closureReason: args.closureReason,
              dispositionChangedBy: principal.userId,
              dispositionChangedAt: new Date(),
            }
          : {}),
        feedbackSequence: sequence,
        rowVersion: { increment: 1 },
      },
      include: { author: true },
    });
    await tx.draftPreviewCommentEvent.create({
      data: {
        draftId: draft.id,
        commentId: comment.id,
        eventType:
          args.body !== undefined ? "edited" : (args.disposition ?? "updated"),
        documentRevision: comment.lastReconciledRevision,
        feedbackSequence: sequence,
        fromDisposition: comment.disposition,
        toDisposition: args.disposition,
        metadata: {
          reason: args.closureReason ?? null,
          context: "draft",
          ...workspaceProvenance(principal),
        },
        actorId: principal.userId,
      },
    });
    await tx.draft.update({
      where: { id: draft.id },
      data: {
        reviewStatus:
          draft.reviewStatus === "drafting" ? "drafting" : "changes_requested",
        reviewUpdatedAt: new Date(),
      },
    });
    return presentDraftPreviewComment(changed);
  });
}

export async function saveDraft(principal: Principal, draftGuid: string) {
  const draft = await draftForEditing(draftGuid, principal);
  if (!writableDraft(draft))
    throw fail("DRAFT_NOT_WRITABLE", "This draft is read-only", 409);
  return prisma.$transaction(async (tx) => {
    if (principal.channel === "web" && draft.assignedTo !== principal.userId)
      await assertSharedDraftEditor(tx, draft.id, principal.userId);
    return tx.draft.update({
      where: { id: draft.id, status: "in_progress" },
      data: {
        reviewStatus: draft.reviewStatus === "drafting" ? "drafting" : "saved",
        reviewUpdatedAt: new Date(),
      },
      select: {
        reviewStatus: true,
        workspaceRevision: true,
        previewRevision: true,
      },
    });
  });
}

export async function discardDraft(principal: Principal, draftGuid: string) {
  const draft = await draftForBrowser(draftGuid, principal);
  if (draft.status === "committed" || draft.status === "committing")
    throw fail("DRAFT_NOT_WRITABLE", "This draft was already accepted", 409);
  return closeDraft(draft, "Discarded by the requester");
}

export async function acceptDraft(
  principal: Principal,
  args: {
    draftGuid: string;
    workspaceRevision: number;
    commentChoices?: WordingChoices;
  },
) {
  const draft = await draftForBrowser(args.draftGuid, principal);
  if (draft.status === "committed" && draft.commitResult)
    return {
      ...(draft.commitResult as unknown as DraftCommitResult),
      proposals: draft.proposals.map((p) => ({
        proposalId: p.id,
        docGuid: p.documentId,
        integrationStatus: p.integrationStatus,
        status: p.status,
        autoAccepted: p.status === "accepted",
        autoAcceptError: null,
      })),
    };
  if (!writableDraft(draft))
    throw fail("DRAFT_NOT_WRITABLE", "This draft is read-only", 409);
  if (draft.workspaceRevision !== args.workspaceRevision)
    throw fail(
      "DRAFT_ADVANCED",
      "The draft changed since you loaded it. Review the latest version before accepting.",
      409,
      { currentRevision: draft.workspaceRevision },
    );
  const acceptActions = await draftAcceptActions(draft);
  const committed = await commitDraft(
    { ...principal, clientGrantId: draft.mcpClientGrantId ?? undefined },
    draft.id,
    args.workspaceRevision,
    args.commentChoices,
  );
  const proposals = [];
  for (const proposal of committed.proposals) {
    let status: "open" | "accepted" = "open";
    let autoAcceptError: string | null = null;
    if (acceptActions.get(proposal.docGuid) === "publish") {
      try {
        await acceptProtocolProposal(
          principal,
          proposal.docGuid,
          proposal.proposalId,
        );
        status = "accepted";
      } catch (error) {
        autoAcceptError =
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          typeof error.code === "string"
            ? error.code
            : "AUTO_ACCEPT_FAILED";
      }
    }
    proposals.push({
      ...proposal,
      status,
      autoAccepted: status === "accepted",
      autoAcceptError,
    });
  }
  return { ...committed, proposals };
}

async function attachProposalAssets(
  tx: Prisma.TransactionClient,
  args: { assetIds: string[]; proposalId: string; documentId: string },
) {
  if (!args.assetIds.length) return;
  await tx.assetReference.createMany({
    data: args.assetIds.map((assetId) => ({
      assetId,
      documentId: args.documentId,
      proposalId: args.proposalId,
      referenceKind: "proposal" as const,
    })),
  });
}

function proposalCounts(patch: ReturnType<typeof trustedProposalPatch>) {
  return {
    linesAdded: patch.hunks.reduce((sum, hunk) => sum + hunk.added.length, 0),
    linesDeleted: patch.hunks.reduce(
      (sum, hunk) => sum + hunk.removed.length,
      0,
    ),
    hunkCount: patch.hunks.length,
  };
}

async function createProposal(
  tx: Prisma.TransactionClient,
  args: {
    principal: Principal;
    candidate: Candidate;
    draftId?: string;
    editId?: string;
    commentChoices?: WordingChoices;
  },
) {
  const commentSnapshot = args.draftId
    ? await freezeDraftComments(
        tx,
        args.draftId,
        args.candidate.docGuid,
        args.commentChoices,
      )
    : null;
  if (commentSnapshot) {
    for (const conflict of await wordingConflicts(tx, commentSnapshot)) {
      const choice = commentSnapshot.choices[conflict.commentId];
      if (
        !choice ||
        choice.mainRowVersion !== conflict.mainRowVersion ||
        choice.draftRowVersion !== conflict.draftRowVersion
      )
        throw fail(
          "COMMENT_WORDING_CONFLICT",
          "Choose the current comment wording before accepting",
          409,
          { conflicts: await wordingConflicts(tx, commentSnapshot) },
        );
    }
  }
  const stagedCandidate = normalizeContent(args.candidate.contentMyst);
  if (contentHash(stagedCandidate) !== args.candidate.contentSha256)
    throw fail(
      "DRAFT_COMMIT_FAILED",
      "Stored candidate integrity check failed",
      500,
    );
  const canonicalized = await canonicalizeCandidateAssets(tx, {
    contentMyst: stagedCandidate,
    draftId: args.draftId,
    editId: args.editId,
  });
  const candidate = canonicalized.contentMyst;
  const myst = assertPublishable(candidate, args.candidate.docGuid);
  const candidateSha256 = contentHash(candidate);
  const proposedTitle = titleFromContent(candidate);
  let document = await tx.document.findUnique({
    where: { id: args.candidate.docGuid },
  });
  let baseContent = "";
  let baseTitle = "";
  let integrationStatus = "current";
  if (args.candidate.operation === "create") {
    assertDocumentTypeAvailable(args.candidate.documentType ?? "guide");
    if (args.candidate.baseVersion || args.candidate.baseSha256)
      throw fail(
        "DRAFT_COMMIT_FAILED",
        "Stored create target unexpectedly has a base",
        500,
      );
    if (document) integrationStatus = "id_taken";
    if (!document)
      document = await tx.document.create({
        data: {
          id: args.candidate.docGuid,
          slug: `reserved-${args.candidate.docGuid.toLowerCase()}`,
          title: proposedTitle,
          documentType: args.candidate.documentType ?? "guide",
          contentMyst: "",
          contentSha256: contentHash(""),
          currentRevisionNumber: 0,
          createdBy: args.principal.userId,
          deletedAt: new Date(),
        },
      });
  } else {
    if (!document)
      throw fail("DOCUMENT_BASE_NOT_FOUND", "Document base not found", 404);
    if (!args.candidate.baseVersion || !args.candidate.baseSha256)
      throw fail(
        "DRAFT_COMMIT_FAILED",
        "Stored update target has no immutable base",
        500,
      );
    const base = await reconstruct(
      args.candidate.docGuid,
      args.candidate.baseVersion,
      tx,
      true,
    );
    baseContent = base.contentMyst;
    baseTitle = base.title;
    if (contentHash(baseContent) !== args.candidate.baseSha256)
      throw fail(
        "DRAFT_COMMIT_FAILED",
        "Stored document base integrity check failed",
        500,
      );
    if (
      candidate === baseContent &&
      !(
        commentSnapshot?.policy === "owner_merge" &&
        (await hasDraftCommentChanges(tx, commentSnapshot.targetId))
      )
    )
      throw fail("PROPOSAL_NO_CHANGES", "Candidate contains no changes", 409);
    if (document.deletedAt) integrationStatus = "target_deleted";
    else if (document.currentRevisionNumber !== args.candidate.baseVersion) {
      const merged = mergeContent(baseContent, document.contentMyst, candidate);
      integrationStatus =
        "contentMyst" in merged ? "auto_mergeable" : "conflicted";
    }
  }
  const patch = trustedProposalPatch(baseContent, candidate);
  if (patch.hunks.length > 500)
    throw fail(
      "PROPOSAL_TOO_LARGE",
      "The proposal contains too many changes",
      413,
    );
  const proposal = await tx.documentChangeProposal.create({
    data: {
      id: proposalGuid(),
      documentId: document.id,
      operation: args.candidate.operation,
      baseRevisionNumber: args.candidate.baseVersion ?? 0,
      baseContentSha256: args.candidate.baseSha256 ?? contentHash(""),
      proposedContentSha256: candidateSha256,
      candidateContentMyst: candidate,
      patch: patch as never,
      baseTitle,
      proposedTitle,
      ...proposalCounts(patch),
      status: "open",
      integrationStatus,
      createdBy: args.principal.userId,
      submittedVia: args.principal.channel,
      mcpClientGrantId: args.principal.clientGrantId,
      commentSnapshot:
        (commentSnapshot as unknown as Prisma.InputJsonValue) ?? undefined,
      draftId: args.draftId,
      proposalEditId: args.editId,
    },
  });
  await attachProposalAssets(tx, {
    assetIds: canonicalized.assetIds,
    proposalId: proposal.id,
    documentId: document.id,
  });
  return {
    proposalId: proposal.id,
    docGuid: document.id,
    integrationStatus,
    diagnostics: myst.diagnostics,
    supportProfile: SUPPORT_PROFILE,
  };
}

export type DraftCommitResult = {
  draftGuid: string;
  status: "committed";
  proposals: Array<{
    proposalId: string;
    docGuid: string;
    integrationStatus: string;
  }>;
};

// Turns the requester-accepted draft into one change proposal per target.
// Only the requester's Accept reaches this; agents never commit.
async function commitDraft(
  principal: Principal,
  draftId: string,
  expectedWorkspaceRevision: number,
  commentChoices: WordingChoices = {},
): Promise<DraftCommitResult> {
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.draft.updateMany({
      where: {
        id: draftId,
        status: "in_progress",
        workspaceRevision: expectedWorkspaceRevision,
      },
      data: { status: "committing" },
    });
    if (claimed.count !== 1)
      throw fail(
        "DRAFT_ADVANCED",
        "The draft changed since you loaded it. Review the latest version before accepting.",
        409,
      );
    await prepareDrafts(tx, draftId, principal.userId);
    const draft = await tx.draft.findUniqueOrThrow({
      where: { id: draftId },
      include: {
        targets: {
          orderBy: { docGuid: "asc" },
          include: { candidate: true },
        },
      },
    });
    const proposals = [];
    for (const target of draft.targets) {
      const staged = target.candidate!;
      proposals.push(
        await createProposal(tx, {
          principal,
          candidate: {
            docGuid: target.docGuid,
            operation: target.operation,
            documentType: target.documentType,
            baseVersion: target.baseVersion,
            baseSha256: target.baseSha256,
            contentMyst: staged.contentMyst,
            contentSha256: staged.contentSha256,
          },
          draftId: draft.id,
          commentChoices,
        }),
      );
    }
    const result: DraftCommitResult = {
      draftGuid: draft.id,
      status: "committed",
      proposals,
    };
    await tx.asset.updateMany({
      where: { protocolDraftId: draft.id },
      data: { protocolDraftId: null },
    });
    if (proposals.length === 1)
      await tx.editorialDraft.updateMany({
        where: { id: draft.id, status: "open", proposalId: null },
        data: {
          status: "proposal_submitted",
          proposalId: proposals[0]!.proposalId,
          documentId: proposals[0]!.docGuid,
          rowVersion: { increment: 1 },
        },
      });
    await tx.draft.update({
      where: { id: draft.id },
      data: {
        status: "committed",
        reviewStatus: "approved",
        approvedRevision: draft.workspaceRevision,
        approvedAt: new Date(),
        approvedBy: principal.userId,
        bearerHash: null,
        bearerExpiresAt: null,
        commitResult: result,
      },
    });
    return result;
  });
}

async function closeDraft(
  draft: { id: string; status: string },
  reason?: string,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM drafts WHERE id = ${draft.id} FOR UPDATE`;
    const current = await tx.draft.findUniqueOrThrow({
      where: { id: draft.id },
    });
    if (current.status === "committed") return current.commitResult;
    if (current.status === "committing")
      throw fail("DRAFT_NOT_WRITABLE", "This draft is being accepted", 409);
    if (["cancelled", "expired"].includes(current.status))
      return { draftGuid: draft.id, status: current.status };
    await tx.draft.update({
      where: { id: draft.id },
      data: {
        status: "cancelled",
        bearerHash: null,
        bearerExpiresAt: null,
        terminalReason: reason?.trim().slice(0, 500) || null,
      },
    });
    await tx.draftDocumentCandidate.deleteMany({
      where: { draftId: draft.id },
    });
    await tx.draftPreviewComment.deleteMany({ where: { draftId: draft.id } });
    await tx.asset.updateMany({
      where: { protocolDraftId: draft.id },
      data: { protocolDraftId: null },
    });
    await tx.editorialDraft.updateMany({
      where: { id: draft.id, status: "open" },
      data: { status: "withdrawn", rowVersion: { increment: 1 } },
    });
    return { draftGuid: draft.id, status: "cancelled" };
  });
}

export async function draftCancel(
  principal: Principal,
  args: { draftGuid: string; reason?: string },
) {
  requireScope(principal, "drafts:read");
  const draft = await prisma.draft.findUnique({
    where: { id: args.draftGuid },
  });
  if (!draft || !draftAllowed(draft, principal))
    throw fail("DRAFT_NOT_FOUND", "Draft not found", 404);
  return closeDraft(draft, args.reason);
}

export async function createProposalEdit(
  principal: Principal,
  args: {
    operation: "create" | "update";
    docGuid?: string;
    baseRevision?: number;
  },
) {
  const docGuid = args.docGuid ?? documentGuid();
  let baseVersion: number | null = null;
  let baseSha256: string | null = null;
  if (args.operation === "update") {
    if (!args.docGuid)
      throw fail(
        "DOCUMENT_BASE_NOT_FOUND",
        "Update edits require a document",
        400,
      );
    const document = await prisma.document.findFirst({
      where: {
        id: docGuid,
        deletedAt: null,
        ...(await readableDocument(principal.userId)),
      },
    });
    if (!document)
      throw fail("DOCUMENT_BASE_NOT_FOUND", "Document base not found", 404);
    baseVersion = document.currentRevisionNumber;
    baseSha256 = document.contentSha256;
    if (args.baseRevision !== undefined) {
      const base = await reconstruct(document.id, args.baseRevision);
      baseVersion = args.baseRevision;
      baseSha256 = contentHash(base.contentMyst);
    }
  } else if (args.docGuid) {
    throw fail(
      "DOCUMENT_TARGET_NOT_ALLOWED",
      "Create edits receive a server-allocated Document ID",
      400,
    );
  }
  await prisma.user.upsert({
    where: { id: principal.userId },
    update: { displayName: principal.displayName },
    create: { id: principal.userId, displayName: principal.displayName },
  });
  const edit = await prisma.proposalEdit.create({
    data: {
      id: editGuid(),
      operation: args.operation,
      docGuid,
      baseVersion,
      baseSha256,
      createdBy: principal.userId,
      expiresAt: new Date(Date.now() + EDIT_TTL_MS),
    },
  });
  return {
    editGuid: edit.id,
    operation: edit.operation,
    docGuid: edit.docGuid,
    ...(edit.baseVersion ? { baseVersion: edit.baseVersion } : {}),
    expiresAt: edit.expiresAt.toISOString(),
    endpoints: {
      document: `${apiOrigin()}/proposal-edits/${edit.id}/document.md`,
      assets: `${apiOrigin()}/proposal-edits/${edit.id}/assets`,
      commit: `${apiOrigin()}/proposal-edits/${edit.id}/commit`,
    },
  };
}

export async function writableEdit(editGuid: string, principal: Principal) {
  const edit = await prisma.proposalEdit.findFirst({
    where: { id: editGuid, createdBy: principal.userId },
    include: { candidate: true, savedEdit: true },
  });
  if (!edit) throw fail("EDIT_NOT_FOUND", "Proposal edit not found", 404);
  if (edit.operation === "update")
    await requireReadableDocument(edit.docGuid, principal.userId);
  if (
    !edit.savedEdit &&
    edit.expiresAt <= new Date() &&
    edit.status === "open"
  ) {
    await prisma.$transaction([
      prisma.proposalEdit.update({
        where: { id: edit.id },
        data: { status: "expired" },
      }),
      prisma.editDocumentCandidate.deleteMany({
        where: { editId: edit.id },
      }),
      prisma.asset.updateMany({
        where: { proposalEditId: edit.id, references: { none: {} } },
        data: { proposalEditId: null },
      }),
    ]);
    throw fail("EDIT_EXPIRED", "Proposal edit expired", 410);
  }
  if (edit.status !== "open")
    throw fail("EDIT_NOT_WRITABLE", "Proposal edit is closed", 409);
  return edit;
}

export async function stageEditDocument(
  editGuidValue: string,
  principal: Principal,
  bytes: Uint8Array,
) {
  const edit = await writableEdit(editGuidValue, principal);
  const contentMyst = normalizeContent(decodeMarkdown(bytes));
  titleFromContent(contentMyst);
  const contentSha256 = contentHash(contentMyst);
  const candidate = await prisma.$transaction(async (tx) => {
    const writable = await tx.proposalEdit.updateMany({
      where: { id: edit.id, status: "open" },
      data: { updatedAt: new Date() },
    });
    if (writable.count !== 1)
      throw fail("EDIT_NOT_WRITABLE", "Proposal edit is being committed", 409);
    return tx.editDocumentCandidate.upsert({
      where: { editId: edit.id },
      update: { contentMyst, contentSha256, createdAt: new Date() },
      create: { editId: edit.id, contentMyst, contentSha256 },
    });
  });
  return {
    editGuid: edit.id,
    docGuid: edit.docGuid,
    staged: true,
    byteSize: Buffer.byteLength(candidate.contentMyst),
    updatedAt: candidate.createdAt.toISOString(),
  };
}

async function ingestGeneratedProtocolAsset(args: {
  principal: Principal;
  filename: string;
  bytes: Uint8Array;
  protocolDraftId?: string;
  proposalEditId?: string;
}) {
  const prepared = await prepareProtocolAsset(args.bytes, args.filename);
  const sha256 = hash(prepared.bytes);
  const sourceAlias = assetReferenceAlias(args.filename);
  if (!sourceAlias)
    throw fail(
      "ASSET_FILENAME_INVALID",
      "The uploaded asset must have a filename",
      400,
      { retryable: true, nextAction: "Upload the file with a filename." },
    );
  const container = args.protocolDraftId
    ? { protocolDraftId: args.protocolDraftId }
    : args.proposalEditId
      ? { proposalEditId: args.proposalEditId }
      : null;
  if (container) {
    const aliasOwner = await prisma.asset.findFirst({
      where: {
        ...container,
        sourceAliases: { has: sourceAlias },
        status: "ready",
      },
    });
    if (aliasOwner && aliasOwner.sha256 !== sha256)
      throw fail(
        "ASSET_FILENAME_CONFLICT",
        `A different staged asset already uses the filename ${sourceAlias}`,
        409,
        {
          retryable: true,
          nextAction:
            "Upload one of the files under a distinct filename and use that filename in the candidate document.",
        },
      );
    const existing = await prisma.asset.findFirst({
      where: { ...container, sha256, status: "ready" },
    });
    if (existing) {
      const withAlias = existing.sourceAliases.includes(sourceAlias)
        ? existing
        : await prisma.asset.update({
            where: { id: existing.id },
            data: { sourceAliases: { push: sourceAlias } },
          });
      return presentProtocolAsset(withAlias);
    }
  }
  const canonicalName = `${assetGuid()}_${shortSha256(sha256)}.${prepared.extension}`;
  try {
    return await ingestProtocolAsset({
      principal: args.principal,
      canonicalName,
      originalFilename: args.filename,
      bytes: prepared.bytes,
      sourceAliases: container ? [sourceAlias] : [],
      protocolDraftId: args.protocolDraftId,
      proposalEditId: args.proposalEditId,
    });
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002" || !container)
      throw error;
    const existing = await prisma.asset.findFirst({
      where: { ...container, sha256, status: "ready" },
    });
    if (!existing) throw error;
    const withAlias = existing.sourceAliases.includes(sourceAlias)
      ? existing
      : await prisma.asset.update({
          where: { id: existing.id },
          data: { sourceAliases: { push: sourceAlias } },
        });
    return presentProtocolAsset(withAlias);
  }
}

export async function stageDocumentAsset(args: {
  docGuid: string;
  principal: Principal;
  filename: string;
  bytes: Uint8Array;
}) {
  const document = await prisma.document.findFirst({
    where: { id: args.docGuid, deletedAt: null },
    select: { id: true },
  });
  if (!document) throw fail("NOT_FOUND", "Document not found", 404);
  if (!(await isDocumentOwner(args.docGuid, args.principal.userId)))
    throw fail(
      "DOCUMENT_OWNER_REQUIRED",
      "Only the document owner may upload assets for a direct change",
      403,
    );
  return ingestGeneratedProtocolAsset(args);
}

export async function stageEditAsset(args: {
  editGuid: string;
  principal: Principal;
  filename: string;
  bytes: Uint8Array;
}) {
  const edit = await writableEdit(args.editGuid, args.principal);
  const result = await ingestGeneratedProtocolAsset({
    principal: args.principal,
    filename: args.filename,
    bytes: args.bytes,
    proposalEditId: edit.id,
  });
  const stillWritable = await prisma.proposalEdit.findFirst({
    where: { id: edit.id, status: "open" },
    select: { id: true },
  });
  if (!stillWritable)
    throw fail(
      "EDIT_NOT_WRITABLE",
      "Proposal edit closed during the upload",
      409,
    );
  return result;
}

export async function editAsset(
  editGuidValue: string,
  canonicalName: string,
  principal: Principal,
) {
  await writableEdit(editGuidValue, principal);
  const asset = await prisma.asset.findFirst({
    where: { proposalEditId: editGuidValue, canonicalName, status: "ready" },
  });
  if (!asset || !asset.objectKey || !asset.sha256 || !asset.mediaType)
    throw fail("ASSET_NOT_FOUND", "Asset not found", 404);
  const object = await assetStore().get(asset.objectKey);
  if (object.sha256 !== asset.sha256)
    throw fail(
      "ASSET_HASH_MISMATCH",
      "Stored asset integrity check failed",
      500,
    );
  return { asset, object };
}

export async function commitProposalEdit(
  editGuidValue: string,
  principal: Principal,
  savedSource?: {
    contentMyst: string;
    savedEditId: string;
    rowVersion: number;
  },
) {
  const existing = await prisma.proposalEdit.findFirst({
    where: { id: editGuidValue, createdBy: principal.userId },
    include: { savedEdit: true },
  });
  if (!existing) throw fail("EDIT_NOT_FOUND", "Proposal edit not found", 404);
  if (existing.status === "committed" && existing.commitResult)
    return existing.commitResult;
  if (existing.status === "committed")
    throw fail(
      "EDIT_COMMIT_FAILED",
      "The committed Proposal edit result is unavailable",
      500,
    );
  await writableEdit(editGuidValue, principal);
  if (existing.savedEdit && !savedSource) throw savedEditsChanged();
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.proposalEdit.updateMany({
      where: { id: existing.id, status: "open" },
      data: { status: "committing" },
    });
    if (claimed.count !== 1)
      throw fail("EDIT_NOT_WRITABLE", "Proposal edit is being committed", 409);
    const edit = await tx.proposalEdit.findUniqueOrThrow({
      where: { id: existing.id },
      include: { candidate: true, savedEdit: true },
    });
    if (edit.savedEdit && !savedSource) throw savedEditsChanged();
    if (savedSource)
      await consumeSavedEdits(
        tx,
        edit.docGuid,
        principal.userId,
        savedSource.savedEditId,
        savedSource.rowVersion,
      );
    const candidate = savedSource
      ? {
          contentMyst: normalizeContent(savedSource.contentMyst),
          contentSha256: contentHash(normalizeContent(savedSource.contentMyst)),
        }
      : edit.candidate;
    if (!candidate)
      throw fail(
        "DRAFT_CANDIDATE_MISSING",
        "The edit has no document candidate",
        409,
        {
          retryable: true,
          nextAction: `Upload finished Markdown to ${apiOrigin()}/proposal-edits/${edit.id}/document.md, then retry this commit.`,
        },
      );
    const proposal = await createProposal(tx, {
      principal,
      candidate: {
        docGuid: edit.docGuid,
        operation: edit.operation,
        baseVersion: edit.baseVersion,
        baseSha256: edit.baseSha256,
        contentMyst: candidate.contentMyst,
        contentSha256: candidate.contentSha256,
      },
      editId: edit.id,
    });
    const result = { editGuid: edit.id, status: "committed", proposal };
    await tx.editDocumentCandidate.deleteMany({
      where: { editId: edit.id },
    });
    await tx.asset.updateMany({
      where: { proposalEditId: edit.id },
      data: { proposalEditId: null },
    });
    await tx.proposalEdit.update({
      where: { id: edit.id },
      data: {
        status: "committed",
        commitResult: result,
      },
    });
    return result;
  });
}

export async function cancelProposalEdit(
  editGuidValue: string,
  principal: Principal,
) {
  const edit = await writableEdit(editGuidValue, principal);
  await prisma.proposalEdit.update({
    where: { id: edit.id },
    data: { status: "cancelled" },
  });
  await prisma.$transaction([
    prisma.documentSavedEdit.deleteMany({ where: { proposalEditId: edit.id } }),
    prisma.editDocumentCandidate.deleteMany({ where: { editId: edit.id } }),
    prisma.asset.updateMany({
      where: { proposalEditId: edit.id },
      data: { proposalEditId: null },
    }),
  ]);
  return { editGuid: edit.id, status: "cancelled" };
}

export async function acceptProtocolProposal(
  principal: Principal,
  documentId: string,
  proposalId: string,
) {
  return prisma.$transaction(async (tx) => {
    await tx.user.upsert({
      where: { id: principal.userId },
      update: { displayName: principal.displayName },
      create: { id: principal.userId, displayName: principal.displayName },
    });
    await tx.$queryRaw`SELECT id FROM document_change_proposals WHERE id = ${proposalId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM documents WHERE id = ${documentId} FOR UPDATE`;
    const proposal = await tx.documentChangeProposal.findFirst({
      where: { id: proposalId, documentId },
      include: {
        document: true,
        draft: true,
      },
    });
    if (!proposal) throw fail("PROPOSAL_NOT_FOUND", "Proposal not found", 404);
    if (
      proposal.status === "accepted" &&
      (await isDocumentOwner(proposal.documentId, principal.userId, tx))
    )
      return {
        proposalId: proposal.id,
        status: "accepted",
        document: {
          id: documentId,
          version:
            proposal.appliedRevisionNumber ??
            proposal.document.currentRevisionNumber,
          sha256: proposal.document.contentSha256,
        },
      };
    if (proposal.status !== "open")
      throw fail("PROPOSAL_NOT_OPEN", "Proposal is no longer open", 409);
    if (!(await isDocumentOwner(proposal.documentId, principal.userId, tx)))
      throw fail(
        "FORBIDDEN",
        "Only the document owner may accept this proposal",
        403,
      );
    const candidate = proposal.candidateContentMyst;
    if (!candidate || contentHash(candidate) !== proposal.proposedContentSha256)
      throw fail(
        "PATCH_INTEGRITY_FAILURE",
        "Proposal candidate integrity failed",
        500,
      );
    let finalContent = candidate;
    let before: string;
    let parentVersion: number | null;
    let version: number;
    let isPublic: boolean | undefined;
    if (proposal.operation === "create") {
      assertDocumentTypeAvailable(proposal.document.documentType);
      if (proposal.integrationStatus === "id_taken")
        throw fail(
          "DOCUMENT_ID_TAKEN",
          "The reserved Document ID is unavailable",
          409,
        );
      if (
        !proposal.document.deletedAt ||
        proposal.document.currentRevisionNumber !== 0
      )
        throw fail(
          "DOCUMENT_ID_TAKEN",
          "The reserved Document ID is unavailable",
          409,
        );
      before = "";
      parentVersion = null;
      version = 1;
      const target = proposal.draftId
        ? await tx.draftDocumentTarget.findUnique({
            where: {
              draftId_docGuid: {
                draftId: proposal.draftId,
                docGuid: documentId,
              },
            },
            select: { publishPublicly: true },
          })
        : null;
      isPublic = target?.publishPublicly ?? false;
    } else {
      if (proposal.document.deletedAt)
        throw fail(
          "PROPOSAL_CONFLICTED",
          "The target Document is deleted",
          409,
        );
      const base = await reconstruct(
        proposal.documentId,
        proposal.baseRevisionNumber,
        tx,
      );
      if (contentHash(base.contentMyst) !== proposal.baseContentSha256)
        throw fail(
          "PATCH_INTEGRITY_FAILURE",
          "Proposal base integrity failed",
          500,
        );
      if (
        proposal.document.currentRevisionNumber !== proposal.baseRevisionNumber
      ) {
        const merged = mergeContent(
          base.contentMyst,
          proposal.document.contentMyst,
          candidate,
        );
        if (!("contentMyst" in merged) || merged.contentMyst === undefined)
          throw fail(
            "PROPOSAL_CONFLICTED",
            "The proposal conflicts with the current Document head",
            409,
            { conflicts: "conflicts" in merged ? merged.conflicts : [] },
          );
        finalContent = merged.contentMyst;
      }
      before = proposal.document.contentMyst;
      parentVersion = proposal.document.currentRevisionNumber;
      version = parentVersion + 1;
    }
    const contentChanged =
      proposal.operation === "create" || before !== finalContent;
    if (!contentChanged) version = parentVersion!;
    assertPublishable(finalContent, proposal.documentId);
    const title = titleFromContent(finalContent);
    const patch = documentPatchCodec.createPatch(before, finalContent);
    const sha256 = contentHash(finalContent);
    const changed = await tx.document.updateMany({
      where: {
        id: proposal.documentId,
        currentRevisionNumber: proposal.document.currentRevisionNumber,
      },
      data: {
        title,
        contentMyst: finalContent,
        contentSha256: sha256,
        currentRevisionNumber: version,
        ...(isPublic === undefined ? {} : { isPublic }),
        deletedAt: null,
      },
    });
    if (changed.count !== 1)
      throw fail(
        "DOCUMENT_ADVANCED",
        "The Document advanced during acceptance",
        409,
      );
    if (proposal.operation === "create" && proposal.draft) {
      const draftId = proposal.draft.id;
      const addedBy = proposal.draft.assignedTo;
      const owners = await tx.draftOwner.findMany({
        where: { draftId },
        select: { userId: true },
      });
      const groupOwners = await tx.draftGroupOwner.findMany({
        where: { draftId },
        select: { groupId: true },
      });
      if (owners.length)
        await tx.documentOwner.createMany({
          data: owners.map((owner) => ({ ...owner, documentId, addedBy })),
          skipDuplicates: true,
        });
      if (groupOwners.length)
        await tx.documentGroupOwner.createMany({
          data: groupOwners.map((owner) => ({ ...owner, documentId, addedBy })),
          skipDuplicates: true,
        });
    }
    if (contentChanged)
      await tx.documentRevision.create({
        data: {
          documentId: proposal.documentId,
          revisionNumber: version,
          parentRevisionNumber: parentVersion,
          patch: patch as never,
          patchFormatVersion: PATCH_FORMAT_VERSION,
          parentContentSha256: contentHash(before),
          contentSha256: sha256,
          titleChanged: proposal.document.title !== title,
          previousTitle: proposal.document.title,
          newTitle: title,
          linesAdded: patch.hunks.reduce(
            (sum, hunk) => sum + hunk.added.length,
            0,
          ),
          linesDeleted: patch.hunks.reduce(
            (sum, hunk) => sum + hunk.removed.length,
            0,
          ),
          editBaseRevisionNumber: proposal.baseRevisionNumber,
          createdBy: principal.userId,
          changeProposalId: proposal.id,
        },
      });
    if (contentChanged)
      await createRevisionAssetReferences(tx, {
        contentMyst: finalContent,
        documentId: proposal.documentId,
        revisionNumber: version,
        principal,
      });
    await tx.documentChangeProposal.update({
      where: { id: proposal.id },
      data: {
        status: "accepted",
        integrationStatus: "current",
        appliedRevisionNumber: contentChanged ? version : null,
        closedBy: principal.userId,
        closedAt: new Date(),
        rowVersion: { increment: 1 },
      },
    });
    await tx.editorialDraft.updateMany({
      where: { proposalId: proposal.id },
      data: { status: "completed", rowVersion: { increment: 1 } },
    });
    if (contentChanged && proposal.operation === "update")
      await reconcileComments(
        tx,
        proposal.documentId,
        before,
        finalContent,
        version,
      );
    await mergeDraftComments(tx, {
      snapshot: proposal.commentSnapshot as unknown as FrozenComments | null,
      documentId: proposal.documentId,
      actorId: principal.userId,
      finalContent,
      revision: version,
      proposalId: proposal.id,
    });
    return {
      proposalId: proposal.id,
      status: "accepted",
      document: { id: proposal.documentId, version, sha256 },
    };
  });
}

export async function closeProtocolProposal(
  principal: Principal,
  documentId: string,
  proposalId: string,
  status: "rejected" | "withdrawn",
) {
  return prisma.$transaction(async (tx) => {
    const proposal = await tx.documentChangeProposal.findFirst({
      where: { id: proposalId, documentId },
      include: { document: true, draft: true },
    });
    if (!proposal) throw fail("PROPOSAL_NOT_FOUND", "Proposal not found", 404);
    if (proposal.status !== "open")
      throw fail("PROPOSAL_NOT_OPEN", "Proposal is no longer open", 409);
    const allowed =
      status === "withdrawn"
        ? proposal.createdBy === principal.userId
        : (await isDocumentOwner(proposal.documentId, principal.userId, tx)) ||
          proposal.draft?.createdBy === principal.userId;
    if (!allowed)
      throw fail("FORBIDDEN", "This proposal cannot be closed", 403);
    await tx.documentChangeProposal.update({
      where: { id: proposal.id },
      data: {
        status,
        closedBy: principal.userId,
        closedAt: new Date(),
        rowVersion: { increment: 1 },
      },
    });
    await tx.assetReference.deleteMany({
      where: { proposalId: proposal.id, referenceKind: "proposal" },
    });
    return { proposalId: proposal.id, status };
  });
}
