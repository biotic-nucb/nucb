import type { DraftPreviewData } from "@nucb/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.js";
import { DocumentOwnersPanel } from "./DocumentOwners.js";
import { AddOwnerForm } from "./OwnerInviteForm.js";

export function DraftOwners({
  draftId,
  ownership,
  canManage,
  initiallyOpen,
}: {
  draftId: string;
  ownership: NonNullable<DraftPreviewData["draftOwnership"]>;
  canManage: boolean;
  initiallyOpen: boolean;
}) {
  const queryClient = useQueryClient();
  const ownerPath = `/editorial-drafts/${draftId}/owners`;
  const remove = useMutation({
    mutationFn: (owner: (typeof ownership.owners)[number]) =>
      api<void>(
        "groupId" in owner
          ? `${ownerPath}/groups/${owner.groupId}`
          : `${ownerPath}/users/${owner.userId}`,
        { method: "DELETE" },
      ),
    onSuccess: () => queryClient.invalidateQueries(),
  });
  return (
    <DocumentOwnersPanel open={initiallyOpen}>
      <ul>
        {ownership.owners.map((owner) => {
          const group = "groupId" in owner;
          const requester = !group && owner.userId === ownership.requesterId;
          return (
            <li key={group ? `group:${owner.groupId}` : `user:${owner.userId}`}>
              <span>{owner.displayName}</span>
              {requester && <small> (Requester)</small>}
              {group && <small> (group)</small>}
              {!group && owner.pending && <small> (Pending)</small>}
              {canManage && !requester && (
                <>
                  {" "}
                  <button
                    className="text-button"
                    type="button"
                    disabled={remove.isPending}
                    aria-label={`Remove ${owner.displayName}`}
                    onClick={() => remove.mutate(owner)}
                  >
                    Remove
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {remove.isError && (
        <p className="notice error" role="alert">
          {remove.error.message}
        </p>
      )}
      {canManage && <AddOwnerForm ownerPath={ownerPath} draft />}
    </DocumentOwnersPanel>
  );
}
