import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api } from "../lib/api.js";
import { RecordActionIcon } from "./RecordActionIcon.js";

export function CommentBodyEditor({
  url,
  body,
  rowVersion,
  onSaved,
}: {
  url: string;
  body: string;
  rowVersion: number;
  onSaved(): Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(body);
  const save = useMutation({
    mutationFn: () =>
      api(url, {
        method: "PATCH",
        body: JSON.stringify({ body: text, rowVersion }),
      }),
    onSuccess: async () => {
      setEditing(false);
      await onSaved();
    },
  });
  if (!editing)
    return (
      <button
        className="text-button record-action"
        onClick={() => {
          setText(body);
          setEditing(true);
        }}
      >
        <RecordActionIcon name="edit" />
        Edit
      </button>
    );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <label>
        Comment
        <textarea
          required
          minLength={1}
          maxLength={10000}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <button disabled={save.isPending}>Save</button>
      <button
        type="button"
        className="button secondary"
        onClick={() => setEditing(false)}
      >
        Cancel
      </button>
      {save.isError ? <p role="alert">{save.error.message}</p> : null}
    </form>
  );
}
