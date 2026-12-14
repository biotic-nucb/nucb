import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, apiUrl, ApiError } from "../../lib/api.js";
import type { ProblemData } from "@nucb/contracts";

export function AiContextActions({
  draftId,
  disabled = false,
}: {
  draftId: string;
  disabled?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uploadForm = useRef<HTMLFormElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const queryClient = useQueryClient();
  const [uploaded, setUploaded] = useState(false);
  const path = `/editorial-drafts/${draftId}/ai-context`;
  const download = useMutation({
    mutationFn: async () => {
      const response = await fetch(apiUrl(path), { credentials: "include" });
      if (!response.ok)
        throw new ApiError(
          response.status,
          (await response.json().catch(() => null)) as ProblemData | null,
        );
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `${draftId}-ai-context.zip`;
      document.body.append(link);
      link.click();
      link.remove();
      // Allow the browser to begin reading the download before releasing it.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  });
  const upload = useMutation({
    mutationFn: () => {
      const body = new FormData();
      for (const file of files) body.append("files", file, file.name);
      return api<{ warnings: Array<{ message: string }> }>(path, {
        method: "POST",
        body,
      });
    },
    onSuccess: () => {
      dialog.current?.close();
      setFiles([]);
      uploadForm.current?.reset();
      setUploaded(true);
      queryClient.invalidateQueries({ queryKey: ["draft-preview", draftId] });
      queryClient.invalidateQueries({ queryKey: ["drafts"] });
    },
  });
  return (
    <>
      <button
        className="button"
        disabled={disabled || download.isPending || upload.isPending}
        onClick={() => download.mutate()}
      >
        {download.isPending ? "Preparing download…" : "Download AI Context"}
      </button>
      <button
        className="button"
        disabled={disabled || upload.isPending}
        onClick={() => {
          upload.reset();
          dialog.current?.showModal();
        }}
      >
        Upload AI Context
      </button>
      {download.isError ? (
        <p className="ai-context-feedback" role="alert">
          {download.error.message}
        </p>
      ) : null}
      {download.isSuccess ? (
        <p className="ai-context-feedback" role="status">
          Downloaded context for <code>{draftId}</code>. Use PROMPT.txt inside
          this ZIP or the suggested prompt for this draft.
        </p>
      ) : null}
      {uploaded ? (
        <p className="ai-context-feedback" role="status">
          AI context uploaded. Open the draft preview to review your changes.
        </p>
      ) : null}
      {upload.isSuccess
        ? upload.data.warnings.map((warning, index) => (
            <p key={index} className="ai-context-feedback" role="status">
              {warning.message}
            </p>
          ))
        : null}
      <dialog
        ref={dialog}
        className="ai-context-dialog"
        aria-labelledby="ai-context-upload-title"
        onCancel={(event) => {
          if (upload.isPending) event.preventDefault();
        }}
      >
        <form
          ref={uploadForm}
          onSubmit={(event) => {
            event.preventDefault();
            upload.mutate();
          }}
        >
          <h2 id="ai-context-upload-title">Upload AI context</h2>
          <p>
            Uploading to draft <code>{draftId}</code>.
          </p>
          <p>
            Attach the edited draft Markdown and any referenced assets, or a ZIP
            containing them. Other files are ignored. Loose files replace
            matching files from ZIPs.
          </p>
          <label>
            <span>AI context files</span>
            <input
              type="file"
              multiple
              required
              disabled={upload.isPending}
              onChange={(event) =>
                setFiles(Array.from(event.currentTarget.files ?? []))
              }
            />
          </label>
          {files.length ? (
            <p>
              {files.length} file{files.length === 1 ? "" : "s"} selected
            </p>
          ) : null}
          {upload.isError ? <p role="alert">{upload.error.message}</p> : null}
          <div className="form-actions">
            <button
              type="button"
              className="button secondary"
              disabled={upload.isPending}
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </button>
            <button type="submit" disabled={!files.length || upload.isPending}>
              {upload.isPending ? "Uploading…" : "Submit"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
