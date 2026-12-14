import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../../lib/api.js";
import { useAuth } from "../auth/AuthContext.js";
import { EditorialDraftPreviewPage } from "../editorial/pages.js";
import { formatRelativeTime } from "../../lib/time.js";
import { InfoActionsPanel } from "../../components/InfoActionsPanel.js";
import type { WorkingDraftStateData as WorkingDraftState } from "@nucb/contracts";

export function useWorkingDraft(documentId: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["working-draft", documentId, user?.id],
    queryFn: () =>
      api<WorkingDraftState>(`/documents/${documentId}/working-draft`),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 5000,
  });
}

export function WorkingDraftStatus({
  documentId,
  state,
}: {
  documentId: string;
  state: WorkingDraftState;
}) {
  if (!state.hasWork) return null;
  const selected = state.items.find(
    (item) => item.draftGuid === state.selectedDraftGuid,
  );
  const activity = selected?.agentActive
    ? "Your agent is revising your unpublished draft."
    : selected?.lastEditor === "agent"
      ? `Your agent saved draft changes ${formatRelativeTime(selected.updatedAt)}.`
      : null;
  return (
    <InfoActionsPanel
      className="working-draft-toolbar"
      label="Your working draft"
      actionsLabel="Draft actions"
      actions={
        <Link className="button" to={`/documents/${documentId}/edit`}>
          {state.items.length + Number(Boolean(state.savedEdits)) > 1 &&
          !state.selectedDraftGuid
            ? "Choose a draft to continue"
            : "Resume editing your draft"}
        </Link>
      }
    >
      <strong>Viewing published version.</strong>
      {activity ? <span>{activity}</span> : null}
    </InfoActionsPanel>
  );
}

export function WorkingDocumentEditor() {
  const { id = "" } = useParams();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const draftGuid = params.get("draft") ?? undefined;
  const savedEditId = params.get("saved") ?? undefined;
  const rowVersion = params.has("version")
    ? Number(params.get("version"))
    : undefined;
  const choices = useWorkingDraft(id);
  const opened = useQuery({
    queryKey: [
      "working-draft-editor",
      id,
      user?.id,
      draftGuid,
      savedEditId,
      rowVersion,
    ],
    queryFn: () =>
      api<{ draftGuid: string }>(`/documents/${id}/working-draft`, {
        method: "POST",
        body: JSON.stringify({ draftGuid, savedEditId, rowVersion }),
      }),
    staleTime: Infinity,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    retry: false,
  });
  if (opened.data && !opened.isFetching && savedEditId)
    return (
      <Navigate
        to={`/documents/${id}/edit?draft=${opened.data.draftGuid}`}
        replace
      />
    );
  if (opened.data && !opened.isFetching)
    return (
      <EditorialDraftPreviewPage
        key={opened.data.draftGuid}
        draftGuid={opened.data.draftGuid}
        initialDocumentId={id}
        alternatives={
          choices.data &&
          choices.data.items.length + Number(Boolean(choices.data.savedEdits)) >
            1 ? (
            <details className="notice info">
              <summary>Other unfinished copies</summary>
              <ul>
                {choices.data.items
                  .filter((item) => item.draftGuid !== opened.data.draftGuid)
                  .map((item) => (
                    <li key={item.draftGuid}>
                      <Link
                        to={`/documents/${id}/edit?draft=${item.draftGuid}`}
                      >
                        {item.title} · {item.draftGuid}
                      </Link>
                    </li>
                  ))}
                {choices.data.savedEdits ? (
                  <li>
                    <Link
                      to={`/documents/${id}/edit?saved=${choices.data.savedEdits.id}&version=${choices.data.savedEdits.rowVersion}`}
                    >
                      Continue your older saved edits
                    </Link>
                  </li>
                ) : null}
              </ul>
            </details>
          ) : null
        }
      />
    );
  if (opened.isPending || opened.isFetching)
    return (
      <main id="main-content" className="page-shell">
        <p role="status">Opening your draft…</p>
      </main>
    );
  return (
    <main id="main-content" className="page-shell">
      <h1>
        {opened.error instanceof ApiError &&
        opened.error.body?.code === "WORKING_DRAFT_CHOICE_REQUIRED"
          ? "Choose your working draft"
          : "Couldn’t open your draft"}
      </h1>
      <p className="notice info" role="alert">
        {opened.error?.message ?? "This draft is unavailable. Try again."}
      </p>
      {choices.data ? (
        <ul className="record-list">
          {choices.data.items.map((item) => (
            <li key={item.draftGuid}>
              <Link
                className="button"
                to={`/documents/${id}/edit?draft=${item.draftGuid}`}
              >
                {item.title} · {item.draftGuid}
              </Link>
              <p>
                {item.targetCount > 1
                  ? `Group of ${item.targetCount} documents · `
                  : ""}
                Saved {formatRelativeTime(item.updatedAt)}
              </p>
            </li>
          ))}
          {choices.data.savedEdits ? (
            <li>
              <Link
                className="button"
                to={`/documents/${id}/edit?saved=${choices.data.savedEdits.id}&version=${choices.data.savedEdits.rowVersion}`}
              >
                Continue your older saved edits
              </Link>
            </li>
          ) : null}
        </ul>
      ) : null}
      <div className="form-actions">
        <button
          onClick={() => {
            void choices.refetch();
            void opened.refetch();
          }}
        >
          Try again
        </button>
        <Link to={`/documents/${id}?view=published`}>
          View published version
        </Link>
        <Link to="/documents">← All documents</Link>
      </div>
    </main>
  );
}
