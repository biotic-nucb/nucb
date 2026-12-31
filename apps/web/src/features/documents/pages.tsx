import { DocumentBackNavigation } from "../../components/DocumentNavigation.js";
import {
  SourceComparison,
  RevertProvenance,
  type Comparison,
} from "./revisions.js";
import {
  DocumentVisibilitySwitch,
  PublicSwitch,
} from "./DocumentVisibilitySwitch.js";
import { DocumentHeader } from "./DocumentHeader.js";
import { DocumentOwners, NewDocumentOwners } from "./DocumentOwners.js";
import {
  DocumentWorkSidebar,
  useDocumentWorkSidebar,
} from "./DocumentWorkSidebar.js";
import { CommentCard } from "../../components/CommentCard.js";
import { PaginatedResults } from "../../components/PaginatedResults.js";
import { RecordActionIcon } from "../../components/RecordActionIcon.js";
import { RecordTime } from "../../components/RecordMetadata.js";
import { useWorkingDraft, WorkingDraftStatus } from "./WorkingDrafts.js";
import { CommentBodyEditor } from "../../components/CommentBodyEditor.js";
import { CommentWordingReview } from "../../components/CommentWordingReview.js";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  AVAILABLE_DOCUMENT_TYPES,
  DOCUMENT_TYPE_LABELS,
  type ChangeProposalReviewData,
  type ChangeProposalSummaryData,
  type CommentAnchorV1Data,
  type CreateDocumentInput,
  type DocumentCommentData,
  type DocumentData,
  type DocumentTypeData,
  type RevisionHistoryData,
  type SavedNewDocumentDraftData,
} from "@nucb/contracts";
import { api } from "../../lib/api.js";
import { useAuth } from "../auth/AuthContext.js";
import { formatRelativeTime } from "../../lib/time.js";
import { CommentSelectionButton } from "../../components/CommentSelectionButton.js";
import type { MarkdownMergeEditorHandle } from "../../components/MarkdownEditor.js";
import { useCommentPages } from "./useCommentPages.js";

const Editor = lazy(() =>
  import("../../components/MystDocumentEditor.js").then((module) => ({
    default: module.MystDocumentEditor,
  })),
);
const MergeEditor = lazy(() =>
  import("../../components/MarkdownEditor.js").then((module) => ({
    default: module.MarkdownMergeEditor,
  })),
);
const Preview = lazy(() =>
  import("../../components/MystDocumentEditor.js").then((module) => ({
    default: module.MystPreview,
  })),
);

type ListResponse<T> = { items: T[]; nextCursor?: string | null };
const documentTypeLabel = (type: DocumentTypeData) =>
  DOCUMENT_TYPE_LABELS[type];
