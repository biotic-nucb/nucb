import { describe, expect, it } from "vitest";
import { documentPatchCodec } from "./history.js";
import { reviewAnalysis, trustedProposalPatch } from "./proposals.js";

describe("change proposal review analysis", () => {
  it("creates stable proposal-local hunk IDs that survive serialization", () => {
    const base = "one\ntwo\nthree\nfour\n";
    const proposed = "ONE\ntwo\nthree\nFOUR\n";
    const patch = trustedProposalPatch(base, proposed);
    const restored = JSON.parse(JSON.stringify(patch)) as typeof patch;

    expect(patch.hunks).toHaveLength(2);
    expect(new Set(patch.hunks.map((hunk) => hunk.id)).size).toBe(2);
    expect(restored.hunks.map((hunk) => hunk.id)).toEqual(
      patch.hunks.map((hunk) => hunk.id),
    );
    expect(documentPatchCodec.applyForward(base, restored)).toBe(proposed);
  });

  it("rebases non-overlapping current changes and leaves proposal hunks pending", () => {
    const base = "# Title\na\nb\nc\n";
    const patch = trustedProposalPatch(base, "# Title\na\nb\nC\n");
    const analysis = reviewAnalysis({
      proposal: { baseTitle: "Title", proposedTitle: "Title", patch },
      baseContent: base,
      currentTitle: "Title",
      currentContent: "# Title\nA\nb\nc\n",
    });

    expect(analysis.workingContent).toBe("# Title\nA\nb\nC\n");
    expect(analysis.collisions).toEqual([]);
    expect(Object.values(analysis.dispositions)).toEqual(["pending"]);
  });

  it("recognizes already-present changes and structures collisions", () => {
    const base = "# Title\na\nb\n";
    const proposed = "# Title\na\nproposal\n";
    const patch = trustedProposalPatch(base, proposed);
    const already = reviewAnalysis({
      proposal: { baseTitle: "Title", proposedTitle: "Title", patch },
      baseContent: base,
      currentTitle: "Title",
      currentContent: proposed,
    });
    expect(already.hunks[0]?.disposition).toBe("already_present");

    const collision = reviewAnalysis({
      proposal: { baseTitle: "Title", proposedTitle: "New title", patch },
      baseContent: base,
      currentTitle: "Other title",
      currentContent: "# Other title\na\ncurrent\n",
    });
    expect(collision.collisions.map((item) => item.kind)).toEqual(["content"]);
    expect(collision.workingContent).toBe("# Other title\na\ncurrent\n");
    expect(collision.workingTitle).toBe("Other title");
    expect(Object.values(collision.resolutions)).toEqual([""]);
  });
});
