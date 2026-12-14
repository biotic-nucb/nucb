import { InfoActionsPanel } from "../../components/InfoActionsPanel.js";
import { DocumentBackNavigation } from "../../components/DocumentNavigation.js";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import type {
  DocumentData,
  DocumentRevisionData,
  RevisionSummaryData,
} from "@nucb/contracts";
import { api, ApiError } from "../../lib/api.js";
import { useAuth } from "../auth/AuthContext.js";

const Preview = lazy(() =>
  import("../../components/MystDocumentEditor.js").then((module) => ({
    default: module.MystPreview,
  })),
);

export type Comparison = {
  from: number;
  to: number;
  title: { previous: string; next: string; changed: boolean };
  lines: Array<{
    kind: "context" | "addition" | "deletion";
    value: string;
    oldLine: number | null;
    newLine: number | null;
  }>;
};

export function SourceComparison({
  comparison,
  reverse = false,
}: {
  comparison: Comparison;
  reverse?: boolean;
}) {
  const title = reverse
    ? {
        ...comparison.title,
        previous: comparison.title.next,
        next: comparison.title.previous,
      }
    : comparison.title;
  return (
    <>
      {title.changed ? (
        <p>
          <strong>Title:</strong> {title.previous} → {title.next}
        </p>
      ) : null}
      <div className="unified-diff" aria-label="Source comparison">
        {comparison.lines.map((original, index) => {
          const line = reverse
            ? {
                ...original,
                kind:
                  original.kind === "addition"
                    ? "deletion"
                    : original.kind === "deletion"
                      ? "addition"
                      : "context",
                oldLine: original.newLine,
                newLine: original.oldLine,
              }
            : original;
          return (
            <div className={`diff-line ${line.kind}`} key={index}>
              <span>{line.oldLine ?? ""}</span>
              <span>{line.newLine ?? ""}</span>
              <b>
                {line.kind === "addition"
                  ? "+"
                  : line.kind === "deletion"
                    ? "−"
                    : " "}
              </b>
              <code>{line.value}</code>
            </div>
          );
        })}
      </div>
    </>
  );
}

export function RevertProvenance({
  id,
  revision,
}: {
  id: string;
  revision: Pick<RevisionSummaryData, "revertedToRevision" | "revertReason">;
}) {
  return revision.revertedToRevision ? (
    <small>
      Revert ·{" "}
      <Link to={`/documents/${id}/revisions/${revision.revertedToRevision}`}>
        Restored revision {revision.revertedToRevision}
      </Link>
      {revision.revertReason ? (
        <span> · Reason: {revision.revertReason}</span>
      ) : null}
    </small>
  ) : null;
}

function useRevision(review = false) {
  const { id = "", revision = "" } = useParams();
  const { user } = useAuth();
  const session = useRef(crypto.randomUUID()).current;
  const valid =
    /^[1-9]\d*$/.test(revision) && Number.isSafeInteger(Number(revision));
  const query = useQuery({
    queryKey: [
      "document-revision",
      id,
      revision,
      user?.id,
      review ? session : "view",
    ],
    queryFn: () =>
      api<DocumentRevisionData>(`/documents/${id}/revisions/${revision}`),
    enabled: valid,
    refetchOnMount: "always",
    refetchOnWindowFocus: !review,
    retry: false,
  });
  return { id, revision: Number(revision), valid, query };
}

export function DocumentRevisionView() {
  const { id, revision, valid, query } = useRevision();
  const location = useLocation();
  const historySearch =
    new URLSearchParams(location.search).get("history") ?? "";
  const historyTo = `/documents/${id}/history${historySearch.startsWith("?") ? historySearch : ""}`;
  const data = query.data;
  return (
    <main id="main-content" className="page-shell">
      <DocumentBackNavigation to={historyTo}>
        ← Revision history
      </DocumentBackNavigation>
      {!valid ? (
        <p role="alert">Revision not found.</p>
      ) : query.isError ? (
        <p className="notice error" role="alert">
          {query.error.message}
        </p>
      ) : !data ? (
        <p role="status">Loading revision…</p>
      ) : (
        <>
          <header className="document-identity-row">
            <div className="document-identity-copy">
              <div className="document-title-row">
                <h1>{data.title}</h1>
              </div>
              <p className="document-header-metadata">
                <time dateTime={data.createdAt}>
                  {new Date(data.createdAt).toLocaleString()}
                </time>{" "}
                · {data.createdBy}
              </p>
              {data.changeSummary ? (
                <p className="document-header-metadata">{data.changeSummary}</p>
              ) : null}
              <RevertProvenance id={id} revision={data} />
            </div>
          </header>
          <InfoActionsPanel
            className="revision-banner"
            label="Revision information"
            actionsLabel="Revision navigation"
            actionsRole="navigation"
            actionsAlign="end"
            actions={
              <>
                {revision > 1 ? (
                  <Link
                    className="button secondary"
                    to={`/documents/${id}/revisions/${revision - 1}${location.search}`}
                  >
                    Prev
                  </Link>
                ) : (
                  <button disabled>Prev</button>
                )}
                {revision < data.currentRevision ? (
                  <Link
                    className="button secondary"
                    to={`/documents/${id}/revisions/${revision + 1}${location.search}`}
                  >
                    Next
                  </Link>
                ) : (
                  <button disabled>Next</button>
                )}
                {data.canRevert &&
                revision < data.currentRevision &&
                !data.matchesCurrent ? (
                  <Link
                    className="button"
                    to={`/documents/${id}/revisions/${revision}/revert`}
                  >
                    Revert to this version
                  </Link>
                ) : null}
              </>
            }
          >
            <strong>Viewing revision {revision} · Read-only</strong>
            <span>
              {revision === data.currentRevision
                ? "Current revision"
                : "Historical revision"}
            </span>
            {data.matchesCurrent && revision < data.currentRevision ? (
              <span>This revision already matches the current document.</span>
            ) : null}
          </InfoActionsPanel>
          <article className="card document-body">
            <Suspense fallback={<p>Rendering document…</p>}>
              <Preview key={`${id}:${revision}`} value={data.contentMyst} />
            </Suspense>
          </article>
        </>
      )}
    </main>
  );
}

