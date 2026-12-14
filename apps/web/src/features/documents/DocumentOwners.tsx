import { OwnerInviteForm } from "./OwnerInviteForm.js";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  DocumentData,
  DocumentOwnershipData,
  OwnershipInvitationData,
} from "@nucb/contracts";
import { api } from "../../lib/api.js";
import { useAuth } from "../auth/AuthContext.js";

function AcceptInvitation({
  invitation,
}: {
  invitation: OwnershipInvitationData;
}) {
  const queryClient = useQueryClient();
  const accept = useMutation({
    mutationFn: () =>
      api(`/ownership-invitations/${invitation.id}/accept`, { method: "POST" }),
    // Ownership affects every document action and all personal collections.
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
  });
  return (
    <div className="notice info ownership-invitation">
      <p>
        <strong>{invitation.inviter.displayName}</strong> invited you to co-own{" "}
        <Link to={`/documents/${invitation.documentId}`}>
          {invitation.documentTitle}
        </Link>
        .
      </p>
      <p>
        Accepting gives you the same permissions as every other owner, including
        publishing changes and inviting owners.
      </p>
      <button
        className="compact"
        disabled={accept.isPending}
        onClick={() => accept.mutate()}
      >
        {accept.isPending ? "Accepting…" : "Accept ownership"}
      </button>
      {accept.isError ? (
        <p className="notice error" role="alert">
          {accept.error.message}
        </p>
      ) : null}
    </div>
  );
}

export function OwnershipInvitations() {
  const { user } = useAuth();
  const invitations = useQuery({
    queryKey: ["ownership-invitations", user?.id],
    queryFn: () =>
      api<{ items: OwnershipInvitationData[] }>("/ownership-invitations"),
    enabled: !!user,
    refetchOnWindowFocus: "always",
  });
  if (invitations.isError)
    return (
      <p className="notice error" role="alert">
        Couldn’t load ownership invitations. {invitations.error.message}
      </p>
    );
  if (!invitations.data?.items.length) return null;
  return (
    <section aria-label="Ownership invitations">
      <h2>Ownership invitations</h2>
      {invitations.data.items.map((invitation) => (
        <AcceptInvitation key={invitation.id} invitation={invitation} />
      ))}
    </section>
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
  const invitations = ownership.data?.invitations ?? [];
  const owners = ownership.data?.owners ?? document.owners ?? [];
  return (
    <aside className="card ownership-panel" aria-label="Document ownership">
      {invitations
        .filter((invitation) => invitation.invitee.userId === user?.id)
        .map((invitation) => (
          <AcceptInvitation key={invitation.id} invitation={invitation} />
        ))}
      <details>
        <summary>Owners</summary>
        {ownership.isPending ? <p>Loading owners…</p> : null}
        {ownership.isError ? (
          <p className="notice error" role="alert">
            Couldn’t load owners. {ownership.error.message}
          </p>
        ) : null}
        <ul>
          {owners.map((owner) => (
            <li key={owner.userId}>{owner.displayName}</li>
          ))}
        </ul>
        {document.canEditDirectly ? (
          <>
            <p>All owners can publish changes and invite other owners.</p>
            <OwnerInviteForm documentId={document.id} />
            {invitations.length ? (
              <div>
                <h3>Pending invitations</h3>
                <ul>
                  {invitations.map((invitation) => (
                    <li key={invitation.id}>
                      {invitation.invitee.displayName} — invited by{" "}
                      {invitation.inviter.displayName}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}
      </details>
    </aside>
  );
}
