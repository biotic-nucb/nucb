import { describe, expect, it } from "vitest";
import { posix } from "node:path";
import { exportAssetPaths } from "./export-paths.js";
import { contentHash, documentPatchCodec } from "../documents/history.js";

const id = "asset_Q7M4W8K2XP";
const canonical = `${id}_AEBAGBAFAYD2.png`;
describe("portable current and historical Markdown assets", () => {
  it("resolves canonical, legacy and reference-style paths against each document directory without changing content", () => {
    const old = `# Title\n\n![old](./assets/${id}/plot.png)`;
    const current = `${old}\n\n![new][plot]\n\n[plot]: ./assets/${canonical}`;
    const patch = documentPatchCodec.createPatch(old, current);
    expect(documentPatchCodec.applyForward(old, patch)).toBe(current);
    const before = contentHash(current);
    const paths = exportAssetPaths(current);
    for (const document of [
      "documents/specimen/index.md",
      "document-versions/specimen/1.md",
      "document-versions/specimen/2.md",
    ]) {
      const exported = paths.map((asset) =>
        posix.join(posix.dirname(document), asset.path),
      );
      expect(exported).toEqual([
        posix
          .resolve("/", posix.dirname(document), `assets/${id}/plot.png`)
          .slice(1),
        posix
          .resolve("/", posix.dirname(document), `assets/${canonical}`)
          .slice(1),
      ]);
    }
    expect(contentHash(current)).toBe(before);
    expect(exportAssetPaths(old)).toHaveLength(1);
  });
  it("rejects archive traversal through malformed managed paths", () => {
    expect(() =>
      exportAssetPaths(`# T\n![bad](./assets/${id}/../escape.png)`),
    ).toThrow();
  });
  it("exports viewer input assets from current and historical sources", () => {
    const name = `${id}_AEBAGBAFAYD2.fasta`;
    const source = `# T\n\n:::{viewer} seqviz@1\n:alt: Sequence\n\n${JSON.stringify({ inputs: { sequence: `./assets/${name}` } })}\n:::`;
    expect(exportAssetPaths(source)).toEqual([
      { assetId: id, assetName: name, path: `assets/${name}` },
    ]);
  });
});
