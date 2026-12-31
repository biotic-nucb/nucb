import { Type, type Static } from "@sinclair/typebox";
export { manualAiContextPrompt } from "./ai-context.js";

export const Id = Type.String({ format: "uuid" });
export const EmailPreferences = Type.Object({
  email: Type.String(),
  enabled: Type.Boolean(),
});
export type EmailPreferencesData = Static<typeof EmailPreferences>;

export const USER_GROUP_DAILY_LIMIT = 3;
export const USER_GROUP_NAME_MAX_LENGTH = 100;
export const UserGroupSummary = Type.Object({
  id: Id,
  name: Type.String(),
});
export const UserGroupDetails = Type.Intersect([
  UserGroupSummary,
  Type.Object({
    creatorId: Type.Union([Id, Type.Null()]),
    canManage: Type.Boolean(),
    users: Type.Array(
      Type.Object({
        id: Id,
        displayName: Type.String(),
        emailVerified: Type.Boolean(),
        canResendInvite: Type.Boolean(),
        inviteSentAt: Type.Union([
          Type.String({ format: "date-time" }),
          Type.Null(),
        ]),
      }),
    ),
    children: Type.Array(UserGroupSummary),
  }),
]);
export type UserGroupSummaryData = Static<typeof UserGroupSummary>;
export type UserGroupDetailsData = Static<typeof UserGroupDetails>;
const OPAQUE_GUID_PATTERN =
  "^[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$";