export function DocumentRevert() {
  const { id, revision, valid, query } = useRevision(true);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const submitting = useRef(false);
  const data = query.data;
  const comparison = useQuery({
    queryKey: ["compare", id, revision, data?.currentRevision],
    enabled: Boolean(
      data && revision < data.currentRevision && !data.matchesCurrent,
    ),
    queryFn: () =>
      api<Comparison>(
        `/documents/${id}/compare?from=${revision}&to=${data!.currentRevision}`,
      ),
    retry: false,
  });
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const revert = useMutation({
    retry: false,
    mutationFn: () =>
      api<DocumentData>(`/documents/${id}/restore`, {
        method: "POST",
        body: JSON.stringify({
          revision,
          baseRevision: data!.currentRevision,
          reason,
        }),
      }),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        predicate: (entry) =>
          [
            "document",
            "documents",
            "revisions",
            "compare",
            "document-revision",
            "home",
            "public-document-metadata",
            "comments",
          ].includes(String(entry.queryKey[0])),
      });
      navigate(`/documents/${id}`, {
        state: {
          notice: `Reverted to revision ${revision} as revision ${saved.currentVersion}.`,
        },
      });
    },
    onError: async (error) => {
      setMessage(
        error instanceof ApiError && error.body?.code === "DOCUMENT_ADVANCED"
          ? "The document changed. Review the updated comparison and confirm again."
          : "Publication was not confirmed. Current revision and history have been refreshed; review them before trying again.",
      );
      await Promise.all([
        query.refetch(),
        queryClient.invalidateQueries({ queryKey: ["revisions", id] }),
      ]);
    },
    onSettled: () => {
      submitting.current = false;
    },
  });
  const ready =
    valid &&
    data?.canRevert &&
    !data.matchesCurrent &&
    revision < data.currentRevision &&
    comparison.isSuccess &&
    !comparison.isFetching &&
    !query.isFetching &&
    !query.isError &&
    !revert.isPending;
  const cancelTo = `/documents/${id}/revisions/${revision}`;
  return (
    <main
      id="main-content"
      className="page-shell revert-review"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !revert.isPending) navigate(cancelTo);
      }}
    >
      <h1 ref={heading} tabIndex={-1}>
        Revert to revision {revision}
      </h1>
      {!valid ? (
        <p role="alert">Revision not found.</p>
      ) : query.isError ? (
        <p role="alert">{query.error.message}</p>
      ) : !data ? (
        <p role="status">Loading revision…</p>
      ) : (
        <>
          <p>
            Revision {revision} · {new Date(data.createdAt).toLocaleString()} ·{" "}
            {data.createdBy}
          </p>
          <p>
            This will publish the contents of revision {revision} as a new
            revision. All existing revisions will remain in history.
          </p>
          <p>
            Replacing current revision {data.currentRevision}. Ownership and
            document type stay the same.
          </p>
          {!data.canRevert ? (
            <p role="alert">Only document owners may revert.</p>
          ) : null}
          {data.matchesCurrent ? (
            <p role="status">
              This revision already matches the current document.
            </p>
          ) : null}
          {comparison.isFetching ? (
            <p role="status">Loading comparison…</p>
          ) : null}
          {comparison.isError ? (
            <p role="alert">{comparison.error.message}</p>
          ) : null}
          {comparison.data ? (
            <section
              className="card comparison-panel"
              aria-label="Proposed revert changes"
            >
              <h2>
                Revision {data.currentRevision} → {revision}
              </h2>
              <SourceComparison comparison={comparison.data} reverse />
            </section>
          ) : null}
        </>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && !submitting.current) {
            submitting.current = true;
            setMessage("");
            revert.mutate();
          }
        }}
      >
        <label>
          Reason (optional)
          <textarea
            maxLength={500}
            value={reason}
            disabled={revert.isPending}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        {message ? (
          <p className="notice" role="alert">
            {message}
          </p>
        ) : null}
        {revert.isError ? (
          <p className="notice error" role="alert">
            {revert.error.message}
          </p>
        ) : null}
        <div className="form-actions">
          <button disabled={!ready}>
            {revert.isPending ? "Reverting…" : `Revert to revision ${revision}`}
          </button>
          <button
            className="secondary"
            type="button"
            disabled={revert.isPending}
            onClick={() => navigate(cancelTo)}
          >
            Cancel
          </button>
        </div>
      </form>
    </main>
  );
}
