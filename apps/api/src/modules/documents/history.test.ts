import { describe, expect, it } from "vitest";
import {
  contentHash,
  documentPatchCodec,
  hasUnresolvedMergeConflict,
  mergeContent,
  normalizeContent,
  titleFromContent,
} from "./history.js";

describe("document revision patches", () => {
  it("derives the display title from the first standalone level-one heading", () => {
    expect(
      titleFromContent("intro\n## Not the title\n#  Protocol title  \n# Later"),
    ).toBe("Protocol title");
    expect(() => titleFromContent("## Only a subheading")).toThrow(
      "level-one heading",
    );
  });

  it("round trips exact unicode, whitespace, and final newlines", () => {
    const parent = "one  \r\ntwo\n🌱";
    const revision = "one  \ntwo changed\n🌱\n";
    const normalizedParent = normalizeContent(parent);
    const patch = documentPatchCodec.createPatch(normalizedParent, revision);
    expect(documentPatchCodec.applyForward(normalizedParent, patch)).toBe(
      revision,
    );
    expect(documentPatchCodec.applyBackward(revision, patch)).toBe(
      normalizedParent,
    );
    expect(contentHash(revision)).toHaveLength(64);
  });

  it("reverses patches with separate insertions and deletions", () => {
    const parent = "one\ntwo\nthree\nfour\nfive\n";
    const revision = "zero\none\nthree\nFOUR\nfive\nsix\n";
    const patch = documentPatchCodec.createPatch(parent, revision);
    expect(patch.hunks.length).toBeGreaterThan(1);
    expect(documentPatchCodec.applyBackward(revision, patch)).toBe(parent);
  });

  it("reconstructs an older revision by reversing a later multi-hunk revision", () => {
    const revision3 = "# Protocol\n\nstep one\nstep two\nstep three\n";
    const revision4 =
      "# Protocol\n\nintroduction\nstep one\nstep three revised\nstep four\n";
    const patch4 = documentPatchCodec.createPatch(revision3, revision4);

    // This is the same backward walk the compare endpoint takes for its
    // older `from` revision when the document is currently at revision 4.
    expect(documentPatchCodec.applyBackward(revision4, patch4)).toBe(revision3);
  });

  it("reverses a legacy migration patch that stores a whole document as one token", () => {
    const revision3 = "# New document\n\nBegin writing here.\n\nths";
    const revision4 =
      "# New document\n\nBegin writing here.\n\nthis is a change";
    const legacyPatch = {
      format: "nucb-line-patch" as const,
      version: 1 as const,
      newline: "lf" as const,
      hunks: [{ start: 0, removed: [revision3], added: [revision4] }],
    };

    expect(documentPatchCodec.applyBackward(revision4, legacyPatch)).toBe(
      revision3,
    );
  });

  it("merges separated edits and reports competing edits", () => {
    expect(mergeContent("a\nb\nc\n", "A\nb\nc\n", "a\nb\nC\n")).toEqual({
      contentMyst: "A\nb\nC\n",
    });
    expect(mergeContent("a\n", "current\n", "proposed\n")).toMatchObject({
      conflicts: [{ kind: "content" }],
      conflictedContentMyst:
        "<<<<<<< theirs\ncurrent\n=======\nproposed\n>>>>>>> yours\n",
    });
    expect(
      hasUnresolvedMergeConflict(
        "<<<<<<< theirs\ncurrent\n=======\nproposed\n>>>>>>> yours\n",
      ),
    ).toBe(true);
    expect(hasUnresolvedMergeConflict("current\n")).toBe(false);
  });
});
