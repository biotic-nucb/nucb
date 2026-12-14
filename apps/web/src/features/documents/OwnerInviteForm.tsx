import { useEffect, useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { OwnershipInvitationData } from "@nucb/contracts";
import { api } from "../../lib/api.js";
import { useAuth } from "../auth/AuthContext.js";

type Candidate = { userId: string; displayName: string };

export function OwnerInviteForm({ documentId }: { documentId: string }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const inputId = useId();
  const listId = `${inputId}-matches`;
  const [input, setInput] = useState("");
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
  const invite = useMutation({
    mutationFn: (candidate: Candidate) =>
      api<OwnershipInvitationData>(
        `/documents/${documentId}/owners/invitations`,
        {
          method: "POST",
          body: JSON.stringify({ userId: candidate.userId }),
        },
      ),
    onSuccess: async () => {
      setInput("");
      setSelected(null);
      setOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["document-owners", documentId],
        }),
        queryClient.invalidateQueries({
          queryKey: ["owner-candidates", documentId],
        }),
      ]);
    },
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (selected && !invite.isPending) invite.mutate(selected);
      }}
    >
      <label htmlFor={inputId}>Invite a collaborator</label>
      <div className="owner-autocomplete">
        <input
          id={inputId}
          type="text"
          role="combobox"
          autoComplete="off"
          maxLength={254}
          placeholder="Username or email"
          value={input}
          disabled={invite.isPending}
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-activedescendant={
            active ? `${listId}-${active.userId}` : undefined
          }
          aria-describedby={`${inputId}-help`}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={(event) => {
            setInput(event.target.value);
            setSelected(null);
            setOpen(true);
            setActiveIndex(-1);
            invite.reset();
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
            if (event.key === "Enter") {
              event.preventDefault();
              if (active) choose(active);
            }
          }}
        />
        {expanded ? (
          <ul
            id={listId}
            role="listbox"
            aria-label="Matching users"
            className="owner-autocomplete-options"
          >
            {candidates.map((candidate, index) => (
              <li key={candidate.userId} role="presentation">
                <button
                  type="button"
                  role="option"
                  tabIndex={-1}
                  id={`${listId}-${candidate.userId}`}
                  aria-selected={index === activeIndex}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => choose(candidate)}
                >
                  {candidate.displayName}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {showMatches ? (
        <div role="status" className="muted">
          {searching
            ? "Searching…"
            : matches.isError
              ? "Couldn’t look up users. Try again by editing your search."
              : candidates.length
                ? "Select a user from the results."
                : "No matching users. Existing owners and pending invitees are excluded."}
        </div>
      ) : null}
      <p className="muted" id={`${inputId}-help`}>
        Search by username or email and select a registered user. Invitations
        appear in their Home and on this document. New collaborators will have
        identical permissions as you.
      </p>
      <button className="compact" disabled={invite.isPending || !selected}>
        {invite.isPending ? "Inviting…" : "Invite"}
      </button>
      {invite.isSuccess ? (
        <p className="notice success" role="status">
          Invitation ready. Ownership begins when they accept.
        </p>
      ) : null}
      {invite.isError ? (
        <p className="notice error" role="alert">
          {invite.error.message}
        </p>
      ) : null}
    </form>
  );
}
