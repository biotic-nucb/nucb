import { fail } from "../../auth/principal.js";
import type { CommentAnchorV1Data } from "@nucb/contracts";

export const COMMENT_ALGORITHM_VERSION = 1;
export type AnchorHealth = "attached" | "ambiguous" | "orphaned" | "unanchored";

export function verifyAnchor(
  source: string,
  revision: number,
  anchor: CommentAnchorV1Data | null,
) {
  if (anchor === null) return true;
  if (
    anchor.anchorRevision !== revision ||
    anchor.endOffset <= anchor.startOffset ||
    anchor.endOffset > source.length
  )
    return false;
  if (source.slice(anchor.startOffset, anchor.endOffset) !== anchor.exactSource)
    return false;
  if (
    anchor.exactSource.length > 20_000 ||
    anchor.prefixSource.length > 128 ||
    anchor.suffixSource.length > 128
  )
    return false;
  return (
    source.slice(
      Math.max(0, anchor.startOffset - anchor.prefixSource.length),
      anchor.startOffset,
    ) === anchor.prefixSource &&
    source.slice(
      anchor.endOffset,
      anchor.endOffset + anchor.suffixSource.length,
    ) === anchor.suffixSource
  );
}

export function makeAnchor(
  source: string,
  revision: number,
  startOffset: number,
  endOffset: number,
  old: CommentAnchorV1Data,
): CommentAnchorV1Data {
  const exactSource = source.slice(startOffset, endOffset);
  return {
    ...old,
    anchorRevision: revision,
    startOffset,
    endOffset,
    exactSource,
    prefixSource: source.slice(Math.max(0, startOffset - 128), startOffset),
    suffixSource: source.slice(endOffset, endOffset + 128),
    visibleQuote: exactSource,
  };
}

/** Conservative reconciliation: exact surviving text must have one contextual winner. */
export function reconcileAnchor(
  oldSource: string,
  newSource: string,
  revision: number,
  anchor: CommentAnchorV1Data | null,
): {
  health: AnchorHealth;
  anchor?: CommentAnchorV1Data;
  code?: string;
  candidates: { startOffset: number; endOffset: number; excerpt: string }[];
} {
  if (anchor === null) return { health: "unanchored", candidates: [] };
  // A single replacement is enough to retain the range through ordinary insertions
  // and deletions. The unchanged bounded context is the guard against drift.
  let prefixLength = 0;
  while (
    prefixLength < oldSource.length &&
    prefixLength < newSource.length &&
    oldSource[prefixLength] === newSource[prefixLength]
  )
    prefixLength++;
  let suffixLength = 0;
  while (
    suffixLength < oldSource.length - prefixLength &&
    suffixLength < newSource.length - prefixLength &&
    oldSource[oldSource.length - 1 - suffixLength] ===
      newSource[newSource.length - 1 - suffixLength]
  )
    suffixLength++;
  const oldChangeEnd = oldSource.length - suffixLength;
  const newChangeEnd = newSource.length - suffixLength;
  const delta = newChangeEnd - oldChangeEnd;
  let transformedStart = anchor.startOffset,
    transformedEnd = anchor.endOffset;
  if (oldChangeEnd <= anchor.startOffset) {
    transformedStart += delta;
    transformedEnd += delta;
  } else if (prefixLength < anchor.endOffset) {
    transformedStart = Math.min(anchor.startOffset, prefixLength);
    transformedEnd = Math.max(transformedStart, anchor.endOffset + delta);
  }
  const transformedPrefix = newSource.slice(
    Math.max(0, transformedStart - anchor.prefixSource.length),
    transformedStart,
  );
  const transformedSuffix = newSource.slice(
    transformedEnd,
    transformedEnd + anchor.suffixSource.length,
  );
  if (
    verifyAnchor(oldSource, anchor.anchorRevision, anchor) &&
    transformedEnd > transformedStart &&
    transformedPrefix === anchor.prefixSource &&
    transformedSuffix === anchor.suffixSource
  )
    return {
      health: "attached",
      anchor: makeAnchor(
        newSource,
        revision,
        transformedStart,
        transformedEnd,
        anchor,
      ),
      candidates: [],
    };
  const candidates: number[] = [];
  let at = newSource.indexOf(anchor.exactSource);
  while (at !== -1 && candidates.length < 6) {
    candidates.push(at);
    at = newSource.indexOf(anchor.exactSource, at + 1);
  }
  if (!candidates.length)
    return { health: "orphaned", code: "QUOTE_NOT_FOUND", candidates: [] };
  const ranked = candidates
    .map((start) => {
      const prefix = newSource.slice(
        Math.max(0, start - anchor.prefixSource.length),
        start,
      );
      const end = start + anchor.exactSource.length;
      const suffix = newSource.slice(end, end + anchor.suffixSource.length);
      const score =
        (prefix === anchor.prefixSource ? 2 : 0) +
        (suffix === anchor.suffixSource ? 2 : 0) -
        Math.min(
          1,
          Math.abs(start - anchor.startOffset) / Math.max(1, oldSource.length),
        );
      return { start, end, score };
    })
    .sort((a, b) => b.score - a.score);
  const preview = ranked.slice(0, 5).map(({ start, end }) => ({
    startOffset: start,
    endOffset: end,
    excerpt: newSource.slice(
      Math.max(0, start - 48),
      Math.min(newSource.length, end + 48),
    ),
  }));
  if (ranked.length > 1 && ranked[0].score - ranked[1].score < 1.5)
    return {
      health: "ambiguous",
      code: "MULTIPLE_MATCHES",
      candidates: preview,
    };
  const winner = ranked[0];
  return {
    health: "attached",
    anchor: makeAnchor(newSource, revision, winner.start, winner.end, anchor),
    candidates: [],
  };
}

/** An agent inherits the assigned editor's identity at the route boundary. */
export const canEditCommentBody = (authorId: string, actorId: string) =>
  authorId === actorId;
export const canCloseComment = (
  authorId: string,
  ownerOrEditorId: string,
  actorId: string,
) => actorId === authorId || actorId === ownerOrEditorId;

export function assertCommentEditable(disposition: string) {
  if (disposition !== "open")
    throw fail("COMMENT_CLOSED", "Closed comments cannot be edited", 409);
}