export const OpaqueGuid = Type.String({
  pattern: OPAQUE_GUID_PATTERN,
});
export const DocumentId = Type.String({
  pattern: `^doc_${OPAQUE_GUID_PATTERN.slice(1)}`,
});
export const DraftId = Type.String({
  pattern: `^draft_${OPAQUE_GUID_PATTERN.slice(1)}`,
});
export const ProposalId = Type.String({
  pattern: `^proposal_${OPAQUE_GUID_PATTERN.slice(1)}`,
});
export const AssetId = Type.String({
  pattern: `^asset_${OPAQUE_GUID_PATTERN.slice(1)}`,
});
export const EditId = Type.String({
  pattern: `^edit_${OPAQUE_GUID_PATTERN.slice(1)}`,
});
export const Sha256 = Type.String({ pattern: "^[a-f0-9]{64}$" });
export const AssetName = Type.String({
  pattern:
    "^asset_[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}_[A-Z2-7]{10,26}\\.[a-z0-9]{1,10}$",
});
export const DocumentOperation = Type.Union([
  Type.Literal("create"),
  Type.Literal("update"),
]);
export const DraftCommit = Type.Object(
  { draftGuid: DraftId },
  { additionalProperties: false },
);
export const ProposalEditCreate = Type.Object(
  {
    operation: DocumentOperation,
    docGuid: Type.Optional(DocumentId),
    baseRevision: Type.Optional(Type.Integer({ minimum: 1 })),
  },
  { additionalProperties: false },
);
export const ProposalEditCommit = Type.Object(
  {},
  { additionalProperties: false },
);
export const PublicDocumentMetadata = Type.Object({
  id: DocumentId,
  title: Type.String(),
  deleted: Type.Boolean(),
  createdAt: Type.String({ format: "date-time" }),
  updatedAt: Type.String({ format: "date-time" }),
  current: Type.Object({
    version: Type.Integer({ minimum: 1 }),
    sha256: Sha256,
    contentUrl: Type.String(),
  }),
});
export const PublicDocumentVersionMetadata = Type.Object({
  documentId: DocumentId,
  version: Type.Integer({ minimum: 1 }),
  parentVersion: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
  sha256: Sha256,
  createdAt: Type.String({ format: "date-time" }),
  contentUrl: Type.String(),
});
export const PublicAssetMetadata = Type.Object({
  name: AssetName,
  sha256: Sha256,
  mediaType: Type.String(),
  byteSize: Type.Integer({ minimum: 0 }),
  originalFilename: Type.String(),
  sourcePath: Type.String(),
  contentUrl: Type.String(),
});
export const DraftStatus = Type.Union([
  Type.Literal("ready"),
  Type.Literal("in_progress"),
  Type.Literal("committing"),
  Type.Literal("committed"),
  Type.Literal("cancelled"),
  Type.Literal("expired"),
]);
export const DraftTarget = Type.Object({
  operation: DocumentOperation,
  docGuid: DocumentId,
  baseVersion: Type.Optional(Type.Integer({ minimum: 1 })),
  contentUrl: Type.Optional(Type.String()),
  candidateUploadUrl: Type.String(),
});
export const DraftCandidateMetadata = Type.Object({
  docGuid: DocumentId,
  staged: Type.Boolean(),
  byteSize: Type.Integer({ minimum: 0 }),
  updatedAt: Type.String({ format: "date-time" }),
});
/** Extensions that can be rendered inline after server-side validation. */
export const ASSET_IMAGE_MEDIA_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
};
export function assetFileExtension(filename: string) {
  return (
    filename
      .split(/[\\/]/)
      .at(-1)
      ?.match(/\.([^.]+)$/)?.[1]
      ?.toLowerCase() ?? ""
  );
}
export function assetMediaTypeForFilename(filename: string) {
  const extension = assetFileExtension(filename);
  return Object.hasOwn(ASSET_IMAGE_MEDIA_TYPES, extension)
    ? ASSET_IMAGE_MEDIA_TYPES[extension]!
    : extension === "pdf"
      ? "application/pdf"
      : "application/octet-stream";
}
export function isPreviewableAsset(filename: string) {
  return Object.hasOwn(ASSET_IMAGE_MEDIA_TYPES, assetFileExtension(filename));
}
export const ASSET_UPLOAD_LIMITS = {
  fileBytes: 10 * 1024 * 1024,
  pixels: 40_000_000,
  filenameCharacters: 255,
  previewLongestSide: 2048,
  mcpPreviewBytes: 4 * 1024 * 1024,
} as const;
export const AssetMediaType = Type.String();
export const AssetMetadata = Type.Object({
  id: AssetId,
  status: Type.Union([
    Type.Literal("uploading"),
    Type.Literal("ready"),
    Type.Literal("failed"),
    Type.Literal("staged"),
  ]),
  sourcePath: Type.String(),
  filename: Type.String(),
  originalFilename: Type.String(),
  mediaType: AssetMediaType,
  byteSize: Type.Integer({ minimum: 0 }),
  sha256: Type.String({ pattern: "^[a-f0-9]{64}$" }),
  width: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
  height: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
  figureMyst: Type.Optional(Type.String()),
  imageMyst: Type.Optional(Type.String()),
});
export const AssetOccurrence = Type.Object({
  alt: Type.Union([Type.String(), Type.Null()]),
  label: Type.Union([Type.String(), Type.Null()]),
  captionText: Type.Union([Type.String(), Type.Null()]),
});
export const DocumentAsset = Type.Composite([
  Type.Omit(AssetMetadata, [
    "status",
    "originalFilename",
    "figureMyst",
    "imageMyst",
  ]),
  Type.Object({ occurrences: Type.Array(AssetOccurrence) }),
]);
export const ProposalAssetChange = Type.Union([
  Type.Object({
    kind: Type.Union([Type.Literal("added"), Type.Literal("removed")]),
    asset: AssetMetadata,
  }),
  Type.Object({
    kind: Type.Literal("replaced"),
    before: AssetMetadata,
    after: AssetMetadata,
  }),
]);
export const DOCUMENT_TYPES = [
  "component",
  "component_summary",
  "protocol",
  "definition",
  "guide",
  "document_spec",
] as const;
// Product availability only: keep the model and existing documents compatible
// with every type. Flip a flag here to restore a type in the UI and creation APIs.
export const DOCUMENT_TYPE_AVAILABILITY = {
  component: true,
  component_summary: false,
  protocol: false,
  definition: true,
  guide: false,
  document_spec: true,
} as const satisfies Record<(typeof DOCUMENT_TYPES)[number], boolean>;
export const AVAILABLE_DOCUMENT_TYPES = DOCUMENT_TYPES.filter(
  (type) => DOCUMENT_TYPE_AVAILABILITY[type],
);
export const isDocumentTypeAvailable = (
  type: (typeof DOCUMENT_TYPES)[number],
) => DOCUMENT_TYPE_AVAILABILITY[type];
export const DocumentType = Type.Union([
  Type.Literal("component"),
  Type.Literal("component_summary"),
  Type.Literal("protocol"),
  Type.Literal("definition"),
  Type.Literal("guide"),
  Type.Literal("document_spec"),
]);
export const DOCUMENT_TYPE_LABELS = {
  component: "Component",
  component_summary: "Component Summary",
  protocol: "Protocol",
  definition: "Definition",
  guide: "Guide",
  document_spec: "Style guide",
} as const satisfies Record<(typeof DOCUMENT_TYPES)[number], string>;

