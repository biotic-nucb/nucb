import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AddDocumentOwnerData,
  DocumentOwnerCandidateData,
} from "@nucb/contracts";
import { api, ApiError } from "../../lib/api.js";
import { useAuth } from "../auth/AuthContext.js";
import { AccountInvitationDialog } from "../auth/AccountInvitationDialog.js";

const requiresInvitation = (error: unknown) =>
  error instanceof ApiError && error.body?.code === "DOCUMENT_INVITE_REQUIRED";

type Candidate = DocumentOwnerCandidateData;
const candidateKey = (candidate: Candidate) =>
  "groupId" in candidate
    ? `group-${candidate.groupId}`
    : `user-${candidate.userId}`;

export function AddOwnerForm({ documentId }: { documentId: string }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const inputId = useId();
  const listId = `${inputId}-matches`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState("");
  const [inviteEmail, setInviteEmail] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Candidate | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const term = input.trim();
  useEffect(() => {
    const timer = setTimeout(() => setQuery(term), 200);
    return () => clearTimeout(timer);
  }, [term]);
  const matches = useQuery({
    queryKey: ["owner-candidates", documentId, user?.id, query],
    queryFn: ({ signal }) =>
      api<{ items: Candidate[] }>(
        `/documents/${documentId}/owners/candidates?q=${encodeURIComponent(query)}`,
        { signal },
      ),
    enabled: open && !selected && !!query && term === query,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const candidates = term === query ? (matches.data?.items ?? []) : [];
  const showMatches = open && !selected && !!term;
  const searching = showMatches && (term !== query || matches.isFetching);
  const expanded = showMatches && candidates.length > 0;
  const active = expanded ? candidates[activeIndex] : undefined;
  const choose = (candidate: Candidate) => {
    setSelected(candidate);
    setInput(candidate.displayName);
    setOpen(false);
    setActiveIndex(-1);
  };
  const onOwnerAdded = async () => {
    setInput("");
    setSelected(null);
    setOpen(false);
    await queryClient.invalidateQueries();
  };
  const add = useMutation({
    mutationFn: (target: AddDocumentOwnerData) =>
      api<void>(`/documents/${documentId}/owners`, {
        method: "POST",
        body: JSON.stringify(target),
      }),
    onMutate: () => setOpen(false),
    onSuccess: onOwnerAdded,
    onError(error, target) {
      if ("identifier" in target && requiresInvitation(error))
        setInviteEmail(target.identifier);
      if (
        error instanceof ApiError &&
        error.body?.code === "OWNER_TARGET_AMBIGUOUS"
      ) {
        setOpen(true);
        requestAnimationFrame(() => inputRef.current?.focus());
      }
    },
  });
  const invite = useMutation({
    mutationFn: (email: string) =>
      api<void>(`/documents/${documentId}/owners/invitations`, {
        method: "POST",
        body: JSON.stringify({ email }),
      }),
    onSuccess: async () => {
      setInviteEmail(null);
      await onOwnerAdded();
    },
    onError: () =>
      queryClient.invalidateQueries({
        queryKey: ["document-owners", documentId],
      }),
  });
  return (
    <>
      <form
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setOpen(false);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!term || add.isPending) return;
          add.mutate(
            selected
              ? "groupId" in selected
                ? { groupId: selected.groupId }
                : { userId: selected.userId }
              : { identifier: term },
          );
        }}
      >
        <label htmlFor={inputId}>Add user or group</label>
        <div className="owner-add-row">
          <div className="owner-autocomplete">
            <input
              id={inputId}
              ref={inputRef}
              type="text"
              role="combobox"
              autoComplete="off"
              maxLength={254}
              placeholder="Username, group name, or email"
              value={input}
              disabled={add.isPending}
              aria-autocomplete="list"
              aria-expanded={expanded}
              aria-controls={expanded ? listId : undefined}
              aria-activedescendant={
                active ? `${listId}-${candidateKey(active)}` : undefined
              }
              onFocus={() => setOpen(true)}
              onChange={(event) => {
                setInput(event.target.value);
                setSelected(null);
                setOpen(true);
                setActiveIndex(-1);
                add.reset();
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  setOpen(false);
                  return;
                }
                if (selected) return;
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  setOpen(true);
                  if (candidates.length)
                    setActiveIndex((index) =>
                      event.key === "ArrowDown"
                        ? (index + 1) % candidates.length
                        : index <= 0
                          ? candidates.length - 1
                          : index - 1,
                    );
                }
                if (event.key === "Enter" && active) {
                  event.preventDefault();
                  choose(active);
                }
              }}
            />
            {expanded ? (
              <ul
                id={listId}
                role="listbox"
                aria-label="Matching users and groups"
                className="owner-autocomplete-options"
              >
                {candidates.map((candidate, index) => (
                  <li key={candidateKey(candidate)} role="presentation">
                    <button
                      type="button"
                      role="option"
                      tabIndex={-1}
                      id={`${listId}-${candidateKey(candidate)}`}
                      aria-selected={index === activeIndex}
                      onPointerDown={(event) => event.preventDefault()}
                      onClick={() => choose(candidate)}
                    >
                      {candidate.displayName}
                      {"groupId" in candidate && " (group)"}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <button className="compact" disabled={add.isPending || !term}>
            {add.isPending ? "Adding…" : "Add"}
          </button>
        </div>
        {showMatches && (searching || matches.isError || !candidates.length) ? (
          <div role="status" className="muted">
            {searching
              ? "Searching…"
              : matches.isError
                ? "Search unavailable. You can still enter an exact match."
                : "No suggestions"}
          </div>
        ) : null}
        {add.isError && !requiresInvitation(add.error) ? (
          <p className="notice error" role="alert">
            {add.error.message}
          </p>
        ) : null}
      </form>
      <AccountInvitationDialog
        email={inviteEmail}
        sending={invite.isPending}
        error={invite.error?.message}
        onConfirm={(email) => invite.mutate(email)}
        onClose={() => {
          setInviteEmail(null);
          invite.reset();
        }}
      >
        and get owner access to this document.
      </AccountInvitationDialog>
    </>
  );
}
