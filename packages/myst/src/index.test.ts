import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyzeMyst, assertPublishable, parseMystSource } from "./index.js";
import { DOCUMENT_AUTHORING_GUIDE } from "../../database/src/authoring-guide.js";

const doc = (source: string) => `# A *readable* title\n\n${source}`;
describe("biotic-myst-v1 shared analysis", () => {
  it("accepts the shared authoring guide and every MyST example it teaches", () => {
    const content = DOCUMENT_AUTHORING_GUIDE.contentMyst;
    expect(analyzeMyst(content).diagnostics).toEqual([]);
    const examples = [...content.matchAll(/^````md\n([\s\S]*?)^````$/gm)];
    expect(examples).toHaveLength(3);
    for (const example of examples) {
      // Submission rewrites uploaded asset filenames before MyST validation.
      const submitted = example[1]!.replaceAll(
        "./assets/plot.png",
        "./assets/asset_A7KRM3V9WX_ABCDEFGHIJ.png",
      );
      expect(analyzeMyst(doc(submitted)).diagnostics).toEqual([]);
    }
  });
  it.each(["gb", "custom_extension", "longextensionname", "md", "html"])(
    "accepts managed %s attachments as links",
    (extension) => {
      const path = `./assets/asset_A7KRM3V9WX_ABCDEFGHIJ.${extension}`;
      const result = analyzeMyst(doc(`[Download attachment](${path})`));
      expect(result.diagnostics).toEqual([]);
      expect(result.publishable).toBe(true);
      expect(result.assets).toEqual([
        expect.objectContaining({ sourcePath: path, image: false }),
      ]);
    },
  );
  it("accepts the same formatting specimen used by the production browser suite", () => {
    const specimen = readFileSync(
      new URL(
        "../../../apps/web/e2e/fixtures/myst-rendering.md",
        import.meta.url,
      ),
      "utf8",
    );
    const result = analyzeMyst(specimen);
    expect(result.diagnostics).toEqual([]);
    expect(result.publishable).toBe(true);
    expect(result.title).toBe("MyST rendering specimen");
  });
  it("extracts real readable H1 titles, excluding code, comments and unsupported bodies", () => {
    expect(
      parseMystSource(
        "```md\n# Example\n```\n\n<!-- # Comment -->\n\n```{include} x\n# Hidden\n```\n",
      ).title,
    ).toBeUndefined();
    expect(analyzeMyst(doc("body")).title).toBe("A readable title");
  });
  it.each([
    "```{unknown}\nignored\n```",
    "---\ntitle: configured\n---",
    "{cite:p}`paper`",
    "[@paper]",
    '<img src="./assets/hidden.png">',
    "```{include} other.md\n```",
    "```{embed} #cell\n```",
    "```{tab-set}\n```",
    "```{grid}\n```",
    "{doc}`other.md`",
    "[other](other.md)",
    "[inventory](xref:thing)",
    "```{code-cell} python\nprint(1)\n```",
    "{eval}`1+1`",
    "{{ substitution }}",
    "$\\newcommand{\\foo}{x}\\foo$",
  ])("rejects future syntax: %s", (source) => {
    const result = analyzeMyst(
      source.startsWith("---") ? source + "\n# Title" : doc(source),
    );
    expect(result.publishable, JSON.stringify(result.diagnostics)).toBe(false);
    expect(result.diagnostics.some((d) => d.code.includes("UNSUPPORTED"))).toBe(
      true,
    );
  });
  it("leaves fenced examples and comments inert", () => {
    const source = doc(
      '````md\n```{include} missing.md\n```\n{cite}`paper`\n<img src="x">\n---\ntitle: Example\n---\n````\n\n<!-- comment -->\n\n% MyST comment',
    );
    expect(analyzeMyst(source).publishable).toBe(true);
  });
  it.each([
    "[missing](#absent)",
    "{ref}`absent`",
    "$\\thisIsNotTeX{x}$",
    "(same)=\n## One\n\n(same)=\n## Two",
    "```{image}\n```",
  ])(
    "blocks invalid supported syntax with located diagnostics: %s",
    (source) => {
      const result = analyzeMyst(doc(source), "doc_test");
      expect(result.publishable).toBe(false);
      expect(
        result.diagnostics.some(
          (d) =>
            d.severity === "error" &&
            d.documentId === "doc_test" &&
            d.range?.start.line,
        ),
      ).toBe(true);
      expect(() => assertPublishable(doc(source))).toThrow();
    },
  );
  it("uniquifies implicit heading anchors without duplicate explicit labels", () => {
    const result = analyzeMyst(
      doc("## Again\n\n## Again\n\n[second](#again-1)"),
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.targets).toEqual(
      expect.arrayContaining(["again", "again-1"]),
    );
  });
  it("preserves supported inline roles and chemistry without project services", () => {
    const result = analyzeMyst(
      doc("{sub}`2` {sup}`3` {kbd}`Ctrl+C` {si}`5 <\\metre>` {chem}`H2O`"),
    );
    expect(result.publishable, JSON.stringify(result.diagnostics)).toBe(true);
  });
  it("returns nonblocking warnings", () => {
    const result = analyzeMyst(
      doc(
        "# Another title\n\n![](https://example.com/a.png)\n\n```{note}\n:unknown: x\n\nHello\n```\n\n```not-a-language\nx\n```",
      ),
    );
    expect(result.publishable).toBe(true);
    expect(result.diagnostics.map((d) => d.code)).toEqual(
      expect.arrayContaining([
        "MYST_ADDITIONAL_H1",
        "MYST_IMAGE_ALT_MISSING",
        "MYST_OPTION_INVALID",
        "MYST_CODE_LANGUAGE_UNKNOWN",
      ]),
    );
  });
  it("discovers repeated, nested and reference-style destinations at original source ranges", () => {
    const source = doc(
      "![One][plot]\n![Two][plot]\n\n[plot]: ./assets/chart.png\n\n````{note}\n```{figure} ./assets/chart.png\n:alt: Three\n\nCaption\n```\n````\n\n[attachment](./assets/report.pdf)",
    );
    const result = parseMystSource(source);
    expect(result.assets).toHaveLength(4);
    for (const asset of result.assets)
      expect(source.slice(asset.sourceStart, asset.sourceEnd)).toBe(
        asset.sourcePath,
      );
    expect(result.assets[0]!.sourceStart).toBe(result.assets[1]!.sourceStart);
  });
  it("maps actual destinations instead of matching URL text in alt text or code", () => {
    const source = doc(
      "`![example](./assets/a.png)` ![./assets/a.png](./assets/a.png) ![Unicode](./assets/Grøwth.png)",
    );
    const assets = parseMystSource(source).assets;
    expect(assets).toHaveLength(2);
    expect(assets[0]!.sourceStart).toBe(source.lastIndexOf("./assets/a.png"));
    expect(source.slice(assets[1]!.sourceStart, assets[1]!.sourceEnd)).toBe(
      "./assets/Grøwth.png",
    );
  });
  it("requires managed destinations for local image and attachment bytes", () => {
    const result = analyzeMyst(
      doc("![Plot](plot.png) [Attachment](report.pdf)"),
    );
    expect(result.publishable).toBe(false);
    expect(
      result.diagnostics.filter(
        (item) => item.code === "ASSET_REFERENCE_UNMANAGED",
      ),
    ).toHaveLength(2);
  });
  it("does not discover assets or titles inside unsupported constructs", () => {
    const result = parseMystSource(
      "```{unknown}\n# Hidden\n![Hidden](./assets/hidden.png)\n```",
    );
    expect(result.assets).toEqual([]);
    expect(result.title).toBeUndefined();
  });
  it("supports ordinary labeled external URLs without rich-preview metadata", () => {
    const result = analyzeMyst(
      doc(
        "[Author](https://doi.org/10.1000/example) [Wiki](https://en.wikipedia.org/wiki/Science)",
      ),
    );
    expect(result.publishable).toBe(true);
    expect(JSON.stringify(result.tree)).not.toContain('"protocol"');
  });
});
