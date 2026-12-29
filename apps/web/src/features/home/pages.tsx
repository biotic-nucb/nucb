import { useRef, useState, type ReactNode } from "react";
import {
  Link,
  Navigate,
  NavLink,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  DOCUMENT_TYPES,
  DOCUMENT_TYPE_LABELS,
  type DocumentTypeData,
  type SummaryPage,
  type WorkSummary,
  type PublicationSummary,
  type DiscussionSummary,
} from "@nucb/contracts";
import { api } from "../../lib/api.js";
import { RecordActionIcon } from "../../components/RecordActionIcon.js";
import {
  CommentRow,
  CommentTable,
  commentSortValues,
} from "../../components/CommentTable.js";
import { RecordTime as SummaryTime } from "../../components/RecordMetadata.js";
import { useAuth } from "../auth/AuthContext.js";
import { DocumentEditMenu } from "../documents/pages.js";
import { PublishAllDrafts } from "../documents/PublishAllDrafts.js";
import {
  DocumentTable,
  DocumentTableFrame,
  DocumentTableRow,
  documentSortValues,
} from "./DocumentTable.js";

const documentViews = [
  { id: "all-documents", label: "All documents", href: "/documents" },
  {
    id: "my-documents",
    label: "My documents",
    href: "/documents?view=my-documents",
  },
  { id: "recent", label: "Recently changed", href: "/documents?view=recent" },
];

type DocumentFilters = {
  mine: boolean;
  recent: boolean;
  type: DocumentTypeData | "";
};

function readDocumentFilters(params: URLSearchParams): DocumentFilters {
  const view = params.get("view");
  const type = params.get("type") ?? view;
  return {
    mine: view === "my-documents" || params.get("scope") === "mine",
    recent: view === "recent",
    type: DOCUMENT_TYPES.find((value) => value === type) ?? "",
  };
}

function CollectionIcon({ name }: { name: "home" | "search" | "filters" }) {
  return (
    <svg
      className="collection-icon"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === "home" ? (
        <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-8H9v8H4a1 1 0 0 1-1-1Z" />
      ) : name === "filters" ? (
        <path d="M4 6h4m4 0h8M8 3v6M4 12h10m4 0h2m-6-3v6M4 18h6m4 0h6m-10-3v6" />
      ) : (
        <>
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="m16 16 5 5" />
        </>
      )}
    </svg>
  );
}

function LinkArrow() {
  return <span aria-hidden="true"> →</span>;
}

function Navigation() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const { mine, recent } = readDocumentFilters(params);
  const currentView = recent
    ? "recent"
    : mine
      ? "my-documents"
      : "all-documents";
  return (
    <aside className="collection-navigation">
      <nav aria-label="Collections">
        <NavLink to="/" end>
          <CollectionIcon name="home" />
          Home
        </NavLink>
        <p className="eyebrow">Documents</p>
        {documentViews.map(({ id, label, href }) => (
          <Link
            key={id}
            to={href}
            aria-current={
              pathname === "/documents" && currentView === id
                ? "page"
                : undefined
            }
          >
            {label}
          </Link>
        ))}
      </nav>
    </aside>
  );
}
function Shell({
  title,
  children,
  search = false,
}: {
  title: string;
  children: ReactNode;
  search?: boolean;
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="page-shell collection-shell"
    >
      <Navigation />
      <div className="collection-content">
        <div className="page-heading split-heading collection-heading">
          <h1>{title}</h1>
          <DocumentEditMenu
            label="New document"
            manualEditTo="/documents/new"
            aiAssistedEditTo="/documents/new/ai"
          />
        </div>
        {search ? (
          <form
            className="home-search"
            onSubmit={(event) => {
              event.preventDefault();
              navigate(
                `/documents?view=all-documents&q=${encodeURIComponent(query)}`,
              );
            }}
          >
            <label className="search-field">
              <CollectionIcon name="search" />
              <span className="sr-only">Search documents</span>
              <input
                type="search"
                maxLength={300}
                placeholder="Search documents"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <button className="collection-search-submit" aria-label="Search">
              <LinkArrow />
            </button>
          </form>
        ) : null}
        {children}
      </div>
    </main>
  );
}
function useSummary<T>(path: string, personalKey: string, poll = false) {
  const { user } = useAuth();
  return useInfiniteQuery({
    queryKey: ["home", personalKey, user?.id, path],
    queryFn: ({ pageParam, signal }) =>
      api<SummaryPage<T>>(
        `${path}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`,
        { signal },
      ),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: poll ? 5000 : false,
  });
}
function QueryState({
  query,
  empty,
}: {
  query: {
    isPending: boolean;
    isError: boolean;
    error: Error | null;
    data?: { pages: { items: unknown[] }[] };
    refetch: () => unknown;
  };
  empty: string;
}) {
  return (
    <>
      {query.isPending ? <p role="status">Loading…</p> : null}
      {query.isError ? (
        <div role="alert" className="notice error">
          <p>Couldn’t load this section. {query.error?.message}</p>
          <button className="secondary" onClick={() => void query.refetch()}>
            Try again
          </button>
        </div>
      ) : null}
      {empty &&
      !query.isPending &&
      !query.isError &&
      query.data?.pages.every((p) => p.items.length === 0) ? (
        <p className="section-empty">{empty}</p>
      ) : null}
    </>
  );
}
const states: Record<string, string> = {
  drafting: "In progress",
  awaiting_review: "Draft updated",
  changes_requested: "Draft updated",
  saved: "Saved",
  approved: "Approved",
};
function workState(item: WorkSummary) {
  if (
    !item.reviewStatus ||
    ((item.reviewStatus === "awaiting_review" ||
      item.reviewStatus === "approved") &&
      !item.reviewable)
  )
    return "Draft started";
  return states[item.reviewStatus] ?? "Open draft for current status";
}

