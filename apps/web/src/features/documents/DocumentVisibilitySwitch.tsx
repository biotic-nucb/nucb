import { useId } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { DocumentData } from "@nucb/contracts";
import { api } from "../../lib/api.js";
import { useAuth } from "../auth/AuthContext.js";

export function PublicSwitch({
  isPublic,
  disabled,
  onChange,
}: {
  isPublic: boolean;
  disabled: boolean;
  onChange: (isPublic: boolean) => void;
}) {
  const label = useId();
  return (
    <label className="document-visibility-switch">
      <span id={label}>Public</span>
      <button
        type="button"
        role="switch"
        aria-labelledby={label}
        aria-checked={isPublic}
        className="theme-switch"
        disabled={disabled}
        onClick={() => onChange(!isPublic)}
      >
        <span className="theme-switch-thumb" />
      </button>
    </label>
  );
}

export function DocumentVisibilitySwitch({
  document,
}: {
  document: DocumentData;
}) {
  const { user } = useAuth();
  const client = useQueryClient();
  const queryKey = ["document", document.id, user?.id];
  const update = useMutation({
    mutationFn: (isPublic: boolean) =>
      api<{ isPublic: boolean }>(`/documents/${document.id}/visibility`, {
        method: "PATCH",
        body: JSON.stringify({ isPublic }),
      }),
    onSuccess: async ({ isPublic }) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData<DocumentData>(queryKey, (current) =>
        current ? { ...current, isPublic } : current,
      );
      await Promise.all([
        client.invalidateQueries({ queryKey: ["document", document.id] }),
        client.invalidateQueries({ queryKey: ["documents"] }),
        client.invalidateQueries({ queryKey: ["home"] }),
      ]);
    },
  });
  return (
    <div>
      <PublicSwitch
        isPublic={document.isPublic}
        disabled={!document.canEditDirectly || update.isPending}
        onChange={update.mutate}
      />
      {update.isError ? (
        <span className="danger-text" role="alert">
          {update.error.message}
        </span>
      ) : null}
    </div>
  );
}
