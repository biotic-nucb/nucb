import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../lib/api.js";

type Choice = {
  mainRowVersion: number;
  draftRowVersion: number;
  selection: "main" | "draft";
};
type Review = {
  rowVersion: number;
  choices: Record<string, Choice>;
  conflicts: Array<{
    commentId: string;
    mainBody: string;
    draftBody: string;
    mainRowVersion: number;
    draftRowVersion: number;
  }>;
};

/** Rechecks main versions on save and again inside atomic publication. */
export function CommentWordingReview({
  documentId,
  proposalId,
  onSaved,
}: {
  documentId: string;
  proposalId: string;
  onSaved(): Promise<unknown>;
}) {
  const url = `/documents/${documentId}/proposals/${proposalId}/comment-review`;
  const review = useQuery({
    queryKey: ["comment-review", proposalId],
    queryFn: () => api<Review>(url),
    refetchInterval: 5000,
  });
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const save = useMutation({
    mutationFn: () =>
      api(url, {
        method: "PUT",
        body: JSON.stringify({
          rowVersion: review.data!.rowVersion,
          choices: { ...review.data!.choices, ...choices },
        }),
      }),
    onSuccess: async () => {
      await review.refetch();
      await onSaved();
    },
  });
  if (!review.data?.conflicts.length) return null;
  return (
    <section className="notice warning" aria-label="Comment wording review">
      <h2>Choose comment wording</h2>
      <p>
        Both main and this draft changed the same comment. Closure remains
        permanent with either wording.
      </p>
      {review.data.conflicts.map((conflict) => (
        <fieldset key={conflict.commentId}>
          <legend>Comment wording conflict</legend>
          {(["main", "draft"] as const).map((selection) => (
            <label key={selection}>
              <input
                type="radio"
                name={`comment-${conflict.commentId}`}
                checked={
                  (
                    choices[conflict.commentId] ??
                    review.data!.choices[conflict.commentId]
                  )?.selection === selection &&
                  (
                    choices[conflict.commentId] ??
                    review.data!.choices[conflict.commentId]
                  )?.mainRowVersion === conflict.mainRowVersion &&
                  (
                    choices[conflict.commentId] ??
                    review.data!.choices[conflict.commentId]
                  )?.draftRowVersion === conflict.draftRowVersion
                }
                onChange={() =>
                  setChoices((current) => ({
                    ...current,
                    [conflict.commentId]: {
                      mainRowVersion: conflict.mainRowVersion,
                      draftRowVersion: conflict.draftRowVersion,
                      selection,
                    },
                  }))
                }
              />
              {selection === "main" ? "Main" : "Draft"}:{" "}
              {selection === "main" ? conflict.mainBody : conflict.draftBody}
            </label>
          ))}
        </fieldset>
      ))}
      <button disabled={save.isPending} onClick={() => save.mutate()}>
        Save comment choices
      </button>
      {save.isError ? <p role="alert">{save.error.message}</p> : null}
      {save.isSuccess ? <p role="status">Comment choices saved.</p> : null}
    </section>
  );
}
