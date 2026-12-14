import { afterEach, describe, expect, it } from "vitest";
import {
  simpleSelectionAnchor,
  sourceOccurrenceAtOffset,
} from "./selection.js";

function selectText(node: Text, start = 0, end = node.length) {
  const selection = window.getSelection()!;
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  selection.removeAllRanges();
  selection.addRange(range);
}

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

describe("simpleSelectionAnchor", () => {
  it("anchors a unique rendered selection", () => {
    const root = document.createElement("div");
    root.className = "myst-content";
    root.textContent = "Whether 'tis nobler in the mind to suffer.";
    document.body.append(root);
    const node = root.firstChild as Text;
    selectText(node, node.data.indexOf("mind"), node.data.indexOf("mind") + 4);

    const source = "Whether 'tis nobler in the mind to suffer.";
    const anchor = simpleSelectionAnchor(source, 3);

    expect(anchor).toMatchObject({
      anchorRevision: 3,
      startOffset: source.indexOf("mind"),
      exactSource: "mind",
      visibleQuote: "mind",
    });
  });

  it("uses the rendered occurrence to disambiguate repeated source text", () => {
    const root = document.createElement("div");
    root.className = "myst-content";
    const first = document.createElement("p");
    first.textContent = "— Reference text, First example";
    const second = document.createElement("p");
    second.textContent = "— Reference text, Second example";
    root.append(first, second);
    document.body.append(root);
    const node = second.firstChild as Text;
    const selected = "Reference text";
    selectText(
      node,
      node.data.indexOf(selected),
      node.data.indexOf(selected) + selected.length,
    );

    const source =
      "— Reference text, *First example*\n\n— Reference text, *Second example*";
    const anchor = simpleSelectionAnchor(source, 7);

    expect(anchor?.startOffset).toBe(source.lastIndexOf(selected));
    expect(anchor?.suffixSource).toContain("Second example");
  });

  it("preserves an anchored quote's occurrence for rendered highlighting", () => {
    const source = "repeat once, then repeat twice";

    expect(
      sourceOccurrenceAtOffset(source, "repeat", source.lastIndexOf("repeat")),
    ).toBe(1);
  });
});
