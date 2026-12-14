import { describe, expect, it } from "vitest";
import { parseMystDocument } from "./myst.js";

function nodeTypes(tree: unknown): string[] {
  const node = tree as { type?: string; children?: unknown[] };
  return [
    ...(node.type ? [node.type] : []),
    ...(node.children ?? []).flatMap(nodeTypes),
  ];
}

describe("parseMystDocument", () => {
  it("expands directives instead of leaving raw mystDirective nodes", () => {
    const types = nodeTypes(
      parseMystDocument("```{note}\nMind the gap.\n```\n"),
    );
    expect(types).toContain("admonition");
    expect(types).not.toContain("mystDirective");
  });

  it("resolves internal cross-references to headings", () => {
    const types = nodeTypes(
      parseMystDocument("# Composition\n\nSee [Composition](#composition).\n"),
    );
    expect(types).toContain("crossReference");
  });

  it("parses tables", () => {
    const types = nodeTypes(
      parseMystDocument("| A | B |\n|---|---|\n| 1 | 2 |\n"),
    );
    expect(types).toContain("table");
  });

  it("parses strikethrough rather than displaying literal Markdown markers", () => {
    expect(nodeTypes(parseMystDocument("~~Removed text~~"))).toContain(
      "delete",
    );
  });

  it("retains standard Mermaid directives as text-native diagram nodes", () => {
    const types = nodeTypes(
      parseMystDocument("```{mermaid}\nflowchart LR\n  A --> B\n```\n"),
    );
    expect(types).toContain("mermaid");
  });
});
