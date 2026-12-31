import { DocumentBackNavigation } from "../../components/DocumentNavigation.js";
import { isWorkspaceSurface } from "../../lib/workspace.js";
import { AgentDraftNotice } from "./AgentDraftNotice.js";
import { CommentCard } from "../../components/CommentCard.js";
import { PaginatedResults } from "../../components/PaginatedResults.js";
import { RecordActionIcon } from "../../components/RecordActionIcon.js";
import { CommentBodyEditor } from "../../components/CommentBodyEditor.js";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import type {
  CommentAnchorV1Data,
  DocumentSummaryData,
  EditorialGuideSummaryData,
  EditorialGuideVersionData,
  FakeEmailData,
  DraftLandingData,
  DraftPreviewCommentData,
  DraftPreviewData,
} from "@nucb/contracts";
import { api, ApiError } from "../../lib/api.js";
import { useAuth } from "../auth/AuthContext.js";
import {
  AgentMcpWorkflow,
  SuggestedAgentPrompt,
} from "./AgentSetupInstructions.js";
import { AiContextActions } from "./AiContextActions.js";
import { MarkdownDiffViewer } from "../../components/MarkdownEditor.js";
import {
  MystDocumentEditor,
  MystPreview,
} from "../../components/MystDocumentEditor.js";
import { CommentSelectionButton } from "../../components/CommentSelectionButton.js";
import { DiscardActions } from "../documents/DiscardActions.js";
import {
  DocumentVisibilitySwitch,
  PublicSwitch,
} from "../documents/DocumentVisibilitySwitch.js";
import { DocumentHeader } from "../documents/DocumentHeader.js";
import { DraftOwners } from "../documents/DraftOwners.js";
import { DOCUMENT_TYPE_LABELS, manualAiContextPrompt } from "@nucb/contracts";
import {
  DocumentOwners,
  DocumentOwnersPanel,
  NewDocumentOwners,
} from "../documents/DocumentOwners.js";
import {
  DocumentWorkSidebar,
  useDocumentWorkSidebar,
} from "../documents/DocumentWorkSidebar.js";
import { useCommentPages } from "../documents/useCommentPages.js";
import type { DocumentData } from "@nucb/contracts";
import { formatRelativeTime } from "../../lib/time.js";

type ListResponse<T> = { items: T[] };
type UserSummary = { id: string; displayName: string };
type DraftApprovalResult = {
  draftGuid: string;
  status: "committed";
  proposals: Array<{
    proposalId: string;
    docGuid: string;
    integrationStatus: string;
    status: "open" | "accepted";
    autoAccepted: boolean;
    autoAcceptError: string | null;
  }>;
};

function ErrorState({ error }: { error: unknown }) {
  const code = error instanceof ApiError ? error.body?.code : undefined;
  const message =
    code === "DRAFT_LINK_WRONG_RECIPIENT"
      ? "This link was issued to another account. Sign in as the recipient and try again."
      : error instanceof Error
        ? error.message
        : "The request could not be completed.";
  return (
    <div className="notice error" role="alert">
      <strong>Unable to open this editorial draft.</strong>
      <span>{message}</span>
      {isWorkspaceSurface() ? (
        <span>
          Reopen the original editing link to restore an expired session. If
          access ended, ask the assigned editor for a new link.
        </span>
      ) : (
        <Link to="/">Home</Link>
      )}
    </div>
  );
}

const formatted = (value: string) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));