export const DocumentOwner = Type.Object({
  userId: Type.String({ format: "uuid" }),
  displayName: Type.String(),
  pending: Type.Optional(Type.Literal(true)),
});
export const DocumentGroupOwner = Type.Object({
  groupId: Id,
  displayName: Type.String(),
});
export const DocumentOwnerCandidate = Type.Union([
  DocumentOwner,
  DocumentGroupOwner,
]);
const DocumentOwners = Type.Array(DocumentOwnerCandidate);
export type DocumentOwnerCandidateData = Static<typeof DocumentOwnerCandidate>;
const OwnerIdentifier = Type.String({ minLength: 1, maxLength: 254 });
export const AddDocumentOwner = Type.Union([
  Type.Object({ identifier: OwnerIdentifier }, { additionalProperties: false }),
  Type.Object({ userId: Id }, { additionalProperties: false }),
  Type.Object({ groupId: Id }, { additionalProperties: false }),
]);
export const AddedDocumentOwner = Type.Union([
  Type.Object({ kind: Type.Literal("group"), owner: DocumentGroupOwner }),
  Type.Object({
    kind: Type.Literal("user"),
    owner: DocumentOwner,
  }),
]);
export type AddDocumentOwnerData = Static<typeof AddDocumentOwner>;
export type AddedDocumentOwnerData = Static<typeof AddedDocumentOwner>;
export const DocumentAccessList = Type.Object({
  items: Type.Array(DocumentOwner),
});
export type DocumentAccessListData = Static<typeof DocumentAccessList>;
export const DocumentOwnership = Type.Object({
  owners: DocumentOwners,
});
export type DocumentOwnershipData = Static<typeof DocumentOwnership>;