function WorkDetailRow({ children }: { children: ReactNode }) {
  return (
    <tr>
      <td colSpan={6} className="document-table-detail-cell">
        {children}
      </td>
    </tr>
  );
}

function workDocument(item: WorkSummary) {
  const target = item.targets.length === 1 ? item.targets[0] : undefined;
  const publishedId =
    item.savedEdit?.documentId ??
    (target?.operation === "update" ? target.id : undefined);
  return {
    title: publishedId && target ? target.title : item.title,
    href: publishedId ? `/documents/${publishedId}` : item.href,
    type: item.documentType ?? target?.documentType,
    publication: item.savedEdit?.publication ?? target?.publication,
  };
}

function workTableEntry(
  item: WorkSummary,
  key: string,
  refresh: () => unknown,
) {
  const document = workDocument(item);
  return {
    key,
    values: documentSortValues(document, item.updatedAt),
    content: <WorkRow item={item} document={document} refresh={refresh} />,
  };
}

function WorkRow({
  item,
  document,
  refresh,
}: {
  item: WorkSummary;
  document: ReturnType<typeof workDocument>;
  refresh: () => unknown;
}) {
  const { title } = document;
  const discard = useMutation({
    mutationFn: () =>
      item.savedEdit
        ? api(`/documents/${item.savedEdit.documentId}/saved-edits`, {
            method: "DELETE",
            body: JSON.stringify({
              savedEditId: item.savedEdit.id,
              rowVersion: item.savedEdit.rowVersion,
            }),
          })
        : api(`/editorial-drafts/${item.id}/preview/discard`, {
            method: "POST",
          }),
    onSuccess: () => {
      void refresh();
    },
    onError: () => {
      void refresh();
    },
  });
  const discardLabel =
    item.kind === "saved-edits" ? "Discard edits" : "Delete draft";
  const status = item.kind === "draft" ? workState(item) : "Last edited";
  return (
    <>
      <DocumentTableRow
        {...document}
        titleDetail={title !== item.title ? item.title : undefined}
        activity={
          <div className="document-table-work-activity">
            <Link
              className="record-badge"
              data-tone="draft"
              to={item.href}
              aria-label="Resume editing"
              title={`Resume editing: ${item.label}`}
            >
              {item.label}
            </Link>
            <span className="document-table-work-update" title={status}>
              <span>{title !== item.title ? item.title : status}</span>
              {" · "}
              <SummaryTime value={item.updatedAt} />
              {item.targets.length > 1
                ? ` · ${item.targets.length} documents`
                : null}
            </span>
            <button
              className="document-table-discard"
              type="button"
              aria-label={discardLabel}
              title={discardLabel}
              disabled={discard.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    "Discard this unfinished work? This cannot be undone.",
                  )
                )
                  discard.mutate();
              }}
            >
              <RecordActionIcon name="delete" />
            </button>
          </div>
        }
      />
      {item.targets.length > 1
        ? item.targets.map((target) => (
            <DocumentTableRow
              key={target.id}
              title={target.title}
              href={
                target.operation === "update"
                  ? `/documents/${target.id}`
                  : item.href
              }
              type={target.documentType}
              publication={target.publication}
              activity={
                target.operation === "create"
                  ? "New document"
                  : "Draft revision"
              }
              nested
            />
          ))
        : null}
      {discard.isError ? (
        <WorkDetailRow>
          <p role="alert">
            {discard.error.message} Refresh the list and try again.
          </p>
        </WorkDetailRow>
      ) : null}
    </>
  );
}

