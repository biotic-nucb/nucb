import { DocumentBackNavigation } from "../../components/DocumentNavigation.js";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  AVAILABLE_DOCUMENT_TYPES,
  DOCUMENT_TYPE_LABELS,
  type AiDocumentDraftData,
  type DocumentData,
  type DocumentTypeData,
  type EditorialDraftData,
  type EditorialGuideSummaryData,
} from "@nucb/contracts";
import { AgentMcpWorkflow } from "../editorial/AgentSetupInstructions.js";
import { api, mcpUrl, ApiError } from "../../lib/api.js";
import { useAuth } from "../auth/AuthContext.js";

type ListResponse<T> = { items: T[] };
type UserSummary = { id: string; displayName: string };
type DocumentTypeChoice = DocumentTypeData | "" | "agent_decides";
type AiEditDraftData = Pick<EditorialDraftData, "id"> & {
  document: Pick<DocumentData, "id">;
};

const documentTypeLabel = (type: DocumentTypeData) =>
  DOCUMENT_TYPE_LABELS[type];

export function NewDocumentViaAI() {
  return <AiDocumentDraftSetup />;
}

export function EditDocumentViaAI() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const draftId = searchParams.get("draft");
  if (!id) throw new Error("A document id is required");
  const document = useQuery({
    queryKey: ["document", id],
    queryFn: () => api<DocumentData>(`/documents/${id}`),
  });
  if (document.isPending)
    return (
      <main id="main-content" className="narrow">
        Opening document…
      </main>
    );
  if (document.isError)
    return (
      <main id="main-content" className="narrow editorial-page">
        <DocumentBackNavigation to={`/documents/${id}`}>
          ← Back to document
        </DocumentBackNavigation>
        <p role="alert">The document could not be opened for AI editing.</p>
      </main>
    );
  if (draftId)
    return (
      <ResumeAiDocumentDraft
        key={draftId}
        document={document.data}
        draftId={draftId}
      />
    );
  return <AiDocumentDraftSetup key={id} document={document.data} />;
}

function ResumeAiDocumentDraft({
  document,
  draftId,
}: {
  document: DocumentData;
  draftId: string;
}) {
  const { user } = useAuth();
  const draft = useQuery({
    queryKey: ["ai-edit-draft", document.id, draftId, user?.id],
    queryFn: async () => {
      const result = await api<AiEditDraftData>(`/editorial-drafts/${draftId}`);
      if (result.document.id !== document.id)
        throw new Error("This draft belongs to a different document.");
      return result;
    },
    retry: false,
  });
  if (draft.isSuccess)
    return (
      <AiDocumentWorkspace
        document={document}
        draftId={draft.data.id}
        editing
      />
    );
  return (
    <main id="main-content" className="narrow editorial-page">
      <DocumentBackNavigation to={`/documents/${document.id}`}>
        ← Back to document
      </DocumentBackNavigation>
      {draft.isError ? (
        <div className="notice error" role="alert">
          <strong>Unable to open the AI document draft.</strong>
          <span>{draft.error.message}</span>
          <button
            className="button secondary compact"
            onClick={() => draft.refetch()}
          >
            Try again
          </button>
        </div>
      ) : (
        <p role="status">Opening your draft…</p>
      )}
    </main>
  );
}

