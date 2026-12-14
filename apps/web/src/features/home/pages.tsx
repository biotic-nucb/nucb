import { OwnershipInvitations } from "../documents/DocumentOwners.js";
import { useEffect, useState, type ReactNode } from "react";
import {
  Link,
  Navigate,
  NavLink,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { Admonition, AdmonitionKind } from "myst-to-react";
import {
  AVAILABLE_DOCUMENT_TYPES,
  type SummaryPage,
  type WorkSummary,
  type PublicationSummary,
  type DiscussionSummary,
} from "@nucb/contracts";
import { api } from "../../lib/api.js";
import { DocumentRow } from "../../components/DocumentRow.js";
import { RecordActionIcon } from "../../components/RecordActionIcon.js";
import { CommentCard } from "../../components/CommentCard.js";
import { RecordTime as SummaryTime } from "../../components/RecordMetadata.js";
import {
  readLocalState,
  setLocalState,
  type DocumentListSectionId,
} from "../../lib/local-state.js";
import { useAuth } from "../auth/AuthContext.js";
import { DocumentEditMenu } from "../documents/pages.js";
import { PublishAllDrafts } from "../documents/PublishAllDrafts.js";
import {
  PendingCommentRow,
  usePendingComments,
} from "../documents/PendingComments.js";

const collections = [
  { id: "all-documents", label: "All documents" },
  { id: "my-documents", label: "My documents" },
  { id: "recent", label: "Recently changed" },
  ...AVAILABLE_DOCUMENT_TYPES.map((type) => ({
    id: type,
    label: {
      component: "Components",
      definition: "Definitions",
      document_spec: "Style guides",
      component_summary: "Component Summaries",
      protocol: "Protocols",
      guide: "Guides",
    }[type],
  })),
];

function CollectionIcon({ name }: { name: "home" | "work" | "search" }) {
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
      ) : name === "work" ? (
        <>
          <path d="M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7" />
          <path d="m16 3 5 5-10 10-6 1 1-6Z" />
        </>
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
  const location = useLocation();
  const [params] = useSearchParams();
  const currentView =
    location.pathname === "/documents" ? params.get("view") : null;
  return (
    <aside className="collection-navigation">
      <nav aria-label="Collections">
        <NavLink to="/" end>
          <CollectionIcon name="home" />
          Home
        </NavLink>
        <NavLink to="/work">
          <CollectionIcon name="work" />
          Your work
        </NavLink>
        <p className="eyebrow">Documents</p>
        {collections.slice(1, 3).map((c) => (
          <Link
            key={c.id}
            to={`/documents?view=${c.id}`}
            aria-current={currentView === c.id ? "page" : undefined}
          >
            {c.label}
          </Link>
        ))}
        <p className="eyebrow">All docs. by type</p>
        {collections.slice(3).map((c) => (
          <Link
            key={c.id}
            to={`/documents?view=${c.id}`}
            aria-current={currentView === c.id ? "page" : undefined}
          >
            {c.label}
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
  subtitle,
  notice,
}: {
  title: string;
  children: ReactNode;
  search?: boolean;
  subtitle?: string;
  notice?: ReactNode;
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
          <div>
            <h1>{title}</h1>
            {subtitle ? (
              <p className="collection-subtitle">{subtitle}</p>
            ) : null}
          </div>
          <DocumentEditMenu
            label="New document"
            manualEditTo="/documents/new"
            aiAssistedEditTo="/documents/new/ai"
          />
        </div>
        {notice}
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
        <OwnershipInvitations />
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

function WorkRow({
  item,
  full,
  refresh,
}: {
  item: WorkSummary;
  full: boolean;
  refresh: () => unknown;
}) {
  const target = item.targets.length === 1 ? item.targets[0] : undefined;
  const publishedId =
    item.savedEdit?.documentId ??
    (target?.operation === "update" ? target.id : undefined);
  const title = publishedId && target ? target.title : item.title;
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
  return (
    <DocumentRow
      title={title}
      href={publishedId ? `/documents/${publishedId}` : item.href}
      documentType={item.documentType ?? undefined}
      description={title !== item.title ? item.title : undefined}
      badges={[
        {
          label: item.label,
          tone: "draft",
        },
      ]}
      metadata={[
        item.kind === "draft" ? workState(item) : "Last edited",
        <SummaryTime value={item.updatedAt} />,
        "Unpublished",
        item.targets.length > 1 ? `${item.targets.length} documents` : null,
      ]}
      actions={
        <>
          <Link className="record-action" to={item.href}>
            <RecordActionIcon name="edit" />
            Resume editing
          </Link>
          {full ? (
            <button
              className="text-button record-action record-action-delete"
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
              {item.kind === "saved-edits" ? "Discard edits" : "Delete draft"}
            </button>
          ) : null}
        </>
      }
    >
      {full && item.targets.length > 1 ? (
        <ul className="record-list">
          {item.targets.map((target) => (
            <DocumentRow
              key={target.id}
              title={target.title}
              href={
                target.operation === "update"
                  ? `/documents/${target.id}`
                  : item.href
              }
              documentType={target.documentType ?? undefined}
              density="compact"
              metadata={[
                target.operation === "create"
                  ? "New document"
                  : "Draft revision",
              ]}
            />
          ))}
        </ul>
      ) : null}
      {discard.isError ? (
        <p role="alert">
          {discard.error.message} Refresh the list and try again.
        </p>
      ) : null}
    </DocumentRow>
  );
}
export function WorkSection() {
  const query = useSummary<WorkSummary>(
    "/home/work?limit=3&filter=all",
    "work",
    true,
  );
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section aria-labelledby="work-heading" className="home-section">
      <div className="section-heading">
        <h2 id="work-heading">Continue your work</h2>
        {items.length ? (
          <Link to="/work">
            All your work
            <LinkArrow />
          </Link>
        ) : null}
      </div>
      <QueryState query={query} empty="No unfinished work." />
      <ul className="record-list">
        {items.map((item) => (
          <WorkRow
            key={`${item.kind}:${item.id}`}
            item={item}
            full={false}
            refresh={query.refetch}
          />
        ))}
      </ul>
    </section>
  );
}
export function PublicationRows({
  items,
  recent = true,
}: {
  items: PublicationSummary[];
  recent?: boolean;
}) {
  return (
    <ul className="record-list">
      {items.map((item) => (
        <DocumentRow
          key={item.id}
          title={item.title}
          href={`/documents/${item.id}`}
          documentType={item.documentType}
          author={recent ? item.actor : item.owner}
          badges={
            item.hasSavedEdits ? [{ label: "Saved edits", tone: "draft" }] : []
          }
          metadata={
            recent
              ? [
                  item.publishedVersion === 1
                    ? "New document"
                    : "Published revision",
                  <SummaryTime value={item.publishedAt} />,
                  item.contributor
                    ? `Contribution by ${item.contributor}`
                    : null,
                ]
              : [
                  item.pendingRevisionCount
                    ? `${item.pendingRevisionCount} pending ${item.pendingRevisionCount === 1 ? "revision" : "revisions"}`
                    : null,
                  item.openCommentCount
                    ? `${item.openCommentCount} open ${item.openCommentCount === 1 ? "comment" : "comments"}`
                    : null,
                ]
          }
          description={recent ? item.changeSummary : undefined}
          actions={
            <Link
              className="record-action"
              to={`/documents/${item.id}/history`}
            >
              <RecordActionIcon name="history" />
              History
            </Link>
          }
        />
      ))}
    </ul>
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
        {items.length ? (
          <Link to={`/documents?view=recent&scope=${scope}`}>
            View all changes
            <LinkArrow />
          </Link>
        ) : null}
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
      <PublicationRows items={items} />
    </section>
  );
}
export function DiscussionSection() {
  const { user } = useAuth();
  const query = useSummary<DiscussionSummary>(
    "/home/discussions?limit=3",
    "discussions",
  );
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section
      className="home-section discussions-section"
      aria-labelledby="discussions-heading"
    >
      <div className="section-heading">
        <h2 id="discussions-heading">Your discussions</h2>
      </div>
      <QueryState
        query={query}
        empty="No open discussions on your documents or comments."
      />
      <ul className="record-list">
        {items.map((item) => (
          <CommentCard
            key={item.id}
            id={item.id}
            document={{
              title: item.documentTitle,
              href: item.href,
              documentType: item.documentType,
            }}
            author={item.author}
            createdAt={item.createdAt}
            metadata={item.relationship}
            feedback={Boolean(
              user &&
              item.authorId &&
              item.authorId !== user.id &&
              item.relationship === "On your document",
            )}
            body={item.excerpt}
            disposition="open"
            quote=""
            showQuote={false}
            showStatus={false}
            density="compact"
          />
        ))}
      </ul>
      {items.length ? (
        <Link to="/work?view=discussions">
          View all discussions
          <LinkArrow />
        </Link>
      ) : null}
    </section>
  );
}
export function HomePage() {
  return (
    <Shell
      title="Home"
      subtitle="Your work and the latest from the community"
      search
      notice={
        <div className="myst-content">
          <Admonition
            className="home-public-reminder"
            kind={AdmonitionKind.important}
            title="Remember: Nucleus B files are public."
          >
            <p>
              Do not post information that is private or violates any sort of IP
              or confidentiality agreement.
            </p>
          </Admonition>
        </div>
      }
    >
      <WorkSection />
      <div className="home-lower">
        <RecentSection />
        <DiscussionSection />
      </div>
    </Shell>
  );
}
export function WorkPage() {
  const [params] = useSearchParams();
  const view =
    params.get("view") === "discussions"
      ? "discussions"
      : params.get("view") === "in-progress"
        ? "in-progress"
        : "all";
  const showWork = view !== "discussions";
  const showDiscussions = view !== "in-progress";
  const work = useSummary<WorkSummary>(
    "/home/work?limit=30&filter=all&order=recent",
    "work",
    true,
  );
  const drafts = useSummary<WorkSummary>(
    "/home/work?limit=1&filter=drafts",
    "publishable-drafts",
    true,
  );
  const discussions = usePendingComments(showDiscussions);
  const workItems = work.data?.pages.flatMap((page) => page.items) ?? [];
  const entries = [
    ...(showWork
      ? workItems.map((item) => ({
          kind: "work" as const,
          item,
          time: Date.parse(item.updatedAt),
          key: `work:${item.kind}:${item.id}`,
        }))
      : []),
    ...(showDiscussions
      ? discussions.items.map((item) => ({
          kind: "comment" as const,
          item,
          time: Date.parse(item.createdAt),
          key: `comment:${item.id}`,
        }))
      : []),
  ];
  // With two paginated streams, hold older rows until both streams have reached
  // that timestamp. Loading more can then append rows without missing newer activity.
  const boundaries =
    view === "all"
      ? [
          work.hasNextPage && workItems.length
            ? Date.parse(workItems[workItems.length - 1].updatedAt)
            : -Infinity,
          discussions.query.hasNextPage && discussions.items.length
            ? Date.parse(
                discussions.items[discussions.items.length - 1].createdAt,
              )
            : -Infinity,
        ]
      : [];
  const cutoff = Math.max(-Infinity, ...boundaries);
  const visible = entries
    .filter((entry) => entry.time >= cutoff)
    .sort((a, b) => b.time - a.time || a.key.localeCompare(b.key));
  const pending =
    (showWork && work.isPending) ||
    (showDiscussions && discussions.query.isPending);
  const error =
    (showWork && work.isError) ||
    (showDiscussions && discussions.query.isError);
  const hasMore =
    (showWork && work.hasNextPage) ||
    (showDiscussions && discussions.query.hasNextPage);
  const loadingMore =
    work.isFetchingNextPage || discussions.query.isFetchingNextPage;
  const refreshWork = () => Promise.all([work.refetch(), drafts.refetch()]);
  const empty =
    view === "discussions"
      ? "No open discussions on your documents or comments."
      : view === "in-progress"
        ? "No unfinished work."
        : "No edits in progress or open discussions.";
  return (
    <Shell title="Your work">
      <nav className="segmented-control work-tabs" aria-label="Your work views">
        {[
          { id: "all", label: "All", href: "/work" },
          {
            id: "in-progress",
            label: "Edits in progress",
            href: "/work?view=in-progress&filter=all",
          },
          {
            id: "discussions",
            label: "Discussions",
            href: "/work?view=discussions",
          },
        ].map((tab) => (
          <Link
            key={tab.id}
            to={tab.href}
            aria-current={view === tab.id ? "page" : undefined}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      <section
        aria-label={
          view === "all"
            ? "All work"
            : view === "in-progress"
              ? "Edits in progress"
              : "Discussions"
        }
      >
        <PublishAllDrafts
          activeCount={
            drafts.data?.pages[0]?.items.length ??
            workItems.filter((item) => item.kind === "draft").length
          }
          showCount={false}
        >
          {showWork ? <QueryState query={work} empty="" /> : null}
          {showDiscussions ? (
            <QueryState query={discussions.query} empty="" />
          ) : null}
          {showDiscussions && discussions.close.error ? (
            <p role="alert">{discussions.close.error.message}</p>
          ) : null}
          {!pending && !error && !visible.length ? (
            <p className="section-empty">{empty}</p>
          ) : null}
          <ul className="record-list" aria-label="Work items">
            {visible.map((entry) =>
              entry.kind === "work" ? (
                <WorkRow
                  key={entry.key}
                  item={entry.item}
                  full
                  refresh={refreshWork}
                />
              ) : (
                <PendingCommentRow
                  key={entry.key}
                  comment={entry.item}
                  pending={discussions.close.isPending}
                  onClose={discussions.close.mutate}
                />
              ),
            )}
          </ul>
          {hasMore ? (
            <button
              className="button secondary"
              disabled={loadingMore}
              onClick={() => {
                void Promise.all([
                  ...(showWork && work.hasNextPage
                    ? [work.fetchNextPage()]
                    : []),
                  ...(showDiscussions && discussions.query.hasNextPage
                    ? [discussions.query.fetchNextPage()]
                    : []),
                ]);
              }}
            >
              {loadingMore
                ? "Loading…"
                : view === "discussions"
                  ? "Load more comments"
                  : view === "in-progress"
                    ? "Load more work"
                    : "Load more activity"}
            </button>
          ) : null}
        </PublishAllDrafts>
      </section>
    </Shell>
  );
}
function legacyDestination(section: string | undefined) {
  if (section === "my-drafts") return "/work?view=in-progress&filter=drafts";
  if (section === "saved-edits")
    return "/work?view=in-progress&filter=saved-edits";
  if (section === "pending-comments") return "/work?view=discussions";
  return null;
}
export function DocumentList() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const stored = readLocalState().documentLibrary?.activeSection;
  const explicit = params.has("view") || params.has("q");
  const selection = params.get("view") ?? (explicit ? "all-documents" : stored);
  const migrated = legacyDestination(selection);
  const selected =
    collections.find((c) => c.id === selection) ?? collections[0];
  const recent = selected.id === "recent";
  const scope =
    selected.id === "my-documents" || (recent && params.get("scope") === "mine")
      ? "mine"
      : "all";
  const q = params.get("q") ?? "";
  const type = AVAILABLE_DOCUMENT_TYPES.find((t) => t === selected.id);
  const query = useSummary<PublicationSummary>(
    `/home/publications?limit=30&order=${recent ? "recent" : "library"}&scope=${scope}&q=${encodeURIComponent(q)}${type ? `&type=${type}` : ""}`,
    "library",
  );
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  useEffect(() => {
    if (!migrated)
      setLocalState("documentLibrary", {
        activeSection: selected.id as DocumentListSectionId,
      });
  }, [selected.id, migrated]);
  if (migrated) return <Navigate replace to={migrated} />;
  if (!params.has("view")) {
    const next = new URLSearchParams(location.search);
    next.set("view", selected.id);
    return <Navigate replace to={`/documents?${next}`} />;
  }
  return (
    <Shell title={selected.label}>
      <div className="home-search">
        <label className="search-field">
          <CollectionIcon name="search" />
          <span className="sr-only">Search documents</span>
          <input
            type="search"
            maxLength={300}
            value={q}
            placeholder="Search documents"
            onChange={(e) => {
              const next = new URLSearchParams(params);
              if (e.target.value) next.set("q", e.target.value);
              else next.delete("q");
              setParams(next, { replace: true });
            }}
          />
        </label>
        {q ? (
          <button
            className="secondary"
            onClick={() => {
              const next = new URLSearchParams(params);
              next.delete("q");
              setParams(next);
            }}
          >
            Clear search
          </button>
        ) : null}
      </div>
      {recent ? (
        <label className="comment-filter">
          Published changes{" "}
          <select
            value={scope}
            onChange={(e) => {
              const next = new URLSearchParams(params);
              next.set("scope", e.target.value);
              setParams(next);
            }}
          >
            <option value="all">All documents</option>
            <option value="mine">My documents</option>
          </select>
        </label>
      ) : null}
      <QueryState
        query={query}
        empty={
          q
            ? `No documents match “${q}”. Edit or clear your search.`
            : recent && scope === "mine"
              ? "No published changes in this collection."
              : "No published documents yet."
        }
      />
      <PublicationRows items={items} recent={recent} />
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