export function WorkSection() {
  const query = useSummary<WorkSummary>(
    "/home/work?limit=3&filter=all&order=recent",
    "work",
    true,
  );
  const drafts = useSummary<WorkSummary>(
    "/home/work?limit=1&filter=drafts",
    "publishable-drafts",
    true,
  );
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const hasDrafts = drafts.data
    ? drafts.data.pages.some((page) => page.items.length > 0)
    : items.some((item) => item.kind === "draft");
  const refresh = () => Promise.all([query.refetch(), drafts.refetch()]);
  return (
    <section aria-labelledby="work-heading" className="home-section">
      <PublishAllDrafts
        hasDrafts={hasDrafts}
        heading={<h2 id="work-heading">Continue your work</h2>}
      >
        <QueryState query={query} empty="No unfinished work." />
        {items.length ? (
          <DocumentTableFrame
            label="Work items"
            activity
            rows={items.map((item) =>
              workTableEntry(item, `${item.kind}:${item.id}`, refresh),
            )}
          />
        ) : null}
        {query.hasNextPage ? (
          <button
            className="secondary"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? "Loading…" : "Load more work"}
          </button>
        ) : null}
      </PublishAllDrafts>
    </section>
  );
}

export function RecentSection() {
  const [params, setParams] = useSearchParams();
  const scope = params.get("recentScope") === "mine" ? "mine" : "all";
  const query = useSummary<PublicationSummary>(
    `/home/publications?limit=5&scope=${scope}`,
    "publications",
  );
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section className="home-section" aria-labelledby="recent-heading">
      <div className="section-heading">
        <h2 id="recent-heading">Recently changed</h2>
      </div>
      <div
        className="segmented-control collection-scope-tabs"
        role="group"
        aria-label="Published changes"
      >
        {[
          ["all", "All documents"],
          ["mine", "My documents"],
        ].map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={scope === value}
            onClick={() => {
              const next = new URLSearchParams(params);
              next.set("recentScope", value);
              setParams(next);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <QueryState
        query={query}
        empty={
          scope === "mine"
            ? "No published changes in this collection."
            : "No published documents yet."
        }
      />
      <DocumentTable items={items} alignWithWork />
    </section>
  );
}
export function DiscussionSection() {
  const queryClient = useQueryClient();
  const query = useSummary<DiscussionSummary>(
    "/home/discussions?limit=3",
    "discussions",
    true,
  );
  const close = useMutation({
    mutationFn: ({
      documentId,
      id,
      rowVersion,
    }: {
      documentId: string;
      id: string;
      rowVersion: number;
    }) =>
      api(`/documents/${documentId}/comments/${id}/close`, {
        method: "POST",
        body: JSON.stringify({ rowVersion }),
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["home", "discussions"] }),
        queryClient.invalidateQueries({ queryKey: ["comments"] }),
        queryClient.invalidateQueries({ queryKey: ["documents"] }),
      ]);
    },
  });
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section className="home-section" aria-labelledby="discussions-heading">
      <div className="section-heading">
        <h2 id="discussions-heading">Your discussions</h2>
      </div>
      <QueryState
        query={query}
        empty="No open discussions on your documents or comments."
      />
      {close.error ? <p role="alert">{close.error.message}</p> : null}
      {items.length ? (
        <CommentTable
          label="Your discussions"
          rows={items.map((item) => {
            const {
              id,
              documentId,
              documentTitle,
              href,
              author,
              createdAt,
              excerpt,
              close: closeDetails,
            } = item;
            return {
              key: id,
              values: commentSortValues({
                documentTitle,
                author,
                createdAt,
                body: excerpt,
              }),
              content: (
                <CommentRow
                  id={id}
                  document={{ title: documentTitle, href }}
                  author={author}
                  createdAt={createdAt}
                  body={excerpt}
                  actions={
                    closeDetails ? (
                      <button
                        type="button"
                        className="text-button record-action"
                        disabled={close.isPending}
                        onClick={() =>
                          close.mutate({
                            id,
                            documentId,
                            rowVersion: closeDetails.rowVersion,
                          })
                        }
                      >
                        <RecordActionIcon name="close" />
                        Close
                      </button>
                    ) : null
                  }
                />
              ),
            };
          })}
        />
      ) : null}
      {query.hasNextPage ? (
        <button
          className="secondary"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? "Loading…" : "Load more comments"}
        </button>
      ) : null}
    </section>
  );
}
export function HomePage() {
  return (
    <Shell title="Home" search>
      <RecentSection />
      <WorkSection />
      <DiscussionSection />
    </Shell>
  );
}
export function DocumentList() {
  const [params, setParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState<boolean | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const { mine, recent, type } = readDocumentFilters(params);
  const hasFilters = mine || recent || Boolean(type);
  const expanded = filtersOpen ?? hasFilters;
  const q = params.get("q") ?? "";
  const query = useSummary<PublicationSummary>(
    `/home/publications?limit=30&order=${recent ? "recent" : "library"}&scope=${mine ? "mine" : "all"}&q=${encodeURIComponent(q)}${type ? `&type=${type}` : ""}`,
    "library",
  );
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const view = params.get("view");
  if (view && ["my-drafts", "saved-edits", "pending-comments"].includes(view))
    return <Navigate replace to="/" />;

  function setFilters({
    mine: nextMine = mine,
    recent: nextRecent = recent,
    type: nextType = type,
  }: Partial<DocumentFilters>) {
    const next = new URLSearchParams(params);
    if (nextRecent) next.set("view", "recent");
    else if (nextMine) next.set("view", "my-documents");
    else next.delete("view");
    if (nextRecent && nextMine) next.set("scope", "mine");
    else next.delete("scope");
    if (nextType) next.set("type", nextType);
    else next.delete("type");
    setFiltersOpen(true);
    setParams(next);
  }

  function setSearch(value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set("q", value);
    else next.delete("q");
    setParams(next, { replace: true });
  }

  return (
    <Shell title="Documents">
      <div className="document-search" role="search" aria-label="Documents">
        <div className="document-search-row">
          <label className="search-field">
            <CollectionIcon name="search" />
            <span className="sr-only">Search documents</span>
            <input
              ref={searchInput}
              type="search"
              maxLength={300}
              value={q}
              placeholder="Search documents"
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          {q ? (
            <button
              type="button"
              className="document-search-icon"
              aria-label="Clear search"
              title="Clear search"
              onClick={() => {
                setSearch("");
                searchInput.current?.focus();
              }}
            >
              <span aria-hidden="true">×</span>
            </button>
          ) : null}
          <button
            type="button"
            className="document-search-icon"
            aria-label="Search filters"
            title="Search filters"
            aria-expanded={expanded}
            aria-controls="document-search-filters"
            data-active={hasFilters || undefined}
            onClick={() => setFiltersOpen(!expanded)}
          >
            <CollectionIcon name="filters" />
          </button>
        </div>
        <div
          id="document-search-filters"
          className="document-search-filters"
          role="group"
          aria-label="Document filters"
          hidden={!expanded}
        >
          <button
            className="secondary"
            type="button"
            aria-pressed={mine}
            onClick={() => setFilters({ mine: !mine })}
          >
            Mine
          </button>
          <select
            aria-label="By type"
            value={type}
            data-active={type ? true : undefined}
            onChange={(event) => {
              const selectedType = DOCUMENT_TYPES.find(
                (value) => value === event.target.value,
              );
              setFilters({ type: selectedType ?? "" });
            }}
          >
            <option value="">By type</option>
            {DOCUMENT_TYPES.map((value) => (
              <option key={value} value={value}>
                {DOCUMENT_TYPE_LABELS[value]}
              </option>
            ))}
          </select>
          <button
            className="secondary"
            type="button"
            aria-pressed={recent}
            onClick={() => setFilters({ recent: !recent })}
          >
            Recent changes
          </button>
        </div>
      </div>
      <QueryState
        query={query}
        empty={
          q
            ? `No documents match “${q}”. Edit or clear your search.`
            : hasFilters
              ? "No documents match these filters."
              : "No published documents yet."
        }
      />
      <DocumentTable items={items} />
      {query.hasNextPage ? (
        <button
          className="secondary"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          Load more documents
        </button>
      ) : null}
    </Shell>
  );
}