function AiDocumentDraftSetup({ document }: { document?: DocumentData }) {
  const queryClient = useQueryClient();
  const [, setSearchParams] = useSearchParams();
  const { user: currentUser } = useAuth();
  const editing = Boolean(document);
  const [documentType, setDocumentType] = useState<DocumentTypeChoice>(
    document?.documentType ?? "",
  );
  const [created, setCreated] = useState<AiDocumentDraftData | null>(null);
  const autoCreateStarted = useRef(false);
  const users = useQuery({
    queryKey: ["users"],
    queryFn: () => api<ListResponse<UserSummary>>("/users"),
  });
  const guides = useQuery({
    queryKey: ["editorial-guides"],
    queryFn: () =>
      api<ListResponse<EditorialGuideSummaryData>>("/editorial-guides"),
  });
  const [assignedTo, setAssignedTo] = useState("");
  useEffect(() => {
    if (!assignedTo && users.data) {
      const active = users.data.items.find(
        (user) => user.id === currentUser?.id,
      );
      setAssignedTo((active ?? users.data.items[0])?.id ?? "");
    }
  }, [assignedTo, currentUser?.id, users.data]);

  const create = useMutation({
    mutationFn: async (newDocumentType?: DocumentTypeData) => {
      const guide = guides.data?.items[0];
      if (!guide || !assignedTo)
        throw new Error("Setup details are still loading.");
      if (document)
        return api<AiDocumentDraftData>(`/documents/${document.id}/ai-drafts`, {
          method: "POST",
          body: JSON.stringify({ assignedTo, guideId: guide.id }),
        });
      const type = newDocumentType ?? documentType;
      if (!type || type === "agent_decides")
        throw new Error("Choose a document type first.");
      return api<AiDocumentDraftData>("/ai-document-drafts", {
        method: "POST",
        body: JSON.stringify({
          assignedTo,
          documentType: type,
          guideId: guide.id,
        }),
      });
    },
    onSuccess: (result) => {
      setCreated(result);
      queryClient.invalidateQueries({ queryKey: ["drafts"] });
      queryClient.invalidateQueries({ queryKey: ["documents"] });
      if (document) {
        queryClient.setQueryData<AiEditDraftData>(
          ["ai-edit-draft", document.id, result.draft.draftId, currentUser?.id],
          { id: result.draft.draftId, document: { id: result.document.id } },
        );
        setSearchParams({ draft: result.draft.draftId }, { replace: true });
      }
    },
  });

  const error = create.error;
  const message =
    error instanceof ApiError || error instanceof Error
      ? error.message
      : "The AI document draft could not be created.";
  const canCreate = Boolean(assignedTo && guides.data?.items.length);
  const { mutate } = create;

  useEffect(() => {
    if (!document || !canCreate || autoCreateStarted.current) return;
    // Start once, including when React replays effects in development.
    autoCreateStarted.current = true;
    mutate(undefined);
  }, [document, canCreate, mutate]);

  const selectDocumentType = (type: DocumentTypeChoice) => {
    setDocumentType(type);
    create.reset();
    if (type === "agent_decides") return;
    if (type && canCreate && !create.isPending && !created) create.mutate(type);
  };

  if (created) {
    return (
      <AiDocumentWorkspace
        document={created.document}
        draftId={created.draft.draftId}
        editing={editing}
      />
    );
  }

  return (
    <main
      id="main-content"
      className={
        editing
          ? "narrow editorial-page"
          : "narrow editorial-page ai-new-document"
      }
    >
      <DocumentBackNavigation to={editing ? `/documents/${document?.id}` : "/"}>
        {editing ? "← Back to document" : "← Home"}
      </DocumentBackNavigation>
      {!editing ? (
        <div className="page-heading">
          <p className="eyebrow">Create with AI</p>
          <h1>New Document via AI</h1>
          <p>
            Choose a document type, or let your agent choose a type for each
            document it creates.
          </p>
        </div>
      ) : null}
      {create.isError ? (
        <div className="notice error" role="alert">
          <strong>Unable to create the AI document draft.</strong>
          <span>{message}</span>
          {editing || documentType ? (
            <button
              className="button secondary compact"
              onClick={() => create.mutate(undefined)}
            >
              Try again
            </button>
          ) : null}
        </div>
      ) : null}
      {editing ? (
        !create.isError ? (
          <p role="status">Creating your draft…</p>
        ) : null
      ) : (
        <div className="form-card">
          <label>
            <span>Document type</span>
            <select
              autoFocus
              required
              aria-invalid={!documentType}
              value={documentType}
              disabled={!canCreate || create.isPending}
              onChange={(event) =>
                selectDocumentType(
                  event.currentTarget.value as DocumentTypeChoice,
                )
              }
            >
              <option value="">Choose a type…</option>
              <option value="agent_decides">
                Allow the agent to decide (use if you expect the agent to make
                more than one document)
              </option>
              {AVAILABLE_DOCUMENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {documentTypeLabel(type)}
                </option>
              ))}
            </select>
          </label>
          {create.isPending ? <p>Creating your draft…</p> : null}
        </div>
      )}
      {!editing && documentType === "agent_decides" ? (
        <AgentMcpWorkflow mcpUrl={mcpUrl()} />
      ) : null}
    </main>
  );
}

function AiDocumentWorkspace({
  document,
  draftId,
  editing,
}: {
  document: Pick<DocumentData, "id" | "title" | "documentType">;
  draftId: string;
  editing: boolean;
}) {
  return (
    <main
      id="main-content"
      className={
        editing
          ? "narrow editorial-page"
          : "narrow editorial-page ai-new-document"
      }
    >
      <DocumentBackNavigation to={editing ? `/documents/${document.id}` : "/"}>
        {editing ? "← Back to document" : "← Home"}
      </DocumentBackNavigation>
      <div className="page-heading">
        <p className="eyebrow">
          {editing ? "AI edit draft ready" : "New document draft ready"}
        </p>
        <h1>
          {editing ? document.title : documentTypeLabel(document.documentType)}
        </h1>
        <p>
          {editing
            ? "Your agent draft is ready. The agent will propose edits to this document for your review."
            : "Your agent draft is ready. The reserved document stays temporary until the preview is approved and its proposal is later accepted."}
        </p>
        {!editing ? (
          <p>
            <strong>Draft ID:</strong> <code>{draftId}</code>
          </p>
        ) : null}
      </div>
      <AgentMcpWorkflow mcpUrl={mcpUrl()} draftId={draftId} inline={editing} />
      <div className="form-actions">
        <Link className="button" to={`/editorial-drafts/${draftId}/preview`}>
          Open draft preview
        </Link>
        <Link
          className="button secondary"
          to={`/editorial-drafts/${draftId}/manual-agent-sync`}
        >
          Manual agent sync
        </Link>
      </div>
    </main>
  );
}
