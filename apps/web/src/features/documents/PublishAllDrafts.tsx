import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type {
  SummaryPage,
  WorkSummary,
  DraftPreviewData,
} from "@nucb/contracts";
import { api } from "../../lib/api.js";

type PublicationResult = {
  proposals: Array<{
    autoAccepted: boolean;
    autoAcceptError: string | null;
  }>;
};

type BulkPublicationResult = {
  total: number;
  published: number;
  issues: Array<{ draftGuid: string; subject: string; message: string }>;
};

export async function publishAllDrafts(
  onProgress: (completed: number, total: number) => void,
): Promise<BulkPublicationResult> {
  // Read the full collection at click time, independent of library filters.
  const drafts = new Map<string, { draftGuid: string; subject: string }>();
  let cursor: string | null = null;
  do {
    const page: SummaryPage<WorkSummary> = await api(
      `/home/work?limit=100&filter=drafts${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    );
    for (const draft of page.items)
      drafts.set(draft.id, { draftGuid: draft.id, subject: draft.title });
    cursor = page.nextCursor;
  } while (cursor);
  const result: BulkPublicationResult = {
    total: drafts.size,
    published: 0,
    issues: [],
  };
  let completed = 0;
  onProgress(0, drafts.size);
  for (const draft of drafts.values()) {
    try {
      const preview = await api<DraftPreviewData>(
        `/editorial-drafts/${draft.draftGuid}/preview`,
      );
      let reason: string | undefined;
      if (preview.readOnly)
        reason = "This draft is no longer available for publishing.";
      else if (preview.agentRevising)
        reason = "Your AI-agent is still revising this draft.";
      else if (preview.acceptAction !== "publish")
        reason = "Changes to another owner's document need individual review.";
      else if (
        preview.documents.some((document) => document.commentConflicts.length)
      )
        reason =
          "Choose comment wording in the draft preview before publishing.";
      else if (
        preview.documents.some((document) =>
          document.comments.some((comment) => comment.disposition === "open"),
        )
      )
        reason = "Review the open comments before publishing this draft.";
      else if (preview.documents.length === 0)
        reason = "This draft has no documents ready to publish.";
      if (reason) {
        result.issues.push({ ...draft, message: reason });
      } else {
        const accepted = await api<PublicationResult>(
          `/editorial-drafts/${draft.draftGuid}/preview/accept`,
          {
            method: "POST",
            body: JSON.stringify({
              workspaceRevision: preview.workspaceRevision,
            }),
          },
        );
        result.published += accepted.proposals.filter(
          (proposal) => proposal.autoAccepted,
        ).length;
        if (
          accepted.proposals.length === 0 ||
          accepted.proposals.some((proposal) => !proposal.autoAccepted)
        )
          result.issues.push({
            ...draft,
            message:
              "Some changes could not be published. Open the draft to review the resulting proposals.",
          });
      }
    } catch (error) {
      result.issues.push({
        ...draft,
        message:
          error instanceof Error
            ? error.message
            : "This draft could not be published.",
      });
    }
    onProgress(++completed, drafts.size);
  }
  return result;
}

export function PublishAllDrafts({
  activeCount,
  children,
  showCount = true,
}: {
  activeCount: number;
  showCount?: boolean;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState({ completed: 0, total: 0 });
  const publish = useMutation({
    mutationFn: () => {
      setProgress({ completed: 0, total: 0 });
      return publishAllDrafts((completed, total) =>
        setProgress({ completed, total }),
      );
    },
    onSettled: () =>
      Promise.all(
        [
          "drafts",
          "documents",
          "document",
          "proposals",
          "draft-preview",
          "home",
          "pending-comments",
        ].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
      ),
  });
  const result = publish.data;
  return (
    <section className="proposals-panel" aria-label="Publish drafts">
      <div className="section-heading new-document-drafts-heading">
        <div className="heading-actions">
          {showCount ? (
            <span className="comment-count">{activeCount} active</span>
          ) : null}
          <button
            type="button"
            disabled={publish.isPending || activeCount === 0}
            onClick={() => publish.mutate()}
          >
            {publish.isPending
              ? progress.total
                ? `Publishing ${progress.completed} of ${progress.total}…`
                : "Publishing…"
              : "Publish all drafts"}
          </button>
        </div>
      </div>
      {publish.isError ? (
        <p className="notice error" role="alert">
          {publish.error.message}
        </p>
      ) : null}
      {result && !publish.isPending ? (
        <div
          className={`notice ${result.issues.length ? "warning" : result.total ? "success" : "info"}`}
          role="status"
        >
          <p>
            {result.total
              ? `Published ${result.published} ${result.published === 1 ? "document" : "documents"}.${result.issues.length ? ` ${result.issues.length} ${result.issues.length === 1 ? "draft needs" : "drafts need"} attention.` : ""}`
              : "No drafts to publish."}
          </p>
          {result.issues.length ? (
            <ul>
              {result.issues.map((issue) => (
                <li key={issue.draftGuid}>
                  <Link to={`/editorial-drafts/${issue.draftGuid}/preview`}>
                    {issue.subject}
                  </Link>
                  {": "}
                  {issue.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}