export function FakeEmailPage() {
  const { user: currentUser } = useAuth();
  const [created, setCreated] = useState<FakeEmailData | null>(null);
  const [assignedTo, setAssignedTo] = useState("");
  const [documentId, setDocumentId] = useState("");
  const [guideId, setGuideId] = useState("");
  const [subject, setSubject] = useState("");
  const [instructions, setInstructions] = useState("");
  const [subjectEdited, setSubjectEdited] = useState(false);
  const documents = useQuery({
    queryKey: ["documents", "fake-email"],
    queryFn: () =>
      api<ListResponse<DocumentSummaryData>>("/documents?limit=100"),
  });
  const guides = useQuery({
    queryKey: ["editorial-guides"],
    queryFn: () =>
      api<ListResponse<EditorialGuideSummaryData>>("/editorial-guides"),
  });
  const users = useQuery({
    queryKey: ["users"],
    queryFn: () => api<ListResponse<UserSummary>>("/users"),
  });
  const selectedDocument = useMemo(
    () => documents.data?.items.find((document) => document.id === documentId),
    [documents.data, documentId],
  );
  useEffect(() => {
    if (!documentId && documents.data?.items[0])
      setDocumentId(documents.data.items[0].id);
  }, [documents.data, documentId]);
  useEffect(() => {
    if (!guideId && guides.data?.items[0]) setGuideId(guides.data.items[0].id);
  }, [guides.data, guideId]);
  useEffect(() => {
    if (!assignedTo && users.data) {
      const active = users.data.items.find(
        (user) => user.id === currentUser?.id,
      );
      setAssignedTo((active ?? users.data.items[0])?.id ?? "");
    }
  }, [assignedTo, currentUser?.id, users.data]);
  useEffect(() => {
    if (!subjectEdited && selectedDocument)
      setSubject(`Editorial request: ${selectedDocument.title}`);
  }, [selectedDocument, subjectEdited]);
  const create = useMutation({
    mutationFn: () =>
      api<FakeEmailData>("/fake-emails", {
        method: "POST",
        body: JSON.stringify({
          assignedTo,
          documentId,
          guideId,
          subject,
          instructions,
        }),
      }),
    onSuccess: setCreated,
  });

  if (created)
    return (
      <main id="main-content" className="narrow editorial-page">
        <DocumentBackNavigation to="/">← Home</DocumentBackNavigation>
        <article className="fake-email card">
          <p className="eyebrow">Editorial request created</p>
          <dl>
            <div>
              <dt>From</dt>
              <dd>NucleusB editorial assistant</dd>
            </div>
            <div>
              <dt>To</dt>
              <dd>{created.to}</dd>
            </div>
            <div>
              <dt>Subject</dt>
              <dd>{created.subject}</dd>
            </div>
          </dl>
          <div className="email-body">
            <p>{created.instructions}</p>
            <p>
              <strong>Document:</strong> {created.document.title}
            </p>
            <p>
              <strong>Style guide:</strong> {created.guide.title}, version{" "}
              {created.guide.version}
            </p>
            <p>
              <strong>Link expires:</strong> {formatted(created.expiresAt)}
            </p>
            <a className="draft-url" href={created.draftUrl}>
              {created.draftUrl}
            </a>
          </div>
        </article>
        <div className="form-actions">
          <button
            className="button secondary"
            onClick={() => {
              setCreated(null);
              setInstructions("");
            }}
          >
            Create another request
          </button>
          <Link className="button" to="/">
            Home
          </Link>
        </div>
      </main>
    );

  return (
    <main id="main-content" className="narrow editorial-page">
      <DocumentBackNavigation to="/">← Home</DocumentBackNavigation>
      <div className="page-heading">
        <h1>Create editorial request</h1>
        <p>
          Generate a temporary editorial draft link for testing. No email will
          be sent.
        </p>
      </div>
      {create.isError ? <ErrorState error={create.error} /> : null}
      <form
        className="form-card editorial-request-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          create.mutate();
        }}
      >
        <label>
          <span>Recipient</span>
          <select
            required
            value={assignedTo}
            onChange={(e) => setAssignedTo(e.currentTarget.value)}
          >
            {(users.data?.items ?? []).map((user) => (
              <option key={user.id} value={user.id}>
                {user.displayName}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Document</span>
          <select
            required
            value={documentId}
            onChange={(e) => setDocumentId(e.currentTarget.value)}
          >
            {(documents.data?.items ?? []).map((document) => (
              <option key={document.id} value={document.id}>
                {document.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Style guide</span>
          <select
            required
            value={guideId}
            onChange={(e) => setGuideId(e.currentTarget.value)}
          >
            {(guides.data?.items ?? []).map((guide) => (
              <option key={guide.id} value={guide.id}>
                {guide.title} · v{guide.currentVersion}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Subject</span>
          <input
            required
            maxLength={200}
            value={subject}
            onChange={(e) => {
              setSubjectEdited(true);
              setSubject(e.currentTarget.value);
            }}
          />
        </label>
        <label>
          <span>Draft for the editor</span>
          <textarea
            required
            maxLength={10_000}
            rows={5}
            value={instructions}
            onChange={(e) => setInstructions(e.currentTarget.value)}
            placeholder="Describe the exact editorial change you want proposed."
          />
        </label>
        <div className="form-actions">
          <button
            disabled={
              create.isPending || !documentId || !guideId || !assignedTo
            }
          >
            {create.isPending ? "Creating…" : "Create request"}
          </button>
          <Link className="button secondary" to="/documents">
            Cancel
          </Link>
        </div>
      </form>
    </main>
  );
}

export function EditorialDraftLandingPage() {
  const { token = "" } = useParams();
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();
  const draft = useQuery({
    queryKey: ["editorial-draft-link", token, currentUser?.id],
    queryFn: () =>
      api<DraftLandingData>(
        `/editorial-drafts/open/${encodeURIComponent(token)}`,
      ),
    refetchInterval: 5000,
  });
  const revoke = useMutation({
    mutationFn: (grantId: string) =>
      api<void>(`/mcp-grants/${grantId}/revoke`, { method: "POST" }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["editorial-draft-link", token],
      }),
  });
  if (draft.isPending)
    return (
      <main id="main-content" className="narrow">
        <p>Opening editorial draft…</p>
      </main>
    );
  if (draft.isError)
    return (
      <main id="main-content" className="narrow editorial-page">
        <ErrorState error={draft.error} />
      </main>
    );
  const data = draft.data;
  return (
    <main id="main-content" className="narrow editorial-page">
      <p className="eyebrow">
        Editorial draft · {data.status.replace("_", " ")}
      </p>
      <h1>{data.subject}</h1>
      <article className="card draft-brief">
        <p>{data.instructions}</p>
        <dl>
          <div>
            <dt>Document</dt>
            <dd>
              {data.document.currentRevision > 0 ? (
                <Link to={`/documents/${data.document.id}`}>
                  {data.document.title}
                </Link>
              ) : (
                <span>{data.document.title} (temporary)</span>
              )}
            </dd>
          </div>
          <div>
            <dt>Style guide</dt>
            <dd>
              <Link
                to={`/editorial-guides/${data.guide.id}/versions/${data.guide.version}`}
              >
                {data.guide.title}, version {data.guide.version}
              </Link>
            </dd>
          </div>
          <div>
            <dt>Draft ID</dt>
            <dd>
              <code>{data.id}</code>
            </dd>
          </div>
        </dl>
      </article>
      {data.proposalId ? (
        <div className="notice success">
          <strong>A proposal was submitted.</strong>
          <span>
            It is ready for human review and has not changed the live document.
          </span>
          <Link
            className="button"
            to={`/documents/${data.document.id}/proposals/${data.proposalId}/review`}
          >
            Review proposal
          </Link>
        </div>
      ) : null}
      {data.previewUrl ? (
        <div className="notice info draft-preview-available">
          <strong>Your AI-agent's draft is ready</strong>
          <span>
            Continue editing your working draft, leave feedback for your agent,
            or publish when ready.
          </span>
          <Link className="button" to={`/editorial-drafts/${data.id}/preview`}>
            Resume editing
          </Link>
        </div>
      ) : null}
      <AgentMcpWorkflow mcpUrl={data.mcpUrl} draftId={data.id} />
      {/*
      <AgentSetupInstructions
        mcpUrl={data.mcpUrl}
        suggestedPrompt={data.suggestedPrompt}
      />
      */}
      {data.grants.length ? (
        <section className="card connected-clients">
          <h2>Connected clients</h2>
          <ul>
            {data.grants.map((grant) => (
              <li key={grant.id}>
                <div>
                  <strong>{grant.clientName}</strong>
                  <small>
                    {grant.scopes.join(", ")} · expires{" "}
                    {formatted(grant.expiresAt)}
                  </small>
                </div>
                <button
                  className="button secondary compact"
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate(grant.id)}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="form-actions">
        {data.document.currentRevision > 0 ? (
          <Link
            className="button secondary"
            to={`/documents/${data.document.id}/edit`}
          >
            Fix manually
          </Link>
        ) : null}
        {["ready", "in_progress"].includes(data.status) ? (
          <Link
            className="button secondary"
            to={`/editorial-drafts/${data.id}/manual-agent-sync`}
          >
            Manual agent sync
          </Link>
        ) : null}
        <Link className="button" to="/">
          Home
        </Link>
      </div>
    </main>
  );
}

function PreviewComments({
  draftId,
  document,
  onChanged,
  readOnly = false,
  editorId,
  onUnsavedChange,
  commentFocus,
  onFocusComment,
  source,
  prepareComment,
  savesSource,
  busy,
}: {
  source: string;
  prepareComment(source: string): Promise<number>;
  savesSource: boolean;
  busy: boolean;
  commentFocus: { id: string } | null;
  onFocusComment(commentId: string): void;
  onUnsavedChange?(body: string): void;
  editorId?: string;
  draftId: string;
  document: DraftPreviewData["documents"][number];
  onChanged(): Promise<unknown>;
  readOnly?: boolean;
}) {
  const { user } = useAuth();
  const [anchor, setAnchor] = useState<CommentAnchorV1Data | null>(null);
  const [anchorSource, setAnchorSource] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [body, setBody] = useState("");
  const focusedCommentId = commentFocus?.id ?? null;
  const {
    items,
    details,
    includeClosed,
    changeIncludeClosed,
    openCount,
    pagination,
  } = useCommentPages(document.comments, commentFocus);
  const create = useMutation({
    mutationFn: async () => {
      const revision = await prepareComment(anchor ? anchorSource! : source);
      return api<DraftPreviewCommentData>(
        `/editorial-drafts/${draftId}/preview/documents/${document.docGuid}/comments`,
        {
          method: "POST",
          body: JSON.stringify({
            body,
            baseRevision: revision,
            anchor: anchor ? { ...anchor, anchorRevision: revision } : null,
          }),
        },
      );
    },
    onSuccess: async () => {
      setAnchor(null);
      setAnchorSource(null);
      setComposing(false);
      setBody("");
      onUnsavedChange?.("");
      await onChanged();
    },
  });
  const disposition = useMutation({
    mutationFn: ({
      comment,
      action,
    }: {
      comment: DraftPreviewCommentData;
      action: "close";
    }) =>
      api<DraftPreviewCommentData>(
        `/editorial-drafts/${draftId}/preview/documents/${document.docGuid}/comments/${comment.id}/${action}`,
        {
          method: "POST",
          body: JSON.stringify({ rowVersion: comment.rowVersion }),
        },
      ),
    onSuccess: onChanged,
  });
  return (
    <aside
      className="comments-panel preview-comments"
      aria-label="Preview feedback"
    >
      <details ref={details} open>
        <summary>
          Comments <span className="comment-count">{openCount} open</span>
        </summary>
        {document.acceptAction === "propose" ? (
          <p className="comment-help">
            Comments and closures stay with this draft/proposal; accepting its
            content does not change main comments.
          </p>
        ) : null}
        {!readOnly ? (
          <div className="form-actions comment-controls">
            <button
              className="button secondary"
              type="button"
              disabled={busy || create.isPending}
              onClick={() => {
                setAnchor(null);
                setAnchorSource(null);
                setComposing(true);
              }}
            >
              Comment page
            </button>
            <CommentSelectionButton
              value={source}
              revision={document.revision}
              disabled={busy || create.isPending}
              onSelect={(selection) => {
                setAnchor(selection);
                setAnchorSource(source);
                setComposing(true);
              }}
            />
          </div>
        ) : null}
        {composing && !readOnly ? (
          <form
            className="comment-composer"
            onSubmit={(event) => {
              event.preventDefault();
              create.mutate();
            }}
          >
            {anchor ? (
              <blockquote>{anchor.visibleQuote}</blockquote>
            ) : (
              <p className="comment-help">General page comment</p>
            )}
            {savesSource ? (
              <p className="comment-help">
                Adding this comment also saves the draft text it refers to.
              </p>
            ) : null}
            <label>
              <span>Your comment</span>
              <textarea
                required
                maxLength={10_000}
                rows={4}
                value={body}
                onChange={(event) => {
                  setBody(event.currentTarget.value);
                  onUnsavedChange?.(event.currentTarget.value);
                }}
                disabled={create.isPending}
              />
            </label>
            <div className="form-actions">
              <button disabled={create.isPending || busy}>Add comment</button>
              <button
                className="button secondary"
                type="button"
                onClick={() => {
                  setAnchor(null);
                  setAnchorSource(null);
                  setBody("");
                  onUnsavedChange?.("");
                  setComposing(false);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <p className="comment-help">
            Comment on the page, or select text in the rendered view to comment
            on a passage.
          </p>
        )}
        {create.isError ? <ErrorState error={create.error} /> : null}
        <label className="comment-filter">
          <input
            type="checkbox"
            checked={includeClosed}
            onChange={(event) =>
              changeIncludeClosed(event.currentTarget.checked)
            }
          />
          <span>Include closed</span>
        </label>
        <PaginatedResults label="Preview comments" pagination={pagination} />
        {items.length ? (
          <ol className="record-list comment-list">
            {items.map((comment) => (
              <CommentCard
                key={comment.id}
                id={comment.id}
                focused={focusedCommentId === comment.id}
                onFocusAnchor={() => onFocusComment(comment.id)}
                quote={comment.safeExcerpt}
                body={comment.body}
                author={comment.author.displayName}
                createdAt={comment.createdAt}
                density="compact"
                disposition={comment.disposition}
                closureReason={comment.closureReason}
                anchorHealth={comment.anchorHealth}
                anchorFailureCode={comment.anchorFailureCode}
                originLabel={
                  comment.origin === "inherited"
                    ? "Inherited from main"
                    : "Added in draft"
                }
                actions={
                  <>
                    {editorId && comment.history ? (
                      <details>
                        <summary>Comment history</summary>
                        <ul>
                          {(
                            (
                              comment.history as {
                                local?: Array<{
                                  id: string;
                                  eventType: string;
                                  createdAt: string;
                                  metadata?: { channel?: string };
                                }>;
                              }
                            ).local ?? []
                          ).map((event) => (
                            <li key={event.id}>
                              {event.eventType}
                              {event.metadata?.channel === "draft-workspace"
                                ? " via draft link"
                                : ""}{" "}
                              · {formatted(event.createdAt)}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                    {!readOnly && comment.disposition === "open" ? (
                      <button
                        className="text-button record-action"
                        onClick={() =>
                          disposition.mutate({ comment, action: "close" })
                        }
                      >
                        <RecordActionIcon name="close" />
                        Close
                      </button>
                    ) : null}
                    {!readOnly &&
                    comment.disposition === "open" &&
                    comment.author.id === (editorId ?? user?.id) ? (
                      <CommentBodyEditor
                        url={`/editorial-drafts/${draftId}/preview/documents/${document.docGuid}/comments/${comment.id}`}
                        body={comment.body}
                        rowVersion={comment.rowVersion}
                        onSaved={onChanged}
                      />
                    ) : null}
                  </>
                }
              />
            ))}
          </ol>
        ) : null}
      </details>
    </aside>
  );
}

function isDraftPreviewNotReady(error: unknown) {
  return (
    error instanceof ApiError && error.body?.code === "DRAFT_PREVIEW_NOT_READY"
  );
}

function canSyncDraft(data: DraftPreviewData) {
  if (data.canManage === false) return false;
  return !data.readOnly && data.documents.length === 1;
}

export function ManualAgentSyncPage() {
  const { id = "" } = useParams();
  const draftPath = `/editorial-drafts/${encodeURIComponent(id)}`;
  const preview = useQuery({
    queryKey: ["draft-preview", id, false],
    queryFn: () => api<DraftPreviewData>(`${draftPath}/preview`),
    refetchOnWindowFocus: "always",
    retry: false,
  });

  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [id]);

  return (
    <main id="main-content" className="page-shell editorial-page">
      <DocumentBackNavigation to={`${draftPath}/preview`}>
        ← Back to draft
      </DocumentBackNavigation>
      <section
        className="card draft-file-sync"
        aria-labelledby="draft-sync-title"
      >
        <h1 id="draft-sync-title">Manual agent sync</h1>
        {preview.isPending ? (
          <p role="status">Opening draft…</p>
        ) : preview.isError && !isDraftPreviewNotReady(preview.error) ? (
          <ErrorState error={preview.error} />
        ) : preview.data && !canSyncDraft(preview.data) ? (
          <p role="status">
            Manual agent sync is available for active single-document drafts.
          </p>
        ) : (
          <div className="draft-file-sync-content">
            <p>
              Download the latest draft context for your agent, then upload its
              edited Markdown and referenced assets. Return to the draft to
              review the next version.
            </p>
            <div className="form-actions">
              <AiContextActions key={id} draftId={id} />
            </div>
            <SuggestedAgentPrompt
              prompt={manualAiContextPrompt(id)}
              mode="manual file sync"
              heading="h2"
            />
          </div>
        )}
      </section>
    </main>
  );
}

export function EditorialDraftPreviewPage({
  workspace = false,
  draftGuid,
  initialDocumentId,
  alternatives,
}: {
  workspace?: boolean;
  draftGuid?: string;
  initialDocumentId?: string;
  alternatives?: ReactNode;
}) {
  const { id: routeId = "" } = useParams();
  const id = draftGuid ?? routeId;
  const { state } = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const [selectedId, setSelectedId] = useState(
    initialDocumentId ?? params.get("document") ?? "",
  );
  const manualSyncPath = `/editorial-drafts/${id}/manual-agent-sync`;
  const work = useDocumentWorkSidebar();
  const [view, setView] = useState<
    "rendered" | "source" | "diff" | "edit" | "history"
  >(workspace ? "rendered" : "edit");
  const [draft, setDraft] = useState("");
  const [loadedRevision, setLoadedRevision] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [unsentComment, setUnsentComment] = useState("");
  const [savedRevision, setSavedRevision] = useState<number | null>(null);
  const [publishedBaseVersion, setPublishedBaseVersion] = useState<number>();
  const leaveDialog = useRef<HTMLDialogElement>(null);
  const [leaveDestination, setLeaveDestination] = useState("");
  const { user } = useAuth();
  const [notReady, setNotReady] = useState(false);
  const [commentChoices, setCommentChoices] = useState<
    Record<
      string,
      {
        mainRowVersion: number;
        draftRowVersion: number;
        selection: "main" | "draft";
      }
    >
  >({});
  const preview = useQuery({
    queryKey: ["draft-preview", id, workspace],
    queryFn: () => api<DraftPreviewData>(`/editorial-drafts/${id}/preview`),
    refetchInterval: 5000,
    refetchOnWindowFocus: "always",
    retry: false,
  });
  const selected =
    preview.data?.documents.find(
      (document) => document.docGuid === selectedId,
    ) ?? preview.data?.documents[0];
  const confirmNavigation = (
    event: { preventDefault(): void },
    destination: string,
  ) => {
    if (dirty || unsentComment) {
      event.preventDefault();
      setLeaveDestination(destination);
      leaveDialog.current?.showModal();
    }
  };
  const publishedDocument = useQuery({
    queryKey: ["document", selected?.docGuid, user?.id],
    enabled: !workspace && selected?.operation === "update",
    queryFn: () => api<DocumentData>(`/documents/${selected!.docGuid}`),
    refetchOnWindowFocus: "always",
  });
  const history = useQuery({
    queryKey: ["workspace-history", id, selected?.docGuid, selected?.revision],
    queryFn: () =>
      api<{
        items: Array<{
          revision: number;
          contentMyst: string;
          editorType: string;
          createdAt: string;
        }>;
      }>(`/workspace/${id}/documents/${selected!.docGuid}/history`),
    enabled: workspace && view === "history" && Boolean(selected),
  });
  useEffect(() => {
    if (preview.data) setNotReady(false);
    else if (isDraftPreviewNotReady(preview.error)) setNotReady(true);
  }, [preview.data, preview.error]);
  useEffect(() => {
    if (!selectedId && preview.data?.documents[0])
      setSelectedId(preview.data.documents[0].docGuid);
  }, [preview.data, selectedId]);
  useLayoutEffect(() => {
    if (!selected || dirty) return;
    setDraft(selected.contentMyst);
    setLoadedRevision(selected.revision);
  }, [dirty, selected]);
  useEffect(() => {
    if (!dirty && !unsentComment) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, unsentComment]);
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["draft-preview", id] }),
      queryClient.invalidateQueries({ queryKey: ["home", "discussions"] }),
    ]);
  const draftVisibility = useMutation({
    mutationFn: ({
      docGuid,
      isPublic,
    }: {
      docGuid: string;
      isPublic: boolean;
    }) =>
      api<{ isPublic: boolean }>(
        `/editorial-drafts/${id}/preview/documents/${docGuid}/visibility`,
        {
          method: "PATCH",
          body: JSON.stringify({ isPublic }),
        },
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["draft-preview", id] }),
  });
  const save = useMutation<
    { workspaceRevision: number; revision: number },
    Error,
    { forComment: true; contentMyst: string } | void
  >({
    mutationFn: (options) =>
      api<{ workspaceRevision: number; revision: number }>(
        `/editorial-drafts/${id}/preview/documents/${selected!.docGuid}`,
        {
          method: "PUT",
          body: JSON.stringify({
            contentMyst: options?.contentMyst ?? draft,
            revision: loadedRevision,
            publishedBaseVersion,
          }),
        },
      ),
    onSuccess: async (result, options) => {
      if (!options?.forComment || options.contentMyst === draft)
        setDirty(false);
      setLoadedRevision(result.revision);
      setSavedRevision(result.workspaceRevision);
      setPublishedBaseVersion(undefined);
      await refresh();
      if (workspace && !options?.forComment) setView("rendered");
    },
  });
  const combine = useMutation({
    mutationFn: () =>
      api<{ contentMyst: string; revision: number }>(
        `/editorial-drafts/${id}/preview/documents/${selected!.docGuid}/merge`,
        {
          method: "POST",
          body: JSON.stringify({
            contentMyst: draft,
            revision: loadedRevision,
          }),
        },
      ),
    onSuccess: (result) => {
      setDraft(result.contentMyst);
      setLoadedRevision(result.revision);
      setDirty(true);
      setView("edit");
    },
  });
  const discard = useMutation({
    mutationFn: () =>
      api(`/editorial-drafts/${id}/preview/discard`, { method: "POST" }),
    onSuccess: () =>
      Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: ["drafts"] }),
        queryClient.invalidateQueries({ queryKey: ["documents"] }),
      ]),
  });
  const accept = useMutation({
    mutationFn: (workspaceRevision: number) =>
      api<DraftApprovalResult>(`/editorial-drafts/${id}/preview/accept`, {
        method: "POST",
        body: JSON.stringify({
          workspaceRevision,
          commentChoices,
        }),
      }),
    onSuccess: async (result) => {
      const published = result.proposals.every(
        (proposal) => proposal.autoAccepted,
      );
      const destination = selected?.docGuid ?? result.proposals[0]?.docGuid;
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: ["drafts"] }),
        queryClient.invalidateQueries({ queryKey: ["documents"] }),
        queryClient.invalidateQueries({ queryKey: ["working-draft"] }),
        ...result.proposals.flatMap(({ docGuid }) => [
          queryClient.invalidateQueries({ queryKey: ["document", docGuid] }),
          queryClient.invalidateQueries({ queryKey: ["proposals", docGuid] }),
        ]),
      ]);
      if (published)
        navigate(
          destination
            ? `/documents/${destination}?view=published`
            : "/documents",
          {
            replace: true,
          },
        );
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return;
      const problem = error.body;
      if (
        problem?.code === "PUBLISHED_VERSION_CONFLICT" &&
        problem.autoMergedContentMyst &&
        problem.documentId &&
        problem.publishedVersion
      ) {
        setSelectedId(problem.documentId);
        const document = preview.data?.documents.find(
          (item) => item.docGuid === problem.documentId,
        );
        setLoadedRevision(document?.revision ?? loadedRevision);
        setDraft(problem.autoMergedContentMyst);
        setPublishedBaseVersion(problem.publishedVersion);
        setDirty(true);
        setView("edit");
      }
    },
  });
  const notReadyNow = isDraftPreviewNotReady(preview.error);
  if ((notReady || notReadyNow) && !preview.data)
    return (
      <main id="main-content" className="narrow editorial-page">
        <h1>
          Review <span className="draft-preview-id">{id}</span>
        </h1>
        <div className="notice info waiting-notice" role="status">
          <strong>Your AI-agent has not submitted a draft yet.</strong>
          <span>
            This page will auto-refresh when the draft becomes available.
          </span>
          <span
            className="spinner"
            aria-label="Checking for the draft"
            style={{ visibility: preview.isFetching ? "visible" : "hidden" }}
          />
        </div>
        {!workspace ? (
          <div className="form-actions">
            <Link className="button secondary" to={manualSyncPath}>
              Manual agent sync
            </Link>
          </div>
        ) : null}
      </main>
    );
  if (preview.isPending)
    return (
      <main id="main-content" className="narrow">
        <p>Loading draft…</p>
      </main>
    );
  const publishedId =
    preview.error instanceof ApiError &&
    preview.error.body?.code === "DRAFT_PUBLISHED"
      ? preview.error.body.documentId
      : undefined;
  const publishedPath = publishedId
    ? `/documents/${publishedId}?view=published`
    : null;
  if (publishedPath && !dirty && !unsentComment)
    return <Navigate replace to={publishedPath} />;
  const draftUnavailable =
    preview.data?.canManage === false &&
    preview.error instanceof ApiError &&
    (preview.error.status === 404 || Boolean(publishedPath));
  if (preview.isError && (workspace || draftUnavailable || !preview.data))
    return (
      <main id="main-content" className="narrow editorial-page">
        {publishedPath ? (
          <p role="status">
            This draft has been published.{" "}
            <Link to={publishedPath}>View published document</Link>
          </p>
        ) : (
          <ErrorState error={preview.error} />
        )}
        {(workspace || draftUnavailable) && unsentComment ? (
          <label>
            Unsent draft comment
            <textarea
              aria-label="Unsent draft comment"
              value={unsentComment}
              onChange={(event) => setUnsentComment(event.target.value)}
              rows={6}
            />
          </label>
        ) : null}
        {(workspace || draftUnavailable) && dirty ? (
          <label>
            Unsaved draft source
            <textarea
              aria-label="Unsaved draft source"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              rows={20}
            />
          </label>
        ) : null}
      </main>
    );
  const data = preview.data;
  const canManage = !workspace && data.canManage !== false;
  const advancedWhileEditing =
    dirty && Boolean(selected && selected.revision !== loadedRevision);
  const unresolvedConflicts =
    /^(?:<<<<<<< theirs|=======|>>>>>>> yours)$/m.test(draft);
  const draftOperationPending =
    save.isPending ||
    combine.isPending ||
    accept.isPending ||
    discard.isPending ||
    draftVisibility.isPending;
  const canSave =
    Boolean(selected) &&
    dirty &&
    !data.readOnly &&
    !advancedWhileEditing &&
    !draftOperationPending;
  const canAccept =
    !data.readOnly &&
    !advancedWhileEditing &&
    !unresolvedConflicts &&
    data.documents.every(
      (document) =>
        document.revision > 0 ||
        (dirty && document.docGuid === selected?.docGuid),
    );
  const commentSource = view === "edit" ? draft : (selected?.contentMyst ?? "");
  const savesSourceForComment =
    selected?.revision === 0 || (view === "edit" && dirty);
  const prepareComment = async (source: string) => {
    if (!selected || data.readOnly || draftOperationPending)
      throw new Error(
        "Wait for the current draft operation to finish before adding a comment.",
      );
    if (source !== commentSource)
      throw new Error(
        "The draft text changed. Reselect the passage before adding your comment. Your comment text is kept.",
      );
    if (view === "edit" && advancedWhileEditing)
      throw new Error(
        "Combine the newer saved changes before commenting on your edits. Your comment text is kept.",
      );
    if (savesSourceForComment)
      return (await save.mutateAsync({ forComment: true, contentMyst: source }))
        .revision;
    return selected.revision;
  };
  const acceptLabel =
    data.acceptAction === "propose" ? "Propose to owner" : "Publish";
  const acceptHelp = {
    publish: data.documents.some((document) => document.publishPublicly)
      ? "Make this draft publicly visible."
      : "Make this draft the live version.",
    propose:
      "Send this draft to the page's owner as a change proposal. It goes live only if they accept it.",
    mixed:
      "Publish the pages you own and send the others to their owners as proposals.",
  }[data.acceptAction];
  const acceptCurrent = async () => {
    const open = data.documents.reduce(
      (count, document) =>
        count +
        document.comments.filter((comment) => comment.disposition === "open")
          .length,
      0,
    );
    if (
      open > 0 &&
      !window.confirm(
        `${open} comment${open === 1 ? " is" : "s are"} still open. ${acceptLabel} anyway?`,
      )
    )
      return;
    try {
      const revision = dirty
        ? (await save.mutateAsync()).workspaceRevision
        : data.workspaceRevision;
      accept.mutate(revision);
    } catch {
      /* The save error is displayed without discarding the local text. */
    }
  };
  const discardCurrent = () => {
    if (
      !window.confirm(
        "Discard this draft? Your AI-agent's work and any edits you made here will be deleted. Published pages are not changed. This cannot be undone.",
      )
    )
      return;
    discard.mutate();
  };
  const accepted = data.proposals.length > 0;
  const publishingErrors =
    accept.data?.proposals.filter((proposal) => proposal.autoAcceptError) ?? [];
  return (
    <main
      id="main-content"
      className="draft-preview-page editorial-page"
      onKeyDown={(event) => {
        if (
          (event.metaKey || event.ctrlKey) &&
          !event.altKey &&
          event.key.toLowerCase() === "s"
        ) {
          event.preventDefault();
          if (canSave) save.mutate();
        }
      }}
    >
      <DocumentHeader
        className="draft-preview-heading"
        headingRef={work.headingRef}
        navigation={
          !workspace ? (
            <>
              {selected?.operation === "update" ? (
                <DocumentBackNavigation
                  onClick={() => {
                    if (
                      (dirty || unsentComment) &&
                      !window.confirm(
                        "Leave without saving your latest changes? Your saved draft will be kept.",
                      )
                    )
                      return;
                    navigate(`/documents/${selected.docGuid}?view=published`);
                  }}
                >
                  ← View published version
                </DocumentBackNavigation>
              ) : (
                <DocumentBackNavigation to="/">← Home</DocumentBackNavigation>
              )}
            </>
          ) : undefined
        }
        title={selected?.title ?? "Your draft"}
        badge={
          <span className="document-draft-badge">
            {data.readOnly ? "Closed draft" : `Unpublished ${data.draftGuid}`}
          </span>
        }
        metadata={
          <>
            {publishedDocument.data ? (
              <>
                {DOCUMENT_TYPE_LABELS[publishedDocument.data.documentType]}{" "}
                ·{" "}
              </>
            ) : null}
            {selected?.baseVersion
              ? `Based on published version ${selected.baseVersion}`
              : "New document"}
            {data.documents.length > 1
              ? ` · ${data.documents.length} documents`
              : ""}
            {" · "}
            <span role="status">
              {save.isPending
                ? "Saving…"
                : dirty
                  ? "Unsaved changes"
                  : savedRevision === data.workspaceRevision
                    ? "Draft saved."
                    : selected?.revision
                      ? "Draft saved"
                      : "No changes yet"}
            </span>
          </>
        }
        actions={
          <>
            {!workspace && publishedDocument.data ? (
              <DocumentVisibilitySwitch
                key={publishedDocument.data.id}
                document={publishedDocument.data}
              />
            ) : null}
            {!workspace &&
            selected?.operation === "create" &&
            !data.readOnly ? (
              <div>
                <PublicSwitch
                  isPublic={selected.publishPublicly ?? false}
                  disabled={!canManage || draftOperationPending}
                  onChange={(isPublic) =>
                    draftVisibility.mutate({
                      docGuid: selected.docGuid,
                      isPublic,
                    })
                  }
                />
                {draftVisibility.isError &&
                draftVisibility.variables?.docGuid === selected.docGuid ? (
                  <span className="danger-text" role="alert">
                    {draftVisibility.error.message}
                  </span>
                ) : null}
              </div>
            ) : null}
            {!data.readOnly ? (
              <>
                {!workspace ? (
                  <>
                    <button
                      className="button secondary"
                      disabled={!canSave}
                      title="Save your latest changes to this unpublished draft."
                      onClick={() => {
                        if (canSave) save.mutate();
                      }}
                    >
                      {save.isPending ? "Saving…" : "Save draft"}
                    </button>
                    {canManage ? (
                      <button
                        className="button"
                        disabled={
                          !canAccept ||
                          draftOperationPending ||
                          data.documents.some((document) =>
                            (document.commentConflicts ?? []).some(
                              (conflict) =>
                                !commentChoices[conflict.commentId] ||
                                commentChoices[conflict.commentId]
                                  .mainRowVersion !== conflict.mainRowVersion ||
                                commentChoices[conflict.commentId]
                                  .draftRowVersion !== conflict.draftRowVersion,
                            ),
                          )
                        }
                        title={
                          unresolvedConflicts
                            ? "Resolve merge conflicts before continuing."
                            : acceptHelp
                        }
                        onClick={() => void acceptCurrent()}
                      >
                        {accept.isPending ? "Working…" : acceptLabel}
                      </button>
                    ) : null}
                  </>
                ) : (
                  <button
                    disabled={!canSave}
                    onClick={() => {
                      if (canSave) save.mutate();
                    }}
                  >
                    {save.isPending ? "Saving…" : "Save my edits"}
                  </button>
                )}
                <DiscardActions
                  disabled={draftOperationPending}
                  canDiscardEdits={dirty && Boolean(selected)}
                  onDiscardEdits={() => {
                    if (!selected) return;
                    setDraft(selected.contentMyst);
                    setLoadedRevision(selected.revision);
                    setDirty(false);
                  }}
                  onDiscardDraft={canManage ? discardCurrent : undefined}
                />
              </>
            ) : null}
            {!workspace && selected?.operation === "update" ? (
              <Link
                className="button secondary"
                to={`/documents/${selected.docGuid}/history`}
                onClick={(event) => {
                  confirmNavigation(
                    event,
                    `/documents/${selected.docGuid}/history`,
                  );
                }}
              >
                History
              </Link>
            ) : null}
            {canManage && canSyncDraft(data) ? (
              <Link
                className="button secondary"
                to={manualSyncPath}
                aria-disabled={draftOperationPending || undefined}
                onClick={(event) => {
                  if (draftOperationPending) event.preventDefault();
                  else confirmNavigation(event, manualSyncPath);
                }}
              >
                Manual agent sync
              </Link>
            ) : null}
          </>
        }
        views={
          selected ? (
            <>
              <div
                className="segmented-control preview-view-tabs"
                role="group"
                aria-label="Preview views"
              >
                {[
                  ...(["rendered", "source", "diff", "edit"] as const),
                  ...(workspace ? ["history" as const] : []),
                ].map((item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={view === item}
                    disabled={item === "edit" && data.readOnly}
                    onClick={() => setView(item)}
                  >
                    {item === "diff"
                      ? "Compare"
                      : `${item[0]!.toUpperCase()}${item.slice(1)}`}
                  </button>
                ))}
              </div>
            </>
          ) : undefined
        }
      />
      {workspace ? <AgentDraftNotice reviewUrl={data.reviewUrl} /> : null}
      {preview.isError && !workspace ? (
        <p className="notice error" role="alert">
          Couldn’t refresh the shared draft. Your unsaved text is still here.{" "}
          <button
            className="link-button"
            onClick={() => void preview.refetch()}
          >
            Try again
          </button>
        </p>
      ) : null}
      {accepted ? (
        <div
          className={`notice ${publishingErrors.length ? "error" : "success"}`}
          role={publishingErrors.length ? "alert" : undefined}
        >
          <strong>
            {!accept.data
              ? "This draft was accepted."
              : publishingErrors.length
                ? "Publishing failed. Your changes are saved as a proposal; review and accept it from the proposal page."
                : "Sent to the owner as a change proposal."}
          </strong>
          {publishingErrors.map((proposal) => (
            <span key={proposal.proposalId}>
              Publishing error: {proposal.autoAcceptError}
            </span>
          ))}
          <span>
            This draft is closed. You can close this page; your AI-agent will
            see the result the next time you ask it.
          </span>
          {data.proposals.map((proposal) => (
            <Link
              key={proposal.proposalId}
              className="button"
              to={`/documents/${proposal.docGuid}/proposals/${proposal.proposalId}/review`}
            >
              View proposal
            </Link>
          ))}
        </div>
      ) : null}
      {data.status === "cancelled" ? (
        <div className="notice info">
          <strong>This draft was discarded.</strong>
          <span>Nothing was published. You can close this page.</span>
          {!workspace ? (
            <Link className="button secondary" to="/">
              Home
            </Link>
          ) : null}
        </div>
      ) : null}
      {data.agentRevising && !data.readOnly ? (
        <div className="notice warning revising" role="status">
          <strong>Your AI-agent is revising this draft.</strong>
          <span>
            What you see may be incomplete.{" "}
            {workspace
              ? "Wait for the agent to finish before reviewing it for publication in your separate browser."
              : "You can edit the same draft. Publishing uses the saved revision you see here."}
          </span>
        </div>
      ) : null}
      {publishedDocument.data &&
      selected?.baseVersion &&
      publishedDocument.data.currentVersion > selected.baseVersion ? (
        <p className="notice info">
          The published document is now version{" "}
          {publishedDocument.data.currentVersion}. Your draft is based on
          version {selected.baseVersion}. Publishing combines compatible changes
          and asks you to resolve conflicts.
        </p>
      ) : null}
      {unresolvedConflicts ? (
        <p className="notice error" role="alert">
          Resolve the merge conflict markers before publishing. Your work is
          preserved in this editor.
        </p>
      ) : null}
      {advancedWhileEditing ? (
        <div className="notice error" role="alert">
          <strong>A newer version arrived while you were editing.</strong>
          <span>
            Your unsaved text is preserved. Combine it with the latest saved
            changes before continuing.
          </span>
          <button
            className="button secondary compact"
            onClick={() => {
              combine.mutate();
            }}
          >
            Combine changes
          </button>
        </div>
      ) : null}
      {canManage &&
      !data.readOnly &&
      data.documents.some(
        (document) => (document.commentConflicts ?? []).length > 0,
      ) ? (
        <section className="notice warning" aria-label="Comment conflicts">
          <div className="preview-review-copy">
            {data.documents
              .flatMap((document) => document.commentConflicts ?? [])
              .map((conflict) => (
                <fieldset key={conflict.commentId}>
                  <legend>Choose comment wording before publishing</legend>
                  {(["main", "draft"] as const).map((selection) => (
                    <label key={selection}>
                      <input
                        type="radio"
                        name={conflict.commentId}
                        checked={
                          commentChoices[conflict.commentId]?.selection ===
                            selection &&
                          commentChoices[conflict.commentId]?.mainRowVersion ===
                            conflict.mainRowVersion &&
                          commentChoices[conflict.commentId]
                            ?.draftRowVersion === conflict.draftRowVersion
                        }
                        onChange={() =>
                          setCommentChoices((current) => ({
                            ...current,
                            [conflict.commentId]: {
                              mainRowVersion: conflict.mainRowVersion,
                              draftRowVersion: conflict.draftRowVersion,
                              selection,
                            },
                          }))
                        }
                      />
                      {selection === "main" ? "Main" : "Draft"}:{" "}
                      {selection === "main"
                        ? conflict.mainBody
                        : conflict.draftBody}
                    </label>
                  ))}
                </fieldset>
              ))}
          </div>
        </section>
      ) : null}
      {combine.isError ? <ErrorState error={combine.error} /> : null}
      {save.isError ? <ErrorState error={save.error} /> : null}
      {discard.isError ? <ErrorState error={discard.error} /> : null}
      {accept.isError ? <ErrorState error={accept.error} /> : null}
      {data.documents.length > 1 ? (
        <label className="preview-document-selector">
          <span>Document</span>
          <select
            value={selected?.docGuid ?? ""}
            onChange={(event) => {
              if (
                (dirty || unsentComment) &&
                !window.confirm(
                  "Discard unsaved edits and unsent comments and switch documents?",
                )
              )
                return;
              setDirty(false);
              setUnsentComment("");
              setPublishedBaseVersion(undefined);
              setSelectedId(event.currentTarget.value);
            }}
          >
            {data.documents.map((document) => (
              <option key={document.docGuid} value={document.docGuid}>
                {document.title}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {selected ? (
        <>
          <div
            className="draft-preview-workspace document-work-layout"
            data-work-open={work.open}
          >
            <section className="card draft-preview-document">
              {view === "rendered" ? (
                <div className="preview-content">
                  <MystPreview
                    value={selected.contentMyst}
                    privateAssets
                    draftPreviewId={id}
                    commentHighlights={selected.comments}
                    focusedCommentId={work.focusedCommentId}
                    onCommentClick={work.focusComment}
                  />
                </div>
              ) : null}
              {view === "history" ? (
                <section aria-label="Saved draft history">
                  <h2>Saved draft history</h2>
                  {history.data?.items.map((item) => (
                    <details key={item.revision}>
                      <summary>
                        Revision {item.revision} ·{" "}
                        {item.editorType === "draft-workspace"
                          ? "assigned editor via draft link"
                          : item.editorType}{" "}
                        · {formatted(item.createdAt)}
                      </summary>
                      <pre className="guide-source">{item.contentMyst}</pre>
                    </details>
                  ))}
                  {history.error ? <ErrorState error={history.error} /> : null}
                </section>
              ) : null}
              {view === "source" ? (
                <pre className="guide-source">{selected.contentMyst}</pre>
              ) : null}
              {view === "diff" ? (
                <div className="preview-base-diff">
                  <h3>
                    {selected.operation === "create"
                      ? "New document starts empty"
                      : "Published version this draft started from"}{" "}
                    → This draft
                  </h3>
                  <p className="preview-diff-legend">
                    <span className="addition">+ Added in this draft</span>
                    <span className="deletion">
                      − Removed from published version
                    </span>
                  </p>
                  <MarkdownDiffViewer
                    originalValue={selected.baseContentMyst}
                    value={selected.contentMyst}
                    ariaLabel="Draft source comparison"
                  />
                </div>
              ) : null}
              {view === "edit" ? (
                <div>
                  <MystDocumentEditor
                    title="Draft"
                    value={draft}
                    readOnly={
                      data.readOnly ||
                      save.isPending ||
                      accept.isPending ||
                      combine.isPending
                    }
                    onChange={(value) => {
                      setDraft(value);
                      setDirty(value !== selected.contentMyst);
                    }}
                    onSave={async () => {
                      if (canSave) await save.mutateAsync();
                    }}
                    showSaveButton={false}
                    draftPreviewId={id}
                    commentHighlights={selected.comments}
                    focusedCommentId={work.focusedCommentId}
                    onCommentClick={work.focusComment}
                    uploadDraftAsset={async (file) => {
                      const body = new FormData();
                      body.append("file", file, file.name);
                      return api(
                        workspace
                          ? `/workspace/${id}/assets`
                          : `/editorial-drafts/${id}/preview/assets`,
                        {
                          method: "POST",
                          body,
                        },
                      );
                    }}
                  />
                </div>
              ) : null}
            </section>
            <DocumentWorkSidebar
              open={work.open}
              onChange={work.changeOpen}
              commentCount={
                selected.comments.filter(
                  (comment) => comment.disposition === "open",
                ).length
              }
              feedback={
                <PreviewComments
                  key={selected.docGuid}
                  onUnsavedChange={setUnsentComment}
                  draftId={id}
                  document={selected}
                  readOnly={data.readOnly}
                  source={commentSource}
                  prepareComment={prepareComment}
                  savesSource={savesSourceForComment}
                  busy={draftOperationPending}
                  onChanged={refresh}
                  editorId={workspace ? data.editorId : undefined}
                  commentFocus={work.commentFocus}
                  onFocusComment={work.focusComment}
                />
              }
            >
              {!workspace &&
                (selected.operation === "create" ? (
                  data.draftOwnership ? (
                    <DraftOwners
                      draftId={id}
                      ownership={data.draftOwnership}
                      canManage={canManage}
                      initiallyOpen={state?.showDraftOwners === true}
                    />
                  ) : (
                    <NewDocumentOwners />
                  )
                ) : publishedDocument.data ? (
                  <DocumentOwners document={publishedDocument.data} />
                ) : (
                  <DocumentOwnersPanel>
                    {publishedDocument.isError ? (
                      <p className="notice error" role="alert">
                        Couldn’t load owners. {publishedDocument.error.message}
                      </p>
                    ) : (
                      <p>Loading owners…</p>
                    )}
                  </DocumentOwnersPanel>
                ))}
              <details className="card document-draft-details">
                <summary>Draft details</summary>
                <dl>
                  <dt>Draft ID</dt>
                  <dd>
                    <code className="draft-preview-id">{data.draftGuid}</code>
                  </dd>
                  <dt>Access</dt>
                  <dd>
                    Available to you and anyone granted draft access.
                    {canManage
                      ? " You and your agent work on this same draft."
                      : ""}
                  </dd>
                  <dt>Base version</dt>
                  <dd>
                    {selected?.baseVersion
                      ? `Published version ${selected.baseVersion}`
                      : "New document"}
                  </dd>
                  <dt>Last saved</dt>
                  <dd>
                    {selected
                      ? formatRelativeTime(selected.updatedAt)
                      : "Not saved yet"}
                    {selected?.lastEditor.type === "agent"
                      ? " by your agent"
                      : ""}
                  </dd>
                </dl>
                {data.documents.length > 1 ? (
                  <p>
                    This draft contains {data.documents.length} documents.
                    Publishing applies to the whole group.
                  </p>
                ) : null}
                {canManage ? alternatives : null}
              </details>
            </DocumentWorkSidebar>
          </div>
        </>
      ) : null}
      <dialog
        ref={leaveDialog}
        className="document-type-dialog"
        aria-labelledby="draft-leave-title"
      >
        <h2 id="draft-leave-title">Keep your unsaved changes?</h2>
        <p>Save your draft or discard your latest changes before continuing.</p>
        {unsentComment ? (
          <p>Your unsent comment will be discarded if you continue.</p>
        ) : null}
        {save.isError ? <p role="alert">{save.error.message}</p> : null}
        <div className="form-actions">
          <button
            disabled={save.isPending}
            onClick={async () => {
              try {
                if (dirty) await save.mutateAsync();
                navigate(leaveDestination);
              } catch {
                /* Keep the dialog and source open on failure. */
              }
            }}
          >
            {save.isPending ? "Saving…" : "Save draft and continue"}
          </button>
          <button
            className="secondary"
            disabled={save.isPending}
            onClick={() => navigate(leaveDestination)}
          >
            Discard and continue
          </button>
          <button
            className="secondary"
            disabled={save.isPending}
            onClick={() => leaveDialog.current?.close()}
          >
            Cancel
          </button>
        </div>
      </dialog>
    </main>
  );
}

export function EditorialGuidePage() {
  const { id = "", version = "1" } = useParams();
  const guide = useQuery({
    queryKey: ["editorial-guide", id, version],
    queryFn: () =>
      api<EditorialGuideVersionData>(
        `/editorial-guides/${id}/versions/${version}`,
      ),
  });
  if (guide.isPending)
    return (
      <main id="main-content" className="narrow">
        <p>Loading style guide…</p>
      </main>
    );
  if (guide.isError)
    return (
      <main id="main-content" className="narrow">
        <ErrorState error={guide.error} />
      </main>
    );
  return (
    <main id="main-content" className="narrow editorial-page">
      <DocumentBackNavigation to="/">← Home</DocumentBackNavigation>
      <p className="eyebrow">Style guide · version {guide.data.version}</p>
      <h1>{guide.data.title}</h1>
      <pre className="card guide-source">{guide.data.contentMyst}</pre>
    </main>
  );
}
