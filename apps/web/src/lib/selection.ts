import type { CommentAnchorV1Data } from "@nucb/contracts";

function sourceOccurrences(source: string, quote: string) {
  const matches: number[] = [];
  let offset = source.indexOf(quote);
  while (offset >= 0) {
    matches.push(offset);
    offset = source.indexOf(quote, offset + 1);
  }
  return matches;
}

export function sourceOccurrenceAtOffset(
  source: string,
  quote: string,
  offset: number,
) {
  const occurrence = sourceOccurrences(source, quote).indexOf(offset);
  return occurrence >= 0 ? occurrence : null;
}

function selectedRenderedOccurrence(
  selection: Selection,
  quote: string,
  leadingWhitespace: number,
) {
  if (!selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const commonElement =
    range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement;
  const root = commonElement?.closest(".myst-content");
  if (
    !root ||
    !root.contains(range.startContainer) ||
    !root.contains(range.endContainer)
  )
    return null;

  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(range.startContainer, range.startOffset);
  const visibleStart = before.toString().length + leadingWhitespace;
  const rendered = root.textContent ?? "";
  if (rendered.slice(visibleStart, visibleStart + quote.length) !== quote)
    return null;

  let occurrence = 0;
  let offset = rendered.indexOf(quote);
  while (offset >= 0 && offset < visibleStart) {
    occurrence += 1;
    offset = rendered.indexOf(quote, offset + 1);
  }
  return offset === visibleStart ? occurrence : null;
}

export function simpleSelectionAnchor(
  value: string,
  revision: number,
): CommentAnchorV1Data | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const commonElement =
    range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement;
  if (!commonElement?.closest(".myst-content")) return null;
  const selected = selection?.toString() ?? "";
  const quote = selected.trim();
  if (!quote || quote.length > 20_000) return null;
  const matches = sourceOccurrences(value, quote);
  if (!matches.length) return null;
  const occurrence =
    matches.length === 1
      ? 0
      : selection
        ? selectedRenderedOccurrence(
            selection,
            quote,
            selected.length - selected.trimStart().length,
          )
        : null;
  if (occurrence === null || occurrence >= matches.length) return null;
  const startOffset = matches[occurrence]!;
  const endOffset = startOffset + quote.length;
  return {
    format: "nucb-comment-anchor",
    version: 1,
    anchorRevision: revision,
    startOffset,
    endOffset,
    startAffinity: "after",
    endAffinity: "before",
    exactSource: quote,
    prefixSource: value.slice(Math.max(0, startOffset - 128), startOffset),
    suffixSource: value.slice(endOffset, endOffset + 128),
    visibleQuote: quote,
    blockType: null,
    blockPath: null,
    blockFingerprint: null,
  };
}