function titleFromContent(content: string) {
  return (
    content
      .split(/\r?\n/)
      .map((line) => /^#\s+(.+?)\s*$/.exec(line)?.[1]?.trim())
      .find(Boolean) ?? ""
  );
}

export function DocumentEditMenu({
  label,
  manualEditTo,
  aiAssistedEditTo,
  secondary = false,
  disabled = false,
  disabledReason,
}: {
  label: string;
  manualEditTo: string;
  aiAssistedEditTo: string;
  secondary?: boolean;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  useEffect(() => {
    if (disabled) setIsOpen(false);
  }, [disabled]);

  return (
    <div className="document-edit-menu">
      <button
        className={secondary ? "secondary" : undefined}
        type="button"
        disabled={disabled}
        title={disabled ? disabledReason : undefined}
        aria-expanded={isOpen && !disabled}
        onClick={() => setIsOpen((open) => !open)}
      >
        {label} <span aria-hidden="true">▾</span>
      </button>
      {isOpen && !disabled ? (
        <div
          className="document-edit-menu-options"
          aria-label={`${label} options`}
        >
          <Link to={manualEditTo} onClick={() => setIsOpen(false)}>
            Manual edit
          </Link>
          <Link to={aiAssistedEditTo} onClick={() => setIsOpen(false)}>
            AI-assisted edit
          </Link>
        </div>
      ) : null}
    </div>
  );
}

function ProposedChangesPanel({ documentId }: { documentId: string }) {
  const proposals = useQuery({
    queryKey: ["proposals", documentId, "open"],
    queryFn: () =>
      api<ListResponse<ChangeProposalSummaryData>>(
        `/documents/${documentId}/proposals?status=open&limit=100`,
      ),
    refetchInterval: 5000,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const items = proposals.data?.items ?? [];
  if (proposals.isSuccess && items.length === 0) return null;
  return (
    <aside className="proposals-panel" aria-label="Proposed changes">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Proposed changes</p>
        </div>
        <span className="comment-count">{items.length} open</span>
      </div>
      {proposals.isPending ? <p>Loading proposals…</p> : null}
      {proposals.isError ? <ErrorNotice error={proposals.error} /> : null}
      <ol className="proposal-list">
        {items.map((proposal) => (
          <li key={proposal.id}>
            <strong>{proposal.proposer} made a proposal</strong>
            <small>{formatRelativeTime(proposal.createdAt)}</small>
            {proposal.hasCollisions ? (
              <span className="collision-warning">
                ⚠ Collisions need review
              </span>
            ) : null}
            <Link
              className="button secondary compact"
              to={`/documents/${documentId}/proposals/${proposal.id}/review`}
            >
              {proposal.hasReviewDraft ? "Continue review" : "Review"}
            </Link>
          </li>
        ))}
      </ol>
    </aside>
  );
}

function CommentsPanel({
  document,
  comments,
  commentFocus,
  onFocusComment,
}: {
  document: DocumentData;
  comments: UseQueryResult<DocumentCommentData[]>;
  commentFocus: { id: string } | null;
  onFocusComment(commentId: string): void;
}) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [anchor, setAnchor] = useState<CommentAnchorV1Data | null>(null);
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
  } = useCommentPages(comments.data, commentFocus);
  const create = useMutation({
    mutationFn: () =>
      api<DocumentCommentData>(`/documents/${document.id}/comments`, {
        method: "POST",
        body: JSON.stringify({
          body,
          baseRevision: document.currentVersion,
          anchor,
        }),
      }),
    onSuccess: async () => {
      setBody("");
      setAnchor(null);
      setComposing(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["comments", document.id] }),
        queryClient.invalidateQueries({ queryKey: ["pending-comments"] }),
        queryClient.invalidateQueries({ queryKey: ["documents"] }),
      ]);
    },
  });
  const state = useMutation({
    mutationFn: ({
      comment,
      action,
    }: {
      comment: DocumentCommentData;
      action: string;
    }) =>
      api<DocumentCommentData>(
        `/documents/${document.id}/comments/${comment.id}/${action}`,
        {
          method: "POST",
          body: JSON.stringify({ rowVersion: comment.rowVersion }),
        },
      ),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["comments", document.id] }),
        queryClient.invalidateQueries({ queryKey: ["pending-comments"] }),
        queryClient.invalidateQueries({ queryKey: ["documents"] }),
      ]);
    },
  });
  return (
    <aside className="comments-panel" aria-label="Document comments">
      <details ref={details} open>
        <summary>
          Comments <span className="comment-count">{openCount} open</span>
        </summary>
        <div className="form-actions comment-controls">
          <button
            className="button secondary"
            type="button"
            onClick={() => {
              setAnchor(null);
              setComposing(true);
            }}
          >
            Comment page
          </button>
          <CommentSelectionButton
            value={document.contentMyst}
            revision={document.currentVersion}
            onSelect={(selection) => {
              setAnchor(selection);
              setComposing(true);
            }}
          />
        </div>
        {composing ? (
          <form
            className="comment-composer"
            onSubmit={(event) => {
              event.preventDefault();
              create.mutate();
            }}
          >
            <p className="comment-help">
              {anchor
                ? "Comment on the selected passage"
                : "General page comment"}
            </p>
            <label>
              <span>Your comment</span>
              <textarea
                required
                minLength={1}
                maxLength={10_000}
                value={body}
                onChange={(e) => setBody(e.currentTarget.value)}
                rows={4}
              />
            </label>
            <div>
              <button disabled={create.isPending}>
                {create.isPending ? "Adding…" : "Add comment"}
              </button>
              <button
                className="button secondary"
                type="button"
                onClick={() => {
                  setAnchor(null);
                  setComposing(false);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <p className="comment-help">
            Comment on the page, or select text in the preview to comment on a
            passage.
          </p>
        )}
        {create.isError ? <ErrorNotice error={create.error} /> : null}
        <label className="comment-filter">
          <input
            type="checkbox"
            checked={includeClosed}
            onChange={(e) => changeIncludeClosed(e.currentTarget.checked)}
          />
          <span>Include closed</span>
        </label>
        {comments.isError ? <ErrorNotice error={comments.error} /> : null}
        <PaginatedResults label="Document comments" pagination={pagination} />
        {items.length ? (
          <ol className="record-list comment-list">
            {items.map((comment) => (
              <CommentCard
                key={comment.id}
                id={comment.id}
                quote={comment.safeExcerpt}
                body={comment.body}
                author={comment.author}
                feedback={Boolean(
                  user &&
                  document.canEditDirectly &&
                  comment.authorId !== user.id &&
                  comment.disposition === "open",
                )}
                agentName={comment.agentName}
                createdAt={comment.createdAt}
                density="compact"
                disposition={comment.disposition}
                closureReason={comment.closureReason}
                anchorHealth={comment.anchorHealth}
                anchorFailureCode={comment.anchorFailureCode}
                focused={focusedCommentId === comment.id}
                onFocusAnchor={() => onFocusComment(comment.id)}
                actions={
                  <>
                    {comment.disposition === "open" &&
                    (document.canEditDirectly ||
                      comment.authorId === user?.id) ? (
                      <button
                        className="text-button record-action"
                        onClick={() =>
                          state.mutate({ comment, action: "close" })
                        }
                      >
                        <RecordActionIcon name="close" />
                        Close
                      </button>
                    ) : null}
                    {comment.disposition === "open" &&
                    comment.authorId === user?.id ? (
                      <CommentBodyEditor
                        url={`/documents/${document.id}/comments/${comment.id}`}
                        body={comment.body}
                        rowVersion={comment.rowVersion}
                        onSaved={() =>
                          queryClient.invalidateQueries({
                            queryKey: ["comments", document.id],
                          })
                        }
                      />
                    ) : null}
                  </>
                }
              />
            ))}
          </ol>
        ) : null}
        {items.filter(
          (c) =>
            c.anchorHealth === "orphaned" || c.anchorHealth === "ambiguous",
        ).length ? (
          <p className="unanchored-label">
            Unanchored comments are listed above and retain their original
            selected quote.
          </p>
        ) : null}
      </details>
    </aside>
  );
}

const errorMessage = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "Something went wrong. Please try again.";

function ErrorNotice({ error }: { error: unknown }) {
  return (
    <div className="notice error" role="alert">
      <strong>Couldn’t complete that request.</strong>
      <span>{errorMessage(error)}</span>
    </div>
  );
}

function PageLoading({
  label = "Loading document…",
  inline = false,
}: {
  label?: string;
  inline?: boolean;
}) {
  const content = (
    <>
      <span className="spinner" aria-hidden="true" />
      <p>{label}</p>
    </>
  );
  if (inline) {
    return (
      <div className="loading-state" aria-live="polite">
        {content}
      </div>
    );
  }

  return (
    <main id="main-content" className="narrow loading-state" aria-live="polite">
      {content}
    </main>
  );
}

function useDocumentId() {
  const { id } = useParams();
  if (!id) throw new Error("A document id is required");
  return id;
}

export function NewDocument() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const work = useDocumentWorkSidebar();
  const [documentType, setDocumentType] = useState<DocumentTypeData | "">("");
  const [isPublic, setIsPublic] = useState(false);
  const [contentMyst, setContentMyst] = useState(
    "# New document\n\nBegin writing here.\n",
  );
  const createDocument = useMutation({
    mutationFn: (body: CreateDocumentInput) =>
      api<DocumentData>("/documents", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: (document) => navigate(`/documents/${document.id}`),
  });
  const saveForLater = useMutation({
    mutationFn: ({
      documentType,
      contentMyst,
      isPublic,
    }: {
      documentType: DocumentTypeData;
      contentMyst: string;
      isPublic: boolean;
      openOwners?: boolean;
    }) =>
      api<SavedNewDocumentDraftData>("/documents/drafts", {
        method: "POST",
        body: JSON.stringify({ documentType, contentMyst, isPublic }),
      }),
    onSuccess: async (saved, { openOwners }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["home"] }),
        queryClient.invalidateQueries({ queryKey: ["drafts"] }),
      ]);
      if (openOwners)
        navigate(saved.href, { state: { showDraftOwners: true } });
      else navigate("/");
    },
  });
  const busy = createDocument.isPending || saveForLater.isPending;
  const dirty =
    isPublic ||
    Boolean(documentType) ||
    contentMyst !== "# New document\n\nBegin writing here.\n";
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty) event.preventDefault();
    };
    addEventListener("beforeunload", beforeUnload);
    return () => removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = titleFromContent(contentMyst);
    if (busy || !documentType || !title) return;
    createDocument.mutate({
      slug: title
        .toLocaleLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 120)
        .replace(/-$/, ""),
      documentType,
      contentMyst,
      isPublic,
    });
  }

  return (
    <main
      id="main-content"
      className="editor-shell"
      onKeyDown={(event) => {
        if (
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === "s"
        ) {
          event.preventDefault();
          if (documentType && !busy)
            saveForLater.mutate({ documentType, contentMyst, isPublic });
        }
      }}
    >
      <header ref={work.headingRef} className="document-work-heading">
        <DocumentBackNavigation to="/">← Home</DocumentBackNavigation>
      </header>
      {createDocument.isError ? (
        <ErrorNotice error={createDocument.error} />
      ) : null}
      {saveForLater.isError ? <ErrorNotice error={saveForLater.error} /> : null}
      <div
        className="document-with-comments document-work-layout"
        data-work-open={work.open}
      >
        <div className="form-card">
          <form className="create-document-form" onSubmit={submit}>
            <label>
              <span>Document type</span>
              <select
                required
                aria-invalid={!documentType}
                disabled={busy}
                value={documentType}
                onChange={(event) =>
                  setDocumentType(
                    event.currentTarget.value as DocumentTypeData | "",
                  )
                }
              >
                <option value="">Choose a type…</option>
                {AVAILABLE_DOCUMENT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {documentTypeLabel(type)}
                  </option>
                ))}
              </select>
            </label>
            <p className="status-line">
              The first <code># Heading</code> in the source is the document
              title.
            </p>
            <div className="form-actions create-document-actions">
              <PublicSwitch
                isPublic={isPublic}
                disabled={busy}
                onChange={setIsPublic}
              />
              <button
                type="button"
                className="button secondary"
                disabled={busy || !documentType}
                onClick={() => {
                  if (documentType)
                    saveForLater.mutate({
                      documentType,
                      contentMyst,
                      isPublic,
                    });
                }}
              >
                {saveForLater.isPending ? "Saving…" : "Save draft"}
              </button>
              <button
                type="submit"
                disabled={
                  busy || !documentType || !titleFromContent(contentMyst)
                }
              >
                {createDocument.isPending ? "Publishing…" : "Publish"}
              </button>
              <Link className="button secondary" to="/documents">
                Cancel
              </Link>
            </div>
            <p className="status-line">
              Save draft adds it to Continue your work on Home.
            </p>
          </form>
          <Suspense fallback={<p>Loading editor…</p>}>
            <Editor
              title={titleFromContent(contentMyst) || "New document"}
              value={contentMyst}
              onChange={setContentMyst}
              readOnly={busy}
              onSave={async (source) => {
                if (!documentType || busy) return;
                await saveForLater
                  .mutateAsync({ documentType, contentMyst: source, isPublic })
                  .catch(() => undefined);
              }}
              showSaveButton={false}
            />
          </Suspense>
        </div>
        <DocumentWorkSidebar
          open={work.open}
          onChange={work.changeOpen}
          feedback={
            <aside
              className="comments-panel preview-comments"
              aria-label="Preview feedback"
            >
              <details open>
                <summary>Comments</summary>
                <p className="comment-help">
                  Save this document as a draft to add comments.
                </p>
              </details>
            </aside>
          }
        >
          <NewDocumentOwners>
            <button
              type="button"
              className="button secondary compact"
              disabled={busy || !documentType}
              onClick={() => {
                if (documentType && !busy)
                  saveForLater.mutate({
                    documentType,
                    contentMyst,
                    isPublic,
                    openOwners: true,
                  });
              }}
            >
              {saveForLater.isPending ? "Saving…" : "Save draft to add owners"}
            </button>
          </NewDocumentOwners>
          <details className="card document-draft-details">
            <summary>Draft details</summary>
            <dl>
              <dt>Access</dt>
              <dd>Private</dd>
              <dt>Last saved</dt>
              <dd>Not saved yet</dd>
            </dl>
          </details>
        </DocumentWorkSidebar>
      </div>
    </main>
  );
}

