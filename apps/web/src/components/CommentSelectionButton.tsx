import { useEffect, useState } from "react";
import type { CommentAnchorV1Data } from "@nucb/contracts";
import { simpleSelectionAnchor } from "../lib/selection.js";

export function CommentSelectionButton({
  value,
  revision,
  onSelect,
  disabled = false,
}: {
  value: string;
  revision: number;
  onSelect(anchor: CommentAnchorV1Data): void;
  disabled?: boolean;
}) {
  const [canComment, setCanComment] = useState(false);

  useEffect(() => {
    const updateSelection = () =>
      setCanComment(simpleSelectionAnchor(value, revision) !== null);
    updateSelection();
    document.addEventListener("selectionchange", updateSelection);
    return () =>
      document.removeEventListener("selectionchange", updateSelection);
  }, [value, revision]);

  return (
    <button
      className="button secondary comment-action"
      type="button"
      disabled={disabled || !canComment}
      // Keep pressing the button from clearing the text selection before click.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        const anchor = simpleSelectionAnchor(value, revision);
        if (anchor) onSelect(anchor);
      }}
    >
      Comment on selection
    </button>
  );
}