export const DocumentSummary = Type.Object({
  id: DocumentId,
  slug: Type.String(),
  title: Type.String(),
  owner: Type.String(),
  owners: DocumentOwners,
  documentType: DocumentType,
  currentVersion: Type.Integer(),
  updatedAt: Type.String({ format: "date-time" }),
  pendingRevisionCount: Type.Optional(Type.Integer({ minimum: 0 })),
  openCommentCount: Type.Optional(Type.Integer({ minimum: 0 })),
  // Active AI-agent drafts of this document owned by the requesting user.
  draftCount: Type.Optional(Type.Integer({ minimum: 0 })),
  hasSavedEdits: Type.Optional(Type.Boolean()),
});
export const SaveNewDocumentDraft = Type.Object(
  {
    documentType: DocumentType,
    contentMyst: Type.String({ maxLength: 2_000_000 }),
    isPublic: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);
export const SavedNewDocumentDraft = Type.Object({
  draftGuid: DraftId,
  docGuid: DocumentId,
  href: Type.String(),
});
export type SavedNewDocumentDraftData = Static<typeof SavedNewDocumentDraft>;
export const MystSourcePoint = Type.Object({
  line: Type.Integer(),
  column: Type.Integer(),
});
export const MystDiagnostic = Type.Object({
  code: Type.String(),
  severity: Type.Union([Type.Literal("error"), Type.Literal("warning")]),
  message: Type.String(),
  documentId: Type.Optional(Type.String()),
  range: Type.Optional(
    Type.Object({ start: MystSourcePoint, end: MystSourcePoint }),
  ),
  ruleId: Type.Optional(Type.String()),
});
export type MystDiagnosticData = Static<typeof MystDiagnostic>;

export const Document = Type.Composite([
  DocumentSummary,
  Type.Object({
    contentMyst: Type.String(),
    diagnostics: Type.Optional(Type.Array(MystDiagnostic)),
    supportProfile: Type.Optional(Type.String()),
    createdAt: Type.String({ format: "date-time" }),
    canEditDirectly: Type.Boolean(),
    isPublic: Type.Boolean(),
  }),
]);
export const CreateDocument = Type.Object(
  {
    slug: Type.String({
      pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
      maxLength: 120,
    }),
    documentType: DocumentType,
    contentMyst: Type.String({ maxLength: 2_000_000 }),
    isPublic: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);
export const DocumentVisibility = Type.Object(
  { isPublic: Type.Boolean() },
  { additionalProperties: false },
);
export const UpdateDocument = Type.Object(
  {
    contentMyst: Type.String({ maxLength: 2_000_000 }),
    baseRevision: Type.Integer({ minimum: 1 }),
    documentType: Type.Optional(DocumentType),
    changeSummary: Type.Optional(Type.String({ maxLength: 500 })),
    savedEdit: Type.Optional(
      Type.Object({
        id: Type.String({ format: "uuid" }),
        rowVersion: Type.Integer({ minimum: 1 }),
      }),
    ),
  },
  { additionalProperties: false },
);
export const SaveDocumentEdits = Type.Object(
  {
    contentMyst: Type.String({ maxLength: 2_000_000 }),
    baseRevision: Type.Integer({ minimum: 1 }),
    rowVersion: Type.Integer({ minimum: 0 }),
    savedEditId: Type.Optional(Type.String({ format: "uuid" })),
    proposalEditId: Type.Optional(EditId),
  },
  { additionalProperties: false },
);
export const SavedDocumentEdits = Type.Object({
  id: Type.String({ format: "uuid" }),
  contentMyst: Type.String(),
  baseContentMyst: Type.String(),
  baseRevision: Type.Integer({ minimum: 1 }),
  rowVersion: Type.Integer({ minimum: 1 }),
  proposalEditId: Type.Union([EditId, Type.Null()]),
  updatedAt: Type.String({ format: "date-time" }),
});
export type SavedDocumentEditsData = Static<typeof SavedDocumentEdits>;
export const WorkingDraftState = Type.Object({
  hasWork: Type.Boolean(),
  selectedDraftGuid: Type.Union([DraftId, Type.Null()]),
  items: Type.Array(
    Type.Object({
      draftGuid: DraftId,
      title: Type.String(),
      updatedAt: Type.String({ format: "date-time" }),
      targetCount: Type.Integer({ minimum: 1 }),
      lastEditor: Type.Union([Type.String(), Type.Null()]),
      agentActive: Type.Boolean(),
    }),
  ),
  savedEdits: Type.Union([
    Type.Object({
      id: Id,
      rowVersion: Type.Integer({ minimum: 1 }),
      updatedAt: Type.String({ format: "date-time" }),
    }),
    Type.Null(),
  ]),
});
export type WorkingDraftStateData = Static<typeof WorkingDraftState>;
export const RestoreDocument = Type.Object(
  {
    revision: Type.Integer({ minimum: 1 }),
    baseRevision: Type.Integer({ minimum: 1 }),
    reason: Type.Optional(Type.String({ maxLength: 500 })),
    changeSummary: Type.Optional(Type.String({ maxLength: 500 })),
  },
  { additionalProperties: false },
);
export const RevisionSummary = Type.Object({
  revision: Type.Integer(),
  parentRevision: Type.Union([Type.Integer(), Type.Null()]),
  createdAt: Type.String({ format: "date-time" }),
  createdBy: Type.String(),
  changeSummary: Type.Union([Type.String(), Type.Null()]),
  linesAdded: Type.Integer(),
  linesDeleted: Type.Integer(),
  titleChanged: Type.Boolean(),
  revertedToRevision: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
  revertReason: Type.Union([Type.String(), Type.Null()]),
  proposal: Type.Optional(
    Type.Union([
      Type.Object({ id: ProposalId, proposedBy: Type.String() }),
      Type.Null(),
    ]),
  ),
});
export type RevisionSummaryData = Static<typeof RevisionSummary>;
export const RevisionHistory = Type.Object({
  items: Type.Array(RevisionSummary),
  nextCursor: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
  currentRevision: Type.Integer({ minimum: 1 }),
  canRevert: Type.Boolean(),
});
export type RevisionHistoryData = Static<typeof RevisionHistory>;

export const DocumentRevision = Type.Intersect([
  RevisionSummary,
  Type.Object({
    title: Type.String(),
    contentMyst: Type.String(),
    currentRevision: Type.Integer({ minimum: 1 }),
    canRevert: Type.Boolean(),
    matchesCurrent: Type.Boolean(),
  }),
]);
export type DocumentRevisionData = Static<typeof DocumentRevision>;

export const ProposalDisposition = Type.Union([
  Type.Literal("pending"),
  Type.Literal("accepted"),
  Type.Literal("rejected"),
  Type.Literal("edited"),
  Type.Literal("already_present"),
]);
export const ProposalStatus = Type.Union([
  Type.Literal("open"),
  Type.Literal("accepted"),
  Type.Literal("rejected"),
  Type.Literal("withdrawn"),
  Type.Literal("superseded"),
]);
export const CreateChangeProposal = Type.Object(
  {
    baseRevision: Type.Integer({ minimum: 1 }),
    contentMyst: Type.String({ maxLength: 2_000_000 }),
    summary: Type.Optional(Type.String({ maxLength: 500 })),
  },
  { additionalProperties: false },
);
export const ChangeProposalSummary = Type.Object({
  id: ProposalId,
  documentId: DocumentId,
  baseRevision: Type.Integer(),
  summary: Type.Union([Type.String(), Type.Null()]),
  status: ProposalStatus,
  integrationStatus: Type.Optional(
    Type.Union([
      Type.Literal("current"),
      Type.Literal("auto_mergeable"),
      Type.Literal("conflicted"),
      Type.Literal("target_deleted"),
      Type.Literal("id_taken"),
    ]),
  ),
  proposer: Type.String(),
  createdAt: Type.String({ format: "date-time" }),
  linesAdded: Type.Integer(),
  linesDeleted: Type.Integer(),
  hunkCount: Type.Integer(),
  remainingCount: Type.Integer(),
  currentRevision: Type.Integer(),
  hasCollisions: Type.Boolean(),
  hasReviewDraft: Type.Boolean(),
  rowVersion: Type.Integer(),
});
export const ProposalDiffLine = Type.Object({
  kind: Type.Union([
    Type.Literal("context"),
    Type.Literal("addition"),
    Type.Literal("deletion"),
  ]),
  value: Type.String(),
  oldLine: Type.Union([Type.Integer(), Type.Null()]),
  newLine: Type.Union([Type.Integer(), Type.Null()]),
  hunkId: Type.Union([Type.String(), Type.Null()]),
});
export const ProposalHunk = Type.Object({
  id: Type.String(),
  start: Type.Integer({ minimum: 0 }),
  kind: Type.Union([Type.Literal("content"), Type.Literal("title")]),
  summary: Type.String(),
  base: Type.String(),
  proposed: Type.String(),
  current: Type.String(),
  disposition: ProposalDisposition,
  collisionId: Type.Union([Type.String(), Type.Null()]),
});
export const ProposalCollision = Type.Object({
  id: Type.String(),
  kind: Type.Union([Type.Literal("content"), Type.Literal("title")]),
  original: Type.String(),
  current: Type.String(),
  proposed: Type.String(),
  hunkIds: Type.Array(Type.String()),
  resolution: Type.Union([
    Type.Literal("keep_current"),
    Type.Literal("use_proposed"),
    Type.Literal("edited"),
    Type.Null(),
  ]),
});
export const ChangeProposalReview = Type.Object({
  proposal: ChangeProposalSummary,
  proposedTitle: Type.String(),
  reviewBaseRevision: Type.Integer(),
  reviewBaseTitle: Type.String(),
  workingTitle: Type.String(),
  workingContentMyst: Type.String(),
  hunks: Type.Array(ProposalHunk),
  lines: Type.Array(ProposalDiffLine),
  collisions: Type.Array(ProposalCollision),
  dispositions: Type.Record(Type.String(), ProposalDisposition),
  collisionResolutions: Type.Record(Type.String(), Type.String()),
  draftRowVersion: Type.Integer(),
  proposalRowVersion: Type.Integer(),
  hasCommentChanges: Type.Optional(Type.Boolean()),
  publishable: Type.Boolean(),
  diagnostics: Type.Array(MystDiagnostic),
  supportProfile: Type.String(),
  saved: Type.Boolean(),
  assetChanges: Type.Optional(Type.Array(ProposalAssetChange)),
});
export const SaveChangeProposalReview = Type.Object(
  {
    reviewBaseRevision: Type.Integer({ minimum: 1 }),
    contentMyst: Type.String({ maxLength: 2_000_000 }),
    dispositions: Type.Record(Type.String(), ProposalDisposition),
    collisionResolutions: Type.Record(Type.String(), Type.String()),
    reviewerEdits: Type.Optional(Type.Array(Type.Unknown())),
    rowVersion: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false },
);
export const CompleteChangeProposalReview = Type.Object({
  proposalRowVersion: Type.Integer({ minimum: 1 }),
  draftRowVersion: Type.Integer({ minimum: 1 }),
});
export const WithdrawChangeProposal = Type.Object({
  proposalRowVersion: Type.Integer({ minimum: 1 }),
});
export const Problem = Type.Object({
  documentId: Type.Optional(DocumentId),
  publishedVersion: Type.Optional(Type.Integer()),
  diagnostics: Type.Optional(Type.Array(MystDiagnostic)),
  supportProfile: Type.Optional(Type.String()),
  type: Type.String(),
  title: Type.String(),
  status: Type.Integer(),
  detail: Type.Optional(Type.String()),
  code: Type.String(),
  requestId: Type.String(),
  retryable: Type.Boolean(),
  currentVersion: Type.Optional(Type.Integer()),
  baseRevision: Type.Optional(Type.Integer()),
  currentRevision: Type.Optional(Type.Integer()),
  autoMergedContentMyst: Type.Optional(Type.String()),
  conflicts: Type.Optional(Type.Array(Type.Unknown())),
  collisions: Type.Optional(Type.Array(Type.Unknown())),
  nextAction: Type.Optional(Type.String()),
  missingTargets: Type.Optional(Type.Array(Type.Unknown())),
  sourcePath: Type.Optional(Type.String()),
  missingAssetReference: Type.Optional(Type.String()),
  assetUploadUrl: Type.Optional(Type.String()),
  previewUrl: Type.Optional(Type.String()),
  reviewStatus: Type.Optional(Type.String()),
  currentEtag: Type.Optional(Type.String()),
  sourceUrl: Type.Optional(Type.String()),
});

export const CommentDisposition = Type.Union([
  Type.Literal("open"),
  Type.Literal("closed"),
]);
export const AnchorHealth = Type.Union([
  Type.Literal("attached"),
  Type.Literal("ambiguous"),
  Type.Literal("orphaned"),
  Type.Literal("unanchored"),
]);
export const CommentAnchorV1 = Type.Object({
  format: Type.Literal("nucb-comment-anchor"),
  version: Type.Literal(1),
  anchorRevision: Type.Integer({ minimum: 1 }),
  startOffset: Type.Integer({ minimum: 0 }),
  endOffset: Type.Integer({ minimum: 0 }),
  startAffinity: Type.Literal("after"),
  endAffinity: Type.Literal("before"),
  exactSource: Type.String({ minLength: 1, maxLength: 20_000 }),
  prefixSource: Type.String({ maxLength: 128 }),
  suffixSource: Type.String({ maxLength: 128 }),
  visibleQuote: Type.String({ minLength: 1, maxLength: 20_000 }),
  blockType: Type.Union([Type.String({ maxLength: 100 }), Type.Null()]),
  blockPath: Type.Union([
    Type.Array(Type.Integer({ minimum: 0 }), { maxItems: 100 }),
    Type.Null(),
  ]),
  blockFingerprint: Type.Union([Type.String({ maxLength: 128 }), Type.Null()]),
});
// Null denotes intentional whole-document feedback, not a lost text anchor.
export const CommentAnchor = Type.Union([CommentAnchorV1, Type.Null()]);
export const CreateComment = Type.Object({
  body: Type.String({ minLength: 1, maxLength: 10_000 }),
  baseRevision: Type.Integer({ minimum: 1 }),
  anchor: Type.Optional(CommentAnchor),
});
export const UpdateComment = Type.Object({
  body: Type.String({ minLength: 1, maxLength: 10_000 }),
  rowVersion: Type.Integer({ minimum: 1 }),
});
export const CommentStateChange = Type.Object({
  rowVersion: Type.Integer({ minimum: 1 }),
});
export const ReattachComment = Type.Object({
  baseRevision: Type.Integer({ minimum: 1 }),
  rowVersion: Type.Integer({ minimum: 1 }),
  anchor: CommentAnchorV1,
});
export const DocumentComment = Type.Object({
  viaDraftLink: Type.Optional(Type.Boolean()),
  id: Id,
  documentId: DocumentId,
  body: Type.String(),
  disposition: CommentDisposition,
  closureReason: Type.Union([Type.String(), Type.Null()]),
  anchorHealth: AnchorHealth,
  currentAnchor: CommentAnchor,
  safeExcerpt: Type.String(),
  anchorFailureCode: Type.Union([Type.String(), Type.Null()]),
  rowVersion: Type.Integer(),
  createdAt: Type.String({ format: "date-time" }),
  updatedAt: Type.String({ format: "date-time" }),
  author: Type.String(),
  authorId: Id,
  agentName: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

export const EditorialDraftStatus = Type.Union([
  Type.Literal("open"),
  Type.Literal("proposal_submitted"),
  Type.Literal("completed"),
  Type.Literal("withdrawn"),
]);
// drafting: the AI-agent uploaded changes it has not submitted yet.
// awaiting_review: submitted and waiting for the requester.
// changes_requested: the requester edited or commented.
// saved: the requester chose Save draft to decide later.
// approved: the requester accepted (published or proposed) the draft.
export const DraftReviewStatus = Type.Union([
  Type.Literal("drafting"),
  Type.Literal("awaiting_review"),
  Type.Literal("changes_requested"),
  Type.Literal("saved"),
  Type.Literal("approved"),
  Type.Null(),
]);
export const DocumentDraftSummary = Type.Object({
  draftGuid: Type.String(),
  subject: Type.String(),
  reviewStatus: DraftReviewStatus,
  updatedAt: Type.String({ format: "date-time" }),
});
export const DraftAcceptAction = Type.Union([
  Type.Literal("publish"),
  Type.Literal("propose"),
]);
export const CommentWordingChoices = Type.Record(
  Type.String(),
  Type.Object(
    {
      mainRowVersion: Type.Integer({ minimum: 1 }),
      draftRowVersion: Type.Integer({ minimum: 1 }),
      selection: Type.Union([Type.Literal("main"), Type.Literal("draft")]),
    },
    { additionalProperties: false },
  ),
);
export const CommentWordingConflict = Type.Object({
  commentId: Id,
  mainBody: Type.String(),
  draftBody: Type.String(),
  mainRowVersion: Type.Integer(),
  draftRowVersion: Type.Integer(),
});
export const DraftPreviewComment = Type.Object({
  viaDraftLink: Type.Optional(Type.Boolean()),
  id: Id,
  origin: Type.Union([Type.Literal("inherited"), Type.Literal("draft")]),
  sourceCommentId: Type.Union([Id, Type.Null()]),
  originalAnchor: CommentAnchor,
  sourceDocumentRevision: Type.Union([Type.Integer(), Type.Null()]),
  dispositionChangedBy: Type.Union([Id, Type.Null()]),
  dispositionChangedAt: Type.Union([Type.String(), Type.Null()]),
  history: Type.Unknown(),
  body: Type.String(),
  disposition: CommentDisposition,
  closureReason: Type.Union([Type.String(), Type.Null()]),
  anchorHealth: AnchorHealth,
  currentAnchor: CommentAnchor,
  safeExcerpt: Type.String(),
  anchorFailureCode: Type.Union([Type.String(), Type.Null()]),
  reconciledDocumentRevision: Type.Integer({ minimum: 1 }),
  feedbackSequence: Type.Integer({ minimum: 1 }),
  rowVersion: Type.Integer({ minimum: 1 }),
  createdAt: Type.String({ format: "date-time" }),
  updatedAt: Type.String({ format: "date-time" }),
  author: Type.Object({ id: Id, displayName: Type.String() }),
});
export const DraftPreviewDocument = Type.Object({
  docGuid: DocumentId,
  operation: DocumentOperation,
  publishPublicly: Type.Optional(Type.Boolean()),
  baseVersion: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
  title: Type.String(),
  contentMyst: Type.String(),
  contentSha256: Sha256,
  revision: Type.Integer({ minimum: 0 }),
  etag: Type.String(),
  updatedAt: Type.String({ format: "date-time" }),
  lastEditor: Type.Object({
    type: Type.String(),
    userId: Type.Union([Id, Type.Null()]),
  }),
  baseContentMyst: Type.String(),
  acceptAction: DraftAcceptAction,
  comments: Type.Array(DraftPreviewComment),
  commentConflicts: Type.Array(CommentWordingConflict),
});
export const DraftPreview = Type.Object({
  canManage: Type.Optional(Type.Boolean()),
  draftOwnership: Type.Optional(
    Type.Object({
      requesterId: Id,
      owners: Type.Array(DocumentOwnerCandidate),
    }),
  ),
  editorId: Type.Optional(Id),
  reviewUrl: Type.Optional(Type.String()),
  draftGuid: DraftId,
  subject: Type.String(),
  instructions: Type.String(),
  status: Type.String(),
  reviewStatus: DraftReviewStatus,
  workspaceRevision: Type.Integer({ minimum: 0 }),
  previewRevision: Type.Integer({ minimum: 0 }),
  approvedRevision: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
  feedbackSequence: Type.Integer({ minimum: 0 }),
  expiresAt: Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
  previewedAt: Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
  approvedAt: Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
  readOnly: Type.Boolean(),
  agentRevising: Type.Boolean(),
  acceptAction: Type.Union([DraftAcceptAction, Type.Literal("mixed")]),
  proposalIds: Type.Array(ProposalId),
  proposals: Type.Array(
    Type.Object({ proposalId: ProposalId, docGuid: DocumentId }),
  ),
  documents: Type.Array(DraftPreviewDocument),
});
export const EditorialGuideSummary = Type.Object({
  id: Id,
  title: Type.String(),
  currentVersion: Type.Integer(),
});
export const EditorialGuideVersion = Type.Object({
  id: Id,
  title: Type.String(),
  version: Type.Integer(),
  contentMyst: Type.String(),
  contentSha256: Type.String(),
});
export const CreateFakeEmail = Type.Object({
  assignedTo: Id,
  documentId: DocumentId,
  guideId: Id,
  subject: Type.String({ minLength: 1, maxLength: 200 }),
  instructions: Type.String({ minLength: 1, maxLength: 10_000 }),
});
export const CreateAiDocumentDraft = Type.Object({
  assignedTo: Id,
  documentType: DocumentType,
  guideId: Id,
});
export const CreateAiDocumentEditDraft = Type.Object({
  assignedTo: Id,
  guideId: Id,
});
export const FakeEmail = Type.Object({
  draftId: DraftId,
  to: Type.String(),
  subject: Type.String(),
  instructions: Type.String(),
  document: Type.Object({
    id: DocumentId,
    title: Type.String(),
    documentType: DocumentType,
  }),
  guide: Type.Object({
    id: Id,
    title: Type.String(),
    version: Type.Integer(),
  }),
  expiresAt: Type.String({ format: "date-time" }),
  draftUrl: Type.String(),
});
export const AiDocumentDraft = Type.Object({
  document: Document,
  draft: FakeEmail,
});
export const EditorialDraft = Type.Object({
  id: DraftId,
  subject: Type.String(),
  instructions: Type.String(),
  status: EditorialDraftStatus,
  document: Type.Object({
    id: DocumentId,
    slug: Type.String(),
    title: Type.String(),
    documentType: DocumentType,
    currentRevision: Type.Integer(),
  }),
  guide: Type.Object({
    id: Id,
    title: Type.String(),
    version: Type.Integer(),
  }),
  proposalId: Type.Union([ProposalId, Type.Null()]),
  createdAt: Type.String({ format: "date-time" }),
  updatedAt: Type.String({ format: "date-time" }),
});
export const DraftLanding = Type.Composite([
  EditorialDraft,
  Type.Object({
    mcpUrl: Type.String(),
    suggestedPrompt: Type.String(),
    grants: Type.Array(
      Type.Object({
        id: Id,
        clientName: Type.String(),
        scopes: Type.Array(Type.String()),
        authorizedAt: Type.String({ format: "date-time" }),
        expiresAt: Type.String({ format: "date-time" }),
      }),
    ),
    reviewStatus: DraftReviewStatus,
    workspaceRevision: Type.Integer({ minimum: 0 }),
    previewRevision: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    approvedRevision: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    previewUrl: Type.Union([Type.String(), Type.Null()]),
  }),
]);

export type DocumentSummaryData = Static<typeof DocumentSummary>;
export type DocumentData = Static<typeof Document>;
export type DocumentTypeData = Static<typeof DocumentType>;
export type CreateDocumentInput = Static<typeof CreateDocument>;
export type UpdateDocumentInput = Static<typeof UpdateDocument>;
export type RestoreDocumentInput = Static<typeof RestoreDocument>;
export type ProblemData = Static<typeof Problem>;
export type CommentAnchorV1Data = Static<typeof CommentAnchorV1>;
export type DocumentCommentData = Static<typeof DocumentComment>;
export type CreateCommentInput = Static<typeof CreateComment>;
export type CreateChangeProposalInput = Static<typeof CreateChangeProposal>;
export type DocumentDraftSummaryData = Static<typeof DocumentDraftSummary>;
export type ChangeProposalSummaryData = Static<typeof ChangeProposalSummary>;
export type ChangeProposalReviewData = Static<typeof ChangeProposalReview>;
export type ProposalDispositionData = Static<typeof ProposalDisposition>;
export type SaveChangeProposalReviewInput = Static<
  typeof SaveChangeProposalReview
>;
export type EditorialGuideSummaryData = Static<typeof EditorialGuideSummary>;
export type EditorialGuideVersionData = Static<typeof EditorialGuideVersion>;
export type CreateAiDocumentDraftInput = Static<typeof CreateAiDocumentDraft>;
export type CreateAiDocumentEditDraftInput = Static<
  typeof CreateAiDocumentEditDraft
>;
export type CreateFakeEmailInput = Static<typeof CreateFakeEmail>;
export type AiDocumentDraftData = Static<typeof AiDocumentDraft>;
export type FakeEmailData = Static<typeof FakeEmail>;
export type EditorialDraftData = Static<typeof EditorialDraft>;
export type DraftLandingData = Static<typeof DraftLanding>;
export type DraftReviewStatusData = Static<typeof DraftReviewStatus>;
export type DraftPreviewCommentData = Static<typeof DraftPreviewComment>;
export type DraftPreviewDocumentData = Static<typeof DraftPreviewDocument>;
export type DraftPreviewData = Static<typeof DraftPreview>;
export type AssetMetadataData = Static<typeof AssetMetadata>;
export type DocumentAssetData = Static<typeof DocumentAsset>;
export type ProposalAssetChangeData = Static<typeof ProposalAssetChange>;
export type PublicDocumentMetadataData = Static<typeof PublicDocumentMetadata>;
export type PublicDocumentVersionMetadataData = Static<
  typeof PublicDocumentVersionMetadata
>;
export type PublicAssetMetadataData = Static<typeof PublicAssetMetadata>;
export type DraftCommitInput = Static<typeof DraftCommit>;
export type ProposalEditCreateInput = Static<typeof ProposalEditCreate>;
export type ProposalEditCommitInput = Static<typeof ProposalEditCommit>;

export type {
  SummaryPage,
  WorkSummary,
  PublicationSummary,
  DocumentPublicationDetails,
  DiscussionSummary,
} from "./home.js";