export function DocumentView() {
  const id = useDocumentId();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const publishedView = searchParams.get("view") === "published";
  const { user: currentUser } = useAuth();
  const activeUser = currentUser!.id;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const work = useDocumentWorkSidebar();
  const document = useQuery({
    queryKey: ["document", id, activeUser],
    queryFn: () => api<DocumentData>(`/documents/${id}`),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const workingDraft = useWorkingDraft(id);
  const commentHighlights = useQuery({
    queryKey: ["comments", id, "all"],
    queryFn: async ({ signal }) => {
      const items: DocumentCommentData[] = [];
      let cursor: string | null | undefined;
      do {
        const page: ListResponse<DocumentCommentData> = await api(
          `/documents/${id}/comments${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
          { signal },
        );
        items.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor);
      return items;
    },
  });
  const deleteDocument = useMutation({
    mutationFn: () => api<void>(`/documents/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["documents"] });
      navigate("/documents");
    },
  });

  if (document.isPending) return <PageLoading />;
  if (document.isError) {
    return (
      <main id="main-content" className="narrow">
        <DocumentBackNavigation to="/">← Home</DocumentBackNavigation>
        <ErrorNotice error={document.error} />
      </main>
    );
  }
  if (!publishedView) {
    // Revalidate cached drafts on entry, but keep the page mounted during polling.
    if (
      workingDraft.isPending ||
      (workingDraft.isFetching && !workingDraft.isFetchedAfterMount)
    )
      return <PageLoading label="Checking your working draft…" />;
    if (workingDraft.isError)
      return (
        <main id="main-content" className="page-shell">
          <p className="notice error" role="alert">
            Couldn’t load your working draft.{" "}
            <button
              className="link-button"
              onClick={() => void workingDraft.refetch()}
            >
              Try again
            </button>
          </p>
          <Link to={`/documents/${id}?view=published`}>
            View published version
          </Link>
        </main>
      );
    if (workingDraft.data?.hasWork)
      return (
        <Navigate
          to={`/documents/${id}/edit${location.hash}`}
          state={location.state}
          replace
        />
      );
  }
  return (
    <main id="main-content" className="page-shell">
      <DocumentHeader
        className="document-heading"
        headingRef={work.headingRef}
        navigation={
          <>
            <DocumentBackNavigation to="/">← Home</DocumentBackNavigation>
          </>
        }
        title={document.data.title}
        badge={
          <span className="document-published-badge">Published version</span>
        }
        metadata={
          <>
            {documentTypeLabel(document.data.documentType)} ·{" "}
            {document.data.owners?.length > 1 ? "Owners" : "Owner"}{" "}
            {document.data.owner} · Version {document.data.currentVersion} ·
            Updated {formatRelativeTime(document.data.updatedAt)}
          </>
        }
        actions={
          <>
            <DocumentVisibilitySwitch key={id} document={document.data} />
            <DocumentEditMenu
              label="Edit document"
              manualEditTo={`/documents/${id}/edit`}
              aiAssistedEditTo={`/documents/${id}/ai`}
              disabled={
                workingDraft.isPending || Boolean(workingDraft.data?.hasWork)
              }
              disabledReason={
                workingDraft.isPending
                  ? "Checking for an existing draft…"
                  : "Resume editing your existing draft to continue."
              }
            />
            <Link className="button secondary" to={`/documents/${id}/history`}>
              History
            </Link>
            {document.data.canEditDirectly ? (
              <>
                <button
                  className="button danger-text"
                  disabled={deleteDocument.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Delete “${document.data.title}”? You can recover it from the database.`,
                      )
                    ) {
                      deleteDocument.mutate();
                    }
                  }}
                >
                  Delete
                </button>
              </>
            ) : null}
          </>
        }
        toolbarNotice={
          workingDraft.data?.hasWork ? (
            <WorkingDraftStatus documentId={id} state={workingDraft.data} />
          ) : undefined
        }
      />
      {deleteDocument.isError ? (
        <ErrorNotice error={deleteDocument.error} />
      ) : null}

      {typeof location.state?.notice === "string" ? (
        <p className="notice" role="status">
          {location.state.notice}
        </p>
      ) : null}
      {workingDraft.isError ? (
        <p className="notice error" role="alert">
          Couldn’t load your working draft.{" "}
          <button
            className="link-button"
            onClick={() => void workingDraft.refetch()}
          >
            Try again
          </button>
        </p>
      ) : null}

      <div
        className="document-with-comments document-work-layout"
        data-work-open={work.open}
      >
        <article className="card document-body">
          <Suspense fallback={<p>Rendering document…</p>}>
            <Preview
              value={document.data.contentMyst}
              commentHighlights={commentHighlights.data ?? []}
              focusedCommentId={work.focusedCommentId}
              onCommentClick={work.focusComment}
            />
          </Suspense>
        </article>
        <DocumentWorkSidebar
          open={work.open}
          onChange={work.changeOpen}
          commentCount={
            commentHighlights.data?.filter(
              (comment) => comment.disposition === "open",
            ).length
          }
          feedback={
            <CommentsPanel
              key={document.data.id}
              document={document.data}
              comments={commentHighlights}
              commentFocus={work.commentFocus}
              onFocusComment={work.focusComment}
            />
          }
        >
          <DocumentOwners document={document.data} />
          {document.data.canEditDirectly ||
          document.data.documentType === "document_spec" ? (
            <ProposedChangesPanel documentId={document.data.id} />
          ) : null}
        </DocumentWorkSidebar>
      </div>
    </main>
  );
}

export function DocumentHistory() {
  const id = useDocumentId();
  const [search, setSearch] = useSearchParams();
  const { user } = useAuth();
  const history = useInfiniteQuery({
    queryKey: ["revisions", id, "history", user?.id],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) =>
      api<RevisionHistoryData>(
        `/documents/${id}/revisions?limit=100${pageParam ? `&cursor=${pageParam}` : ""}`,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const rows = history.data?.pages.flatMap((page) => page.items) ?? [],
    current = history.data?.pages[0]?.currentRevision;
  const canRevert = history.data?.pages[0]?.canRevert;
  const from = Number(search.get("from") ?? (current ? current - 1 : 0)),
    to = Number(search.get("to") ?? current);
  const comparison = useQuery({
    queryKey: ["compare", id, from, to],
    enabled: from > 0 && to > from,
    queryFn: () =>
      api<Comparison>(
        `/documents/${id}/compare?from=${from}&to=${to}&context=3`,
      ),
  });
  const choose = (side: "from" | "to", value: number) => {
    if (side === "to") {
      const nextFrom = from < value ? from : value - 1;
      setSearch({ from: String(Math.max(0, nextFrom)), to: String(value) });
      return;
    }
    if (value < to) setSearch({ from: String(value), to: String(to) });
  };
  return (
    <main id="main-content" className="page-shell">
      <DocumentBackNavigation to={`/documents/${id}`}>
        ← Back to document
      </DocumentBackNavigation>
      <div className="page-heading">
        <h1>Revision history</h1>
        <p>Choose an earlier and later revision to compare changes.</p>
      </div>
      {history.isError ? <ErrorNotice error={history.error} /> : null}
      {history.isPending ? (
        <p role="status">Loading revision history…</p>
      ) : null}
      {history.isSuccess && !rows.length ? (
        <p>No revisions available.</p>
      ) : null}
      {current === 1 ? (
        <p>
          This document has one revision. There are no changes to compare yet.
        </p>
      ) : null}
      <div className="history-workspace">
        <section className="card history-panel revision-panel">
          <div className="revision-selector-header" aria-hidden="true">
            <span>Revision</span>
            <span>Later</span>
            <span>Earlier</span>
          </div>
          <ol className="revision-selector-list">
            {rows.map((row) => (
              <li key={row.revision}>
                <div className="revision-details">
                  <strong>
                    <Link
                      to={`/documents/${id}/revisions/${row.revision}?history=${encodeURIComponent(`?${search}`)}`}
                    >
                      Revision {row.revision}
                    </Link>{" "}
                    {row.revision === current ? (
                      <span className="current-badge">Current</span>
                    ) : null}
                  </strong>
                  <span>
                    <RecordTime value={row.createdAt} /> · {row.createdBy} · +
                    {row.linesAdded} / −{row.linesDeleted}
                  </span>
                  {row.changeSummary ? (
                    <small>{row.changeSummary}</small>
                  ) : null}
                  <RevertProvenance id={id} revision={row} />
                  {row.proposal ? (
                    <small>Proposed by {row.proposal.proposedBy}</small>
                  ) : null}
                  {canRevert && row.revision !== current ? (
                    <Link
                      className="button secondary compact"
                      aria-label={`Revert to this version (revision ${row.revision})`}
                      to={`/documents/${id}/revisions/${row.revision}/revert`}
                    >
                      Revert to this version
                    </Link>
                  ) : null}
                </div>
                <label className="revision-choice">
                  <span className="sr-only">
                    Select revision {row.revision} as the later revision
                  </span>
                  <input
                    type="radio"
                    name="to"
                    checked={to === row.revision}
                    onChange={() => choose("to", row.revision)}
                  />
                </label>
                <label className="revision-choice">
                  <span className="sr-only">
                    Select revision {row.revision} as the earlier revision
                  </span>
                  <input
                    type="radio"
                    name="from"
                    checked={from === row.revision}
                    disabled={row.revision >= to}
                    onChange={() => choose("from", row.revision)}
                  />
                </label>
              </li>
            ))}
          </ol>
          {history.hasNextPage ? (
            <button
              className="secondary"
              disabled={history.isFetchingNextPage}
              onClick={() => void history.fetchNextPage()}
            >
              {history.isFetchingNextPage ? "Loading…" : "Load older revisions"}
            </button>
          ) : null}
        </section>
        {comparison.isFetching ? (
          <p role="status">Loading comparison…</p>
        ) : null}
        {comparison.data ? (
          <section className="card history-panel comparison-panel">
            <div className="comparison-heading">
              <span>Comparing</span>
              <h2>
                Revision {comparison.data.from} → {comparison.data.to}
              </h2>
            </div>
            <SourceComparison comparison={comparison.data} />
          </section>
        ) : null}
      </div>
      {comparison.isError ? <ErrorNotice error={comparison.error} /> : null}
    </main>
  );
}

function replaceHunkText(
  source: string,
  from: string,
  to: string,
  lineStart: number,
) {
  if (from) {
    const expected = lineOffset(source, lineStart);
    const index =
      source.slice(expected, expected + from.length) === from
        ? expected
        : source.indexOf(from);
    if (index >= 0)
      return source.slice(0, index) + to + source.slice(index + from.length);
  }
  if (!from && to) {
    const lines = source.match(/[^\n]*\n|[^\n]+/g) ?? [];
    lines.splice(Math.min(lineStart, lines.length), 0, to);
    return lines.join("");
  }
  return source;
}

function reviewComparisonSource(
  model: ChangeProposalReviewData,
  dispositions: Record<string, string>,
  workingContent: string,
) {
  let source = workingContent;
  const pending = model.hunks
    .filter(
      (hunk) =>
        hunk.kind === "content" &&
        !hunk.collisionId &&
        (dispositions[hunk.id] ?? hunk.disposition) === "pending",
    )
    .sort((a, b) => b.start - a.start);
  for (const hunk of pending)
    source = replaceHunkText(source, hunk.proposed, hunk.current, hunk.start);
  return source;
}

function sourceEditRange(before: string, after: string) {
  let start = 0;
  while (
    start < before.length &&
    start < after.length &&
    before[start] === after[start]
  )
    start += 1;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (
    beforeEnd > start &&
    afterEnd > start &&
    before[beforeEnd - 1] === after[afterEnd - 1]
  ) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }
  return { start, beforeEnd, afterEnd };
}

function lineOffset(source: string, line: number) {
  let offset = 0;
  for (let index = 0; index < line; index += 1) {
    const next = source.indexOf("\n", offset);
    if (next < 0) return source.length;
    offset = next + 1;
  }
  return offset;
}

type ReviewSnapshot = {
  content: string;
  dispositions: Record<string, string>;
  resolutions: Record<string, string>;
  reviewerEdits: Array<{ start: number; end: number }>;
};

export function ChangeProposalReview() {
  const { id, proposalId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  if (!id || !proposalId) throw new Error("A proposal id is required");
  const review = useQuery({
    queryKey: ["proposal-review", id, proposalId],
    queryFn: () =>
      api<ChangeProposalReviewData>(
        `/documents/${id}/proposals/${proposalId}/review`,
        { method: "POST" },
      ),
    staleTime: Infinity,
  });
  const initialized = useRef(false);
  const [content, setContent] = useState("");
  const [dispositions, setDispositions] = useState<Record<string, string>>({});
  const [resolutions, setResolutions] = useState<Record<string, string>>({});
  const [rowVersion, setRowVersion] = useState(1);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">(
    "saved",
  );
  const [dirtyReview, setDirtyReview] = useState(false);
  const [reviewerEdits, setReviewerEdits] = useState<
    Array<{ start: number; end: number }>
  >([]);
  const [focusedHunk, setFocusedHunk] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const mergeEditor = useRef<MarkdownMergeEditorHandle>(null);
  const rowVersionRef = useRef(1);
  const dirtyReviewRef = useRef(false);
  const reviewGeneration = useRef(0);
  const saveInFlight = useRef<Promise<number> | null>(null);
  const reviewStateRef = useRef({
    contentMyst: "",
    dispositions: {} as Record<string, string>,
    collisionResolutions: {} as Record<string, string>,
    reviewerEdits: [] as Array<{ start: number; end: number }>,
  });
  reviewStateRef.current = {
    contentMyst: content,
    dispositions,
    collisionResolutions: resolutions,
    reviewerEdits,
  };
  const undoHistory = useRef<ReviewSnapshot[]>([]);
  const redoHistory = useRef<ReviewSnapshot[]>([]);
  const snapshot = (): ReviewSnapshot => ({
    content,
    dispositions,
    resolutions,
    reviewerEdits,
  });
  const restoreSnapshot = (value: ReviewSnapshot) => {
    setContent(value.content);
    setDispositions(value.dispositions);
    setResolutions(value.resolutions);
    setReviewerEdits(value.reviewerEdits);
    markDirty();
  };
  const remember = () => {
    undoHistory.current.push(snapshot());
    redoHistory.current = [];
  };
  const undo = () => {
    const previous = undoHistory.current.pop();
    if (!previous) return;
    redoHistory.current.push(snapshot());
    restoreSnapshot(previous);
  };
  const redo = () => {
    const next = redoHistory.current.pop();
    if (!next) return;
    undoHistory.current.push(snapshot());
    restoreSnapshot(next);
  };

  useEffect(() => {
    if (!review.data || initialized.current) return;
    initialized.current = true;
    setContent(review.data.workingContentMyst);
    setDispositions(review.data.dispositions);
    setResolutions(review.data.collisionResolutions);
    setRowVersion(review.data.draftRowVersion);
    rowVersionRef.current = review.data.draftRowVersion;
    const first = review.data.hunks.find(
      (hunk) => hunk.disposition === "pending" || hunk.collisionId,
    );
    setFocusedHunk(first?.id ?? review.data.hunks[0]?.id ?? null);
  }, [review.data]);

  async function saveReview() {
    if (!review.data) return rowVersion;
    if (saveInFlight.current) return saveInFlight.current;

    const generation = reviewGeneration.current;
    const requestRowVersion = rowVersionRef.current;
    const request = reviewStateRef.current;
    setSaveState("saving");
    const operation = api<{ rowVersion: number }>(
      `/documents/${id}/proposals/${proposalId}/review`,
      {
        method: "PATCH",
        body: JSON.stringify({
          reviewBaseRevision: review.data.reviewBaseRevision,
          ...request,
          rowVersion: requestRowVersion,
        }),
      },
    )
      .then((saved) => {
        rowVersionRef.current = saved.rowVersion;
        setRowVersion(saved.rowVersion);
        if (reviewGeneration.current === generation) {
          dirtyReviewRef.current = false;
          setDirtyReview(false);
          setSaveState("saved");
        }
        return saved.rowVersion;
      })
      .catch((error) => {
        setSaveState("error");
        throw error;
      })
      .finally(() => {
        saveInFlight.current = null;
        if (dirtyReviewRef.current && reviewGeneration.current !== generation)
          void saveReview();
      });
    saveInFlight.current = operation;
    return operation;
  }

  useEffect(() => {
    if (!dirtyReview || !initialized.current) return;
    const timer = window.setTimeout(() => void saveReview(), 700);
    return () => window.clearTimeout(timer);
  }, [content, dispositions, resolutions, reviewerEdits, dirtyReview]);

  const completeReview = useMutation({
    mutationFn: async (withoutChanges: boolean) => {
      const savedVersion = dirtyReviewRef.current
        ? await saveReview()
        : rowVersionRef.current;
      return api<{ status: string }>(
        `/documents/${id}/proposals/${proposalId}/${withoutChanges ? "finish-without-changes" : "publish"}`,
        {
          method: "POST",
          body: JSON.stringify({
            proposalRowVersion: review.data?.proposalRowVersion,
            draftRowVersion: savedVersion,
          }),
        },
      );
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["document", id] }),
        queryClient.invalidateQueries({ queryKey: ["proposals", id] }),
        queryClient.invalidateQueries({ queryKey: ["revisions", id] }),
      ]);
      navigate(`/documents/${id}`);
    },
  });

  if (review.isPending) return <PageLoading label="Preparing review…" />;
  if (review.isError)
    return (
      <main id="main-content" className="page-shell">
        <DocumentBackNavigation to={`/documents/${id}`}>
          ← Back to document
        </DocumentBackNavigation>
        <ErrorNotice error={review.error} />
      </main>
    );
  const model = review.data;
  const markDirty = () => {
    reviewGeneration.current += 1;
    dirtyReviewRef.current = true;
    setDirtyReview(true);
  };
  const decide = (
    hunk: ChangeProposalReviewData["hunks"][number],
    choice: "accepted" | "rejected",
    recordHistory = true,
  ) => {
    if (recordHistory) remember();
    const prior = dispositions[hunk.id] ?? hunk.disposition;
    if (
      choice === "rejected" ||
      prior !== "pending" ||
      Boolean(hunk.collisionId)
    )
      setContent((value) =>
        replaceHunkText(
          value,
          choice === "accepted" ? hunk.current : hunk.proposed,
          choice === "accepted" ? hunk.proposed : hunk.current,
          hunk.start,
        ),
      );
    setDispositions((value) => ({ ...value, [hunk.id]: choice }));
    markDirty();
  };
  const resolveCollision = (
    collision: ChangeProposalReviewData["collisions"][number],
    resolution: "keep_current" | "use_proposed",
  ) => {
    remember();
    const hunk = model.hunks.find((item) => item.id === collision.hunkIds[0]);
    if (hunk)
      decide(
        hunk,
        resolution === "use_proposed" ? "accepted" : "rejected",
        false,
      );
    setResolutions((value) => ({ ...value, [collision.id]: resolution }));
    markDirty();
  };
  const editReviewContent = (next: string) => {
    remember();
    const edit = sourceEditRange(content, next);
    const affected = model.hunks.filter((hunk) => {
      if (hunk.kind !== "content") return false;
      const disposition = dispositions[hunk.id] ?? hunk.disposition;
      const marker = disposition === "rejected" ? hunk.current : hunk.proposed;
      const found = marker ? content.indexOf(marker) : -1;
      const start = found >= 0 ? found : lineOffset(content, hunk.start);
      const end = found >= 0 ? found + marker.length : start;
      return edit.start <= end && edit.beforeEnd >= start;
    });
    if (affected.length) {
      setDispositions((value) => ({
        ...value,
        ...Object.fromEntries(affected.map((hunk) => [hunk.id, "edited"])),
      }));
      for (const hunk of affected)
        if (hunk.collisionId)
          setResolutions((value) => ({
            ...value,
            [hunk.collisionId as string]: "edited",
          }));
    } else {
      setReviewerEdits((value) => [
        ...value,
        { start: edit.start, end: edit.afterEnd },
      ]);
    }
    setContent(next);
    markDirty();
  };
  const resolveEditorHunks = (
    hunkIds: string[],
    disposition: "accepted" | "rejected",
    next: string,
  ) => {
    remember();
    setContent(next);
    setDispositions((value) => ({
      ...value,
      ...Object.fromEntries(hunkIds.map((hunkId) => [hunkId, disposition])),
    }));
    const resolved = new Set(hunkIds);
    const nextHunk = model.hunks.find(
      (hunk) =>
        !resolved.has(hunk.id) &&
        (dispositions[hunk.id] ?? hunk.disposition) === "pending",
    );
    setFocusedHunk(nextHunk?.id ?? null);
    markDirty();
  };
  const pendingChanges = model.hunks.filter(
    (hunk) =>
      !hunk.collisionId &&
      (dispositions[hunk.id] ?? hunk.disposition) === "pending",
  );
  const unresolved =
    model.hunks.some(
      (hunk) => (dispositions[hunk.id] ?? hunk.disposition) === "pending",
    ) || Object.values(resolutions).some((value) => !value);
  const noChanges =
    !model.hasCommentChanges &&
    model.hunks.every((hunk) => {
      const value = dispositions[hunk.id] ?? hunk.disposition;
      return value === "rejected" || value === "already_present";
    });
  const currentIndex = Math.max(
    0,
    model.hunks.findIndex((hunk) => hunk.id === focusedHunk),
  );
  const standaloneHunks = model.hunks.filter(
    (hunk) =>
      hunk.kind === "title" ||
      Boolean(hunk.collisionId && !resolutions[hunk.collisionId]),
  );
  const comparisonSource = reviewComparisonSource(model, dispositions, content);
  const focusReviewHunk = (hunkId: string) => {
    setFocusedHunk(hunkId);
    const standalone = document.getElementById(`hunk-${hunkId}`);
    if (standalone) standalone.scrollIntoView({ block: "center" });
    else mergeEditor.current?.focusHunk(hunkId);
  };
  return (
    <main id="main-content" className="page-shell review-page">
      <DocumentBackNavigation to={`/documents/${id}`}>
        ← Back to document
      </DocumentBackNavigation>
      <div className="review-layout">
        <section
          className="review-workspace"
          onKeyDown={(event) => {
            if (
              !(event.metaKey || event.ctrlKey) ||
              event.key.toLowerCase() !== "z"
            )
              return;
            event.preventDefault();
            if (event.shiftKey) redo();
            else undo();
          }}
        >
          <div className="page-heading">
            <p className="eyebrow">Reviewing proposal</p>
            <h1>Review proposed change</h1>
            <p>
              Proposed by {model.proposal.proposer} from revision{" "}
              {model.proposal.baseRevision}
            </p>
          </div>
          <CommentWordingReview
            documentId={id}
            proposalId={proposalId}
            onSaved={() =>
              queryClient.invalidateQueries({
                queryKey: ["proposal-review", id, proposalId],
              })
            }
          />
          {model.collisions.length ? (
            <div className="notice warning" role="alert">
              <strong>Overlapping changes need a decision.</strong>
              <span>
                Current document text is preserved until you choose otherwise.
              </span>
            </div>
          ) : null}
          <div className="review-toolbar">
            <div className="hunk-actions">
              <button
                className="button"
                disabled={!pendingChanges.length || completeReview.isPending}
                title="Accept all remaining changes. Overlapping changes still need a separate decision."
                onClick={() =>
                  resolveEditorHunks(
                    pendingChanges.map((hunk) => hunk.id),
                    "accepted",
                    content,
                  )
                }
              >
                Accept all
              </button>
              <button
                className="button secondary"
                onClick={() => setPreview(!preview)}
              >
                {preview ? "Back to source review" : "Preview result"}
              </button>
              <button
                className="button secondary"
                disabled={!undoHistory.current.length}
                onClick={undo}
              >
                Undo
              </button>
              <button
                className="button secondary"
                disabled={!redoHistory.current.length}
                onClick={redo}
              >
                Redo
              </button>
            </div>
            <span className={`review-save-state ${saveState}`} role="status">
              {saveState === "saving"
                ? "Saving review…"
                : saveState === "error"
                  ? "Review not saved"
                  : "Review saved"}
            </span>
          </div>
          {model.assetChanges?.length ? (
            <section className="card asset-changes" aria-label="Asset changes">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">Visual review</p>
                  <h2>Asset changes</h2>
                </div>
              </div>
              <ul>
                {model.assetChanges.map((change) =>
                  change.kind === "replaced" ? (
                    <li
                      className="asset-replacement"
                      key={`replaced-${change.before.id}-${change.after.id}`}
                    >
                      <span className="asset-change-label replaced">
                        Replaced
                      </span>
                      <div className="asset-replacement-pair">
                        {[change.before, change.after].map((asset, index) => (
                          <div key={asset.id}>
                            <b>{index === 0 ? "Previous" : "Proposed"}</b>
                            <div className="asset-change-preview">
                              <Suspense fallback={<p>Loading image…</p>}>
                                <Preview
                                  value={`![${asset.filename}](${asset.sourcePath})`}
                                  privateAssets
                                />
                              </Suspense>
                            </div>
                            <strong>{asset.filename}</strong>
                            <small>
                              {asset.mediaType} · {asset.width ?? "?"} ×{" "}
                              {asset.height ?? "?"} ·{" "}
                              {Math.ceil(asset.byteSize / 1024)} KiB
                            </small>
                            <code>{asset.sha256.slice(0, 12)}</code>
                          </div>
                        ))}
                      </div>
                    </li>
                  ) : (
                    <li key={`${change.kind}-${change.asset.id}`}>
                      <span className={`asset-change-label ${change.kind}`}>
                        {change.kind === "added" ? "Added" : "Removed"}
                      </span>
                      <div className="asset-change-preview">
                        <Suspense fallback={<p>Loading image…</p>}>
                          <Preview
                            value={`![${change.asset.filename}](${change.asset.sourcePath})`}
                            privateAssets
                          />
                        </Suspense>
                      </div>
                      <div>
                        <strong>{change.asset.filename}</strong>
                        <small>
                          {change.asset.mediaType} · {change.asset.width ?? "?"}{" "}
                          × {change.asset.height ?? "?"} ·{" "}
                          {Math.ceil(change.asset.byteSize / 1024)} KiB
                        </small>
                        <code>{change.asset.sha256.slice(0, 12)}</code>
                      </div>
                    </li>
                  ),
                )}
              </ul>
            </section>
          ) : null}
          {preview ? (
            <section
              className="card preview-content"
              aria-label="Reviewed result preview"
            >
              <Suspense fallback={<p>Rendering preview…</p>}>
                <Preview value={content} privateAssets />
              </Suspense>
            </section>
          ) : (
            <>
              {standaloneHunks.length ? (
                <div className="review-hunks">
                  {standaloneHunks.map((hunk) => {
                    const disposition =
                      dispositions[hunk.id] ?? hunk.disposition;
                    const collision = model.collisions.find((item) =>
                      item.hunkIds.includes(hunk.id),
                    );
                    return (
                      <section
                        id={`hunk-${hunk.id}`}
                        key={hunk.id}
                        className={`review-hunk ${focusedHunk === hunk.id ? "focused" : ""}`}
                        onFocus={() => setFocusedHunk(hunk.id)}
                      >
                        <div className="hunk-heading">
                          <strong>{hunk.summary}</strong>
                          <span>{disposition}</span>
                        </div>
                        {collision && !resolutions[collision.id] ? (
                          <div className="collision-grid">
                            <div>
                              <b>Original</b>
                              <pre>{collision.original || "(empty)"}</pre>
                            </div>
                            <div>
                              <b>Current document</b>
                              <pre>{collision.current || "(empty)"}</pre>
                            </div>
                            <div>
                              <b>Proposed change</b>
                              <pre>{collision.proposed || "(empty)"}</pre>
                            </div>
                            <div className="hunk-actions">
                              <button
                                onClick={() =>
                                  resolveCollision(collision, "keep_current")
                                }
                              >
                                Keep current
                              </button>
                              <button
                                className="button secondary"
                                title="Replaces a newer overlapping change"
                                onClick={() =>
                                  resolveCollision(collision, "use_proposed")
                                }
                              >
                                Use proposed
                              </button>
                            </div>
                          </div>
                        ) : disposition === "already_present" ? (
                          <p>
                            The proposed change is already present in the
                            current document.
                          </p>
                        ) : disposition === "pending" ? (
                          <div className="hunk-actions">
                            <button onClick={() => decide(hunk, "accepted")}>
                              Accept
                            </button>
                            <button
                              className="button secondary"
                              onClick={() => decide(hunk, "rejected")}
                            >
                              Reject
                            </button>
                            <button
                              className="text-button"
                              onClick={() => decide(hunk, "accepted")}
                            >
                              Restore proposed text
                            </button>
                            <button
                              className="text-button"
                              onClick={() => decide(hunk, "rejected")}
                            >
                              Restore current text
                            </button>
                          </div>
                        ) : null}
                      </section>
                    );
                  })}
                </div>
              ) : null}
              <Suspense
                fallback={<PageLoading label="Opening review editor…" inline />}
              >
                <MergeEditor
                  ref={mergeEditor}
                  ariaLabel="Review proposed MyST changes"
                  value={content}
                  originalValue={comparisonSource}
                  hunks={model.hunks}
                  dispositions={dispositions}
                  onChange={editReviewContent}
                  onResolve={resolveEditorHunks}
                />
              </Suspense>
            </>
          )}
          {completeReview.isError ? (
            <ErrorNotice error={completeReview.error} />
          ) : null}
        </section>
        <aside className="review-navigator" aria-label="Review navigator">
          <p className="eyebrow">Review progress</p>
          <h2>
            {
              model.hunks.filter(
                (hunk) =>
                  (dispositions[hunk.id] ?? hunk.disposition) !== "pending",
              ).length
            }{" "}
            of {model.hunks.length} changes reviewed
          </h2>
          <div className="navigator-actions">
            <button
              className="button secondary"
              disabled={currentIndex === 0}
              onClick={() => {
                const hunk = model.hunks[currentIndex - 1];
                if (hunk) focusReviewHunk(hunk.id);
              }}
            >
              Previous change
            </button>
            <button
              className="button secondary"
              disabled={currentIndex >= model.hunks.length - 1}
              onClick={() => {
                const hunk = model.hunks[currentIndex + 1];
                if (hunk) focusReviewHunk(hunk.id);
              }}
            >
              Next change
            </button>
          </div>
          <ol className="navigator-list">
            {model.hunks.map((hunk) => (
              <li key={hunk.id}>
                <a
                  href={`#hunk-${hunk.id}`}
                  onClick={(event) => {
                    event.preventDefault();
                    focusReviewHunk(hunk.id);
                  }}
                >
                  <span>{hunk.summary}</span>
                  <small>
                    {hunk.collisionId && !resolutions[hunk.collisionId]
                      ? "collision"
                      : (dispositions[hunk.id] ?? hunk.disposition)}
                  </small>
                </a>
              </li>
            ))}
          </ol>
          <button
            disabled={
              unresolved ||
              dirtyReview ||
              saveState !== "saved" ||
              completeReview.isPending
            }
            onClick={() => completeReview.mutate(noChanges)}
          >
            {noChanges ? "Finish review without changes" : "Publish"}
          </button>
          {unresolved ? (
            <small>
              Review every change and resolve every collision to finish.
            </small>
          ) : null}
        </aside>
      </div>
    </main>
  );
}

export { WorkingDocumentEditor as DocumentEdit } from "./WorkingDrafts.js";
