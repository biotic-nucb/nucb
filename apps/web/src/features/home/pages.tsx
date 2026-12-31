import { useRef, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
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
import { PaginatedResults } from "../../components/PaginatedResults.js";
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

const homePageSize = 10;

type DocumentFilters = {
  mine: boolean;
  recent: boolean;
  type: DocumentTypeData | "";
};

function readDocumentFilters(params: URLSearchParams): DocumentFilters {
  const view = params.get("view");
  const type = params.get("type") ?? view;
  return {
    mine:
      view === "my-documents" ||
      (params.get("scope") ?? params.get("recentScope")) === "mine",
    recent: !view || view === "recent",
    type: DOCUMENT_TYPES.find((value) => value === type) ?? "",
  };
}

function CollectionIcon({ name }: { name: "search" | "filters" }) {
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
      {name === "filters" ? (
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

function usePagedSummary<T>(path: string, personalKey: string, poll = false) {
  const { user } = useAuth();
  const query = useSummary<T>(path, personalKey, poll);
  const collection = JSON.stringify([user?.id, path]);
  const [selection, setSelection] = useState({ collection, index: 0 });
  const pages = query.data?.pages ?? [];
  const lastPage = pages.at(-1);
  const lastIndex = Math.max(
    0,
    pages.length - (lastPage?.items.length === 0 ? 2 : 1),
  );
  const index =
    selection.collection === collection
      ? Math.min(selection.index, lastIndex)
      : 0;

  if (selection.collection !== collection || selection.index !== index) {
    setSelection({ collection, index });
  }

  const canGoNext = index < lastIndex || query.hasNextPage;

  async function nextPage() {
    const nextIndex = index + 1;
    if (nextIndex > lastIndex) {
      const result = await query.fetchNextPage({ cancelRefetch: false });
      if (!result.data?.pages[nextIndex]?.items.length) return;
    }
    setSelection((current) =>
      current.collection === collection && current.index === index
        ? { collection, index: nextIndex }
        : current,
    );
  }

  return {
    items: pages[index]?.items ?? [],
    query,
    retry: query.isFetchNextPageError ? nextPage : query.refetch,
    pagination: {
      page: index + 1,
      canGoNext,
      loadingNext: query.isFetchingNextPage,
      disableNext: index === lastIndex && query.isFetching,
      nextPage,
      previousPage: () => setSelection({ collection, index: index - 1 }),
    },
  };
}

function QueryState({
  query,
  empty,
  retry,
}: {
  query: {
    isPending: boolean;
    isError: boolean;
    error: Error | null;
    data?: { pages: { items: unknown[] }[] };
  };
  empty: string;
  retry: () => unknown;
}) {
  return (
    <>
      {query.isPending ? <p role="status">Loading…</p> : null}
      {query.isError ? (
        <div role="alert" className="notice error">
          <p>Couldn’t load this section. {query.error?.message}</p>
          <button className="secondary" onClick={() => void retry()}>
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
      <td colSpan={7} className="document-table-detail-cell">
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
            {!item.sharedWithYou ? (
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
            ) : null}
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
  const { items, query, retry, pagination } = usePagedSummary<WorkSummary>(
    `/home/work?limit=${homePageSize}&filter=all&order=recent`,
    "work",
    true,
  );
  const drafts = useSummary<WorkSummary>(
    "/home/work?limit=1&filter=drafts&ownedOnly=true",
    "publishable-drafts",
    true,
  );
  const hasDrafts = drafts.data
    ? drafts.data.pages.some((page) => page.items.length > 0)
    : (query.data?.pages.some((page) =>
        page.items.some((item) => item.kind === "draft" && !item.sharedWithYou),
      ) ?? false);
  const refresh = () => Promise.all([query.refetch(), drafts.refetch()]);
  return (
    <section aria-labelledby="work-heading" className="home-section">
      <PublishAllDrafts
        hasDrafts={hasDrafts}
        heading={<h2 id="work-heading">Continue your work</h2>}
      >
        <QueryState query={query} retry={retry} empty="No unfinished work." />
        <PaginatedResults label="Work items" pagination={pagination}>
          {items.length ? (
            <DocumentTableFrame
              label="Work items"
              activity
              rows={items.map((item) =>
                workTableEntry(item, `${item.kind}:${item.id}`, refresh),
              )}
            />
          ) : null}
        </PaginatedResults>
      </PublishAllDrafts>
    </section>
  );
}

export function DiscussionSection() {
  const queryClient = useQueryClient();
  const { items, query, retry, pagination } =
    usePagedSummary<DiscussionSummary>(
      `/home/discussions?limit=${homePageSize}`,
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
  return (
    <section className="home-section" aria-labelledby="discussions-heading">
      <div className="section-heading">
        <h2 id="discussions-heading">Your discussions</h2>
      </div>
      <QueryState
        query={query}
        retry={retry}
        empty="No open discussions on your documents or comments."
      />
      {close.error ? <p role="alert">{close.error.message}</p> : null}
      <PaginatedResults label="Your discussions" pagination={pagination}>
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
      </PaginatedResults>
    </section>
  );
}
export function HomePage() {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="page-shell collection-shell"
    >
      <div className="page-heading split-heading collection-heading">
        <h1>Home</h1>
        <DocumentEditMenu
          label="New document"
          manualEditTo="/documents/new"
          aiAssistedEditTo="/documents/new/ai"
        />
      </div>
      <DocumentSearch />
      <WorkSection />
      <DiscussionSection />
    </main>
  );
}

export function DocumentSearchRedirect() {
  const { search, hash } = useLocation();
  const params = new URLSearchParams(search);
  const view = params.get("view");
  if (view && ["my-drafts", "saved-edits", "pending-comments"].includes(view))
    return <Navigate replace to="/" />;

  // Older search links with filters defaulted to library order.
  if (!view && ["q", "type", "scope"].some((key) => params.has(key))) {
    params.set("view", "all-documents");
  }
  return (
    <Navigate replace to={{ pathname: "/", search: params.toString(), hash }} />
  );
}

function DocumentSearch() {
  const [params, setParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState<boolean | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const { mine, recent, type } = readDocumentFilters(params);
  const hasFilters = mine || Boolean(type);
  const expanded =
    filtersOpen ?? (hasFilters || params.get("view") === "recent");
  const q = params.get("q") ?? "";
  const { items, query, retry, pagination } =
    usePagedSummary<PublicationSummary>(
      `/home/publications?limit=${homePageSize}&order=${recent ? "recent" : "library"}&scope=${mine ? "mine" : "all"}&q=${encodeURIComponent(q)}${type ? `&type=${type}` : ""}`,
      "publications",
    );

  function setFilters({
    mine: nextMine = mine,
    recent: nextRecent = recent,
    type: nextType = type,
  }: Partial<DocumentFilters>) {
    const next = new URLSearchParams(params);
    if (nextRecent) next.delete("view");
    else next.set("view", "all-documents");
    if (nextMine) next.set("scope", "mine");
    else next.delete("scope");
    next.delete("recentScope");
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
    <>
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
            Recently changed
          </button>
        </div>
      </div>
      <section
        className="home-section"
        aria-labelledby="search-results-heading"
      >
        <div className="section-heading">
          <h2 id="search-results-heading">Search results</h2>
        </div>
        <QueryState
          query={query}
          retry={retry}
          empty={
            q
              ? `No documents match “${q}”. Edit or clear your search.`
              : hasFilters
                ? "No documents match these filters."
                : "No published documents yet."
          }
        />
        <PaginatedResults label="Documents" pagination={pagination}>
          <DocumentTable items={items} alignWithWork />
        </PaginatedResults>
      </section>
    </>
  );
}
