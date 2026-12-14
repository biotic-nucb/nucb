import { describe, expect, it } from "vitest";
import {
  viewerCatalog,
  getViewer,
  validateBinding,
  validateViewerInputs,
  listViewers,
} from "./index.js";
const path = "./assets/asset_A7KRM3V9WX_ABCDEFGHIJ.fasta";
const bind = (options = {}) =>
  validateBinding("seqviz@1", { inputs: { sequence: path }, options }).binding;
describe("approved viewer contracts", () => {
  it("requires exact IDs and rejects executable or unknown settings and remote inputs", () => {
    expect(getViewer("seqviz@latest")).toBeUndefined();
    for (const options of [
      { layout: "invalid" },
      { record: 3 },
      { onSelection: "alert(1)" },
      { layout: null },
    ])
      expect(
        validateBinding("seqviz@1", {
          inputs: { sequence: path },
          options,
        }).issues.some((i) => i.severity === "error"),
      ).toBe(true);
    expect(
      validateBinding("seqviz@1", {
        inputs: { sequence: "https://example.org/x.fasta" },
      }).issues.some((i) => i.severity === "error"),
    ).toBe(true);
    expect(
      validateBinding("seqviz@1", { inputs: { sequence: path } }).binding
        .options,
    ).toEqual({});
    expect(
      validateViewerInputs(bind(), { sequence: ">one\nACTG" }),
    ).toMatchObject({ viewer: "linear" });
  });
  it("parses selected FASTA records and refuses implicit selection, duplicates, gaps, malformed or excessive data", () => {
    const fasta = ">one first\nACTG\n>two second\nMKWV\n";
    expect(() => validateViewerInputs(bind(), { sequence: fasta })).toThrow(
      "options.record",
    );
    expect(
      validateViewerInputs(bind({ record: "two" }), { sequence: fasta }),
    ).toMatchObject({ name: "two second", seq: "MKWV", viewer: "linear" });
    for (const text of [
      "ACTG",
      ">a\n",
      ">a\nA-C",
      ">a\nACT\n>a\nGTA",
      ">a\n" + "A".repeat(50001),
    ])
      expect(() => validateViewerInputs(bind(), { sequence: text })).toThrow();
    expect(() =>
      validateViewerInputs(bind({ record: "missing" }), { sequence: fasta }),
    ).toThrow("does not match");
  });
  it("retains old bindings when a new recommendation is added and distinguishes deprecation from disablement", () => {
    const catalog = structuredClone(viewerCatalog);
    const viewer = catalog.viewers[0];
    viewer.recommended = 2;
    viewer.releases.push({ ...structuredClone(viewer.releases[0]), id: 2 });
    viewer.releases[0].status = "deprecated";
    viewer.releases[0].reason = "Prefer seqviz@2";
    expect(listViewers({}, catalog).map((r) => r.ref)).toEqual(["seqviz@2"]);
    const result = validateBinding(
      "seqviz@1",
      { inputs: { sequence: path } },
      catalog,
    );
    expect(result.binding.ref).toBe("seqviz@1");
    expect(result.issues.map((i) => i.severity)).toEqual(["warning"]);
    viewer.releases[0].status = "disabled";
    expect(
      validateBinding("seqviz@1", { inputs: { sequence: path } }, catalog)
        .issues,
    ).toContainEqual(
      expect.objectContaining({ code: "VIEWER_DISABLED", severity: "error" }),
    );
  });
});
