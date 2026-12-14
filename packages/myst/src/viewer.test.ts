import { describe, it, expect } from "vitest";
import {
  analyzeMyst,
  parseMystSource,
  collectViewerBindings,
} from "./index.js";
const input = "./assets/asset_A7KRM3V9WX_ABCDEFGHIJ.fasta";
const doc = (path = input) =>
  `# Test\n\n:::{viewer} seqviz@1\n:alt: Construct sequence.\n:label: fig-construct\n\n${JSON.stringify({ options: { layout: "circular" }, inputs: { sequence: path } }, null, 2)}\n:::\n\n[See construct](#fig-construct)`;
describe("viewer directive", () => {
  it("validates, resolves labels, and discovers exact JSON input spans", () => {
    const source = doc();
    const a = analyzeMyst(source);
    expect(a.diagnostics).toEqual([]);
    expect(a.assets).toHaveLength(2); // viewer input plus reference link
    const asset = a.assets.find((a) => a.viewerRef)!;
    expect(source.slice(asset.sourceStart, asset.sourceEnd)).toBe(input);
    expect(collectViewerBindings(a.tree)[0].binding).toMatchObject({
      ref: "seqviz@1",
      options: { layout: "circular" },
    });
  });
  it("tracks decoded filenames with escaped quotes and Unicode without collecting option strings", () => {
    const path = './assets/a "quoted" λ.fasta';
    const source = doc(path);
    const asset = parseMystSource(source).assets.find((a) => a.viewerRef)!;
    expect(asset.sourcePath).toBe(path);
    const replaced =
      source.slice(0, asset.sourceStart) +
      input +
      source.slice(asset.sourceEnd);
    expect(analyzeMyst(replaced).diagnostics).toEqual([]);
  });
  it("reports malformed JSON, unknown releases, settings and missing descriptions", () => {
    for (const source of [
      doc().replace("seqviz@1", "seqviz@999"),
      doc().replace(":alt: Construct sequence.", ""),
      doc().replace('"circular"', '"unknown"'),
      doc().replace('"inputs"', "broken"),
    ])
      expect(analyzeMyst(source).publishable).toBe(false);
    expect(
      analyzeMyst(doc().replace(":label:", ":unsupported: value\n:label:"))
        .diagnostics,
    ).toContainEqual(
      expect.objectContaining({
        code: "VIEWER_OPTION_INVALID",
        severity: "error",
      }),
    );
  });
  it("does not activate viewers inside literal examples or unsupported directives", () => {
    expect(
      collectViewerBindings(
        parseMystSource("# T\n\n````md\n" + doc() + "\n````").tree,
      ),
    ).toEqual([]);
    expect(
      collectViewerBindings(
        parseMystSource("# T\n\n::::{unknown}\n" + doc() + "\n::::").tree,
      ),
    ).toEqual([]);
  });
  it("rejects duplicate JSON input properties rather than rewriting ambiguous spans", () => {
    const source = doc().replace(
      '"inputs": {',
      '"inputs": {"sequence":"a.fasta",',
    );
    expect(analyzeMyst(source).diagnostics).toContainEqual(
      expect.objectContaining({ code: "VIEWER_JSON_INVALID" }),
    );
  });
  it("tracks exact input spans in indented lists, blockquotes, and CRLF documents", () => {
    const block = doc().slice(
      doc().indexOf(":::{viewer}"),
      doc().indexOf("\n\n[See construct]"),
    );
    for (const prefix of ["  ", "> "]) {
      const source =
        "# T\n\n" +
        (prefix === "  " ? "- Item\n\n" : "") +
        block
          .split("\n")
          .map((line) => prefix + line)
          .join("\n");
      for (const text of [source, source.replaceAll("\n", "\r\n")]) {
        const a = analyzeMyst(text);
        expect(a.diagnostics).toEqual([]);
        const asset = a.assets.find((a) => a.viewerRef)!;
        expect(text.slice(asset.sourceStart, asset.sourceEnd)).toBe(input);
      }
    }
  });
});
