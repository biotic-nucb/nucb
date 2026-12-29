import { AddOwnerForm } from "./OwnerInviteForm.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState, type ReactNode } from "react";
import type {
  DocumentData,
  DocumentAccessListData,
  DocumentOwnershipData,
  DocumentOwnerCandidateData,
} from "@nucb/contracts";
import { api } from "../../lib/api.js";
import { useAuth } from "../auth/AuthContext.js";

function EveryoneWithAccess({ documentId }: { documentId: string }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const people = useQuery({
    queryKey: ["document-access", documentId, user?.id],
    queryFn: ({ signal }) =>
      api<DocumentAccessListData>(`/documents/${documentId}/owners/everyone`, {
        signal,
      }),
    enabled: open,
    staleTime: 0,
    retry: false,
  });
  return (
    <>
      <a
        href={`#${id}`}
        aria-haspopup="dialog"
        onClick={(event) => {
          event.preventDefault();
          dialog.current?.showModal();
          setOpen(true);
        }}
      >
        See everyone
      </a>
      <dialog
        id={id}
        ref={dialog}
        className="ownership-access-dialog"
        aria-labelledby={`${id}-heading`}
        onClose={() => setOpen(false)}
      >
        <h2 id={`${id}-heading`}>Everyone with owner access</h2>
        {people.isPending && <p role="status">Loading people…</p>}
        {people.isError && (
          <p className="notice error" role="alert">
            {people.error.message}
          </p>
        )}
        {!people.isError && people.data && (
          <ul>
            {people.data.items.map((person) => (
              <li key={person.userId}>{person.displayName}</li>
            ))}
          </ul>
        )}
        <button
          className="button secondary compact"
          type="button"
          autoFocus
          onClick={() => dialog.current?.close()}
        >
          Close
        </button>
      </dialog>
    </>
  );
}

export function DocumentOwnersPanel({
  children,
  open,
}: {
  children: ReactNode;
  open?: boolean;
}) {
  return (
    <aside className="card ownership-panel" aria-label="Document ownership">
      <details open={open}>
        <summary>Owners</summary>
        {children}
      </details>
    </aside>
  );
}

export function NewDocumentOwners({ children }: { children?: ReactNode }) {
  const { user } = useAuth();
  return (
    <DocumentOwnersPanel>
      {user ? (
        <ul>
          <li>{user.displayName}</li>
        </ul>
      ) : null}
      {children}
    </DocumentOwnersPanel>
  );
}

export function DocumentOwners({ document }: { document: DocumentData }) {
  const { user } = useAuth();
  const ownership = useQuery({
    queryKey: ["document-owners", document.id, user?.id],
    queryFn: () =>
      api<DocumentOwnershipData>(`/documents/${document.id}/owners`),
    refetchOnWindowFocus: "always",
  });
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: (owner: DocumentOwnerCandidateData) => {
      const suffix =
        "groupId" in owner
          ? `groups/${owner.groupId}`
          : `users/${owner.userId}`;
      return api<void>(`/documents/${document.id}/owners/${suffix}`, {
        method: "DELETE",
      });
    },
    onSuccess: () => client.invalidateQueries(),
  });
  const owners = ownership.data?.owners ?? document.owners ?? [];
  return (
    <DocumentOwnersPanel>
      {ownership.isPending ? <p>Loading owners…</p> : null}
      {ownership.isError ? (
        <p className="notice error" role="alert">
          Couldn’t load owners. {ownership.error.message}
        </p>
      ) : null}
      <ul>
        {owners.map((owner) => {
          const group = "groupId" in owner;
          return (
            <li
              key={group ? `group:${owner.groupId}` : `user:${owner.userId}`}
            >
              <span>{owner.displayName}</span>
              {group && <small> (group)</small>}
              {!group && owner.pending && <small> (Pending)</small>}
              {document.canEditDirectly && (
                <>
                  {" "}
                  <button
                    className="text-button"
                    type="button"
                    disabled={remove.isPending}
                    aria-label={
                      group
                        ? `Remove group ${owner.displayName}`
                        : `Remove ${owner.displayName}`
                    }
                    onClick={() => remove.mutate(owner)}
                  >
                    Remove
                  </button>
                </>
              )}
            </li>
          );
        })}
        {document.canEditDirectly && (
          <li>
            <EveryoneWithAccess documentId={document.id} />
          </li>
        )}
      </ul>
      {remove.isError && (
        <p className="notice error" role="alert">
          {remove.error.message}
        </p>
      )}
      {document.canEditDirectly && (
        <AddOwnerForm ownerPath={`/documents/${document.id}/owners`} />
      )}
    </DocumentOwnersPanel>
  );
}
