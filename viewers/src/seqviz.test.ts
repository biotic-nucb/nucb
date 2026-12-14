import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { validateBinding, validateViewerInputs } from "./index.js";
const fasta = ">construct\nATGAAAGAATTCTTTGGGCCCAAATGCGTACGTACGTACG";
const gb = readFileSync(
  new URL("../test-fixtures/construct.gb", import.meta.url),
  "utf8",
);
function prepare(
  options: Record<string, unknown> = {},
  sequence = fasta,
  extension = "fasta",
) {
  const checked = validateBinding("seqviz@1", {
    inputs: { sequence: `construct.${extension}` },
    options,
  });
  const errors = checked.issues.filter((i) => i.severity === "error");
  if (errors.length) throw new Error(errors.map((i) => i.message).join(" "));
  return validateViewerInputs(checked.binding, { sequence });
}
describe("SeqViz declarative configuration", () => {
  it("prepares all supported data props without exposing executable or host-owned controls", () => {
    const options = {
      viewer: "both_flip",
      name: "Display name",
      seqType: "dna",
      compSeq: "TACTTTCTTAAGAAACCCGGGTTTACGCATGCATGCATGC",
      annotations: [
        { name: "Promoter", start: 0, end: 6, direction: 1, color: "#f00" },
      ],
      primers: [{ name: "Primer", start: 1, end: 7, direction: -1 }],
      translations: [{ name: "CDS", start: 0, end: 18, direction: 1 }],
      highlights: [{ start: 6, end: 12, color: "rgb(255, 200, 0)" }],
      enzymes: [
        "EcoRI",
        {
          name: "Custom",
          rseq: "GGGCCC",
          fcut: 3,
          rcut: 3,
          range: { start: 0, end: 24 },
        },
      ],
      search: { query: "GAATTC", mismatch: 0 },
      colors: ["blue", "#abc"],
      bpColors: { A: "#0f0", 0: "red" },
      zoom: { linear: 65 },
      selection: { start: 0, end: 3, clockwise: true },
      showComplement: false,
      showIndex: false,
      rotateOnScroll: false,
    };
    // Construct the aligned complement from the fixture rather than relying on its printed length.
    options.compSeq = fasta
      .split("\n")[1]
      .split("")
      .map((c) => ({ A: "T", T: "A", C: "G", G: "C" })[c]!)
      .join("");
    const data = prepare(options);
    expect(data).toMatchObject(options);
    expect(data).toHaveProperty("seq", fasta.split("\n")[1]);
    expect(data).not.toHaveProperty("record");
    for (const [key, value] of Object.entries({
      onSelection: "alert(1)",
      onSearch: "alert(1)",
      copyEvent: "x",
      selectAllEvent: "x",
      children: "x",
      refs: {},
      accession: "NC_123",
      file: "https://example.com/a.gb",
      style: { position: "fixed" },
      disableExternalFonts: false,
      enzymesCustom: {},
      highlightedRegions: [],
      showAnnotations: true,
      backbone: "ACGT",
    }))
      expect(() => prepare({ [key]: value })).toThrow(
        "Invalid viewer settings",
      );
  });
  it("imports exact GenBank annotations, strand, and joined segments with correct coordinates", () => {
    const data = prepare({}, gb, "gb");
    expect(data).toMatchObject({
      name: "CONSTRUCT",
      seqType: "dna",
      seq: "ATGAAAGAATTCTTTGGGCCCAAATGCGTACGTACG",
    });
    expect(data.annotations).toEqual([
      {
        name: "Test promoter",
        start: 0,
        end: 6,
        direction: 1,
        color: "#ff0000",
      },
      { name: "Test CDS", start: 6, end: 24, direction: -1 },
      { name: "Origin crossing", start: 30, end: 36, direction: 1 },
      { name: "Origin crossing", start: 0, end: 3, direction: 1 },
    ]);
    expect(prepare({ annotations: [] }, gb, "gb").annotations).toEqual([]);
  });
  it("requires record selection in GenBank and rejects malformed or uncertain locations", () => {
    const multi = gb + gb.replaceAll("CONSTRUCT", "OTHER");
    expect(() => prepare({}, multi, "gb")).toThrow("options.record");
    expect(prepare({ record: "OTHER" }, multi, "gb").name).toBe("OTHER");
    for (const value of [
      gb.replace("36 bp", "35 bp"),
      gb.replace("1..6", "<1..6"),
      gb.replace("1..6", "J001:1..6"),
      gb.replace("1..6", "1^2"),
      gb.replace("1..6", "1..99"),
    ])
      expect(() => prepare({}, value, "gb")).toThrow();
    expect(
      prepare({ annotations: [] }, gb.replace("1..6", "<1..6"), "gb")
        .annotations,
    ).toEqual([]);
  });
  it("validates sequence bounds, circular ranges, codons, molecule types, and complementary strands", () => {
    expect(
      prepare({ annotations: [{ name: "Across origin", start: 32, end: 3 }] })
        .annotations,
    ).toEqual([{ name: "Across origin", start: 32, end: 43 }]);
    for (const options of [
      { annotations: [{ name: "Bad", start: 2, end: 2 }] },
      { highlights: [{ start: 99, end: 100 }] },
      {
        translations: [
          { name: "Partial codon", start: 0, end: 4, direction: 1 },
        ],
      },
      { primers: [{ name: "Missing direction", start: 0, end: 6 }] },
      { selection: { start: 0, end: 999 } },
      { bpColors: { 999: "red" } },
      { compSeq: "ACGT" },
      { seqType: "rna" },
      {
        enzymes: [
          {
            name: "Bad interval",
            rseq: "GAATTC",
            fcut: 1,
            rcut: 5,
            range: { start: 12, end: 4 },
          },
        ],
      },
    ])
      expect(() => prepare(options)).toThrow();
    const protein = ">p\nMPEPTIDE";
    for (const options of [
      { enzymes: ["EcoRI"] },
      { primers: [{ name: "p", start: 0, end: 3, direction: 1 }] },
      { translations: [{ name: "p", start: 0, end: 3, direction: 1 }] },
    ])
      expect(() => prepare({ seqType: "aa", ...options }, protein)).toThrow();
    expect(
      prepare(
        {
          seqType: "rna",
          translations: [{ name: "RNA CDS", start: 0, end: 6, direction: 1 }],
        },
        ">rna\nAUGAAA",
      ),
    ).toHaveProperty("seqType", "rna");
  });
  it("rejects invalid or unbounded settings before they reach the viewer", () => {
    for (const options of [
      { viewer: "both", layout: "linear" },
      { zoom: { linear: 101 } },
      { zoom: { circular: 20 } },
      { enzymes: ["UnknownEnzyme"] },
      { enzymes: [{ name: "Regex", rseq: "(A+)+", fcut: 0, rcut: 0 }] },
      { search: { query: "(A+)+$" } },
      { search: { query: "AC", mismatch: 1 } },
      {
        annotations: [
          {
            name: "Remote paint",
            start: 0,
            end: 3,
            color: "url(https://example.com/)",
          },
        ],
      },
      { showComplement: "false" },
      { colors: ["red;display:none"] },
    ])
      expect(() => prepare(options)).toThrow();
    expect(() =>
      prepare({ search: { query: "AA" } }, ">repeat\n" + "A".repeat(10000)),
    ).toThrow("4,000");
    expect(() =>
      prepare(
        { enzymes: [{ name: "Too broad", rseq: "NN", fcut: 0, rcut: 0 }] },
        ">repeat\n" + "A".repeat(10000),
      ),
    ).toThrow("4,000");
    expect(() =>
      prepare({
        annotations: Array.from({ length: 1001 }, () => ({
          name: "x",
          start: 0,
          end: 1,
        })),
      }),
    ).toThrow();
  });
});
