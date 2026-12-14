import { describe, expect, it } from "vitest";
import { reconcileAnchor, verifyAnchor } from "./service.js";

const source = "Before selected words after";
const anchor = {
  format: "nucb-comment-anchor" as const,
  version: 1 as const,
  anchorRevision: 1,
  startOffset: 7,
  endOffset: 21,
  startAffinity: "after" as const,
  endAffinity: "before" as const,
  exactSource: "selected words",
  prefixSource: "Before ",
  suffixSource: " after",
  visibleQuote: "selected words",
  blockType: null,
  blockPath: null,
  blockFingerprint: null,
};
describe("comment anchors", () => {
  it("keeps general page feedback intentionally unanchored through a complete rewrite", () => {
    expect(verifyAnchor(source, 1, null)).toBe(true);
    expect(
      reconcileAnchor(source, "An entirely different page", 2, null),
    ).toEqual({ health: "unanchored", candidates: [] });
  });
  it("verifies evidence and carries a range through an insertion", () => {
    expect(verifyAnchor(source, 1, anchor)).toBe(true);
    const result = reconcileAnchor(
      source,
      "Before selected extra words after",
      2,
      anchor,
    );
    expect(result.health).toBe("attached");
    expect(result.anchor?.exactSource).toBe("selected extra words");
  });
  it("does not drift when selected text is removed", () => {
    expect(reconcileAnchor(source, "Before  after", 2, anchor).health).toBe(
      "orphaned",
    );
  });
});
